import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  BOUNDARY_OPTIONS_VERSION,
  FINAL_SELECTION_PROMPT_VERSION,
  FINAL_SELECTION_VERSION,
  finalSelectionFingerprint,
  type FinalSelectionConfig
} from "@clip/ai-engine";
import {
  canOperateJob,
  DomainError,
  FINAL_SELECTION_STAGES
} from "@clip/shared";
import type { Principal } from "./security.js";

@Injectable()
export class FinalSelectionsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig
  ) {}
  private async membership(principal: Principal): Promise<WorkspaceRole> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: principal.workspaceId,
        user: { externalId: principal.externalUserId }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row.role;
  }
  private selectionConfig(): FinalSelectionConfig {
    return {
      preMaxMs: this.config.REFINEMENT_PRE_MAX_SECONDS * 1000,
      postMaxMs: this.config.REFINEMENT_POST_MAX_SECONDS * 1000,
      maxStartOptions: this.config.REFINEMENT_MAX_START_OPTIONS,
      maxEndOptions: this.config.REFINEMENT_MAX_END_OPTIONS,
      maxRangeOptions: this.config.REFINEMENT_MAX_RANGE_OPTIONS,
      minDurationMs: this.config.FINAL_MIN_CLIP_SECONDS * 1000,
      maxDurationMs: this.config.FINAL_MAX_CLIP_SECONDS * 1000,
      topCandidateCount: this.config.TOP_SEMANTIC_CANDIDATES,
      maxClips: this.config.FINAL_MAX_CLIPS,
      overlapIouThreshold: this.config.FINAL_OVERLAP_IOU_THRESHOLD,
      batchSize: this.config.REFINEMENT_BATCH_SIZE,
      maxContextChars: this.config.REFINEMENT_MAX_CONTEXT_CHARS,
      strongGapMs: this.config.STRONG_SPEECH_GAP_MS
    };
  }
  async create(principal: Principal, rankingSetId: string) {
    const role = await this.membership(principal);
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
    const ranking = await this.db.semanticRankingSet.findFirst({
      where: { id: rankingSetId, workspaceId: principal.workspaceId },
      include: { _count: { select: { scores: true } } }
    });
    if (!ranking) throw new NotFoundException("Resource not found");
    if (ranking.status !== "READY" || ranking._count.scores < 1)
      throw new DomainError(
        "SEMANTIC_RANKING_NOT_ELIGIBLE",
        "Semantic ranking must be READY and non-empty",
        409
      );
    const selectionConfig = this.selectionConfig(),
      inference = {
        structuredOutputMode: this.config.SEMANTIC_STRUCTURED_OUTPUT_MODE,
        maxOutputTokens: this.config.SEMANTIC_MAX_OUTPUT_TOKENS,
        seed: this.config.SEMANTIC_SEED ?? null,
        reasoningEffort: this.config.SEMANTIC_REASONING_EFFORT ?? null
      },
      fingerprint = finalSelectionFingerprint(
        rankingSetId,
        this.config.SEMANTIC_PROVIDER,
        this.config.SEMANTIC_MODEL,
        selectionConfig,
        inference
      );
    const id = await this.db.$transaction(async tx => {
      const set = await tx.finalClipSelectionSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          workspaceId: principal.workspaceId,
          videoAssetId: ranking.videoAssetId,
          transcriptId: ranking.transcriptId,
          candidateSetId: ranking.candidateSetId,
          semanticRankingSetId: rankingSetId,
          provider: this.config.SEMANTIC_PROVIDER,
          model: this.config.SEMANTIC_MODEL,
          selectionVersion: FINAL_SELECTION_VERSION,
          promptVersion: FINAL_SELECTION_PROMPT_VERSION,
          boundaryOptionsVersion: BOUNDARY_OPTIONS_VERSION,
          configurationFingerprint: fingerprint,
          requestedCandidateCount: Math.min(
            ranking._count.scores,
            selectionConfig.topCandidateCount
          )
        }
      });
      const existing = await tx.processingJob.findUnique({
        where: { finalSelectionSetId: set.id }
      });
      if (existing) return set.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          videoAssetId: ranking.videoAssetId,
          finalSelectionSetId: set.id,
          type: "FINAL_CLIP_SELECTION",
          status: "QUEUED",
          input: {
            transcriptId: ranking.transcriptId,
            candidateSetId: ranking.candidateSetId,
            rankingSetId,
            selectionSetId: set.id,
            selectionConfig
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: FINAL_SELECTION_STAGES.map(({ key }) => ({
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
          eventType: "final-clip-selection.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: principal.workspaceId,
            assetId: ranking.videoAssetId,
            transcriptId: ranking.transcriptId,
            candidateSetId: ranking.candidateSetId,
            rankingSetId,
            selectionSetId: set.id,
            jobType: "FINAL_CLIP_SELECTION"
          }
        }
      });
      return set.id;
    });
    return this.get(principal, id);
  }
  async list(principal: Principal, rankingSetId: string) {
    await this.membership(principal);
    if (
      !(await this.db.semanticRankingSet.count({
        where: { id: rankingSetId, workspaceId: principal.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
    return this.db.finalClipSelectionSet.findMany({
      where: {
        semanticRankingSetId: rankingSetId,
        workspaceId: principal.workspaceId
      },
      orderBy: { createdAt: "desc" },
      include: { job: true }
    });
  }
  async get(principal: Principal, id: string) {
    await this.membership(principal);
    const row = await this.db.finalClipSelectionSet.findFirst({
      where: { id, workspaceId: principal.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row;
  }
  async clips(principal: Principal, id: string) {
    const set = await this.get(principal, id);
    if (set.status !== "READY")
      throw new DomainError(
        "FINAL_SELECTION_NOT_READY",
        "Final clip selection is not ready",
        409
      );
    return this.db.finalClipSelection.findMany({
      where: { selectionSetId: id, workspaceId: principal.workspaceId },
      orderBy: { finalRank: "asc" },
      take: this.config.FINAL_SELECTION_PAGE_MAX,
      include: { semanticScore: true, clipCandidate: true }
    });
  }
}
