import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  CANDIDATE_GENERATION_VERSION,
  candidateGenerationFingerprint,
  type CandidateGenerationConfig
} from "@clip/ai-engine";
import type { AppConfig } from "@clip/config";
import {
  JobStatus,
  StageStatus,
  type PrismaClient,
  type WorkspaceRole
} from "@clip/database";
import { canOperateJob, CANDIDATE_STAGES, DomainError } from "@clip/shared";
import type { Principal } from "./security.js";

@Injectable()
export class CandidateSetsService {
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
  private write(role: WorkspaceRole): void {
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
  }
  private generationConfig(): CandidateGenerationConfig {
    return {
      minDurationMs: this.config.MIN_CLIP_DURATION_SECONDS * 1000,
      targetDurationMs: this.config.TARGET_CLIP_DURATION_SECONDS * 1000,
      maxDurationMs: this.config.MAX_CLIP_DURATION_SECONDS * 1000,
      boundarySearchRadiusMs: this.config.BOUNDARY_SEARCH_RADIUS_SECONDS * 1000,
      maxRawWindows: this.config.MAX_RAW_WINDOWS,
      maxFinalCandidates: this.config.MAX_FINAL_CANDIDATES,
      overlapIouThreshold: this.config.OVERLAP_IOU_THRESHOLD,
      minCandidateWords: this.config.MIN_CANDIDATE_WORDS,
      inferredGapMs: this.config.INFERRED_SPEECH_GAP_MS,
      strongGapMs: this.config.STRONG_SPEECH_GAP_MS,
      diversityRadiusMs: this.config.CANDIDATE_DIVERSITY_RADIUS_SECONDS * 1000,
      maxCandidatesPerRegion: this.config.MAX_CANDIDATES_PER_REGION
    };
  }
  async create(principal: Principal, transcriptId: string) {
    const role = await this.membership(principal);
    this.write(role);
    const transcript = await this.db.transcript.findFirst({
      where: { id: transcriptId, workspaceId: principal.workspaceId },
      include: { _count: { select: { words: true, segments: true } } }
    });
    if (!transcript) throw new NotFoundException("Resource not found");
    if (
      transcript.status !== "READY" ||
      transcript.durationMs <= 0n ||
      transcript._count.words < 1 ||
      transcript._count.segments < 1
    )
      throw new DomainError(
        "TRANSCRIPT_NOT_ELIGIBLE",
        "Transcript must be READY with timed words and segments",
        409
      );
    const generationConfig = this.generationConfig(),
      fingerprint = candidateGenerationFingerprint(
        transcript.fingerprint,
        generationConfig
      ),
      algorithmFingerprint = createHash("sha256")
        .update(CANDIDATE_GENERATION_VERSION)
        .digest("hex");
    const id = await this.db.$transaction(async tx => {
      const set = await tx.candidateSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          workspaceId: principal.workspaceId,
          videoAssetId: transcript.videoAssetId,
          transcriptId,
          generationVersion: CANDIDATE_GENERATION_VERSION,
          configurationFingerprint: fingerprint,
          algorithmFingerprint
        }
      });
      const existing = await tx.processingJob.findUnique({
        where: { candidateSetId: set.id }
      });
      if (existing) return set.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          videoAssetId: transcript.videoAssetId,
          candidateSetId: set.id,
          type: "CLIP_CANDIDATE_GENERATION",
          status: JobStatus.QUEUED,
          input: {
            transcriptId,
            candidateSetId: set.id,
            generationVersion: CANDIDATE_GENERATION_VERSION,
            generationConfig
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: CANDIDATE_STAGES.map(({ key }) => ({
              key,
              status: StageStatus.PENDING
            }))
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: set.id,
          jobId: job.id,
          eventType: "candidate-set.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: principal.workspaceId,
            assetId: transcript.videoAssetId,
            transcriptId,
            candidateSetId: set.id,
            jobType: "CLIP_CANDIDATE_GENERATION"
          }
        }
      });
      return set.id;
    });
    return this.get(principal, id);
  }
  async list(principal: Principal, transcriptId: string) {
    await this.membership(principal);
    const exists = await this.db.transcript.count({
      where: { id: transcriptId, workspaceId: principal.workspaceId }
    });
    if (!exists) throw new NotFoundException("Resource not found");
    return this.db.candidateSet.findMany({
      where: { workspaceId: principal.workspaceId, transcriptId },
      orderBy: { createdAt: "desc" },
      include: { job: true }
    });
  }
  async get(principal: Principal, id: string) {
    await this.membership(principal);
    const row = await this.db.candidateSet.findFirst({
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
    await this.get(principal, id);
    const ready = await this.db.candidateSet.count({
      where: { id, workspaceId: principal.workspaceId, status: "READY" }
    });
    if (!ready)
      throw new DomainError(
        "CANDIDATE_SET_NOT_READY",
        "Candidate set is not ready",
        409
      );
    return this.db.clipCandidate.findMany({
      where: {
        candidateSetId: id,
        workspaceId: principal.workspaceId,
        rank: { gt: after }
      },
      orderBy: { rank: "asc" },
      take: Math.min(Math.max(1, limit), this.config.CANDIDATE_PAGE_MAX)
    });
  }
}
