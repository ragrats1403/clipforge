import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  CLIP_EXTRACTION_VERSION,
  CLIP_RENDER_PROFILE_VERSION,
  CLIP_RENDER_VERSION,
  clipRenderFingerprint,
  type ClipRenderProfile
} from "@clip/video-engine";
import { canOperateJob, CLIP_RENDER_STAGES, DomainError } from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Principal } from "./security.js";

@Injectable()
export class ClipRendersService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider
  ) {}
  private async role(principal: Principal): Promise<WorkspaceRole> {
    const member = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: principal.workspaceId,
        user: { externalId: principal.externalUserId }
      }
    });
    if (!member) throw new NotFoundException("Resource not found");
    return member.role;
  }
  private profile(): ClipRenderProfile {
    return {
      videoCodec: this.config.RENDER_VIDEO_CODEC,
      crf: this.config.RENDER_CRF,
      preset: this.config.RENDER_PRESET,
      pixelFormat: this.config.RENDER_PIXEL_FORMAT,
      audioCodec: this.config.RENDER_AUDIO_CODEC,
      audioBitrate: this.config.RENDER_AUDIO_BITRATE,
      audioSampleRate: this.config.RENDER_AUDIO_SAMPLE_RATE,
      maxDimension: this.config.RENDER_MAX_DIMENSION,
      durationToleranceMs: this.config.RENDER_DURATION_TOLERANCE_MS,
      maxOutputBytes: this.config.RENDER_MAX_OUTPUT_BYTES
    };
  }
  async create(principal: Principal, selectionSetId: string) {
    const role = await this.role(principal);
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
    const selection = await this.db.finalClipSelectionSet.findFirst({
      where: { id: selectionSetId, workspaceId: principal.workspaceId },
      include: { videoAsset: true, _count: { select: { selections: true } } }
    });
    if (!selection) throw new NotFoundException("Resource not found");
    if (
      selection.status !== "READY" ||
      selection._count.selections < 1 ||
      selection.videoAsset.status !== "READY" ||
      !selection.videoAsset.sha256
    )
      throw new DomainError(
        "FINAL_SELECTION_NOT_RENDERABLE",
        "A non-empty READY selection set with a READY source is required",
        409
      );
    const profile = this.profile();
    const fingerprint = clipRenderFingerprint(
      selection.configurationFingerprint,
      selection.videoAsset.sha256,
      profile
    );
    const id = await this.db.$transaction(async tx => {
      const set = await tx.clipRenderSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          workspaceId: principal.workspaceId,
          videoAssetId: selection.videoAssetId,
          finalSelectionSetId: selection.id,
          renderVersion: CLIP_RENDER_VERSION,
          renderProfileVersion: CLIP_RENDER_PROFILE_VERSION,
          extractionVersion: CLIP_EXTRACTION_VERSION,
          configurationFingerprint: fingerprint,
          requestedClipCount: selection._count.selections
        }
      });
      const prior = await tx.processingJob.findUnique({
        where: { clipRenderSetId: set.id }
      });
      if (prior) return set.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          videoAssetId: selection.videoAssetId,
          clipRenderSetId: set.id,
          type: "FINAL_CLIP_RENDERING",
          status: "QUEUED",
          input: {
            selectionSetId,
            renderSetId: set.id,
            profile: { ...profile }
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: CLIP_RENDER_STAGES.map(({ key }) => ({
              key,
              status: "PENDING"
            }))
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: set.id,
          jobId: job.id,
          eventType: "final-clip-rendering.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: principal.workspaceId,
            assetId: selection.videoAssetId,
            selectionSetId,
            renderSetId: set.id,
            jobType: "FINAL_CLIP_RENDERING"
          }
        }
      });
      return set.id;
    });
    return this.get(principal, id);
  }
  async list(principal: Principal, selectionSetId: string) {
    await this.role(principal);
    if (
      !(await this.db.finalClipSelectionSet.count({
        where: { id: selectionSetId, workspaceId: principal.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
    return this.db.clipRenderSet.findMany({
      where: {
        finalSelectionSetId: selectionSetId,
        workspaceId: principal.workspaceId
      },
      include: { job: true },
      orderBy: { createdAt: "desc" }
    });
  }
  async get(principal: Principal, id: string) {
    await this.role(principal);
    const row = await this.db.clipRenderSet.findFirst({
      where: { id, workspaceId: principal.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } },
        clips: { orderBy: { finalRank: "asc" }, include: { artifact: true } }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return {
      ...row,
      clips: row.clips.map(clip => ({
        ...clip,
        fileSizeBytes: clip.fileSizeBytes.toString(),
        artifact: {
          ...clip.artifact,
          sizeBytes: clip.artifact.sizeBytes.toString()
        }
      }))
    };
  }
  async download(principal: Principal, id: string, clipId: string) {
    await this.role(principal);
    const clip = await this.db.renderedClip.findFirst({
      where: {
        id: clipId,
        clipRenderSetId: id,
        workspaceId: principal.workspaceId,
        clipRenderSet: { status: "READY" }
      },
      include: { artifact: true }
    });
    if (!clip) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        clip.artifact.storageKey,
        `clip-${clip.finalRank}.mp4`,
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
