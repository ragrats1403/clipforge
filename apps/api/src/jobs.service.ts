import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import {
  ArtifactType,
  JobStatus,
  OutboxStatus,
  StageStatus,
  type PrismaClient,
  type WorkspaceRole,
} from "@clip/database";
import {
  canOperateJob,
  DomainError,
  STAGES,
  syntheticInputSchema,
  type SyntheticInput,
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Principal } from "./security.js";

@Injectable()
export class JobsService {
  constructor(
    @Inject("PRISMA") private readonly prisma: PrismaClient,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider,
    @Inject("CONFIG") private readonly config: AppConfig,
  ) {}

  private async membership(principal: Principal): Promise<WorkspaceRole> {
    const membership = await this.prisma.workspaceMember.findFirst({
      where: {
        workspaceId: principal.workspaceId,
        user: { externalId: principal.externalUserId },
      },
    });
    if (!membership) throw new NotFoundException("Resource not found");
    return membership.role;
  }
  private async authorizedJob(principal: Principal, jobId: string) {
    await this.membership(principal);
    const job = await this.prisma.processingJob.findFirst({
      where: { id: jobId, workspaceId: principal.workspaceId },
    });
    if (!job) throw new NotFoundException("Resource not found");
    return job;
  }
  private requireWrite(role: WorkspaceRole): void {
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
  }

