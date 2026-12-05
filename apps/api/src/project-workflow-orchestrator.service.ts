import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit
} from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient } from "@clip/database";
import { DomainError } from "@clip/shared";
import type { Principal } from "./security.js";
import { TranscriptionsService } from "./transcriptions.service.js";
import { CandidateSetsService } from "./candidate-sets.service.js";
import { SemanticRankingsService } from "./semantic-rankings.service.js";
import { FinalSelectionsService } from "./final-selections.service.js";
import { ClipRendersService } from "./clip-renders.service.js";
import { CaptionsService } from "./captions.service.js";
import { ReframesService } from "./reframes.service.js";
import { EnhancedCompositionsService } from "./enhanced-compositions.service.js";
import { UsageService } from "./usage.service.js";

export const WORKFLOW_STAGES = {
  MEDIA_INGESTION: 5,
  TRANSCRIPTION: 15,
  CANDIDATE_GENERATION: 30,
  SEMANTIC_RANKING: 45,
  FINAL_CLIP_SELECTION: 55,
  FINAL_CLIP_RENDERING: 65,
  CLIP_ENRICHMENT: 80,
  ENHANCED_COMPOSITION: 90,
  COMPLETED: 100
} as const;
@Injectable()
export class ProjectWorkflowOrchestrator
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private reconciling = false;
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(TranscriptionsService)
    private readonly transcriptions: TranscriptionsService,
    @Inject(CandidateSetsService)
    private readonly candidates: CandidateSetsService,
    @Inject(SemanticRankingsService)
    private readonly rankings: SemanticRankingsService,
    @Inject(FinalSelectionsService)
    private readonly selections: FinalSelectionsService,
    @Inject(ClipRendersService) private readonly renders: ClipRendersService,
    @Inject(CaptionsService) private readonly captions: CaptionsService,
    @Inject(ReframesService) private readonly reframes: ReframesService,
    @Inject(EnhancedCompositionsService)
    private readonly enhanced: EnhancedCompositionsService,
    @Inject(UsageService) private readonly usage?: UsageService
  ) {}
  onModuleInit() {
    this.timer = setInterval(
      () => void this.reconcileActive(),
      this.config.WORKFLOW_RECONCILIATION_INTERVAL_MS
    );
    void this.reconcileActive();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async reconcileActive() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      await this.usage?.reconcile();
      const runs = await this.db.projectWorkflowRun.findMany({
        where: { status: { in: ["QUEUED", "RUNNING", "WAITING"] } },
        orderBy: { updatedAt: "asc" },
        take: 25
      });
      for (const run of runs) await this.reconcile(run.id);
    } finally {
      this.reconciling = false;
    }
  }
  private async principal(runId: string): Promise<Principal> {
    const run = await this.db.projectWorkflowRun.findUniqueOrThrow({
      where: { id: runId },
      include: { project: { include: { createdBy: true } } }
    });
    return {
      workspaceId: run.workspaceId,
      externalUserId: run.project.createdBy.externalId
    };
  }
  private async state(
    id: string | undefined | null,
    kind:
      | "transcript"
      | "candidateSet"
      | "semanticRankingSet"
      | "finalClipSelectionSet"
      | "clipRenderSet"
  ) {
    if (!id) return null;
    switch (kind) {
      case "transcript":
        return this.db.transcript.findUnique({
          where: { id },
          include: { job: true }
        });
      case "candidateSet":
        return this.db.candidateSet.findUnique({
          where: { id },
          include: { job: true }
        });
      case "semanticRankingSet":
        return this.db.semanticRankingSet.findUnique({
          where: { id },
          include: { job: true }
        });
      case "finalClipSelectionSet":
        return this.db.finalClipSelectionSet.findUnique({
          where: { id },
          include: { job: true }
        });
      case "clipRenderSet":
        return this.db.clipRenderSet.findUnique({
          where: { id },
          include: { job: true }
        });
    }
  }
  private async wait(runId: string, stage: keyof typeof WORKFLOW_STAGES) {
    await this.db.projectWorkflowRun.update({
      where: { id: runId },
      data: {
        status: "WAITING",
        currentStage: stage,
        progress: WORKFLOW_STAGES[stage]
      }
    });
  }
  private async fail(
    runId: string,
    stage: string,
    code: string,
    message?: string | null
  ) {
    const run = await this.db.projectWorkflowRun.update({
      where: { id: runId },
      data: {
        status: "FAILED",
        failureStage: stage,
        failureCode: code,
        failureMessage: (message ?? code).slice(0, 1000)
      }
    });
    await this.db.project.updateMany({
      where: { id: run.projectId, status: "PROCESSING" },
      data: { status: "NEEDS_ATTENTION" }
    });
    await this.usage?.releaseSource("PROJECT_WORKFLOW_RUN", runId);
  }
  private failed(
    value: {
      status: string;
      failureCode: string | null;
      failureMessage: string | null;
      job: {
        status: string;
        lastErrorCode: string | null;
        lastErrorMessage: string | null;
      } | null;
    } | null
  ) {
    return (
      value &&
      (value.status === "FAILED" ||
        value.status === "CANCELLED" ||
        value.job?.status === "FAILED" ||
        value.job?.status === "CANCELLED")
    );
  }
  async reconcile(runId: string) {
    for (let pass = 0; pass < 12; pass++) {
      const run = await this.db.projectWorkflowRun.findUnique({
        where: { id: runId }
      });
      if (!run || !["QUEUED", "RUNNING", "WAITING"].includes(run.status))
        return;
      const principal = await this.principal(runId);
      try {
        const asset = await this.db.videoAsset.findFirst({
          where: { id: run.sourceVideoAssetId, workspaceId: run.workspaceId }
        });
        if (!asset) {
          await this.fail(runId, "MEDIA_INGESTION", "WORKFLOW_SOURCE_MISSING");
          return;
        }
        if (["REJECTED", "FAILED", "DELETED"].includes(asset.status)) {
          await this.fail(
            runId,
            "MEDIA_INGESTION",
            asset.failureCode ?? "MEDIA_INGESTION_FAILED",
            asset.failureMessage
          );
          return;
        }
        if (asset.status !== "READY") {
          await this.wait(runId, "MEDIA_INGESTION");
          return;
        }
        await this.usage?.ensureWorkflowDuration(runId);
        await this.usage?.settleWorkflow(runId);
        if (!run.transcriptId) {
          const value = await this.transcriptions.create(principal, asset.id);
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              transcriptId: value.id,
              status: "RUNNING",
              currentStage: "TRANSCRIPTION",
              progress: WORKFLOW_STAGES.TRANSCRIPTION,
              startedAt: run.startedAt ?? new Date()
            }
          });
          continue;
        }
        const transcript = await this.state(run.transcriptId, "transcript");
        if (this.failed(transcript)) {
          await this.fail(
            runId,
            "TRANSCRIPTION",
            transcript?.failureCode ??
              transcript?.job?.lastErrorCode ??
              "TRANSCRIPTION_FAILED",
            transcript?.failureMessage ?? transcript?.job?.lastErrorMessage
          );
          return;
        }
        if (transcript?.status !== "READY") {
          await this.wait(runId, "TRANSCRIPTION");
          return;
        }
        if (!run.candidateSetId) {
          const value = await this.candidates.create(
            principal,
            run.transcriptId
          );
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              candidateSetId: value.id,
              status: "RUNNING",
              currentStage: "CANDIDATE_GENERATION",
              progress: WORKFLOW_STAGES.CANDIDATE_GENERATION
            }
          });
          continue;
        }
        const candidate = await this.state(run.candidateSetId, "candidateSet");
        if (this.failed(candidate)) {
          await this.fail(
            runId,
            "CANDIDATE_GENERATION",
            candidate?.failureCode ??
              candidate?.job?.lastErrorCode ??
              "CANDIDATE_GENERATION_FAILED",
            candidate?.failureMessage ?? candidate?.job?.lastErrorMessage
          );
          return;
        }
        if (candidate?.status !== "READY") {
          await this.wait(runId, "CANDIDATE_GENERATION");
          return;
        }
        if (!run.semanticRankingSetId) {
          const value = await this.rankings.create(
            principal,
            run.candidateSetId
          );
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              semanticRankingSetId: value.id,
              status: "RUNNING",
              currentStage: "SEMANTIC_RANKING",
              progress: WORKFLOW_STAGES.SEMANTIC_RANKING
            }
          });
          continue;
        }
        const ranking = await this.state(
          run.semanticRankingSetId,
          "semanticRankingSet"
        );
        if (this.failed(ranking)) {
          await this.fail(
            runId,
            "SEMANTIC_RANKING",
            ranking?.failureCode ??
              ranking?.job?.lastErrorCode ??
              "SEMANTIC_RANKING_FAILED",
            ranking?.failureMessage ?? ranking?.job?.lastErrorMessage
          );
          return;
        }
        if (ranking?.status !== "READY") {
          await this.wait(runId, "SEMANTIC_RANKING");
          return;
        }
        if (!run.finalSelectionSetId) {
          const value = await this.selections.create(
            principal,
            run.semanticRankingSetId
          );
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              finalSelectionSetId: value.id,
              status: "RUNNING",
              currentStage: "FINAL_CLIP_SELECTION",
              progress: WORKFLOW_STAGES.FINAL_CLIP_SELECTION
            }
          });
          continue;
        }
        const selection = await this.state(
          run.finalSelectionSetId,
          "finalClipSelectionSet"
        );
        if (this.failed(selection)) {
          await this.fail(
            runId,
            "FINAL_CLIP_SELECTION",
            selection?.failureCode ??
              selection?.job?.lastErrorCode ??
              "FINAL_CLIP_SELECTION_FAILED",
            selection?.failureMessage ?? selection?.job?.lastErrorMessage
          );
          return;
        }
        if (selection?.status !== "READY") {
          await this.wait(runId, "FINAL_CLIP_SELECTION");
          return;
        }
        if (!run.clipRenderSetId) {
          const value = await this.renders.create(
            principal,
            run.finalSelectionSetId
          );
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              clipRenderSetId: value.id,
              status: "RUNNING",
              currentStage: "FINAL_CLIP_RENDERING",
              progress: WORKFLOW_STAGES.FINAL_CLIP_RENDERING
            }
          });
          continue;
        }
        const render = await this.state(run.clipRenderSetId, "clipRenderSet");
        if (this.failed(render)) {
          await this.fail(
            runId,
            "FINAL_CLIP_RENDERING",
            render?.failureCode ??
              render?.job?.lastErrorCode ??
              "FINAL_CLIP_RENDERING_FAILED",
            render?.failureMessage ?? render?.job?.lastErrorMessage
          );
          return;
        }
        if (render?.status !== "READY") {
          await this.wait(runId, "FINAL_CLIP_RENDERING");
          return;
        }
        const clips = await this.db.renderedClip.findMany({
          where: {
            clipRenderSetId: run.clipRenderSetId,
            workspaceId: run.workspaceId
          },
          orderBy: { finalRank: "asc" }
        });
        for (const clip of clips)
          await this.db.projectWorkflowClip.upsert({
            where: {
              workflowRunId_renderedClipId: {
                workflowRunId: runId,
                renderedClipId: clip.id
              }
            },
            update: {},
            create: {
              workspaceId: run.workspaceId,
              workflowRunId: runId,
              renderedClipId: clip.id,
              finalRank: clip.finalRank
            }
          });
        const tracked = await this.db.projectWorkflowClip.findMany({
          where: { workflowRunId: runId },
          orderBy: { finalRank: "asc" }
        });
        if (!tracked.length) {
          await this.fail(runId, "CLIP_ENRICHMENT", "NO_RENDERED_CLIPS");
          return;
        }
        for (const item of tracked) {
          if (item.status === "READY") continue;
          let captionId = item.captionSetId,
            reframeId = item.reframePlanSetId;
          if (!captionId || !reframeId) {
            const [caption, reframe] = await Promise.all([
              captionId
                ? Promise.resolve(null)
                : this.captions.create(
                    principal,
                    run.clipRenderSetId,
                    item.renderedClipId
                  ),
              reframeId
                ? Promise.resolve(null)
                : this.reframes.create(principal, item.renderedClipId)
            ]);
            if (caption) captionId = caption.id;
            if (reframe) reframeId = reframe.id;
            await this.db.projectWorkflowClip.update({
              where: { id: item.id },
              data: {
                captionSetId: captionId,
                reframePlanSetId: reframeId,
                status: "PROCESSING"
              }
            });
          }
          const [caption, reframe] = await Promise.all([
            this.db.captionSet.findUnique({
              where: { id: captionId! },
              include: { job: true }
            }),
            this.db.reframePlanSet.findUnique({
              where: { id: reframeId! },
              include: { job: true }
            })
          ]);
          if (this.failed(caption) || this.failed(reframe)) {
            await this.db.projectWorkflowClip.update({
              where: { id: item.id },
              data: {
                status: "FAILED",
                failureCode:
                  caption?.failureCode ??
                  reframe?.failureCode ??
                  "CLIP_ENRICHMENT_FAILED"
              }
            });
            await this.fail(
              runId,
              "CLIP_ENRICHMENT",
              caption?.failureCode ??
                reframe?.failureCode ??
                "CLIP_ENRICHMENT_FAILED"
            );
            return;
          }
          if (caption?.status !== "READY" || reframe?.status !== "READY")
            continue;
          let enhancedId = item.enhancedCompositionSetId;
          if (!enhancedId) {
            const value = await this.enhanced.create(
              principal,
              item.renderedClipId,
              {
                captionSetId: captionId,
                reframePlanSetId: reframeId,
                presentationProfile: run.presentationProfile
              }
            );
            enhancedId = value.id;
            await this.db.projectWorkflowClip.update({
              where: { id: item.id },
              data: { enhancedCompositionSetId: enhancedId }
            });
          }
          const output = await this.db.enhancedCompositionSet.findUnique({
            where: { id: enhancedId },
            include: { job: true, video: true }
          });
          if (this.failed(output)) {
            await this.db.projectWorkflowClip.update({
              where: { id: item.id },
              data: {
                status: "FAILED",
                failureCode:
                  output?.failureCode ?? "ENHANCED_COMPOSITION_FAILED"
              }
            });
            await this.fail(
              runId,
              "ENHANCED_COMPOSITION",
              output?.failureCode ?? "ENHANCED_COMPOSITION_FAILED",
              output?.failureMessage
            );
            return;
          }
          if (output?.status === "READY" && output.video) {
            await this.usage?.meterOutput(
              run.workspaceId,
              item.id,
              output.id,
              output.video.durationMs
            );
            await this.db.projectWorkflowClip.update({
              where: { id: item.id },
              data: { status: "READY", failureCode: null }
            });
          }
        }
        const counts = await this.db.projectWorkflowClip.groupBy({
            by: ["status"],
            where: { workflowRunId: runId },
            _count: true
          }),
          ready = counts.find(value => value.status === "READY")?._count ?? 0;
        if (ready === tracked.length) {
          const now = new Date();
          await this.db.projectWorkflowRun.update({
            where: { id: runId },
            data: {
              status: "COMPLETED",
              currentStage: "COMPLETED",
              progress: 100,
              completedAt: now,
              failureStage: null,
              failureCode: null,
              failureMessage: null
            }
          });
          await this.db.project.update({
            where: { id: run.projectId },
            data: { status: "COMPLETED" }
          });
          return;
        }
        await this.wait(
          runId,
          tracked.some(item => item.enhancedCompositionSetId)
            ? "ENHANCED_COMPOSITION"
            : "CLIP_ENRICHMENT"
        );
        return;
      } catch (error) {
        const code =
          error instanceof DomainError
            ? error.code
            : "WORKFLOW_ORCHESTRATION_FAILED";
        await this.fail(
          runId,
          (
            await this.db.projectWorkflowRun.findUniqueOrThrow({
              where: { id: runId }
            })
          ).currentStage,
          code,
          error instanceof Error ? error.message : null
        );
        return;
      }
    }
  }
}
