import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  canOperateJob,
  CLIP_EDIT_RENDER_STAGES,
  CLIP_EDIT_RENDER_VERSION,
  CLIP_EDIT_SPEC_VERSION,
  clipEditRevisionFingerprint,
  clipEditRevisionRequestSchema,
  DomainError,
  editRenderingCreditUnits
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Principal } from "./security.js";
import { UsageService } from "./usage.service.js";
import { CreditService } from "./credit.service.js";

@Injectable()
export class ClipEditsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider,
    @Inject(UsageService) private readonly usage: UsageService,
    @Inject(CreditService) private readonly credits?: CreditService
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
  private async base(p: Principal, workflowClipId: string) {
    await this.role(p);
    const workflowClip = await this.db.projectWorkflowClip.findFirst({
      where: { id: workflowClipId, workspaceId: p.workspaceId },
      include: { workflowRun: true }
    });
    if (!workflowClip) throw new NotFoundException("Resource not found");
    const [clip, caption, reframe] = await Promise.all([
      this.db.renderedClip.findFirst({
        where: { id: workflowClip.renderedClipId, workspaceId: p.workspaceId },
        include: { clipRenderSet: true }
      }),
      workflowClip.captionSetId
        ? this.db.captionSet.findFirst({
            where: { id: workflowClip.captionSetId, workspaceId: p.workspaceId }
          })
        : null,
      workflowClip.reframePlanSetId
        ? this.db.reframePlanSet.findFirst({
            where: {
              id: workflowClip.reframePlanSetId,
              workspaceId: p.workspaceId
            }
          })
        : null
    ]);
    if (
      workflowClip.status !== "READY" ||
      !clip ||
      clip.clipRenderSet.status !== "READY" ||
      !caption ||
      caption.status !== "READY" ||
      !caption.sha256 ||
      !reframe ||
      reframe.status !== "READY"
    )
      throw new DomainError(
        "CLIP_EDIT_SOURCE_NOT_READY",
        "Workflow clip and canonical Phase 1 inputs must be READY",
        409
      );
    return { workflowClip, clip, caption, reframe };
  }
  async createRevision(p: Principal, workflowClipId: string, raw: unknown) {
    if (!canOperateJob(await this.role(p)))
      throw new NotFoundException("Resource not found");
    const input = clipEditRevisionRequestSchema.parse(raw),
      { workflowClip, clip, caption, reframe } = await this.base(
        p,
        workflowClipId
      );
    if (input.trimEndMs > clip.actualDurationMs)
      throw new DomainError(
        "CLIP_EDIT_RANGE_INVALID",
        "Trim range exceeds the clean rendered clip duration",
        400
      );
    if (
      input.parentRevisionId &&
      !(await this.db.clipEditRevision.count({
        where: {
          id: input.parentRevisionId,
          projectWorkflowClipId: workflowClipId,
          workspaceId: p.workspaceId
        }
      }))
    )
      throw new DomainError(
        "CLIP_EDIT_PARENT_INVALID",
        "Parent revision is not part of this clip",
        409
      );
    const cueIds = input.captionOverrides.map(item => item.captionCueId);
    if (
      cueIds.length !==
      (await this.db.captionCue.count({
        where: {
          id: { in: cueIds },
          captionSetId: caption.id,
          workspaceId: p.workspaceId
        }
      }))
    )
      throw new DomainError(
        "CLIP_EDIT_CAPTION_OVERRIDE_INVALID",
        "Every caption override must reference a canonical cue for this clip",
        409
      );
    const user = await this.db.user.findUnique({
      where: { externalId: p.externalUserId }
    });
    if (!user) throw new NotFoundException("Resource not found");
    const fingerprint = clipEditRevisionFingerprint({
      projectWorkflowClipId: workflowClip.id,
      baseRenderedClipId: clip.id,
      baseRenderedClipSha256: clip.sha256,
      baseCaptionSetId: caption.id,
      baseCaptionFingerprint: caption.configurationFingerprint,
      baseReframePlanSetId: reframe.id,
      baseReframeFingerprint: reframe.configurationFingerprint,
      edit: input
    });
    const existing = await this.db.clipEditRevision.findUnique({
      where: { configurationFingerprint: fingerprint }
    });
    if (existing) return this.getRevision(p, existing.id);
    const created = await this.db.$transaction(async tx => {
      const latest = await tx.clipEditRevision.findFirst({
        where: { projectWorkflowClipId: workflowClip.id },
        orderBy: { revisionNumber: "desc" },
        select: { revisionNumber: true }
      });
      return tx.clipEditRevision.create({
        data: {
          workspaceId: p.workspaceId,
          projectWorkflowClipId: workflowClip.id,
          revisionNumber: (latest?.revisionNumber ?? 0) + 1,
          parentRevisionId: input.parentRevisionId ?? null,
          baseRenderedClipId: clip.id,
          baseCaptionSetId: caption.id,
          baseReframePlanSetId: reframe.id,
          editSpecVersion: CLIP_EDIT_SPEC_VERSION,
          trimStartMs: input.trimStartMs,
          trimEndMs: input.trimEndMs,
          captionsEnabled: input.captionsEnabled,
          captionPresentationProfile: input.captionPresentationProfile,
          cropMode: input.cropMode,
          manualCenterX:
            input.cropMode === "MANUAL_STATIC" ? input.manualCenterX : null,
          manualCenterY:
            input.cropMode === "MANUAL_STATIC" ? input.manualCenterY : null,
          configurationFingerprint: fingerprint,
          createdByUserId: user.id,
          captionOverrides: { create: input.captionOverrides }
        }
      });
    });
    return this.getRevision(p, created.id);
  }
  private jsonRevision<
    T extends {
      render?: null | {
        fileSizeBytes?: bigint | null;
        artifact?: null | { sizeBytes: bigint };
      };
    }
  >(row: T) {
    if (!row.render) return row;
    return {
      ...row,
      render: {
        ...row.render,
        fileSizeBytes: row.render.fileSizeBytes?.toString() ?? null,
        ...(row.render.artifact
          ? {
              artifact: {
                ...row.render.artifact,
                sizeBytes: row.render.artifact.sizeBytes.toString()
              }
            }
          : {})
      }
    };
  }
  async list(p: Principal, workflowClipId: string) {
    await this.base(p, workflowClipId);
    const rows = await this.db.clipEditRevision.findMany({
      where: {
        projectWorkflowClipId: workflowClipId,
        workspaceId: p.workspaceId
      },
      include: { captionOverrides: true, render: { include: { job: true } } },
      orderBy: { revisionNumber: "desc" }
    });
    return rows.map(row => this.jsonRevision(row));
  }
  async getRevision(p: Principal, id: string) {
    await this.role(p);
    const row = await this.db.clipEditRevision.findFirst({
      where: { id, workspaceId: p.workspaceId },
      include: {
        captionOverrides: { orderBy: { createdAt: "asc" } },
        render: {
          include: {
            job: { include: { stages: { orderBy: { createdAt: "asc" } } } },
            artifact: true
          }
        }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return this.jsonRevision(row);
  }
  async render(p: Principal, revisionId: string) {
    if (!canOperateJob(await this.role(p)))
      throw new NotFoundException("Resource not found");
    const revision = await this.db.clipEditRevision.findFirst({
      where: { id: revisionId, workspaceId: p.workspaceId },
      include: { baseRenderedClip: { include: { clipRenderSet: true } } }
    });
    if (!revision) throw new NotFoundException("Resource not found");
    const durationMs = revision.trimEndMs - revision.trimStartMs,
      renderId = randomUUID();
    await this.db.$transaction(async tx => {
      const render = await tx.clipEditRender.upsert({
        where: { revisionId },
        update: {},
        create: {
          id: renderId,
          workspaceId: p.workspaceId,
          revisionId,
          status: "BUILDING",
          renderVersion: CLIP_EDIT_RENDER_VERSION,
          requestedDurationMs: durationMs
        }
      });
      if (
        await tx.processingJob.findUnique({
          where: { clipEditRenderId: render.id }
        })
      )
        return;
      await this.usage.reserve(tx, p.workspaceId, [
        {
          metric: "EDIT_RENDER_SECONDS",
          quantity: BigInt(Math.ceil(durationMs / 1000)),
          sourceType: "CLIP_EDIT_RENDER",
          sourceId: render.id,
          idempotencyKey: `clip-edit-render:${render.id}`,
          expiresAt: new Date(
            Date.now() +
              this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS * 1000
          )
        }
      ]);
      await this.credits?.reserve(
        tx,
        p.workspaceId,
        "CLIP_EDIT_RENDER",
        render.id,
        editRenderingCreditUnits(durationMs),
        `edit-credit:${render.id}`
      );
      const job = await tx.processingJob.create({
        data: {
          workspaceId: p.workspaceId,
          videoAssetId: revision.baseRenderedClip.clipRenderSet.videoAssetId,
          clipEditRenderId: render.id,
          type: "CLIP_EDIT_RENDERING",
          status: "QUEUED",
          input: { revisionId, clipEditRenderId: render.id },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: CLIP_EDIT_RENDER_STAGES.map(({ key }) => ({
              key,
              status: "PENDING"
            }))
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: render.id,
          jobId: job.id,
          eventType: "clip-edit-rendering.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: p.workspaceId,
            assetId: revision.baseRenderedClip.clipRenderSet.videoAssetId,
            clipEditRenderId: render.id,
            revisionId,
            jobType: "CLIP_EDIT_RENDERING"
          }
        }
      });
    });
    return this.getRevision(p, revisionId);
  }
  async download(p: Principal, revisionId: string) {
    await this.role(p);
    const render = await this.db.clipEditRender.findFirst({
      where: { revisionId, workspaceId: p.workspaceId, status: "READY" },
      include: { artifact: true }
    });
    if (!render?.artifact) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        render.artifact.storageKey,
        "edited-social-video.mp4",
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
