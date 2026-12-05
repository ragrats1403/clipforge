import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient, WorkspaceRole } from "@clip/database";
import {
  CAPTION_GENERATION_VERSION,
  CAPTION_GROUPING_VERSION,
  CAPTION_SERIALIZATION_VERSION,
  CAPTION_TIMING_POLICY_VERSION,
  captionFingerprint,
  type CaptionGroupingConfig
} from "@clip/caption-engine";
import {
  canOperateJob,
  CAPTION_STAGES,
  captionStorageKey,
  DomainError
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import type { Principal } from "./security.js";
@Injectable()
export class CaptionsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider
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
  private grouping(): CaptionGroupingConfig {
    return {
      maxCueDurationMs: this.config.CAPTION_MAX_CUE_DURATION_MS,
      maxCueCharacters: this.config.CAPTION_MAX_CUE_CHARACTERS,
      pauseBoundaryMs: this.config.CAPTION_PAUSE_BOUNDARY_MS,
      timelineToleranceMs: this.config.CAPTION_TIMELINE_TOLERANCE_MS
    };
  }
  async create(p: Principal, renderSetId: string, clipId: string) {
    const role = await this.role(p);
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
    const clip = await this.db.renderedClip.findFirst({
      where: {
        id: clipId,
        clipRenderSetId: renderSetId,
        workspaceId: p.workspaceId
      },
      include: {
        clipRenderSet: true,
        finalClipSelection: {
          include: {
            selectionSet: {
              include: {
                transcript: { include: { _count: { select: { words: true } } } }
              }
            }
          }
        }
      }
    });
    if (!clip) throw new NotFoundException("Resource not found");
    if (clip.clipRenderSet.status !== "READY")
      throw new DomainError(
        "CAPTION_SOURCE_NOT_READY",
        "Rendered clip must belong to a READY render set",
        409
      );
    const transcript = clip.finalClipSelection.selectionSet.transcript;
    if (
      transcript.status !== "READY" ||
      transcript.timestampSource !== "PROVIDER_WORD_TIMESTAMPS"
    )
      throw new DomainError(
        "TRANSCRIPTION_NOT_AVAILABLE",
        "A READY word-timed transcript is required",
        409
      );
    const grouping = this.grouping(),
      fingerprint = captionFingerprint({
        renderedClipId: clip.id,
        renderedClipSha256: clip.sha256,
        transcriptId: transcript.id,
        transcriptFingerprint: transcript.fingerprint,
        transcriptNormalizationVersion: transcript.normalizationVersion,
        selectionStartMs: clip.requestedStartMs,
        selectionEndMs: clip.requestedEndMs,
        language: transcript.language,
        config: grouping
      }),
      id = randomUUID();
    const setId = await this.db.$transaction(async tx => {
      const set = await tx.captionSet.upsert({
        where: { configurationFingerprint: fingerprint },
        update: {},
        create: {
          id,
          workspaceId: p.workspaceId,
          renderedClipId: clip.id,
          transcriptId: transcript.id,
          configurationFingerprint: fingerprint,
          generationVersion: CAPTION_GENERATION_VERSION,
          groupingVersion: CAPTION_GROUPING_VERSION,
          serializationVersion: CAPTION_SERIALIZATION_VERSION,
          timingPolicyVersion: CAPTION_TIMING_POLICY_VERSION,
          outputFormat: "WEBVTT",
          language: transcript.language,
          storageKey: captionStorageKey(p.workspaceId, id),
          timelineDurationMs: clip.actualDurationMs
        }
      });
      const prior = await tx.processingJob.findUnique({
        where: { captionSetId: set.id }
      });
      if (prior) return set.id;
      const job = await tx.processingJob.create({
        data: {
          workspaceId: p.workspaceId,
          videoAssetId: clip.clipRenderSet.videoAssetId,
          captionSetId: set.id,
          type: "CAPTION_GENERATION",
          status: "QUEUED",
          input: {
            renderSetId,
            renderedClipId: clip.id,
            transcriptId: transcript.id,
            captionSetId: set.id,
            grouping: { ...grouping }
          },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: CAPTION_STAGES.map(({ key }) => ({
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
          eventType: "caption-generation.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: p.workspaceId,
            assetId: clip.clipRenderSet.videoAssetId,
            renderSetId,
            renderedClipId: clip.id,
            transcriptId: transcript.id,
            captionSetId: set.id,
            jobType: "CAPTION_GENERATION"
          }
        }
      });
      return set.id;
    });
    return this.get(p, setId);
  }
  async list(p: Principal, renderSetId: string, clipId: string) {
    await this.role(p);
    if (
      !(await this.db.renderedClip.count({
        where: {
          id: clipId,
          clipRenderSetId: renderSetId,
          workspaceId: p.workspaceId
        }
      }))
    )
      throw new NotFoundException("Resource not found");
    return this.db.captionSet.findMany({
      where: { renderedClipId: clipId, workspaceId: p.workspaceId },
      include: { job: true },
      orderBy: { createdAt: "desc" }
    });
  }
  async get(p: Principal, id: string) {
    await this.role(p);
    const row = await this.db.captionSet.findFirst({
      where: { id, workspaceId: p.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } },
        artifact: true
      }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return {
      ...row,
      sizeBytes: row.sizeBytes?.toString() ?? null,
      artifact: row.artifact
        ? { ...row.artifact, sizeBytes: row.artifact.sizeBytes.toString() }
        : null
    };
  }
  async cues(p: Principal, id: string) {
    const set = await this.get(p, id);
    if (set.status !== "READY")
      throw new DomainError(
        "CAPTION_SOURCE_NOT_READY",
        "Caption set is not READY",
        409
      );
    return this.db.captionCue.findMany({
      where: { captionSetId: id, workspaceId: p.workspaceId },
      orderBy: { sequence: "asc" },
      take: this.config.CAPTION_PAGE_MAX
    });
  }
  async download(p: Principal, id: string) {
    await this.role(p);
    const set = await this.db.captionSet.findFirst({
      where: { id, workspaceId: p.workspaceId, status: "READY" },
      include: { artifact: true }
    });
    if (!set?.artifact) throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        set.artifact.storageKey,
        "captions.vtt",
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
