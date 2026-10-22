import { randomUUID } from "node:crypto";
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
  startProjectWorkflowSchema,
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
    @Inject(UsageService) private readonly usage?:UsageService,
    @Inject(CreditService) private readonly credits?:CreditService,
  ) {}
  private async member(
    p: Principal,
  ): Promise<{ role: WorkspaceRole; userId: string }> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId },
      },
      select: { role: true, userId: true },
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
      where: { id, workspaceId: p.workspaceId },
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
        title: input.title,
      },
    });
  }
  async list(p: Principal) {
    await this.member(p);
    return serialize(await this.db.project.findMany({
      where: { workspaceId: p.workspaceId, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      include: {
        mediaImports: { orderBy: { createdAt: 'desc' }, take: 1, include: { job: { select: { id: true } } } },
        workflowRuns: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { _count: { select: { clips: true } } },
        },
      },
    }));
  }
  async get(p: Principal, id: string) {
    await this.project(p, id);
    return serialize(await this.db.project.findFirstOrThrow({
      where: { id, workspaceId: p.workspaceId },
      include: {
        mediaImports: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { job: { select: { id: true } } },
        },
        workflowRuns: {
          orderBy: { createdAt: "desc" },
          include: { clips: { orderBy: { finalRank: "asc" } } },
        },
      },
    }));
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
          status: { not: "DELETED" },
        },
      });
    if (!asset) throw new NotFoundException("Resource not found");
    const updated = await this.db.project.updateMany({
      where: {
        id,
        workspaceId: p.workspaceId,
        status: { in: ["DRAFT", "UPLOADING", "READY_TO_PROCESS"] },
        workflowRuns: { none: {} },
      },
      data: {
        sourceVideoAssetId: asset.id,
        status: asset.status === "READY" ? "READY_TO_PROCESS" : "UPLOADING",
      },
    });
    if (!updated.count)
      throw new DomainError(
        "PROJECT_SOURCE_LOCKED",
        "Project source cannot change after processing starts",
        409,
      );
    return this.get(p, id);
  }
  async start(p: Principal, id: string, raw: unknown) {
    const member = await this.member(p);
    this.write(member.role);
    const project = await this.project(p, id),
      input = startProjectWorkflowSchema.parse(raw ?? {});
    if (!project.sourceVideoAssetId)
      throw new DomainError(
        "PROJECT_SOURCE_REQUIRED",
        "Attach a source video before processing",
        409,
      );
    const asset = await this.db.videoAsset.findFirst({
      where: { id: project.sourceVideoAssetId, workspaceId: p.workspaceId },include:{metadata:{orderBy:{createdAt:'desc'},take:1}},
    });
    if (
      !asset ||
      ["PENDING_UPLOAD", "UPLOADED", "DELETED", "REJECTED", "FAILED"].includes(
        asset.status,
      )
    )
      throw new DomainError(
        "PROJECT_SOURCE_NOT_PROCESSABLE",
        "Finalize a valid upload before starting",
        409,
      );
    if (this.config.BILLING_ENABLED && (!asset.metadata[0] || asset.metadata[0].durationMs <= 0n))
      throw new DomainError("PROJECT_SOURCE_NOT_PROCESSABLE", "Verified source duration is required before reserving AI credits", 409);
    const fingerprint = projectWorkflowFingerprint({
        projectId: id,
        sourceVideoAssetId: asset.id,
        targetOutputProfile: input.targetOutputProfile,
        presentationProfile: input.presentationProfile,
      }),
      run = await this.db.$transaction(async (tx) => {
        const usage=this.usage??new UsageService(this.db,this.config);await usage.lock(tx,p.workspaceId);
        const prior=await tx.projectWorkflowRun.findUnique({where:{configurationFingerprint:fingerprint}});if(prior)return prior;
        const active=await tx.projectWorkflowRun.count({where:{workspaceId:p.workspaceId,status:{in:['QUEUED','RUNNING','WAITING']}}}),policy=await usage.policy(tx,p.workspaceId);
        if(policy.maxConcurrentWorkflows!==null&&active>=policy.maxConcurrentWorkflows)throw new DomainError('QUOTA_EXCEEDED','Concurrent workflow limit reached',429,{metric:'MAX_CONCURRENT_WORKFLOWS',used:String(active),reserved:'0',requested:'1',limit:String(policy.maxConcurrentWorkflows),remaining:'0'});
        const runId=randomUUID(),durationSeconds=BigInt(Math.ceil(Number(asset.metadata[0]?.durationMs??0n)/1000)),reservations=[{metric:'WORKFLOW_RUNS' as const,quantity:1n,sourceType:'PROJECT_WORKFLOW_RUN',sourceId:runId,idempotencyKey:`workflow:${runId}:count`,expiresAt:new Date(Date.now()+this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS*1000)},...(durationSeconds>0n?[{metric:'VIDEO_SECONDS_PROCESSED' as const,quantity:durationSeconds,sourceType:'PROJECT_WORKFLOW_RUN',sourceId:runId,idempotencyKey:`workflow:${runId}:seconds`,expiresAt:new Date(Date.now()+this.config.USAGE_WORKFLOW_RESERVATION_TTL_SECONDS*1000)}]:[])];
        await usage.reserve(tx,p.workspaceId,reservations);
        await this.credits?.reserve(tx,p.workspaceId,'PROJECT_WORKFLOW_RUN',runId,sourceProcessingCreditUnits(asset.metadata[0]?.durationMs??0n),`workflow-credit:${runId}`);
        const value = await tx.projectWorkflowRun.create({data:{id:runId,workspaceId:p.workspaceId,projectId:id,sourceVideoAssetId:asset.id,workflowVersion:PROJECT_WORKFLOW_VERSION,targetOutputProfile:input.targetOutputProfile,presentationProfile:input.presentationProfile,configurationFingerprint:fingerprint,startedAt:new Date()}});
        await tx.project.update({
          where: { id },
          data: { status: "PROCESSING" },
        });
        return value;
      });
    void this.orchestrator.reconcile(run.id);
    return this.run(p, id, run.id);
  }
  async run(p: Principal, projectId: string, runId: string) {
    await this.project(p, projectId);
    const run = await this.db.projectWorkflowRun.findFirst({
      where: { id: runId, projectId, workspaceId: p.workspaceId },
      include: { clips: { orderBy: { finalRank: "asc" } } },
    });
    if (!run) throw new NotFoundException("Resource not found");
    return run;
  }
  private async relatedJobs(runId: string) {
    const run = await this.db.projectWorkflowRun.findUniqueOrThrow({
        where: { id: runId },
        include: { clips: true },
      }),
      ids = [
        run.transcriptId,
        run.candidateSetId,
        run.semanticRankingSetId,
        run.finalSelectionSetId,
        run.clipRenderSetId,
        ...run.clips.flatMap((clip) => [
          clip.captionSetId,
          clip.reframePlanSetId,
          clip.enhancedCompositionSetId,
        ]),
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
          { enhancedCompositionSetId: { in: ids } },
        ],
      },
      orderBy: { createdAt: "desc" },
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
          job.status,
        )
      )
        await this.jobs.cancel(p, job.id);
    const now = new Date();
    await this.db.$transaction([
      this.db.projectWorkflowClip.updateMany({
        where: {
          workflowRunId: runId,
          status: { in: ["WAITING", "PROCESSING"] },
        },
        data: { status: "CANCELLED" },
      }),
      this.db.projectWorkflowRun.update({
        where: { id: runId },
        data: { status: "CANCELLED", cancelledAt: now },
      }),
      this.db.project.update({
        where: { id: projectId },
        data: { status: "CANCELLED" },
      }),
    ]);
    await this.usage?.releaseSource('PROJECT_WORKFLOW_RUN',runId);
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
        409,
      );
    const failed = (await this.relatedJobs(runId)).find(
      (job) => job.status === "FAILED",
    );
    if (!failed)
      throw new DomainError(
        "WORKFLOW_RETRY_UNAVAILABLE",
        "No retryable failed processing job was found",
        409,
      );
    await this.jobs.retry(p, failed.id);
    await this.db.$transaction([
      this.db.projectWorkflowRun.update({
        where: { id: runId },
        data: {
          status: "RUNNING",
          failureStage: null,
          failureCode: null,
          failureMessage: null,
        },
      }),
      this.db.projectWorkflowClip.updateMany({
        where: { workflowRunId: runId, status: "FAILED" },
        data: { status: "PROCESSING", failureCode: null },
      }),
      this.db.project.update({
        where: { id: projectId },
        data: { status: "PROCESSING" },
      }),
    ]);
    void this.orchestrator.reconcile(runId);
    return this.run(p, projectId, runId);
  }
  async clips(p: Principal, projectId: string, runId: string) {
    await this.run(p, projectId, runId);
    const rows = await this.db.projectWorkflowClip.findMany({
      where: { workflowRunId: runId, workspaceId: p.workspaceId },
      orderBy: { finalRank: "asc" },
    });
    return Promise.all(
      rows.map(async (row) => {
        const [clip, selection, output] = await Promise.all([
          this.db.renderedClip.findUnique({
            where: { id: row.renderedClipId },
          }),
          this.db.renderedClip.findUnique({
            where: { id: row.renderedClipId },
            include: {
              finalClipSelection: { include: { semanticScore: true } },
            },
          }),
          row.enhancedCompositionSetId
            ? this.db.enhancedCompositionSet.findUnique({
                where: { id: row.enhancedCompositionSetId },
                include: { video: true },
              })
            : null,
        ]);
        return serialize({
          ...row,
          clip,
          selection: selection?.finalClipSelection ?? null,
          enhancedComposition: output,
        });
      }),
    );
  }
  async download(
    p: Principal,
    projectId: string,
    runId: string,
    workflowClipId: string,
  ) {
    await this.run(p, projectId, runId);
    const item = await this.db.projectWorkflowClip.findFirst({
      where: {
        id: workflowClipId,
        workflowRunId: runId,
        workspaceId: p.workspaceId,
        status: "READY",
      },
      select: { enhancedCompositionSetId: true },
    });
    if (!item?.enhancedCompositionSetId)
      throw new NotFoundException("Resource not found");
    const output = await this.db.enhancedRenderedVideo.findFirst({
      where: {
        enhancedCompositionSetId: item.enhancedCompositionSetId,
        workspaceId: p.workspaceId,
      },
      include: { artifact: true },
    });
    if (!output) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        output.artifact.storageKey,
        `clip-${workflowClipId}.mp4`,
        this.config.SIGNED_URL_TTL_SECONDS,
      ),
    };
  }
}
function serialize<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item,
    ),
  ) as T;
}
