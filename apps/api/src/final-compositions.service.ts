import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  canOperateJob,
  DomainError,
  FINAL_COMPOSITION_STAGES,
  finalCompositionRequestSchema
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import {
  CAPTION_STYLE_VERSION,
  CROP_INTERPOLATION_VERSION,
  FINAL_COMPOSITION_VERSION,
  FINAL_RENDER_PROFILE_VERSION,
  finalCompositionFingerprint,
  type FinalCompositionProfile
} from "@clip/video-engine";
import type { Principal } from "./security.js";
@Injectable()
export class FinalCompositionsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider
  ) {}
  private async role(p: Principal): Promise<WorkspaceRole> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row.role;
  }
  private profile(): FinalCompositionProfile {
    return {
      width: 1080,
      height: 1920,
      videoCodec: "libx264",
      crf: this.config.FINAL_COMPOSITION_CRF,
      preset: this.config.FINAL_COMPOSITION_PRESET,
      pixelFormat: "yuv420p",
      audioCodec: "aac",
      audioBitrate: this.config.FINAL_COMPOSITION_AUDIO_BITRATE,
      audioSampleRate: 48000,
      durationToleranceMs: this.config.FINAL_COMPOSITION_DURATION_TOLERANCE_MS,
      maxOutputBytes: this.config.FINAL_COMPOSITION_MAX_OUTPUT_BYTES,
      fontName: this.config.FINAL_COMPOSITION_FONT_NAME,
      fontSize: this.config.FINAL_COMPOSITION_FONT_SIZE,
      maxLineCharacters: this.config.FINAL_COMPOSITION_MAX_LINE_CHARACTERS
    };
  }
  async create(p: Principal, clipId: string, raw: unknown) {
    if (!canOperateJob(await this.role(p)))
      throw new NotFoundException("Resource not found");
    const body = finalCompositionRequestSchema.parse(raw),
      clip = await this.db.renderedClip.findFirst({
        where: { id: clipId, workspaceId: p.workspaceId },
        include: {
          clipRenderSet: true,
          captionSets: { where: { id: body.captionSetId } },
          reframePlanSets: { where: { id: body.reframePlanSetId } }
        }
      });
    if (!clip) throw new NotFoundException("Resource not found");
    const caption = clip.captionSets[0],
      reframe = clip.reframePlanSets[0];
    if (
      clip.clipRenderSet.status !== "READY" ||
      !caption ||
      caption.status !== "READY" ||
      !caption.sha256 ||
      !reframe ||
      reframe.status !== "READY"
    )
      throw new DomainError(
        "COMPOSITION_INPUT_NOT_READY",
        "Rendered clip, caption set, and reframe plan must all be READY and share lineage",
        409
      );
    const profile = this.profile(),
      fingerprint = finalCompositionFingerprint({
        renderedClipId: clip.id,
        renderedClipSha256: clip.sha256,
        captionSetId: caption.id,
        captionFingerprint: caption.configurationFingerprint,
        captionSha256: caption.sha256,
        reframePlanSetId: reframe.id,
        reframeFingerprint: reframe.configurationFingerprint,
        profile
      }),
      id = randomUUID(),
      setId = await this.db.$transaction(async tx => {
        const set = await tx.finalCompositionSet.upsert({
          where: { configurationFingerprint: fingerprint },
          update: {},
          create: {
            id,
            workspaceId: p.workspaceId,
            renderedClipId: clip.id,
            captionSetId: caption.id,
            reframePlanSetId: reframe.id,
            configurationFingerprint: fingerprint,
            compositionVersion: FINAL_COMPOSITION_VERSION,
            renderProfileVersion: FINAL_RENDER_PROFILE_VERSION,
            cropInterpolationVersion: CROP_INTERPOLATION_VERSION,
            captionStyleVersion: CAPTION_STYLE_VERSION,
            requestedDurationMs: clip.actualDurationMs,
            cueCount: caption.cueCount,
            keyframeCount: reframe.keyframeCount
          }
        });
        if (
          await tx.processingJob.findUnique({
            where: { finalCompositionSetId: set.id }
          })
        )
          return set.id;
        const job = await tx.processingJob.create({
          data: {
            workspaceId: p.workspaceId,
            videoAssetId: clip.clipRenderSet.videoAssetId,
            finalCompositionSetId: set.id,
            type: "FINAL_VIDEO_COMPOSITION",
            status: "QUEUED",
            input: {
              renderedClipId: clip.id,
              captionSetId: caption.id,
              reframePlanSetId: reframe.id,
              finalCompositionSetId: set.id,
              profile: { ...profile }
            },
            maxRetries: this.config.MAX_JOB_RETRIES,
            queuedAt: new Date(),
            stages: {
              create: FINAL_COMPOSITION_STAGES.map(({ key }) => ({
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
            eventType: "final-video-composition.queued.v1",
            payload: {
              jobId: job.id,
              workspaceId: p.workspaceId,
              assetId: clip.clipRenderSet.videoAssetId,
              renderedClipId: clip.id,
              captionSetId: caption.id,
              reframePlanSetId: reframe.id,
              finalCompositionSetId: set.id,
              jobType: "FINAL_VIDEO_COMPOSITION"
            }
          }
        });
        return set.id;
      });
    return this.get(p, setId);
  }
  async list(p: Principal, clipId: string) {
    await this.role(p);
    if (
      !(await this.db.renderedClip.count({
        where: { id: clipId, workspaceId: p.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
    const rows = await this.db.finalCompositionSet.findMany({
      where: { renderedClipId: clipId, workspaceId: p.workspaceId },
      include: { job: true, video: true },
      orderBy: { createdAt: "desc" }
    });
    return rows.map(row => ({
      ...row,
      video: row.video
        ? { ...row.video, fileSizeBytes: row.video.fileSizeBytes.toString() }
        : null
    }));
  }
  async get(p: Principal, id: string) {
    await this.role(p);
    const row = await this.db.finalCompositionSet.findFirst({
      where: { id, workspaceId: p.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } },
        video: { include: { artifact: true } }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return {
      ...row,
      video: row.video
        ? {
            ...row.video,
            fileSizeBytes: row.video.fileSizeBytes.toString(),
            artifact: {
              ...row.video.artifact,
              sizeBytes: row.video.artifact.sizeBytes.toString()
            }
          }
        : null
    };
  }
  async download(p: Principal, id: string) {
    await this.role(p);
    const set = await this.db.finalCompositionSet.findFirst({
      where: { id, workspaceId: p.workspaceId, status: "READY" },
      include: { video: { include: { artifact: true } } }
    });
    if (!set?.video) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        set.video.artifact.storageKey,
        "final-social-video.mp4",
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
