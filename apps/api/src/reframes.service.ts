import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  ONNX_RUNTIME_VERSION,
  REFRAME_ANALYSIS_VERSION,
  REFRAME_COMPRESSION_VERSION,
  REFRAME_EXTRACTION_VERSION,
  REFRAME_PLANNER_VERSION,
  REFRAME_TRACKING_VERSION,
  ULTRAFACE_MODEL_NAME,
  ULTRAFACE_POSTPROCESSING_VERSION,
  ULTRAFACE_PREPROCESSING_VERSION,
  reframeFingerprint,
  type ReframePlannerConfig
} from "@clip/reframe-engine";
import { canOperateJob, DomainError, REFRAME_STAGES } from "@clip/shared";
import type { Principal } from "./security.js";
@Injectable()
export class ReframesService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig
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
  private planner(): ReframePlannerConfig {
    return {
      targetAspectNumerator: 9,
      targetAspectDenominator: 16,
      sampleIntervalMs: this.config.REFRAME_SAMPLE_INTERVAL_MS,
      confidenceThreshold: this.config.REFRAME_CONFIDENCE_THRESHOLD,
      smoothingFactor: this.config.REFRAME_SMOOTHING_FACTOR,
      deadZoneFraction: this.config.REFRAME_DEAD_ZONE_FRACTION,
      maxNormalizedSpeedPerSecond:
        this.config.REFRAME_MAX_NORMALIZED_SPEED_PER_SECOND,
      holdDurationMs: this.config.REFRAME_HOLD_DURATION_MS,
      centerReturnFactor: this.config.REFRAME_CENTER_RETURN_FACTOR,
      compressionThresholdPixels:
        this.config.REFRAME_COMPRESSION_THRESHOLD_PIXELS,
      maxKeyframeGapMs: this.config.REFRAME_MAX_KEYFRAME_GAP_MS,
      maxKeyframesPerMinute: this.config.REFRAME_MAX_KEYFRAMES_PER_MINUTE,
      analysisMaxDimension: this.config.REFRAME_ANALYSIS_MAX_DIMENSION,
      maxFrames: this.config.REFRAME_MAX_FRAMES
    };
  }
  async create(p: Principal, clipId: string) {
    if (!canOperateJob(await this.role(p)))
      throw new NotFoundException("Resource not found");
    const clip = await this.db.renderedClip.findFirst({
      where: { id: clipId, workspaceId: p.workspaceId },
      include: { clipRenderSet: true }
    });
    if (!clip) throw new NotFoundException("Resource not found");
    if (clip.clipRenderSet.status !== "READY")
      throw new DomainError(
        "REFRAME_SOURCE_NOT_READY",
        "Rendered clip must belong to a READY render set",
        409
      );
    const planner = this.planner(),
      provider =
        this.config.REFRAME_PROVIDER === "local-onnx-face"
          ? {
              providerType: "LOCAL_ONNX_FACE",
              providerModel: ULTRAFACE_MODEL_NAME,
              providerVersion: "ultraface-provider-v1"
            }
          : {
              providerType: "LOCAL_CENTER_FALLBACK",
              providerModel: null,
              providerVersion: "center-fallback-provider-v1"
            },
      providerConfiguration =
        this.config.REFRAME_PROVIDER === "local-onnx-face"
          ? {
              modelSha256: this.config.REFRAME_MODEL_SHA256.toLowerCase(),
              runtime: `onnxruntime-node-${ONNX_RUNTIME_VERSION}`,
              preprocessingVersion: ULTRAFACE_PREPROCESSING_VERSION,
              postprocessingVersion: ULTRAFACE_POSTPROCESSING_VERSION,
              extractionVersion: REFRAME_EXTRACTION_VERSION,
              confidenceThreshold: this.config.REFRAME_DETECTION_CONFIDENCE,
              maxDetections: this.config.REFRAME_MAX_DETECTIONS,
              executionProvider:
                this.config.REFRAME_EXECUTION_PROVIDER.toUpperCase()
            }
          : { extractionVersion: REFRAME_EXTRACTION_VERSION },
      fingerprint = reframeFingerprint({
        renderedClipId: clip.id,
        renderedClipSha256: clip.sha256,
        sourceWidth: clip.width,
        sourceHeight: clip.height,
        sourceDurationMs: clip.actualDurationMs,
        ...provider,
        providerConfiguration,
        config: planner
      }),
      id = randomUUID();
    const planId = await this.db.$transaction(async tx => {
      const plan = await tx.reframePlanSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          id,
          workspaceId: p.workspaceId,
          renderedClipId: clip.id,
          configurationFingerprint: fingerprint,
          targetAspectNumerator: 9,
          targetAspectDenominator: 16,
          analysisVersion: REFRAME_ANALYSIS_VERSION,
          plannerVersion: REFRAME_PLANNER_VERSION,
          trackingVersion: REFRAME_TRACKING_VERSION,
          compressionVersion: REFRAME_COMPRESSION_VERSION,
          ...provider,
          sourceWidth: clip.width,
          sourceHeight: clip.height,
          sourceDurationMs: clip.actualDurationMs,
          sampleIntervalMs: planner.sampleIntervalMs
        }
      });
      if (
        await tx.processingJob.findUnique({
          where: { reframePlanSetId: plan.id }
        })
      )
        return plan.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: p.workspaceId,
          videoAssetId: clip.clipRenderSet.videoAssetId,
          reframePlanSetId: plan.id,
          type: "VIDEO_REFRAME_PLANNING",
          status: "QUEUED",
          input: {
            renderedClipId: clip.id,
            reframePlanSetId: plan.id,
            planner: { ...planner },
            provider,
            providerConfiguration
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: REFRAME_STAGES.map(s => ({ key: s.key, status: "PENDING" }))
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: plan.id,
          jobId: job.id,
          eventType: "video-reframe-planning.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: p.workspaceId,
            assetId: clip.clipRenderSet.videoAssetId,
            renderedClipId: clip.id,
            reframePlanSetId: plan.id,
            jobType: "VIDEO_REFRAME_PLANNING"
          }
        }
      });
      return plan.id;
    });
    return this.get(p, planId);
  }
  async list(p: Principal, clipId: string) {
    await this.role(p);
    if (
      !(await this.db.renderedClip.count({
        where: { id: clipId, workspaceId: p.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
    return this.db.reframePlanSet.findMany({
      where: { renderedClipId: clipId, workspaceId: p.workspaceId },
      include: { job: true },
      orderBy: { createdAt: "desc" }
    });
  }
  async get(p: Principal, id: string) {
    await this.role(p);
    const plan = await this.db.reframePlanSet.findFirst({
      where: { id, workspaceId: p.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } }
      }
    });
    if (!plan) throw new NotFoundException("Resource not found");
    return plan;
  }
  async keyframes(p: Principal, id: string) {
    const plan = await this.get(p, id);
    if (plan.status !== "READY")
      throw new DomainError(
        "REFRAME_PLAN_NOT_READY",
        "Reframe plan is not READY",
        409
      );
    return this.db.reframeKeyframe.findMany({
      where: { reframePlanSetId: id, workspaceId: p.workspaceId },
      orderBy: { sequence: "asc" },
      take: this.config.REFRAME_PAGE_MAX
    });
  }
}