  async create(principal: Principal, rawInput: SyntheticInput) {
    const role = await this.membership(principal);
    this.requireWrite(role);
    const input = syntheticInputSchema.parse(rawInput);
    const jobId = await this.prisma.$transaction(async (tx) => {
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          type: "SYNTHETIC_PIPELINE",
          status: JobStatus.QUEUED,
          input,
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: STAGES.map(({ key }) => ({
              key,
              status: StageStatus.PENDING,
            })),
          },
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: job.id,
          jobId: job.id,
          eventType: "synthetic.job.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: job.workspaceId,
            jobType: job.type,
          },
        },
      });
      return job.id;
    });
    return this.get(principal, jobId);
  }
  async get(principal: Principal, jobId: string) {
    await this.authorizedJob(principal, jobId);
    const job = await this.prisma.processingJob.findUniqueOrThrow({
      where: { id: jobId },
      include: {
        stages: { orderBy: { createdAt: "asc" } },
        attempts: { orderBy: { attemptNumber: "asc" } },
        artifacts: true,
      },
    });
    return serializeJob(job);
  }
  async stages(principal: Principal, jobId: string) {
    await this.authorizedJob(principal, jobId);
    return this.prisma.jobStage.findMany({
      where: { jobId },
      orderBy: { createdAt: "asc" },
    });
  }
  async artifacts(principal: Principal, jobId: string) {
    await this.authorizedJob(principal, jobId);
    const rows = await this.prisma.artifact.findMany({
      where: { jobId, workspaceId: principal.workspaceId },
    });
    return rows.map(serializeArtifact);
  }
  async signedUrl(principal: Principal, jobId: string, artifactId: string) {
    await this.authorizedJob(principal, jobId);
    const artifact = await this.prisma.artifact.findFirst({
      where: { id: artifactId, jobId, workspaceId: principal.workspaceId },
    });
    if (!artifact) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        artifact.storageKey,
        `${jobId}.json`,
        this.config.SIGNED_URL_TTL_SECONDS,
      ),
    };
  }
  async cancel(principal: Principal, jobId: string) {
    const role = await this.membership(principal);
    this.requireWrite(role);
    const initial = await this.authorizedJob(principal, jobId);
    if (
      initial.type === "CLIP_EDIT_RENDERING" &&
      (initial.status === JobStatus.CREATED ||
        initial.status === JobStatus.QUEUED)
    ) {
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.processingJob.updateMany({
          where: {
            id: jobId,
            workspaceId: principal.workspaceId,
            status: { in: [JobStatus.CREATED, JobStatus.QUEUED] },
          },
          data: {
            status: JobStatus.CANCELLED,
            cancelRequestedAt: now,
            cancelledAt: now,
            currentAttemptId: null,
            version: { increment: 1 },
          },
        });
        if (!changed.count) return;
        await tx.jobStage.updateMany({
          where: { jobId, status: StageStatus.PENDING },
          data: { status: StageStatus.CANCELLED, cancelledAt: now },
        });
        if (initial.clipEditRenderId) {
          await tx.clipEditRender.updateMany({
            where: { id: initial.clipEditRenderId, status: "BUILDING" },
            data: {
              status: "CANCELLED",
              failureCode: "CANCELLED",
              failureMessage: "Edit rendering was cancelled",
            },
          });
          await tx.usageReservation.updateMany({
            where: {
              sourceType: "CLIP_EDIT_RENDER",
              sourceId: initial.clipEditRenderId,
              status: "ACTIVE",
            },
            data: { status: "RELEASED", releasedAt: now },
          });
        }
      });
      return this.get(principal, jobId);
    }
    if (
      initial.type === "MEDIA_URL_IMPORT" &&
      (initial.status === JobStatus.CREATED ||
        initial.status === JobStatus.QUEUED)
    ) {
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.processingJob.updateMany({
          where: {
            id: jobId,
            status: { in: [JobStatus.CREATED, JobStatus.QUEUED] },
          },
          data: {
            status: JobStatus.CANCELLED,
            cancelRequestedAt: now,
            cancelledAt: now,
            currentAttemptId: null,
            version: { increment: 1 },
          },
        });
        if (!changed.count) return;
        await tx.jobStage.updateMany({
          where: { jobId, status: StageStatus.PENDING },
          data: { status: StageStatus.CANCELLED, cancelledAt: now },
        });
        if (initial.mediaImportId) {
          await tx.mediaImport.updateMany({
            where: { id: initial.mediaImportId, status: { not: "READY" } },
            data: {
              status: "CANCELLED",
              failureCode: "IMPORT_CANCELLED",
              failureMessage: "URL import was cancelled",
            },
          });
          await tx.usageReservation.updateMany({
            where: {
              sourceType: "MEDIA_IMPORT",
              sourceId: initial.mediaImportId,
              status: "ACTIVE",
            },
            data: { status: "RELEASED", releasedAt: now },
          });
        }
      });
      return this.get(principal, jobId);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const job = await this.authorizedJob(principal, jobId);
      if (job.status === JobStatus.CREATED || job.status === JobStatus.QUEUED) {
        const now = new Date();
        const updated = await this.prisma.processingJob.updateMany({
          where: {
            id: jobId,
            workspaceId: principal.workspaceId,
            status: { in: [JobStatus.CREATED, JobStatus.QUEUED] },
          },
          data: {
            status: JobStatus.CANCELLED,
            cancelRequestedAt: now,
            cancelledAt: now,
            currentAttemptId: null,
            version: { increment: 1 },
          },
        });
        if (updated.count === 1) {
          await this.prisma.jobStage.updateMany({
            where: { jobId, status: StageStatus.PENDING },
            data: { status: StageStatus.CANCELLED, cancelledAt: now },
          });
          if (job.candidateSetId && job.type === "CLIP_CANDIDATE_GENERATION")
            await this.prisma.candidateSet.updateMany({
              where: { id: job.candidateSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Candidate generation was cancelled",
              },
            });
          if (job.semanticRankingSetId)
            await this.prisma.semanticRankingSet.updateMany({
              where: { id: job.semanticRankingSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Semantic ranking was cancelled",
              },
            });
          if (job.finalSelectionSetId)
            await this.prisma.finalClipSelectionSet.updateMany({
              where: { id: job.finalSelectionSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Final clip selection was cancelled",
              },
            });
          if (job.clipRenderSetId)
            await this.prisma.clipRenderSet.updateMany({
              where: { id: job.clipRenderSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Clip rendering was cancelled",
              },
            });
          if (job.captionSetId)
            await this.prisma.captionSet.updateMany({
              where: { id: job.captionSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Caption generation was cancelled",
              },
            });
          if (job.reframePlanSetId)
            await this.prisma.reframePlanSet.updateMany({
              where: { id: job.reframePlanSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Reframe planning was cancelled",
              },
            });
          if (job.finalCompositionSetId)
            await this.prisma.finalCompositionSet.updateMany({
              where: { id: job.finalCompositionSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Final composition was cancelled",
              },
            });
          if (job.enhancedCompositionSetId)
            await this.prisma.enhancedCompositionSet.updateMany({
              where: { id: job.enhancedCompositionSetId, status: "BUILDING" },
              data: {
                status: "CANCELLED",
                failureCode: "CANCELLED",
                failureMessage: "Enhanced composition was cancelled",
              },
            });
          return this.get(principal, jobId);
        }
        continue;
      }
      if (job.status === JobStatus.RUNNING) {
        const updated = await this.prisma.processingJob.updateMany({
          where: {
            id: jobId,
            status: JobStatus.RUNNING,
            currentAttemptId: job.currentAttemptId,
          },
          data: {
            status: JobStatus.CANCEL_REQUESTED,
            cancelRequestedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (updated.count === 1) return this.get(principal, jobId);
        continue;
      }
      if (
        job.status === JobStatus.CANCEL_REQUESTED ||
        job.status === JobStatus.CANCELLED
      )
        return this.get(principal, jobId);
      throw new DomainError(
        "INVALID_JOB_TRANSITION",
        `Cannot cancel job in ${job.status}`,
        409,
      );
    }
    throw new DomainError(
      "CONCURRENT_MODIFICATION",
      "Job changed concurrently while cancellation was requested",
      409,
    );
  }
  async retry(principal: Principal, jobId: string) {
    const role = await this.membership(principal);
    this.requireWrite(role);
    const job = await this.authorizedJob(principal, jobId);
    if (job.status !== JobStatus.FAILED)
      throw new DomainError(
        "INVALID_JOB_TRANSITION",
        `Cannot retry job in ${job.status}`,
        409,
      );
    if (job.retryCount >= job.maxRetries)
      throw new DomainError(
        "RETRY_LIMIT_EXCEEDED",
        "Retry limit exceeded",
        409,
      );
    if (job.type === "CLIP_EDIT_RENDERING") {
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.processingJob.updateMany({
          where: {
            id: jobId,
            status: JobStatus.FAILED,
            retryCount: job.retryCount,
          },
          data: {
            status: JobStatus.QUEUED,
            retryCount: { increment: 1 },
            queuedAt: new Date(),
            failedAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            version: { increment: 1 },
          },
        });
        if (!changed.count)
          throw new DomainError(
            "CONCURRENT_MODIFICATION",
            "Job changed concurrently",
            409,
          );
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        if (job.clipEditRenderId)
          await tx.clipEditRender.updateMany({
            where: { id: job.clipEditRenderId, status: "FAILED" },
            data: {
              status: "BUILDING",
              failureCode: null,
              failureMessage: null,
            },
          });
        const input = job.input as {
          revisionId: string;
          clipEditRenderId: string;
        };
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.clipEditRenderId!,
            jobId,
            eventType: "clip-edit-rendering.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              revisionId: input.revisionId,
              clipEditRenderId: input.clipEditRenderId,
              jobType: "CLIP_EDIT_RENDERING",
            },
            status: OutboxStatus.PENDING,
          },
        });
      });
      return this.get(principal, jobId);
    }
    if (job.type === "MEDIA_URL_IMPORT") {
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.processingJob.updateMany({
          where: {
            id: jobId,
            status: JobStatus.FAILED,
            retryCount: job.retryCount,
          },
          data: {
            status: JobStatus.QUEUED,
            retryCount: { increment: 1 },
            queuedAt: new Date(),
            failedAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
            currentAttemptId: null,
            version: { increment: 1 },
          },
        });
        if (!changed.count)
          throw new DomainError(
            "CONCURRENT_MODIFICATION",
            "Job changed concurrently",
            409,
          );
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        if (job.mediaImportId) {
          await tx.mediaImport.updateMany({
            where: { id: job.mediaImportId, status: "FAILED" },
            data: {
              status: "PENDING",
              downloadedBytes: 0,
              expectedBytes: null,
              failureCode: null,
              failureMessage: null,
              completedAt: null,
            },
          });
          await tx.usageReservation.updateMany({
            where: {
              sourceType: "MEDIA_IMPORT",
              sourceId: job.mediaImportId,
              status: "RELEASED",
            },
            data: {
              status: "ACTIVE",
              releasedAt: null,
              settledAt: null,
              expiresAt: new Date(
                Date.now() +
                  this.config.USAGE_UPLOAD_RESERVATION_TTL_SECONDS * 1000,
              ),
            },
          });
          await tx.outboxEvent.create({
            data: {
              aggregateId: job.mediaImportId,
              jobId,
              eventType: "media.url-import.queued.v1",
              payload: {
                jobId,
                workspaceId: job.workspaceId,
                importId: job.mediaImportId,
                jobType: "MEDIA_URL_IMPORT",
              },
              status: OutboxStatus.PENDING,
            },
          });
        }
      });
      return this.get(principal, jobId);
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.processingJob.updateMany({
        where: {
          id: jobId,
          status: JobStatus.FAILED,
          retryCount: job.retryCount,
        },
        data: {
          status: JobStatus.QUEUED,
          retryCount: { increment: 1 },
          queuedAt: new Date(),
          failedAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1)
        throw new DomainError(
          "CONCURRENT_MODIFICATION",
          "Job changed concurrently",
          409,
        );
      await tx.jobStage.updateMany({
        where: { jobId, status: StageStatus.FAILED },
        data: {
          status: StageStatus.PENDING,
          progress: 0,
          startedAt: null,
          failedAt: null,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (job.type === "SEMANTIC_RANKING")
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
      if (job.transcriptId)
        await tx.transcript.updateMany({
          where: { id: job.transcriptId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.candidateSetId)
        await tx.candidateSet.updateMany({
          where: { id: job.candidateSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.semanticRankingSetId)
        await tx.semanticRankingSet.updateMany({
          where: { id: job.semanticRankingSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.finalSelectionSetId)
        await tx.finalClipSelectionSet.updateMany({
          where: { id: job.finalSelectionSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.clipRenderSetId)
        await tx.clipRenderSet.updateMany({
          where: { id: job.clipRenderSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.captionSetId)
        await tx.captionSet.updateMany({
          where: { id: job.captionSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.reframePlanSetId)
        await tx.reframePlanSet.updateMany({
          where: { id: job.reframePlanSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.finalCompositionSetId)
        await tx.finalCompositionSet.updateMany({
          where: { id: job.finalCompositionSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.enhancedCompositionSetId)
        await tx.enhancedCompositionSet.updateMany({
          where: { id: job.enhancedCompositionSetId, status: "FAILED" },
          data: { status: "BUILDING", failureCode: null, failureMessage: null },
        });
      if (job.type === "MEDIA_INGESTION" && job.videoAssetId)
        await tx.videoAsset.updateMany({
          where: { id: job.videoAssetId, status: "FAILED" },
          data: {
            status: "INSPECTING",
            failureCode: null,
            failureMessage: null,
          },
        });
      if (job.type === "ENHANCED_VIDEO_COMPOSITION") {
        const enhancedInput = job.input as {
          renderedClipId: string;
          captionSetId: string;
          reframePlanSetId: string;
          enhancedCompositionSetId: string;
        };
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.enhancedCompositionSetId!,
            jobId,
            eventType: "enhanced-video-composition.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              renderedClipId: enhancedInput.renderedClipId,
              captionSetId: enhancedInput.captionSetId,
              reframePlanSetId: enhancedInput.reframePlanSetId,
              enhancedCompositionSetId: enhancedInput.enhancedCompositionSetId,
              jobType: "ENHANCED_VIDEO_COMPOSITION",
            },
            status: OutboxStatus.PENDING,
          },
        });
        return;
      }
      if (job.type === "FINAL_VIDEO_COMPOSITION") {
        const compositionInput = job.input as {
          renderedClipId: string;
          captionSetId: string;
          reframePlanSetId: string;
          finalCompositionSetId: string;
        };
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.finalCompositionSetId!,
            jobId,
            eventType: "final-video-composition.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              renderedClipId: compositionInput.renderedClipId,
              captionSetId: compositionInput.captionSetId,
              reframePlanSetId: compositionInput.reframePlanSetId,
              finalCompositionSetId: compositionInput.finalCompositionSetId,
              jobType: "FINAL_VIDEO_COMPOSITION",
            },
            status: OutboxStatus.PENDING,
          },
        });
        return;
      }
      if (job.type === "VIDEO_REFRAME_PLANNING") {
        const input = job.input as {
          renderedClipId: string;
          reframePlanSetId: string;
        };
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.reframePlanSetId!,
            jobId,
            eventType: "video-reframe-planning.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              renderedClipId: input.renderedClipId,
              reframePlanSetId: input.reframePlanSetId,
              jobType: "VIDEO_REFRAME_PLANNING",
            },
            status: OutboxStatus.PENDING,
          },
        });
        return;
      }
      if (job.type === "CAPTION_GENERATION") {
        const captionInput = job.input as {
          renderSetId: string;
          renderedClipId: string;
          transcriptId: string;
          captionSetId: string;
        };
        await tx.jobStage.updateMany({
          where: { jobId, status: { not: StageStatus.CANCELLED } },
          data: {
            status: StageStatus.PENDING,
            progress: 0,
            startedAt: null,
            completedAt: null,
            failedAt: null,
            errorCode: null,
            errorMessage: null,
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.captionSetId!,
            jobId,
            eventType: "caption-generation.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              renderSetId: captionInput.renderSetId,
              renderedClipId: captionInput.renderedClipId,
              transcriptId: captionInput.transcriptId,
              captionSetId: captionInput.captionSetId,
              jobType: "CAPTION_GENERATION",
            },
            status: OutboxStatus.PENDING,
          },
        });
        return;
      }
      if (job.type === "FINAL_CLIP_RENDERING") {
        const renderInput = job.input as {
          selectionSetId: string;
          renderSetId: string;
        };
        await tx.outboxEvent.create({
          data: {
            aggregateId: job.clipRenderSetId!,
            jobId,
            eventType: "final-clip-rendering.queued.v1",
            payload: {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              selectionSetId: renderInput.selectionSetId,
              renderSetId: renderInput.renderSetId,
              jobType: "FINAL_CLIP_RENDERING",
            },
            status: OutboxStatus.PENDING,
          },
        });
        return;
      }
      const input = job.input as {
        transcriptId: string;
        candidateSetId: string;
        rankingSetId: string;
        selectionSetId: string;
      };
      const payload =
        job.type === "FINAL_CLIP_SELECTION"
          ? {
              jobId,
              workspaceId: job.workspaceId,
              assetId: job.videoAssetId,
              transcriptId: input.transcriptId,
              candidateSetId: input.candidateSetId,
              rankingSetId: input.rankingSetId,
              selectionSetId: job.finalSelectionSetId,
              jobType: job.type,
            }
          : job.type === "SEMANTIC_RANKING"
            ? {
                jobId,
                workspaceId: job.workspaceId,
                assetId: job.videoAssetId,
                transcriptId: input.transcriptId,
                candidateSetId: input.candidateSetId,
                rankingSetId: job.semanticRankingSetId,
                jobType: job.type,
              }
            : job.type === "CLIP_CANDIDATE_GENERATION"
              ? {
                  jobId,
                  workspaceId: job.workspaceId,
                  assetId: job.videoAssetId,
                  transcriptId: input.transcriptId,
                  candidateSetId: job.candidateSetId,
                  jobType: job.type,
                }
              : job.type === "TRANSCRIPTION"
                ? {
                    jobId,
                    workspaceId: job.workspaceId,
                    assetId: job.videoAssetId,
                    transcriptId: job.transcriptId,
                    jobType: job.type,
                  }
                : job.type === "MEDIA_INGESTION"
                  ? {
                      jobId,
                      workspaceId: job.workspaceId,
                      assetId: job.videoAssetId,
                      jobType: job.type,
                    }
                  : { jobId, workspaceId: job.workspaceId, jobType: job.type };
      await tx.outboxEvent.create({
        data: {
          aggregateId:
            job.finalSelectionSetId ??
            job.semanticRankingSetId ??
            job.candidateSetId ??
            job.transcriptId ??
            job.videoAssetId ??
            jobId,
          jobId,
          eventType:
            job.type === "FINAL_CLIP_SELECTION"
              ? "final-clip-selection.queued.v1"
              : job.type === "SEMANTIC_RANKING"
                ? "semantic-ranking.queued.v1"
                : job.type === "CLIP_CANDIDATE_GENERATION"
                  ? "candidate-set.queued.v1"
                  : job.type === "TRANSCRIPTION"
                    ? "transcription.queued.v1"
                    : job.type === "MEDIA_INGESTION"
                      ? "media.ingestion.queued.v1"
                      : "synthetic.job.queued.v1",
          payload,
          status: OutboxStatus.PENDING,
        },
      });
    });
    return this.get(principal, jobId);
  }
}

function serializeArtifact(artifact: {
  id: string;
  jobId: string;
  type: ArtifactType;
  contentType: string;
  sizeBytes: bigint;
  sha256: string;
  createdAt: Date;
}) {
  return { ...artifact, sizeBytes: artifact.sizeBytes.toString() };
}
function serializeJob(job: {
  id: string;
  workspaceId: string;
  type: string;
  status: string;
  input: unknown;
  result: unknown;
  progress: number;
  retryCount: number;
  maxRetries: number;
  createdAt: Date;
  updatedAt: Date;
  stages: unknown[];
  attempts: unknown[];
  artifacts: Array<{
    id: string;
    jobId: string;
    type: ArtifactType;
    contentType: string;
    sizeBytes: bigint;
    sha256: string;
    createdAt: Date;
  }>;
}) {
  return { ...job, artifacts: job.artifacts.map(serializeArtifact) };
}
