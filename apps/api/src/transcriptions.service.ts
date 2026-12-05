import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import {
  JobStatus,
  StageStatus,
  type PrismaClient,
  type WorkspaceRole
} from "@clip/database";
import { NORMALIZATION_VERSION, transcriptFingerprint } from "@clip/ai-engine";
import { canOperateJob, DomainError, TRANSCRIPTION_STAGES } from "@clip/shared";
import type { Principal } from "./security.js";

@Injectable()
export class TranscriptionsService {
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
  private async asset(principal: Principal, assetId: string) {
    await this.membership(principal);
    const asset = await this.db.videoAsset.findFirst({
      where: { id: assetId, workspaceId: principal.workspaceId },
      include: {
        metadata: { where: { inspectionVersion: "ffprobe-v1" }, take: 1 }
      }
    });
    if (!asset) throw new NotFoundException("Resource not found");
    return asset;
  }
  async create(principal: Principal, assetId: string) {
    const role = await this.membership(principal);
    this.write(role);
    const asset = await this.asset(principal, assetId);
    if (asset.status !== "READY" || !asset.sha256 || !asset.metadata[0])
      throw new DomainError(
        "MEDIA_NOT_READY",
        "Asset must be READY with inspected metadata",
        409
      );
    if (asset.metadata[0].audioStreamCount < 1)
      throw new DomainError(
        "USER_MEDIA_UNSUPPORTED",
        "Asset has no usable audio stream",
        422
      );
    const sourceSha256 = asset.sha256;
    const durationMs = asset.metadata[0].durationMs;
    const fingerprint = transcriptFingerprint({
      workspaceId: principal.workspaceId,
      assetId,
      sourceSha256,
      provider: this.config.TRANSCRIPTION_PROVIDER,
      model: this.config.TRANSCRIPTION_MODEL,
      normalizationVersion: NORMALIZATION_VERSION,
      audioProfile: "flac-mono-16k-v1"
    });
    const id = await this.db.$transaction(async tx => {
      // Prisma's empty-update upsert may use read/create rather than native ON CONFLICT.
      // Serialize this fingerprint across API instances, including job/outbox creation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${fingerprint}, 31))`;
      const transcript = await tx.transcript.upsert({
        where: { fingerprint },
        update: {},
        create: {
          workspaceId: principal.workspaceId,
          videoAssetId: assetId,
          fingerprint,
          sourceSha256,
          provider: this.config.TRANSCRIPTION_PROVIDER,
          model: this.config.TRANSCRIPTION_MODEL,
          normalizationVersion: NORMALIZATION_VERSION,
          durationMs
        }
      });
      const existing = await tx.processingJob.findUnique({
        where: { transcriptId: transcript.id }
      });
      if (existing) return transcript.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: principal.workspaceId,
          videoAssetId: assetId,
          transcriptId: transcript.id,
          type: "TRANSCRIPTION",
          status: JobStatus.QUEUED,
          input: { assetId, transcriptId: transcript.id },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: TRANSCRIPTION_STAGES.map(({ key }) => ({
              key,
              status: StageStatus.PENDING
            }))
          }
        }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: transcript.id,
          jobId: job.id,
          eventType: "transcription.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: principal.workspaceId,
            assetId,
            transcriptId: transcript.id,
            jobType: "TRANSCRIPTION"
          }
        }
      });
      return transcript.id;
    });
    return this.get(principal, id);
  }
  async list(principal: Principal, assetId: string) {
    await this.asset(principal, assetId);
    return (
      await this.db.transcript.findMany({
        where: { workspaceId: principal.workspaceId, videoAssetId: assetId },
        orderBy: { createdAt: "desc" },
        include: { job: true }
      })
    ).map(serialize);
  }
  async get(principal: Principal, transcriptId: string) {
    await this.membership(principal);
    const row = await this.db.transcript.findFirst({
      where: { id: transcriptId, workspaceId: principal.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } }
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return serialize(row);
  }
  private async requireReady(
    principal: Principal,
    transcriptId: string
  ): Promise<void> {
    await this.get(principal, transcriptId);
    const ready = await this.db.transcript.count({
      where: {
        id: transcriptId,
        workspaceId: principal.workspaceId,
        status: "READY"
      }
    });
    if (!ready)
      throw new DomainError(
        "TRANSCRIPT_NOT_READY",
        "Transcript is not ready",
        409
      );
  }
  async segments(
    principal: Principal,
    transcriptId: string,
    after: number,
    limit: number
  ) {
    await this.requireReady(principal, transcriptId);
    return this.db.transcriptSegment.findMany({
      where: { transcriptId, index: { gt: after } },
      orderBy: { index: "asc" },
      take: Math.min(limit, this.config.TRANSCRIPT_PAGE_MAX)
    });
  }
  async words(
    principal: Principal,
    transcriptId: string,
    after: number,
    limit: number
  ) {
    await this.requireReady(principal, transcriptId);
    return this.db.transcriptWord.findMany({
      where: { transcriptId, index: { gt: after } },
      orderBy: { index: "asc" },
      take: Math.min(limit, this.config.TRANSCRIPT_PAGE_MAX)
    });
  }
}
function serialize<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item
    )
  ) as T;
}
