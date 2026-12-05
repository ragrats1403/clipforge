import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { AppConfig } from "@clip/config";
import { type PrismaClient } from "@clip/database";
import {
  MEDIA_STAGES,
  queueMessageSchema,
  sanitizeDisplayFileName,
  sourceStorageKey,
  URL_IMPORT_STAGES,
  type QueueMessage,
} from "@clip/shared";
import type { ObjectStorageProvider } from "@clip/storage";
import {
  MediaValidationError,
  probeMedia,
  validateMedia,
} from "@clip/video-engine";
import { StaleClaimError, type JobClaim, type WorkerLog } from "./services.js";
import { downloadUrlToFile, UrlImportTransportError } from "./url-download.js";
import { isolatedProbe, type ProbeBroker } from '@clip/video-engine/isolated-probe';

type Claim = JobClaim & { importId: string };
export class UrlImportJobProcessor {
  constructor(
    private readonly db: PrismaClient,
    private readonly storage: ObjectStorageProvider,
    private readonly config: AppConfig,
    private readonly log: WorkerLog,
    private readonly downloader: typeof downloadUrlToFile = downloadUrlToFile,
    private readonly probeBroker?: ProbeBroker,
  ) {}
  async claim(raw: QueueMessage): Promise<Claim | null> {
    const m = queueMessageSchema.parse(raw);
    if (m.jobType !== "MEDIA_URL_IMPORT") return null;
    return this.db.$transaction(async (tx) => {
      const won = await tx.processingJob.updateMany({
        where: {
          id: m.jobId,
          workspaceId: m.workspaceId,
          mediaImportId: m.importId,
          type: "MEDIA_URL_IMPORT",
          status: "QUEUED",
          currentAttemptId: null,
        },
        data: {
          status: "RUNNING",
          startedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (!won.count) return null;
      const number =
          (
            await tx.jobAttempt.aggregate({
              where: { jobId: m.jobId },
              _max: { attemptNumber: true },
            })
          )._max.attemptNumber ?? 0,
        now = new Date(),
        attempt = await tx.jobAttempt.create({
          data: {
            jobId: m.jobId,
            attemptNumber: number + 1,
            workerId: this.config.WORKER_ID,
            heartbeatAt: now,
            leaseExpiresAt: new Date(
              now.getTime() + this.config.WORKER_LEASE_DURATION_MS,
            ),
          },
        });
      await tx.processingJob.update({
        where: { id: m.jobId },
        data: { currentAttemptId: attempt.id },
      });
      await tx.mediaImport.update({
        where: { id: m.importId },
        data: { status: "VALIDATING", attemptCount: { increment: 1 } },
      });
      return {
        jobId: m.jobId,
        workspaceId: m.workspaceId,
        importId: m.importId,
        attemptId: attempt.id,
        attemptNumber: attempt.attemptNumber,
        workerId: this.config.WORKER_ID,
      };
    });
  }
  private async owns(c: Claim) {
    return (
      (await this.db.jobAttempt.count({
        where: {
          id: c.attemptId,
          jobId: c.jobId,
          workerId: c.workerId,
          status: "RUNNING",
          leaseExpiresAt: { gt: new Date() },
          job: { currentAttemptId: c.attemptId, status: "RUNNING" },
        },
      })) === 1
    );
  }
  private async require(c: Claim) {
    if (!(await this.owns(c))) throw new StaleClaimError();
  }
  private async heartbeat(c: Claim) {
    const now = new Date();
    return (
      (
        await this.db.jobAttempt.updateMany({
          where: {
            id: c.attemptId,
            status: "RUNNING",
            job: { currentAttemptId: c.attemptId, status: "RUNNING" },
          },
          data: {
            heartbeatAt: now,
            leaseExpiresAt: new Date(
              now.getTime() + this.config.WORKER_LEASE_DURATION_MS,
            ),
          },
        })
      ).count === 1
    );
  }
  async process(raw: QueueMessage) {
    const c = await this.claim(raw);
    if (!c) return;
    const abort = new AbortController(),
      heartbeat = setInterval(
        () =>
          void this.heartbeat(c)
            .then((ok) => {
              if (!ok) abort.abort();
            })
            .catch(() => abort.abort()),
        this.config.WORKER_HEARTBEAT_INTERVAL_MS,
      ),
      cancel = setInterval(
        () =>
          void this.db.processingJob
            .count({
              where: {
                id: c.jobId,
                currentAttemptId: c.attemptId,
                status: "CANCEL_REQUESTED",
              },
            })
            .then((n) => {
              if (n) abort.abort();
            }),
        Math.min(500, this.config.WORKER_HEARTBEAT_INTERVAL_MS),
      );
    try {
      await this.execute(c, abort.signal);
    } finally {
      clearInterval(heartbeat);
      clearInterval(cancel);
    }
  }
  async execute(c: Claim, signal: AbortSignal) {
    const root = resolve(this.config.MEDIA_TEMP_DIR);
    await mkdir(root, { recursive: true });
    const scratch = await mkdtemp(
        join(root, `url-${c.importId}-${c.attemptId}-`),
      ),
      file = join(scratch, "source.media");
    try {
      if(process.env.NODE_ENV==='production'&&!this.probeBroker)
        throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE','URL import requires the authenticated media broker');
      const [item, reservation] = await Promise.all([
        this.db.mediaImport.findUniqueOrThrow({ where: { id: c.importId } }),
        this.db.usageReservation.findFirstOrThrow({
          where: {
            sourceType: "MEDIA_IMPORT",
            sourceId: c.importId,
            status: "ACTIVE",
          },
          select: { quantity: true },
        }),
      ]);
      const effectiveMaxBytes = Number(
        reservation.quantity < BigInt(this.config.URL_IMPORT_MAX_BYTES)
          ? reservation.quantity
          : BigInt(this.config.URL_IMPORT_MAX_BYTES),
      );
      await this.stage(c, "VALIDATE_URL", "VALIDATING", async () => undefined);
      let last = 0;
      const result = await this.stage(c, "DOWNLOAD_SOURCE", "DOWNLOADING", () =>
        this.downloader(
          item.normalizedUrl,
          file,
          {
            maxBytes: effectiveMaxBytes,
            redirectLimit: this.config.URL_IMPORT_REDIRECT_LIMIT,
            dnsTimeoutMs: this.config.URL_IMPORT_DNS_TIMEOUT_MS,
            connectTimeoutMs: this.config.URL_IMPORT_CONNECT_TIMEOUT_MS,
            readTimeoutMs: this.config.URL_IMPORT_READ_TIMEOUT_MS,
            totalTimeoutMs: this.config.URL_IMPORT_TOTAL_TIMEOUT_MS,
            userAgent: "ClipForge-URL-Importer/1.0",
            onProgress: async (p) => {
              if (
                p.downloadedBytes - last < 1024 * 1024 &&
                p.downloadedBytes !== p.expectedBytes
              )
                return;
              last = p.downloadedBytes;
              await this.db.$transaction([
                this.db.mediaImport.updateMany({
                  where: {
                    id: c.importId,
                    job: { currentAttemptId: c.attemptId, status: "RUNNING" },
                  },
                  data: {
                    downloadedBytes: BigInt(p.downloadedBytes),
                    expectedBytes:
                      p.expectedBytes === undefined
                        ? null
                        : BigInt(p.expectedBytes),
                  },
                }),
                this.db.usageReservation.updateMany({
                  where: {
                    sourceType: "MEDIA_IMPORT",
                    sourceId: c.importId,
                    status: "ACTIVE",
                  },
                  data: {
                    expiresAt: new Date(
                      Date.now() +
                        this.config.USAGE_UPLOAD_RESERVATION_TTL_SECONDS * 1000,
                    ),
                  },
                }),
              ]);
            },
          },
          signal,
        ),
      );
      const probe = await this.stage(
        c,
        "INSPECT_IMPORTED_MEDIA",
        "INSPECTING",
        async () => {
          let p;
          if(this.probeBroker){
            const quarantine=`workspaces/${c.workspaceId}/imports/${c.importId}/${c.attemptId}/${result.sha256}`;
            try{
              const contentType=result.contentType.startsWith('video/')?result.contentType:'application/octet-stream';
              await this.storage.putFile(quarantine,file,contentType,signal);
              const stored=await this.storage.getObjectMetadata(quarantine);
              if(!stored.etag||stored.sizeBytes!==result.downloadedBytes||stored.contentType!==contentType)throw new MediaValidationError('SOURCE_OBJECT_CHANGED','Import quarantine changed');
              if((await this.db.mediaImport.updateMany({where:{id:c.importId,workspaceId:c.workspaceId,status:'INSPECTING',job:{currentAttemptId:c.attemptId,status:'RUNNING'}},
                data:{downloadedBytes:BigInt(result.downloadedBytes)}})).count!==1)throw new StaleClaimError();
              const job=await this.db.processingJob.findUniqueOrThrow({where:{id:c.jobId}});
              const changed=await this.db.processingJob.updateMany({where:{id:c.jobId,currentAttemptId:c.attemptId,status:'RUNNING',cancelRequestedAt:null},
                data:{input:{...(job.input as Record<string,never>),importProbeSource:{version:1,key:quarantine,etag:stored.etag,sizeBytes:stored.sizeBytes,contentType},importProbeSha256:result.sha256}}});
              if(changed.count!==1)throw new StaleClaimError();
              p=await isolatedProbe({workspaceId:c.workspaceId,assetId:c.importId,attemptId:c.attemptId,sha256:result.sha256},this.config.MEDIA_PROCESS_TIMEOUT_MS,this.probeBroker,signal);
            }finally{await this.storage.deleteObject(quarantine,AbortSignal.timeout(5000)).catch(()=>undefined);}
          }else p = await probeMedia(
            this.config.FFPROBE_PATH,
            file,
            this.config.MEDIA_PROCESS_TIMEOUT_MS,
            signal,
          );
          validateMedia(p, {
            maxBytes: effectiveMaxBytes,
            maxDurationSeconds: this.config.MAX_VIDEO_DURATION_SECONDS,
          });
          return p;
        },
      );
      await this.require(c);
      const assetId = randomUUID(),
        key = sourceStorageKey(c.workspaceId, assetId),
        contentType = result.contentType.startsWith("video/")
          ? result.contentType
          : "application/octet-stream";
      const stored=await this.stage(c, "STORE_IMPORTED_SOURCE", "STORING", async () => {
        await this.storage.putFile(key,file,contentType);
        const metadata=await this.storage.getObjectMetadata(key);
        if(!metadata.etag||metadata.sizeBytes!==result.downloadedBytes||metadata.contentType!==contentType)
          throw new MediaValidationError('SOURCE_OBJECT_CHANGED','Imported object does not match downloaded source');
        return metadata;
      });
      await this.stage(c, "FINALIZE_URL_IMPORT", "STORING", async () => {
        await this.require(c);
        await this.db.$transaction(async (tx) => {
          if (
            (await tx.processingJob.count({
              where: {
                id: c.jobId,
                currentAttemptId: c.attemptId,
                status: "RUNNING",
                cancelRequestedAt: null,
              },
            })) !== 1
          )
            throw new StaleClaimError();
          const asset = await tx.videoAsset.create({
            data: {
              id: assetId,
              workspaceId: c.workspaceId,
              createdByUserId: item.requestedByUserId,
              status: "INSPECTING",
              sourceType: "URL_IMPORT",
              sourceUrl: item.displayUrl,
              sourceHost: new URL(item.normalizedUrl).hostname,
              originalFileName: sanitizeDisplayFileName(
                basename(new URL(item.normalizedUrl).pathname) ||
                  "imported-video",
              ),
              contentType,
              declaredSizeBytes: BigInt(result.downloadedBytes),
              sizeBytes: BigInt(result.downloadedBytes),
              sha256: result.sha256,
              storageKey: key,
              finalizedAt: new Date(),
            },
          });
          const ingest = await tx.processingJob.create({
            data: {
              workspaceId: c.workspaceId,
              videoAssetId: asset.id,
              type: "MEDIA_INGESTION",
              status: "QUEUED",
              input: { assetId: asset.id, sourceIdentity:{version:1,key,etag:stored.etag!,sizeBytes:result.downloadedBytes,contentType} },
              maxRetries: this.config.MAX_JOB_RETRIES,
              queuedAt: new Date(),
              stages: {
                create: MEDIA_STAGES.map((s) => ({
                  key: s.key,
                  status: "PENDING",
                })),
              },
            },
          });
          await tx.outboxEvent.create({
            data: {
              aggregateId: asset.id,
              jobId: ingest.id,
              eventType: "media.ingestion.queued.v1",
              payload: {
                jobId: ingest.id,
                workspaceId: c.workspaceId,
                assetId: asset.id,
                jobType: "MEDIA_INGESTION",
              },
            },
          });
          await tx.mediaImport.update({
            where: { id: c.importId },
            data: {
              status: "READY",
              videoAssetId: asset.id,
              downloadedBytes: BigInt(result.downloadedBytes),
              expectedBytes:
                result.expectedBytes === undefined
                  ? null
                  : BigInt(result.expectedBytes),
              completedAt: new Date(),
            },
          });
          await tx.project.update({
            where: { id: item.projectId },
            data: { sourceVideoAssetId: asset.id, status: "UPLOADING" },
          });
          await tx.usageReservation.updateMany({
            where: {
              sourceType: "MEDIA_IMPORT",
              sourceId: c.importId,
              status: "ACTIVE",
            },
            data: {
              status: "SETTLED",
              quantity: BigInt(result.downloadedBytes),
              settledAt: new Date(),
            },
          });
          await tx.processingJob.update({
            where: { id: c.jobId },
            data: {
              status: "SUCCEEDED",
              progress: 100,
              completedAt: new Date(),
              currentAttemptId: null,
              result: { assetId: asset.id },
              version: { increment: 1 },
            },
          });
          await tx.jobAttempt.update({
            where: { id: c.attemptId },
            data: { status: "SUCCEEDED", finishedAt: new Date() },
          });
          await tx.jobStage.updateMany({
            where: {
              jobId: c.jobId,
              key: "FINALIZE_URL_IMPORT",
              status: "RUNNING",
            },
            data: {
              status: "SUCCEEDED",
              progress: 100,
              completedAt: new Date(),
            },
          });
        });
      });
      this.log.info(
        {
          event: "url_import.completed",
          importId: c.importId,
          bytes: result.downloadedBytes,
          durationMs: probe.durationMs,
        },
        "URL import completed",
      );
    } catch (error) {
      if (error instanceof StaleClaimError) return;
      const cancelled =
          (await this.db.processingJob.count({
            where: {
              id: c.jobId,
              currentAttemptId: c.attemptId,
              status: "CANCEL_REQUESTED",
            },
          })) > 0,
        now = new Date(),
        code = cancelled
          ? "IMPORT_CANCELLED"
          : error instanceof UrlImportTransportError
            ? error.code
            : error instanceof MediaValidationError
              ? "UNSUPPORTED_CONTENT"
              : "IMPORT_FAILED",
        message = (
          error instanceof Error ? error.message : "Import failed"
        ).slice(0, 1000);
      await this.db.$transaction([
        this.db.processingJob.updateMany({
          where: {
            id: c.jobId,
            currentAttemptId: c.attemptId,
            status: { in: ["RUNNING", "CANCEL_REQUESTED"] },
          },
          data: {
            status: cancelled ? "CANCELLED" : "FAILED",
            currentAttemptId: null,
            ...(cancelled
              ? { cancelledAt: now }
              : {
                  failedAt: now,
                  lastErrorCode: code,
                  lastErrorMessage: message,
                }),
            version: { increment: 1 },
          },
        }),
        this.db.jobAttempt.updateMany({
          where: { id: c.attemptId, status: "RUNNING" },
          data: {
            status: cancelled ? "CANCELLED" : "FAILED",
            finishedAt: now,
            errorCode: code,
            errorMessage: message,
          },
        }),
        this.db.jobStage.updateMany({
          where: { jobId: c.jobId, status: { in: ["PENDING", "RUNNING"] } },
          data: {
            status: cancelled ? "CANCELLED" : "FAILED",
            ...(cancelled
              ? { cancelledAt: now }
              : { failedAt: now, errorCode: code, errorMessage: message }),
          },
        }),
        this.db.mediaImport.updateMany({
          where: { id: c.importId, status: { not: "READY" } },
          data: {
            status: cancelled ? "CANCELLED" : "FAILED",
            failureCode: code,
            failureMessage: message,
          },
        }),
        this.db.usageReservation.updateMany({
          where: {
            sourceType: "MEDIA_IMPORT",
            sourceId: c.importId,
            status: "ACTIVE",
          },
          data: { status: "RELEASED", releasedAt: now },
        }),
      ]);
      this.log.error(
        { event: "url_import.failed", importId: c.importId, errorCode: code },
        "URL import failed",
      );
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
  private async stage<T>(
    c: Claim,
    key: (typeof URL_IMPORT_STAGES)[number]["key"],
    status: "VALIDATING" | "DOWNLOADING" | "INSPECTING" | "STORING",
    fn: () => Promise<T>,
  ) {
    await this.require(c);
    await this.db.mediaImport.updateMany({
      where: { id: c.importId, status: { not: "READY" } },
      data: { status },
    });
    await this.db.jobStage.updateMany({
      where: {
        jobId: c.jobId,
        key,
        status: { in: ["PENDING", "FAILED"] },
        job: { currentAttemptId: c.attemptId, status: "RUNNING" },
      },
      data: {
        status: "RUNNING",
        startedAt: new Date(),
        failedAt: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    const value = await fn();
    // FINALIZE_URL_IMPORT completes its stage in the same transaction that
    // creates the canonical asset and marks both records successful.
    if (key === "FINALIZE_URL_IMPORT") return value;
    await this.require(c);
    const progress = URL_IMPORT_STAGES.find((x) => x.key === key)!.progress;
    await this.db.$transaction([
      this.db.jobStage.updateMany({
        where: {
          jobId: c.jobId,
          key,
          status: "RUNNING",
          job: { currentAttemptId: c.attemptId, status: "RUNNING" },
        },
        data: { status: "SUCCEEDED", progress, completedAt: new Date() },
      }),
      this.db.processingJob.updateMany({
        where: {
          id: c.jobId,
          currentAttemptId: c.attemptId,
          status: "RUNNING",
        },
        data: { progress, version: { increment: 1 } },
      }),
    ]);
    return value;
  }
}
