import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  AttemptStatus,
  JobStatus,
  StageStatus,
  VideoAssetStatus,
  type PrismaClient,
} from "@clip/database";
import {
  derivedStorageKey,
  finalizedUploadIdentitySchema,
  MEDIA_STAGES,
  queueMessageSchema,
  thumbnailTimestampSeconds,
  type QueueMessage,
} from "@clip/shared";
import { StorageIntegrityError, type ObjectStorageProvider } from "@clip/storage";
import {
  generateProxy,
  generateThumbnail,
  MediaValidationError,
  probeMedia,
  validateMedia,
  type MediaProbe,
} from "@clip/video-engine";
import { StaleClaimError, type JobClaim, type WorkerLog } from "./services.js";
import { isolatedProbe, type ProbeBroker } from "@clip/video-engine/isolated-probe";
import type { MediaOperationBroker } from '@clip/video-engine/isolated-media';
import { attemptArtifactKey, materializeIsolatedMedia } from './media-output.js';

export interface MediaWorkerConfig {
  workerId: string;
  leaseDurationMs: number;
  heartbeatIntervalMs: number;
  maxUploadBytes: number;
  maxDurationSeconds: number;
  ffmpegPath: string;
  ffprobePath: string;
  tempDir: string;
  processTimeoutMs: number;
}
export interface MediaToolchain {
  probe(input: string, signal?: AbortSignal): Promise<MediaProbe>;
  proxy(input: string, output: string, signal?: AbortSignal): Promise<void>;
  thumbnail(
    input: string,
    output: string,
    timestampSeconds: number,
    signal?: AbortSignal,
  ): Promise<void>;
}
const silent: WorkerLog = { info() {}, error() {} };
export class MediaJobProcessor {
  private readonly tools: MediaToolchain;
  constructor(
    private readonly db: PrismaClient,
    private readonly objects: ObjectStorageProvider,
    private readonly config: MediaWorkerConfig,
    private readonly log: WorkerLog = silent,
    tools?: MediaToolchain,
    private readonly probeBroker?: ProbeBroker,
    private readonly mediaBroker?: MediaOperationBroker,
  ) {
    this.tools = tools ?? {
      probe: (input, signal) => {
        if (process.env.NODE_ENV === 'production')
          throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Upload probing requires a trusted media broker');
        return probeMedia(config.ffprobePath, input, config.processTimeoutMs, signal);
      },
      proxy: (input, output, signal) => {
        if (process.env.NODE_ENV === 'production')
          throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Upload proxy generation requires a trusted media executor');
        return generateProxy(
          config.ffmpegPath,
          input,
          output,
          config.processTimeoutMs,
          signal,
        );
      },
      thumbnail: (input, output, time, signal) => {
        if (process.env.NODE_ENV === 'production')
          throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Upload thumbnail generation requires a trusted media executor');
        return generateThumbnail(
          config.ffmpegPath,
          input,
          output,
          time,
          config.processTimeoutMs,
          signal,
        );
      },
    };
  }
  async claim(
    raw: QueueMessage,
  ): Promise<(JobClaim & { assetId: string }) | null> {
    const message = queueMessageSchema.parse(raw);
    if (message.jobType !== "MEDIA_INGESTION") return null;
    return this.db.$transaction(async (tx) => {
      const claimed = await tx.processingJob.updateMany({
        where: {
          id: message.jobId,
          workspaceId: message.workspaceId,
          videoAssetId: message.assetId,
          type: "MEDIA_INGESTION",
          status: JobStatus.QUEUED,
          currentAttemptId: null,
        },
        data: {
          status: JobStatus.RUNNING,
          startedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) return null;
      const number =
        (
          await tx.jobAttempt.aggregate({
            where: { jobId: message.jobId },
            _max: { attemptNumber: true },
          })
        )._max.attemptNumber ?? 0;
      const now = new Date();
      const attempt = await tx.jobAttempt.create({
        data: {
          id: randomUUID(),
          jobId: message.jobId,
          attemptNumber: number + 1,
          workerId: this.config.workerId,
          heartbeatAt: now,
          leaseExpiresAt: new Date(now.getTime() + this.config.leaseDurationMs),
        },
      });
      await tx.processingJob.update({
        where: { id: message.jobId },
        data: { currentAttemptId: attempt.id },
      });
      return {
        jobId: message.jobId,
        workspaceId: message.workspaceId,
        assetId: message.assetId,
        attemptId: attempt.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.workerId,
      };
    });
  }
  async heartbeat(claim: JobClaim, now = new Date()): Promise<boolean> {
    return (
      (
        await this.db.jobAttempt.updateMany({
          where: {
            id: claim.attemptId,
            jobId: claim.jobId,
            workerId: claim.workerId,
            status: AttemptStatus.RUNNING,
            job: {
              currentAttemptId: claim.attemptId,
              status: JobStatus.RUNNING,
            },
          },
          data: {
            heartbeatAt: now,
            leaseExpiresAt: new Date(
              now.getTime() + this.config.leaseDurationMs,
            ),
          },
        })
      ).count === 1
    );
  }
  async ownsValidClaim(claim: JobClaim, now = new Date()): Promise<boolean> {
    return (
      (await this.db.jobAttempt.count({
        where: {
          id: claim.attemptId,
          jobId: claim.jobId,
          workerId: claim.workerId,
          status: AttemptStatus.RUNNING,
          leaseExpiresAt: { gt: now },
          job: { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING },
        },
      })) === 1
    );
  }
  async process(raw: QueueMessage): Promise<void> {
    const claim = await this.claim(raw);
    if (!claim) return;
    const controller = new AbortController();
    const timer = setInterval(
      () =>
        void this.heartbeat(claim)
          .then((valid) => {
            if (!valid) controller.abort();
          })
          .catch(() => controller.abort()),
      this.config.heartbeatIntervalMs,
    );
    const cancelTimer = setInterval(
      () =>
        void this.db.processingJob
          .count({
            where: {
              id: claim.jobId,
              currentAttemptId: claim.attemptId,
              status: JobStatus.CANCEL_REQUESTED,
            },
          })
          .then((count) => {
            if (count) controller.abort();
          }),
      Math.min(500, this.config.heartbeatIntervalMs),
    );
    try {
      await this.execute(claim, controller.signal);
    } finally {
      clearInterval(timer);
      clearInterval(cancelTimer);
    }
  }
  async execute(
    claim: JobClaim & { assetId: string },
    signal?: AbortSignal,
  ): Promise<void> {
    const root = resolve(this.config.tempDir);
    await mkdir(root, { recursive: true });
    const scratch = await mkdtemp(
      join(root, `${claim.assetId}-${claim.attemptId}-`),
    );
    const source = join(scratch, "source.media"),
      proxy = join(scratch, "proxy.mp4"),
      thumbnail = join(scratch, "thumbnail.jpg");
    let identity: ReturnType<typeof finalizedUploadIdentitySchema.parse> | undefined;
    let downloaded = false,
      sourceHash: string | undefined,
      probe: MediaProbe | undefined;
    const asset = await this.db.videoAsset.findUniqueOrThrow({
      where: { id: claim.assetId },
    });
    const ensureSource = async () => {
      if (!downloaded) {
        if(!identity)throw new MediaValidationError('SOURCE_IDENTITY_MISSING','Upload has no bound finalized identity');
        await this.objects.downloadToFile(asset.storageKey,source,{sizeBytes:Number(asset.sizeBytes),etag:identity.etag,...(asset.sha256?{sha256:asset.sha256}:{}),...(signal?{signal}:{})});
        if((await stat(source)).size!==Number(asset.sizeBytes))throw new MediaValidationError('SOURCE_OBJECT_CHANGED','Source size differs from finalized upload');
        sourceHash=await hashFile(source);
        if(asset.sha256&&sourceHash!==asset.sha256)throw new MediaValidationError('SOURCE_CHECKSUM_MISMATCH','Source SHA-256 differs from accepted checksum');
        downloaded = true;
      }
    };
    const ensureHash = async () => {
      await ensureSource();
      sourceHash ??= await hashFile(source);
      return sourceHash;
    };
    const ensureProbe = async () => {
      await ensureSource();
      await this.requireClaim(claim);
      probe ??= this.probeBroker
        ? await isolatedProbe({ workspaceId: claim.workspaceId, assetId: claim.assetId,
          attemptId: claim.attemptId, sha256: await ensureHash() },
        this.config.processTimeoutMs, this.probeBroker, signal)
        : await this.tools.probe(source, signal);
      await this.requireClaim(claim);
      return probe;
    };
    try {
      const job = await this.db.processingJob.findUniqueOrThrow({
        where: { id: claim.jobId },
        include: { stages: true },
      });
      if (asset.workspaceId !== claim.workspaceId || job.workspaceId !== claim.workspaceId ||
          job.videoAssetId !== asset.id || job.type !== 'MEDIA_INGESTION')
        throw new StaleClaimError();
      const parsed=finalizedUploadIdentitySchema.safeParse((job.input as {sourceIdentity?:unknown})?.sourceIdentity);
      if(!parsed.success||parsed.data.key!==asset.storageKey||parsed.data.sizeBytes!==Number(asset.sizeBytes)||parsed.data.contentType!==asset.contentType)throw new MediaValidationError('SOURCE_IDENTITY_MISSING','Upload has no valid finalized identity');
      identity=parsed.data;
      for (const stage of MEDIA_STAGES) {
        const previous = job.stages.find((item) => item.key === stage.key);
        if (previous?.status === StageStatus.SUCCEEDED) continue;
        if (await this.cancelIfRequested(claim)) return;
        await this.requireClaim(claim);
        if (
          (
            await this.db.jobStage.updateMany({
              where: {
                jobId: claim.jobId,
                key: stage.key,
                status: { in: [StageStatus.PENDING, StageStatus.FAILED] },
                job: {
                  currentAttemptId: claim.attemptId,
                  status: JobStatus.RUNNING,
                },
              },
              data: {
                status: StageStatus.RUNNING,
                startedAt: new Date(),
                failedAt: null,
                errorCode: null,
                errorMessage: null,
              },
            })
          ).count !== 1
        )
          throw new StaleClaimError();
        if (stage.key === "VALIDATE_OBJECT") {
          const object = await this.objects.getObjectMetadata(asset.storageKey);
          if (
            object.etag !== identity.etag || object.contentType!==identity.contentType ||
            object.sizeBytes !== Number(asset.sizeBytes) ||
            object.sizeBytes > this.config.maxUploadBytes
          )
            throw new MediaValidationError(
              "SOURCE_OBJECT_CHANGED",
              "Source object no longer matches finalized upload",
            );
        }
        if (stage.key === "HASH_SOURCE") {
          const sha256 = await ensureHash();
          await this.requireClaim(claim);
          if (
            (
              await this.db.videoAsset.updateMany({
                where: {
                  id: asset.id,
                  status: VideoAssetStatus.INSPECTING,
                  OR:[{sha256:null},{sha256}],
                  jobs: {
                    some: {
                      currentAttemptId: claim.attemptId,
                      status: JobStatus.RUNNING,
                    },
                  },
                },
                data: { sha256 },
              })
            ).count !== 1
          )
            throw new StaleClaimError();
        }
        if (stage.key === "INSPECT_MEDIA") await ensureProbe();
        if (stage.key === "VALIDATE_MEDIA") {
          const value = await ensureProbe();
          validateMedia(value, {
            maxBytes: this.config.maxUploadBytes,
            maxDurationSeconds: this.config.maxDurationSeconds,
          });
          const sha256 = await ensureHash();
          await this.requireClaim(claim);
          await this.db.$transaction(async (tx) => {
            if (
              (await tx.processingJob.count({
                where: {
                  id: claim.jobId,
                  currentAttemptId: claim.attemptId,
                  status: JobStatus.RUNNING,
                },
              })) !== 1
            )
              throw new StaleClaimError();
            await tx.mediaMetadata.upsert({
              where: {
                videoAssetId_inspectionVersion: {
                  videoAssetId: asset.id,
                  inspectionVersion: "ffprobe-v1",
                },
              },
              update: {},
              create: metadataCreate(asset.id, sha256, value),
            });
          });
        }
        if (stage.key === "GENERATE_PROXY") {
          await ensureSource();
          const isolated = this.mediaBroker ? await materializeIsolatedMedia(this.objects, this.mediaBroker,
            { operation: 'proxy', workspaceId: claim.workspaceId, assetId: claim.assetId, attemptId: claim.attemptId,
              sha256: await ensureHash(), timeoutMs: this.config.processTimeoutMs }, proxy, signal) : undefined;
          if (!isolated) await this.tools.proxy(source, proxy, signal);
          await this.persistFileArtifact(
            claim,
            await ensureHash(),
            "MEDIA_PROXY",
            proxy,
            "video/mp4",
            "proxy",
            "mp4",
            isolated?.executionVersion,
          );
        }
        if (stage.key === "GENERATE_THUMBNAIL") {
          const value = await ensureProbe();
          const isolated = this.mediaBroker ? await materializeIsolatedMedia(this.objects, this.mediaBroker,
            { operation: 'thumbnail', workspaceId: claim.workspaceId, assetId: claim.assetId, attemptId: claim.attemptId,
              sha256: await ensureHash(), timeoutMs: this.config.processTimeoutMs }, thumbnail, signal) : undefined;
          if (!isolated) await this.tools.thumbnail(
            source,
            thumbnail,
            thumbnailTimestampSeconds(value.durationMs / 1000),
            signal,
          );
          await this.persistFileArtifact(
            claim,
            await ensureHash(),
            "MEDIA_THUMBNAIL",
            thumbnail,
            "image/jpeg",
            "thumbnail",
            "jpg",
            isolated?.executionVersion,
          );
        }
        if (await this.cancelIfRequested(claim)) return;
        await this.requireClaim(claim);
        if (stage.key === "FINALIZE_MEDIA") {
          const done = await this.db.$transaction(async (tx) => {
            const updated = await tx.processingJob.updateMany({
              where: {
                id: claim.jobId,
                currentAttemptId: claim.attemptId,
                status: JobStatus.RUNNING,
                cancelRequestedAt: null,
              },
              data: {
                status: JobStatus.SUCCEEDED,
                progress: 100,
                completedAt: new Date(),
                currentAttemptId: null,
                result: { assetId: asset.id },
                version: { increment: 1 },
              },
            });
            if (updated.count !== 1) return false;
            await tx.videoAsset.update({
              where: { id: asset.id },
              data: {
                status: VideoAssetStatus.READY,
                readyAt: new Date(),
                failureCode: null,
                failureMessage: null,
              },
            });
            await tx.project.updateMany({
              where: { sourceVideoAssetId: asset.id, status: "UPLOADING" },
              data: { status: "READY_TO_PROCESS" },
            });
            return true;
          });
          if (!done) throw new StaleClaimError();
        } else if (
          (
            await this.db.processingJob.updateMany({
              where: {
                id: claim.jobId,
                currentAttemptId: claim.attemptId,
                status: JobStatus.RUNNING,
              },
              data: { progress: stage.progress, version: { increment: 1 } },
            })
          ).count !== 1
        )
          throw new StaleClaimError();
        const jobFilter =
          stage.key === "FINALIZE_MEDIA"
            ? { status: JobStatus.SUCCEEDED }
            : { currentAttemptId: claim.attemptId, status: JobStatus.RUNNING };
        if (
          (
            await this.db.jobStage.updateMany({
              where: {
                jobId: claim.jobId,
                key: stage.key,
                status: StageStatus.RUNNING,
                job: jobFilter,
              },
              data: {
                status: StageStatus.SUCCEEDED,
                progress: stage.progress,
                completedAt: new Date(),
              },
            })
          ).count !== 1
        )
          throw new StaleClaimError();
      }
      await this.db.jobAttempt.updateMany({
        where: {
          id: claim.attemptId,
          workerId: claim.workerId,
          status: AttemptStatus.RUNNING,
        },
        data: { status: AttemptStatus.SUCCEEDED, finishedAt: new Date() },
      });
    } catch (error) {
      if (await this.cancelIfRequested(claim)) return;
      if (error instanceof StaleClaimError) return;
      if (!(await this.ownsValidClaim(claim))) return;
      const classified = error instanceof MediaValidationError || error instanceof StorageIntegrityError;
      const code = classified ? error.code : "MEDIA_PROCESSING_FAILED";
      const rejected = classified && code !== 'MEDIA_ISOLATION_UNAVAILABLE';
      const message = bounded(error);
      const now = new Date();
      await this.db.$transaction(async (tx) => {
        // Lock the job through a live-attempt CAS before changing its asset.
        // A stale broker failure must not reject a newer attempt's source.
        const fence = await tx.processingJob.updateMany({
          where: { id: claim.jobId, workspaceId: claim.workspaceId, videoAssetId: claim.assetId,
            currentAttemptId: claim.attemptId, status: JobStatus.RUNNING,
            attempts: { some: { id: claim.attemptId, workerId: claim.workerId,
              status: AttemptStatus.RUNNING, leaseExpiresAt: { gt: now } } } },
          data: { version: { increment: 1 } },
        });
        if (fence.count !== 1) return;
        await tx.jobStage.updateMany({
          where: {
            jobId: claim.jobId,
            status: StageStatus.RUNNING,
            job: {
              currentAttemptId: claim.attemptId,
              status: JobStatus.RUNNING,
            },
          },
          data: {
            status: StageStatus.FAILED,
            failedAt: now,
            errorCode: code,
            errorMessage: message,
          },
        });
        await tx.processingJob.updateMany({
          where: {
            id: claim.jobId,
            currentAttemptId: claim.attemptId,
            status: JobStatus.RUNNING,
          },
          data: {
            status: JobStatus.FAILED,
            failedAt: now,
            currentAttemptId: null,
            lastErrorCode: code,
            lastErrorMessage: message,
            version: { increment: 1 },
          },
        });
        await tx.jobAttempt.updateMany({
          where: {
            id: claim.attemptId,
            workerId: claim.workerId,
            status: AttemptStatus.RUNNING,
          },
          data: {
            status: AttemptStatus.FAILED,
            finishedAt: now,
            errorCode: code,
            errorMessage: message,
          },
        });
        await tx.videoAsset.updateMany({
          where: { id: claim.assetId, workspaceId: claim.workspaceId, status: VideoAssetStatus.INSPECTING },
          data: {
            status: rejected
              ? VideoAssetStatus.REJECTED
              : VideoAssetStatus.FAILED,
            rejectedAt: rejected ? now : null,
            failureCode: code,
            failureMessage: message,
          },
        });
      });
      this.log.error(
        {
          assetId: claim.assetId,
          jobId: claim.jobId,
          attemptId: claim.attemptId,
          errorCode: code,
        },
        "media ingestion failed",
      );
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
  private async requireClaim(claim: JobClaim): Promise<void> {
    if (!(await this.ownsValidClaim(claim))) throw new StaleClaimError();
  }
  private async cancelIfRequested(
    claim: JobClaim & { assetId: string },
  ): Promise<boolean> {
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const updated = await tx.processingJob.updateMany({
        where: {
          id: claim.jobId,
          currentAttemptId: claim.attemptId,
          status: JobStatus.CANCEL_REQUESTED,
        },
        data: {
          status: JobStatus.CANCELLED,
          cancelledAt: now,
          currentAttemptId: null,
          version: { increment: 1 },
        },
      });
      if (!updated.count) return false;
      await tx.jobStage.updateMany({
        where: {
          jobId: claim.jobId,
          status: { in: [StageStatus.PENDING, StageStatus.RUNNING] },
        },
        data: { status: StageStatus.CANCELLED, cancelledAt: now },
      });
      await tx.jobAttempt.updateMany({
        where: {
          id: claim.attemptId,
          workerId: claim.workerId,
          status: AttemptStatus.RUNNING,
        },
        data: { status: AttemptStatus.CANCELLED, finishedAt: now },
      });
      await tx.videoAsset.updateMany({
        where: { id: claim.assetId, status: VideoAssetStatus.INSPECTING },
        data: {
          status: VideoAssetStatus.FAILED,
          failureCode: "INGESTION_CANCELLED",
          failureMessage: "Media ingestion was cancelled",
        },
      });
      return true;
    });
  }
  private async persistFileArtifact(
    claim: JobClaim & { assetId: string },
    sourceSha256: string,
    type: "MEDIA_PROXY" | "MEDIA_THUMBNAIL",
    path: string,
    contentType: string,
    kind: "proxy" | "thumbnail",
    extension: "mp4" | "jpg",
    executionVersion?: string,
  ): Promise<void> {
    await this.requireClaim(claim);
    const sha256 = await hashFile(path);
    const canonical = derivedStorageKey(
      claim.workspaceId,
      claim.assetId,
      sourceSha256,
      kind,
      extension,
    );
    const key = executionVersion ? attemptArtifactKey(canonical, claim.attemptId, sha256) : canonical;
    const stored = await this.objects.putFile(key, path, contentType);
    if (await this.cancelIfRequested(claim)) return;
    await this.requireClaim(claim);
    await this.db.$transaction(async (tx) => {
      if (
        (await tx.processingJob.count({
          where: {
            id: claim.jobId,
            currentAttemptId: claim.attemptId,
            status: JobStatus.RUNNING,
          },
        })) !== 1
      )
        throw new StaleClaimError();
      await tx.artifact.upsert({
        where: {
          videoAssetId_type_artifactKey: {
            videoAssetId: claim.assetId,
            type,
            artifactKey: "canonical",
          },
        },
        update: {},
        create: {
          workspaceId: claim.workspaceId,
          jobId: claim.jobId,
          videoAssetId: claim.assetId,
          type,
          artifactKey: "canonical",
          storageProvider: "s3-compatible",
          storageKey: key,
          contentType,
          sizeBytes: BigInt(stored.sizeBytes),
          sha256,
          sourceSha256,
          processingVersion: executionVersion ? `media-v1|${executionVersion}` : 'media-v1',
        },
      });
    });
  }
}
async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}
function metadataCreate(
  videoAssetId: string,
  sourceSha256: string,
  value: MediaProbe,
) {
  return {
    videoAssetId,
    sourceSha256,
    inspectionVersion: "ffprobe-v1",
    containerFormat: value.containerFormat,
    durationMs: BigInt(value.durationMs),
    bitRate: value.bitRate === undefined ? null : BigInt(value.bitRate),
    sizeBytes: BigInt(value.sizeBytes),
    videoStreamCount: value.videoStreamCount,
    audioStreamCount: value.audioStreamCount,
    videoCodec: value.videoCodec,
    audioCodec: value.audioCodec ?? null,
    width: value.width,
    height: value.height,
    displayAspectRatio: value.displayAspectRatio ?? null,
    frameRate: value.frameRate,
    pixelFormat: value.pixelFormat ?? null,
    sampleRate: value.sampleRate ?? null,
    channelCount: value.channelCount ?? null,
    rotationDegrees: value.rotationDegrees,
    streamDurationMs:
      value.streamDurationMs === undefined
        ? null
        : BigInt(value.streamDurationMs),
  };
}
function bounded(error: unknown): string {
  return (error instanceof Error ? error.message : "Unknown media error").slice(
    0,
    1000,
  );
}
