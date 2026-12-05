import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  attachProjectSourceSchema,
  canOperateJob,
  createProjectSchema,
  DomainError,
  PROJECT_WORKFLOW_VERSION,
  projectWorkflowFingerprint,
  sourceProcessingCreditUnits,
  startProjectWorkflowSchema
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Principal } from "./security.js";
import { JobsService } from "./jobs.service.js";
import { ProjectWorkflowOrchestrator } from "./project-workflow-orchestrator.service.js";
import { UsageService } from "./usage.service.js";
import { CreditService } from "./credit.service.js";
@Injectable()
export class ProjectsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ProjectWorkflowOrchestrator)
    private readonly orchestrator: ProjectWorkflowOrchestrator,
    @Inject(UsageService) private readonly usage?: UsageService,
    @Inject(CreditService) private readonly credits?: CreditService
  ) {}
  private async member(
    p: Principal
  ): Promise<{ role: WorkspaceRole; userId: string }> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId }
      },
      select: { role: true, userId: true }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row;
  }
  private write(role: WorkspaceRole) {
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
  }
  private async project(p: Principal, id: string) {
    await this.member(p);
    const row = await this.db.project.findFirst({
      where: { id, workspaceId: p.workspaceId, archivedAt: null }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row;
  }
  async create(p: Principal, raw: unknown) {
    const member = await this.member(p);
    this.write(member.role);
    const input = createProjectSchema.parse(raw);
    return this.db.project.create({
      data: {
        workspaceId: p.workspaceId,
        createdByUserId: member.userId,
        title: input.title
      }
    });
  }
  async list(p: Principal) {
    await this.member(p);
    return serialize(
      await this.db.project.findMany({
        where: { workspaceId: p.workspaceId, archivedAt: null },
        orderBy: { updatedAt: "desc" },
        include: {
          mediaImports: {
            orderBy: { createdAt: "desc" },
            take: 1,
            include: { job: { select: { id: true } } }
          },
          workflowRuns: {
            orderBy: { createdAt: "desc" },
            take: 1,
            include: { _count: { select: { clips: true } } }
          }
        }
      })
    );
  }
  async archive(p: Principal, id: string) {
    const member = await this.member(p);
    this.write(member.role);
    const updated = await this.db.project.updateMany({
      where: {
        id,
        workspaceId: p.workspaceId,
        archivedAt: null,
        mediaDeletionStartedAt: null,
        status: { notIn: ["PROCESSING", "UPLOADING"] },
        mediaImports: {
          none: { status: { in: ["PENDING", "VALIDATING", "DOWNLOADING", "INSPECTING", "STORING"] } }
        },
        workflowRuns: {
          none: { status: { in: ["QUEUED", "RUNNING", "WAITING"] } }
        }
      },
      data: { archivedAt: new Date() }
    });
    if (!updated.count) {
      const exists = await this.db.project.findFirst({
        where: { id, workspaceId: p.workspaceId, archivedAt: null }
      });
      if (!exists) throw new NotFoundException("Resource not found");
      throw new DomainError(
        "PROJECT_HAS_ACTIVE_WORKFLOW",
        "Cancel or wait for the active workflow before removing this project.",
        409
      );
    }
    return { projectId: id, archived: true };
  }
  async deleteProjectAndMedia(p: Principal, id: string) {
    const member = await this.member(p);
    this.write(member.role);
    const project = await this.db.project.findFirst({
      where: { id, workspaceId: p.workspaceId },
      include: {
        workflowRuns: { select: { sourceVideoAssetId: true, status: true } },
        mediaImports: {
          select: { videoAssetId: true, status: true }
        }
      }
    });
    if (!project) throw new NotFoundException("Resource not found");
    if (project.archivedAt && !project.mediaDeletionStartedAt)
      throw new NotFoundException("Resource not found");
    if (project.archivedAt)
      return { projectId: id, archived: true, mediaDeleted: true };

    const assetIds = [...new Set([
      project.sourceVideoAssetId,
      ...project.workflowRuns.map(run => run.sourceVideoAssetId),
      ...project.mediaImports.map(mediaImport => mediaImport.videoAssetId)
    ].filter((assetId): assetId is string => Boolean(assetId)))];
    const releaseClaim = async () => {
      if (!project.mediaDeletionStartedAt)
        await this.db.project.updateMany({
          where: { id, workspaceId: p.workspaceId, archivedAt: null },
          data: { mediaDeletionStartedAt: null }
        });
    };
    const activeImport = project.mediaImports.some(mediaImport =>
      ["PENDING", "VALIDATING", "DOWNLOADING", "INSPECTING", "STORING"].includes(mediaImport.status)
    );
    if (
      ["PROCESSING", "UPLOADING"].includes(project.status) ||
      project.workflowRuns.some(run => ["QUEUED", "RUNNING", "WAITING"].includes(run.status)) ||
      activeImport
    )
      throw new DomainError(
        "PROJECT_HAS_ACTIVE_WORKFLOW",
        "Wait for processing or upload to finish before deleting this project and its media.",
        409
      );

    if (assetIds.length) {
      const [otherProject, otherRun, otherImport] = await Promise.all([
        this.db.project.findFirst({
          where: { workspaceId: p.workspaceId, id: { not: id }, sourceVideoAssetId: { in: assetIds } },
          select: { id: true }
        }),
        this.db.projectWorkflowRun.findFirst({
          where: { workspaceId: p.workspaceId, projectId: { not: id }, sourceVideoAssetId: { in: assetIds } },
          select: { id: true }
        }),
        this.db.mediaImport.findFirst({
          where: { workspaceId: p.workspaceId, projectId: { not: id }, videoAssetId: { in: assetIds } },
          select: { id: true }
        })
      ]);
      if (otherProject || otherRun || otherImport)
        throw new DomainError(
          "PROJECT_MEDIA_SHARED",
          "This video is also used by another project. The project can’t be deleted with its media until that ownership is resolved.",
          409
        );
    }

    if (!project.mediaDeletionStartedAt) {
      const claim = await this.db.project.updateMany({
        where: {
          id,
          workspaceId: p.workspaceId,
          archivedAt: null,
          mediaDeletionStartedAt: null,
          status: { notIn: ["PROCESSING", "UPLOADING"] },
          mediaImports: {
            none: { status: { in: ["PENDING", "VALIDATING", "DOWNLOADING", "INSPECTING", "STORING"] } }
          },
          workflowRuns: { none: { status: { in: ["QUEUED", "RUNNING", "WAITING"] } } }
        },
        data: { mediaDeletionStartedAt: new Date() }
      });
      if (!claim.count)
        throw new DomainError(
          "PROJECT_HAS_ACTIVE_WORKFLOW",
          "The project changed while deletion was starting. Refresh and try again.",
          409
        );
    }

    const assets = assetIds.length
      ? await this.db.videoAsset.findMany({
          where: { id: { in: assetIds }, workspaceId: p.workspaceId },
          select: { id: true, status: true, storageKey: true }
        })
      : [];
    if (assets.length !== assetIds.length) {
      await releaseClaim();
      throw new DomainError(
        "PROJECT_MEDIA_OWNERSHIP_UNVERIFIED",
        "Media ownership could not be verified, so no files were removed.",
        409
      );
    }
    const unsafeAsset = assets.find(asset =>
      !["READY", "FAILED", "REJECTED", "DELETED"].includes(asset.status)
    );
    if (unsafeAsset) {
      await releaseClaim();
      throw new DomainError(
        "PROJECT_HAS_ACTIVE_WORKFLOW",
        "The video is still uploading or being inspected. Wait for that work to finish before deleting it.",
        409
      );
    }

    const jobs = assetIds.length
      ? await this.db.processingJob.findMany({
          where: { workspaceId: p.workspaceId, videoAssetId: { in: assetIds } },
          select: { id: true, status: true }
        })
      : [];
    if (jobs.some(job => ["CREATED", "QUEUED", "RUNNING", "CANCEL_REQUESTED"].includes(job.status))) {
      await releaseClaim();
      throw new DomainError(
        "PROJECT_HAS_ACTIVE_WORKFLOW",
        "A media job is still active. Wait for it to finish before deleting this project.",
        409
      );
    }

    if (assetIds.length) {
      const [otherProject, otherRun, otherImport] = await Promise.all([
        this.db.project.findFirst({
          where: { workspaceId: p.workspaceId, id: { not: id }, sourceVideoAssetId: { in: assetIds } },
          select: { id: true }
        }),
        this.db.projectWorkflowRun.findFirst({
          where: { workspaceId: p.workspaceId, projectId: { not: id }, sourceVideoAssetId: { in: assetIds } },
          select: { id: true }
        }),
        this.db.mediaImport.findFirst({
          where: { workspaceId: p.workspaceId, projectId: { not: id }, videoAssetId: { in: assetIds } },
          select: { id: true }
        })
      ]);
      if (otherProject || otherRun || otherImport) {
        await releaseClaim();
        throw new DomainError(
          "PROJECT_MEDIA_SHARED",
          "This video is also used by another project. No files were removed.",
          409
        );
      }
    }

    if (assetIds.length)
      await this.db.videoAsset.updateMany({
        where: { id: { in: assetIds }, workspaceId: p.workspaceId, status: { not: "DELETED" } },
        data: { status: "DELETED" }
      });
    const jobIds = jobs.map(job => job.id),
      artifacts = assetIds.length
        ? await this.db.artifact.findMany({
            where: {
              workspaceId: p.workspaceId,
              OR: [
                { videoAssetId: { in: assetIds } },
                ...(jobIds.length ? [{ jobId: { in: jobIds } }] : [])
              ]
            },
            select: { storageKey: true }
          })
        : [],
      captions = assetIds.length
        ? await this.db.captionSet.findMany({
            where: { workspaceId: p.workspaceId, renderedClip: { clipRenderSet: { videoAssetId: { in: assetIds } } } },
            select: { storageKey: true }
          })
        : [],
      keys = [...new Set([
        ...assets.map(asset => asset.storageKey),
        ...artifacts.map(artifact => artifact.storageKey),
        ...captions.map(caption => caption.storageKey)
      ].filter(Boolean))];

    for (let index = 0; index < keys.length; index++) {
      try {
        await this.storage.deleteObject(keys[index]!);
      } catch {
        throw new DomainError(
          "PROJECT_MEDIA_DELETE_INCOMPLETE",
          "Some media could not be deleted. Processing is locked; choose ‘Retry media deletion’ to safely finish.",
          503,
          { deletedObjectCount: index, remainingObjectCount: keys.length - index }
        );
      }
    }
    const archived = await this.db.project.updateMany({
      where: { id, workspaceId: p.workspaceId, archivedAt: null, mediaDeletionStartedAt: { not: null } },
      data: { archivedAt: new Date() }
    });
    if (!archived.count)
      throw new DomainError(
        "PROJECT_MEDIA_DELETE_INCOMPLETE",
        "The media was removed, but the project could not be finalized. Retry media deletion to finish.",
        503
      );
    return { projectId: id, archived: true, mediaDeleted: true, deletedObjectCount: keys.length };
  }
  async get(p: Principal, id: string) {
    await this.project(p, id);
    const project = await this.db.project.findFirstOrThrow({
      where: { id, workspaceId: p.workspaceId },
      include: {
        mediaImports: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { job: { select: { id: true } } }
        },
        workflowRuns: {
          orderBy: { createdAt: "desc" },
          include: { clips: { orderBy: { finalRank: "asc" } } }
        }
      }
    });
    const transcriptIds = project.workflowRuns
        .map(run => run.transcriptId)
        .filter((transcriptId): transcriptId is string => Boolean(transcriptId)),
      transcripts = transcriptIds.length
        ? await this.db.transcript.findMany({
            where: { id: { in: transcriptIds }, workspaceId: p.workspaceId },
            select: {
              id: true,
              provider: true,
              model: true,
              wordCount: true,
              durationMs: true
            }
          })
        : [],
      transcriptById = new Map(transcripts.map(transcript => [transcript.id, transcript]));
    return serialize({
      ...project,
      workflowRuns: project.workflowRuns.map(run => ({
        ...run,
        transcriptSummary: run.transcriptId
          ? transcriptById.get(run.transcriptId) ?? null
          : null
      }))
    });
  }
  async attachSource(p: Principal, id: string, raw: unknown) {
    const member = await this.member(p);
    this.write(member.role);
    await this.project(p, id);
    const { videoAssetId } = attachProjectSourceSchema.parse(raw),
      asset = await this.db.videoAsset.findFirst({
        where: {
          id: videoAssetId,
          workspaceId: p.workspaceId,
          status: { not: "DELETED" }
        }
      });
    if (!asset) throw new NotFoundException("Resource not found");
    const updated = await this.db.project.updateMany({
      where: {
        id,
        workspaceId: p.workspaceId,
        archivedAt: null,
        mediaDeletionStartedAt: null,
        status: { in: ["DRAFT", "UPLOADING", "READY_TO_PROCESS"] },
        workflowRuns: { none: {} }
      },
      data: {
        sourceVideoAssetId: asset.id,
        status: asset.status === "READY" ? "READY_TO_PROCESS" : "UPLOADING"
      }
    });
    if (!updated.count)
      throw new DomainError(
        "PROJECT_SOURCE_LOCKED",
        "Project source cannot change after processing starts",
        409
      );
    return this.get(p, id);
  }
  async start(p: Principal, id: string, raw: unknown, retryOfRunId?: string) {
    const member = await this.member(p);
    this.write(member.role);
    const project = await this.project(p, id),
      input = startProjectWorkflowSchema.parse(raw ?? {});
    if (project.mediaDeletionStartedAt)
      throw new DomainError(
        "PROJECT_MEDIA_DELETION_IN_PROGRESS",
        "This project is being deleted and can no longer be processed.",
        409
      );
    if (!project.sourceVideoAssetId)
      throw new DomainError(
        "PROJECT_SOURCE_REQUIRED",
        "Attach a source video before processing",
        409
      );
    const asset = await this.db.videoAsset.findFirst({
      where: { id: project.sourceVideoAssetId, workspaceId: p.workspaceId },
      include: { metadata: { orderBy: { createdAt: "desc" }, take: 1 } }
    });
    if (
      !asset ||
      ["PENDING_UPLOAD", "UPLOADED", "DELETED", "REJECTED", "FAILED"].includes(
        asset.status
      )
    )
      throw new DomainError(
        "PROJECT_SOURCE_NOT_PROCESSABLE",
        "Finalize a valid upload before starting",
        409
      );
    if (
      this.config.BILLING_ENABLED &&
      (!asset.metadata[0] || asset.metadata[0].durationMs <= 0n)
    )
      throw new DomainError(
        "PROJECT_SOURCE_NOT_PROCESSABLE",
        "Verified source duration is required before reserving AI credits",
        409
      );
    const baseFingerprint = projectWorkflowFingerprint({
        projectId: id,
        sourceVideoAssetId: asset.id,
        targetOutputProfile: input.targetOutputProfile,
        presentationProfile: input.presentationProfile
      }),
      fingerprint = retryOfRunId
        ? createHash("sha256")
            .update(`${baseFingerprint}:retry:${retryOfRunId}`)
            .digest("hex")
        : baseFingerprint,
      run = await this.db.$transaction(async tx => {
        const usage = this.usage ?? new UsageService(this.db, this.config);
        await usage.lock(tx, p.workspaceId);
        const prior = await tx.projectWorkflowRun.findUnique({
          where: { configurationFingerprint: fingerprint }
        });
        if (prior) return prior;
        const active = await tx.projectWorkflowRun.count({
            where: {
              workspaceId: p.workspaceId,
              status: { in: ["QUEUED", "RUNNING", "WAITING"] }
            }
          }),
          policy = await usage.policy(tx, p.workspaceId);
        if (
          policy.maxConcurrentWorkflows !== null &&
          active >= policy.maxConcurrentWorkflows
        )
          throw new DomainError(
            "QUOTA_EXCEEDED",
            "Concurrent workflow limit reached",
            429,
            {
              metric: "MAX_CONCURRENT_WORKFLOWS",
              used: String(active),
              reserved: "0",
              requested: "1",
              limit: String(policy.maxConcurrentWorkflows),
              remaining: "0"
            }
          );
        const runId = randomUUID(),
          durationSeconds = BigInt(
            Math.ceil(Number(asset.metadata[0]?.durationMs ?? 0n) / 1000)
          ),
          reservations = [
            {
              metric: "WORKFLOW_RUNS" as const,
              quantity: 1n,
              sourceType: "PROJECT_WORKFLOW_RUN",
              sourceId: runId,
              idempotencyKey: `workflow:${runId}:count`,
              expiresAt: new Date(
                Date.now() +
                  this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS * 1000
              )
            },
            ...(durationSeconds > 0n
              ? [
                  {
                    metric: "VIDEO_SECONDS_PROCESSED" as const,
                    quantity: durationSeconds,
                    sourceType: "PROJECT_WORKFLOW_RUN",
                    sourceId: runId,
                    idempotencyKey: `workflow:${runId}:seconds`,
                    expiresAt: new Date(
                      Date.now() +
                        this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS *
                          1000
                    )
                  }
                ]
              : [])
          ];
        await usage.reserve(tx, p.workspaceId, reservations);
        await this.credits?.reserve(
          tx,
          p.workspaceId,
          "PROJECT_WORKFLOW_RUN",
          runId,
          sourceProcessingCreditUnits(asset.metadata[0]?.durationMs ?? 0n),
          `workflow-credit:${runId}`
        );
        const value = await tx.projectWorkflowRun.create({
          data: {
            id: runId,
            workspaceId: p.workspaceId,
            projectId: id,
            sourceVideoAssetId: asset.id,
            workflowVersion: PROJECT_WORKFLOW_VERSION,
            targetOutputProfile: input.targetOutputProfile,
            presentationProfile: input.presentationProfile,
            configurationFingerprint: fingerprint,
            startedAt: new Date()
          }
        });
        const projectUpdated = await tx.project.updateMany({
          where: { id, workspaceId: p.workspaceId, archivedAt: null, mediaDeletionStartedAt: null },
          data: { status: "PROCESSING" }
        });
        if (projectUpdated.count !== 1)
          throw new NotFoundException("Resource not found");
        return value;
      });
    void this.orchestrator.reconcile(run.id);
    return this.run(p, id, run.id);
  }
  async run(p: Principal, projectId: string, runId: string) {
    await this.project(p, projectId);
    const run = await this.db.projectWorkflowRun.findFirst({
      where: { id: runId, projectId, workspaceId: p.workspaceId },
      include: { clips: { orderBy: { finalRank: "asc" } } }
    });
    if (!run) throw new NotFoundException("Resource not found");
    return run;
  }
  private async relatedJobs(runId: string) {
    const run = await this.db.projectWorkflowRun.findUniqueOrThrow({
        where: { id: runId },
        include: { clips: true }
      }),
      ids = [
        run.transcriptId,
        run.candidateSetId,
        run.semanticRankingSetId,
        run.finalSelectionSetId,
        run.clipRenderSetId,
        ...run.clips.flatMap(clip => [
          clip.captionSetId,
          clip.reframePlanSetId,
          clip.enhancedCompositionSetId
        ])
      ].filter((id): id is string => Boolean(id));
    return this.db.processingJob.findMany({
      where: {
        workspaceId: run.workspaceId,
        OR: [
          { videoAssetId: run.sourceVideoAssetId, type: "MEDIA_INGESTION" },
          { transcriptId: { in: ids } },
          { candidateSetId: { in: ids } },
          { semanticRankingSetId: { in: ids } },
          { finalSelectionSetId: { in: ids } },
          { clipRenderSetId: { in: ids } },
          { captionSetId: { in: ids } },
          { reframePlanSetId: { in: ids } },
          { enhancedCompositionSetId: { in: ids } }
        ]
      },
      orderBy: { createdAt: "desc" }
    });
  }
  async cancel(p: Principal, projectId: string, runId: string) {
    const member = await this.member(p);
    this.write(member.role);
    const run = await this.run(p, projectId, runId);
    if (["COMPLETED", "FAILED", "CANCELLED"].includes(run.status)) return run;
    for (const job of await this.relatedJobs(runId))
      if (
        ["CREATED", "QUEUED", "RUNNING", "CANCEL_REQUESTED"].includes(
          job.status
        )
      )
        await this.jobs.cancel(p, job.id);
    const now = new Date();
    await this.db.$transaction([
      this.db.projectWorkflowClip.updateMany({
        where: {
          workflowRunId: runId,
          status: { in: ["WAITING", "PROCESSING"] }
        },
        data: { status: "CANCELLED" }
      }),
      this.db.projectWorkflowRun.update({
        where: { id: runId },
        data: { status: "CANCELLED", cancelledAt: now }
      }),
      this.db.project.update({
        where: { id: projectId },
        data: { status: "CANCELLED" }
      })
    ]);
    await this.usage?.releaseSource("PROJECT_WORKFLOW_RUN", runId);
    return this.run(p, projectId, runId);
  }
  async retry(p: Principal, projectId: string, runId: string) {
    const member = await this.member(p);
    this.write(member.role);
    const run = await this.run(p, projectId, runId);
    if (run.status !== "FAILED")
      throw new DomainError(
        "WORKFLOW_NOT_FAILED",
        "Only a failed workflow can be retried",
        409
      );
    const failed = (await this.relatedJobs(runId)).find(
      job => job.status === "FAILED"
    );
    if (!failed && ["NO_CANDIDATES_FOUND", "CANDIDATE_SET_NOT_ELIGIBLE"].includes(run.failureCode ?? "")) {
      if (
        this.config.TRANSCRIPTION_PROVIDER === "deterministic-test" ||
        this.config.SEMANTIC_PROVIDER === "deterministic-test"
      )
        throw new DomainError(
          "WORKFLOW_RETRY_REQUIRES_REAL_PROVIDERS",
          "This app is using demo transcription or ranking, so retrying would repeat the same failure. Configure real Whisper and semantic providers, restart the worker, then retry. Your source video and failed run are preserved.",
          409
        );
      return this.start(
        p,
        projectId,
        {
          targetOutputProfile: run.targetOutputProfile,
          presentationProfile: run.presentationProfile
        },
        run.id
      );
    }
    if (!failed)
      throw new DomainError(
        "WORKFLOW_RETRY_UNAVAILABLE",
        "No retryable failed processing job was found. This workflow stopped between jobs and cannot be safely replayed.",
        409
      );
    await this.jobs.retry(p, failed.id);
    await this.db.$transaction([
      this.db.projectWorkflowRun.update({
        where: { id: runId },
        data: {
          status: "RUNNING",
          failureStage: null,
          failureCode: null,
          failureMessage: null
        }
      }),
      this.db.projectWorkflowClip.updateMany({
        where: { workflowRunId: runId, status: "FAILED" },
        data: { status: "PROCESSING", failureCode: null }
      }),
      this.db.project.update({
        where: { id: projectId },
        data: { status: "PROCESSING" }
      })
    ]);
    void this.orchestrator.reconcile(runId);
    return this.run(p, projectId, runId);
  }
  async clips(p: Principal, projectId: string, runId: string) {
    await this.run(p, projectId, runId);
    const rows = await this.db.projectWorkflowClip.findMany({
      where: { workflowRunId: runId, workspaceId: p.workspaceId },
      orderBy: { finalRank: "asc" }
    });
    return Promise.all(
      rows.map(async row => {
        const [clip, selection, output] = await Promise.all([
          this.db.renderedClip.findUnique({
            where: { id: row.renderedClipId }
          }),
          this.db.renderedClip.findUnique({
            where: { id: row.renderedClipId },
            include: {
              finalClipSelection: { include: { semanticScore: true } }
            }
          }),
          row.enhancedCompositionSetId
            ? this.db.enhancedCompositionSet.findUnique({
                where: { id: row.enhancedCompositionSetId },
                include: { video: true }
              })
            : null
        ]);
        return serialize({
          ...row,
          clip,
          selection: selection?.finalClipSelection ?? null,
          enhancedComposition: output
        });
      })
    );
  }
  async download(
    p: Principal,
    projectId: string,
    runId: string,
    workflowClipId: string
  ) {
    await this.run(p, projectId, runId);
    const item = await this.db.projectWorkflowClip.findFirst({
      where: {
        id: workflowClipId,
        workflowRunId: runId,
        workspaceId: p.workspaceId,
        status: "READY"
      },
      select: { enhancedCompositionSetId: true }
    });
    if (!item?.enhancedCompositionSetId)
      throw new NotFoundException("Resource not found");
    const output = await this.db.enhancedRenderedVideo.findFirst({
      where: {
        enhancedCompositionSetId: item.enhancedCompositionSetId,
        workspaceId: p.workspaceId
      },
      include: { artifact: true }
    });
    if (!output) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        output.artifact.storageKey,
        `clip-${workflowClipId}.mp4`,
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
function serialize<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item
    )
  ) as T;
}
