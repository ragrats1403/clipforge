import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  CAPTION_LAYOUT_VERSION,
  CAPTION_PRESENTATION_PROFILES,
  CAPTION_PRESENTATION_VERSION,
  WORD_HIGHLIGHT_VERSION,
  enhancedCompositionFingerprint
} from "@clip/caption-engine";
import {
  canOperateJob,
  DomainError,
  ENHANCED_COMPOSITION_STAGES,
  enhancedCompositionRequestSchema
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import {
  CROP_INTERPOLATION_VERSION,
  FINAL_RENDER_PROFILE_VERSION,
  type FinalCompositionProfile
} from "@clip/video-engine";
import type { Principal } from "./security.js";
@Injectable()
export class EnhancedCompositionsService {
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
  private renderProfile(): FinalCompositionProfile & {
    encoderThreads: number;
  } {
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
      maxLineCharacters: this.config.FINAL_COMPOSITION_MAX_LINE_CHARACTERS,
      encoderThreads: this.config.ENHANCED_COMPOSITION_ENCODER_THREADS
    };
  }
  async create(p: Principal, clipId: string, raw: unknown) {
    if (!canOperateJob(await this.role(p)))
      throw new NotFoundException("Resource not found");
    const body = enhancedCompositionRequestSchema.parse(raw),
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
        "ENHANCED_COMPOSITION_INPUT_NOT_READY",
        "Rendered clip, caption set, and reframe plan must be READY and share lineage",
        409
      );
    const presentation =
        CAPTION_PRESENTATION_PROFILES[body.presentationProfile],
      renderProfile = this.renderProfile(),
      fingerprint = enhancedCompositionFingerprint({
        renderedClipId: clip.id,
        renderedClipSha256: clip.sha256,
        captionSetId: caption.id,
        captionFingerprint: caption.configurationFingerprint,
        captionSha256: caption.sha256,
        reframePlanSetId: reframe.id,
        reframeFingerprint: reframe.configurationFingerprint,
        profile: presentation,
        renderProfile,
        cropInterpolationVersion: CROP_INTERPOLATION_VERSION
      }),
      id = randomUUID(),
      setId = await this.db.$transaction(async tx => {
        const set = await tx.enhancedCompositionSet.upsert({
          where: { configurationFingerprint: fingerprint },
          update: {},
          create: {
            id,
            workspaceId: p.workspaceId,
            renderedClipId: clip.id,
            captionSetId: caption.id,
            reframePlanSetId: reframe.id,
            presentationProfile: body.presentationProfile,
            configurationFingerprint: fingerprint,
            compositionVersion: "enhanced-composition-v1",
            renderProfileVersion: FINAL_RENDER_PROFILE_VERSION,
            presentationVersion: CAPTION_PRESENTATION_VERSION,
            layoutVersion: CAPTION_LAYOUT_VERSION,
            wordHighlightVersion: WORD_HIGHLIGHT_VERSION,
            cropInterpolationVersion: CROP_INTERPOLATION_VERSION,
            requestedDurationMs: clip.actualDurationMs,
            cueCount: caption.cueCount,
            keyframeCount: reframe.keyframeCount
          }
        });
        if (
          await tx.processingJob.findUnique({
            where: { enhancedCompositionSetId: set.id }
          })
        )
          return set.id;
        const job = await tx.processingJob.create({
          data: {
            workspaceId: p.workspaceId,
            videoAssetId: clip.clipRenderSet.videoAssetId,
            enhancedCompositionSetId: set.id,
            type: "ENHANCED_VIDEO_COMPOSITION",
            status: "QUEUED",
            input: {
              renderedClipId: clip.id,
              captionSetId: caption.id,
              reframePlanSetId: reframe.id,
              enhancedCompositionSetId: set.id,
              presentationProfile: body.presentationProfile,
              renderProfile: { ...renderProfile }
            },
            maxRetries: this.config.MAX_JOB_RETRIES,
            queuedAt: new Date(),
            stages: {
              create: ENHANCED_COMPOSITION_STAGES.map(({ key }) => ({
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
            eventType: "enhanced-video-composition.queued.v1",
            payload: {
              jobId: job.id,
              workspaceId: p.workspaceId,
              assetId: clip.clipRenderSet.videoAssetId,
              renderedClipId: clip.id,
              captionSetId: caption.id,
              reframePlanSetId: reframe.id,
              enhancedCompositionSetId: set.id,
              jobType: "ENHANCED_VIDEO_COMPOSITION"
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
    const rows = await this.db.enhancedCompositionSet.findMany({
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
    const row = await this.db.enhancedCompositionSet.findFirst({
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
    const set = await this.db.enhancedCompositionSet.findFirst({
      where: { id, workspaceId: p.workspaceId, status: "READY" },
      include: { video: { include: { artifact: true } } }
    });
    if (!set?.video) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        set.video.artifact.storageKey,
        "enhanced-social-video.mp4",
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
