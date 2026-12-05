import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  GLOBAL_RERANK_VERSION,
  SEMANTIC_PROMPT_VERSION,
  SEMANTIC_RANKING_VERSION,
  SEMANTIC_RUBRIC_VERSION,
  semanticRankingFingerprint,
  type SemanticRankingConfig
} from "@clip/ai-engine";
import {
  canOperateJob,
  DomainError,
  SEMANTIC_RANKING_STAGES
} from "@clip/shared";
import type { Principal } from "./security.js";
@Injectable()
export class SemanticRankingsService {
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
  private rankingConfig(): SemanticRankingConfig {
    return {
      batchSize: this.config.SEMANTIC_BATCH_SIZE,
      shortlistSize: this.config.SEMANTIC_SHORTLIST_SIZE,
      maxCandidateChars: this.config.SEMANTIC_MAX_CANDIDATE_CHARS,
      preContextSeconds: this.config.SEMANTIC_PRE_CONTEXT_SECONDS,
      postContextSeconds: this.config.SEMANTIC_POST_CONTEXT_SECONDS,
      providerMaxRetries: this.config.SEMANTIC_PROVIDER_MAX_RETRIES,
      structuredOutputMode: this.config.SEMANTIC_STRUCTURED_OUTPUT_MODE,
      maxOutputTokens: this.config.SEMANTIC_MAX_OUTPUT_TOKENS,
      ...(this.config.SEMANTIC_SEED === undefined
        ? {}
        : { seed: this.config.SEMANTIC_SEED }),
      ...(this.config.SEMANTIC_REASONING_EFFORT === undefined
        ? {}
        : { reasoningEffort: this.config.SEMANTIC_REASONING_EFFORT })
    };
  }
  async create(principal: Principal, candidateSetId: string) {
    const role = await this.membership(principal);
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
    const candidateSet = await this.db.candidateSet.findFirst({
      where: { id: candidateSetId, workspaceId: principal.workspaceId },
      include: { _count: { select: { candidates: true } } }
    });
    if (!candidateSet) throw new NotFoundException("Resource not found");
    if (candidateSet.status !== "READY")
      throw new DomainError(
        "CANDIDATE_SET_NOT_ELIGIBLE",
        "Candidate set must be READY",
        409
      );
    if (candidateSet._count.candidates < 1)
      throw new DomainError(
        "NO_CANDIDATES_FOUND",
        "No clip candidates met the current duration and transcript requirements. Try a longer video with more continuous speech.",
        422
      );
    const rankingConfig = this.rankingConfig(),
      fingerprint = semanticRankingFingerprint(
        candidateSet.configurationFingerprint,
        this.config.SEMANTIC_PROVIDER,
        this.config.SEMANTIC_MODEL,
        rankingConfig
      );
    const id = await this.db.$transaction(async tx => {
      const set = await tx.semanticRankingSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          workspaceId: principal.workspaceId,
          videoAssetId: candidateSet.videoAssetId,
          transcriptId: candidateSet.transcriptId,
          candidateSetId,
          provider: this.config.SEMANTIC_PROVIDER,
          model: this.config.SEMANTIC_MODEL,
          rankingVersion: SEMANTIC_RANKING_VERSION,
          promptVersion: SEMANTIC_PROMPT_VERSION,
          rubricVersion: SEMANTIC_RUBRIC_VERSION,
          configurationFingerprint: fingerprint,
          candidateCount: candidateSet._count.candidates
        }
      });
      const existing = await tx.processingJob.findUnique({
        where: { semanticRankingSetId: set.id }
      });
      if (existing) return set.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          videoAssetId: candidateSet.videoAssetId,
          semanticRankingSetId: set.id,
          type: "SEMANTIC_RANKING",
          status: "QUEUED",
          input: {
            transcriptId: candidateSet.transcriptId,
            candidateSetId,
            rankingSetId: set.id,
            rankingConfig,
            globalRerankVersion: GLOBAL_RERANK_VERSION
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: SEMANTIC_RANKING_STAGES.map(({ key }) => ({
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
          eventType: "semantic-ranking.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: principal.workspaceId,
            assetId: candidateSet.videoAssetId,
            transcriptId: candidateSet.transcriptId,
            candidateSetId,
            rankingSetId: set.id,
            jobType: "SEMANTIC_RANKING"
          }
        }
      });
      return set.id;
    });
    return this.get(principal, id);
  }
  async list(principal: Principal, candidateSetId: string) {
    await this.membership(principal);
    if (
      !(await this.db.candidateSet.count({
        where: { id: candidateSetId, workspaceId: principal.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
    return this.db.semanticRankingSet.findMany({
      where: { candidateSetId, workspaceId: principal.workspaceId },
      orderBy: { createdAt: "desc" },
      include: { job: true }
    });
  }
  async get(principal: Principal, id: string) {
    await this.membership(principal);
    const row = await this.db.semanticRankingSet.findFirst({
      where: { id, workspaceId: principal.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row;
  }
  async candidates(
    principal: Principal,
    id: string,
    after: number,
    limit: number
  ) {
    const set = await this.get(principal, id);
    if (set.status !== "READY")
      throw new DomainError(
        "SEMANTIC_RANKING_NOT_READY",
        "Semantic ranking is not ready",
        409
      );
    return this.db.semanticCandidateScore.findMany({
      where: {
        rankingSetId: id,
        workspaceId: principal.workspaceId,
        semanticRank: { gt: after }
      },
      orderBy: { semanticRank: "asc" },
      take: Math.min(Math.max(1, limit), this.config.SEMANTIC_PAGE_MAX),
      include: { clipCandidate: true }
    });
  }
}
