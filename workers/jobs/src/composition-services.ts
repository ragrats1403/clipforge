import { lockMediaResult } from './media-result-fence.js';
import { materializeIsolatedMedia, attemptArtifactKey, discardUnpublishedAttempt } from './media-output.js';
import type { MediaOperationBroker, MediaArtifactResult } from '@clip/video-engine/isolated-media';
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Logger } from "pino";
import {
  AttemptStatus,
  JobStatus,
  StageStatus,
  type PrismaClient,
} from "@clip/database";
import type { ObjectStorageProvider } from "@clip/storage";
import {
  FINAL_COMPOSITION_STAGES,
  finalSocialVideoStorageKey,
  queueMessageSchema,
  type QueueMessage,
} from "@clip/shared";
import {
  buildFinalCompositionArgs,
  MediaValidationError,
  probeMedia,
  runProcess,
  serializeAssCaptions,
  validateFinalComposition,
  parseFfprobeJson,
  type CompositionCue,
  type CompositionKeyframe,
  type FinalCompositionProfile,
  type MediaProbe,
} from "@clip/video-engine";
type Claim = {
  jobId: string;
  workspaceId: string;
  assetId: string;
  renderedClipId: string;
  captionSetId: string;
  reframePlanSetId: string;
  finalCompositionSetId: string;
  attemptId: string;
  workerId: string;
};
export interface CompositionTools {
  render(args: string[], signal: AbortSignal): Promise<void>;
  probe(path: string, signal: AbortSignal): Promise<MediaProbe>;
  version(): Promise<string>;
}
export class CompositionJobProcessor {
  constructor(
    private readonly db: PrismaClient,
    private readonly objects: ObjectStorageProvider,
    private readonly config: {
      workerId: string;
      leaseDurationMs: number;
      heartbeatIntervalMs: number;
      ffmpegPath: string;
      ffprobePath: string;
      tempDir: string;
      processTimeoutMs: number;
      profile: FinalCompositionProfile;
    },
    private readonly log: Logger,
    private readonly tools?: CompositionTools,
    private readonly mediaBroker?: MediaOperationBroker,
  ) {}
  async claim(raw: QueueMessage): Promise<Claim | null> {
    const m = queueMessageSchema.parse(raw);
    if (m.jobType !== "FINAL_VIDEO_COMPOSITION") return null;
    return this.db.$transaction(async (tx) => {
      const changed = await tx.processingJob.updateMany({
        where: {
          id: m.jobId,
          workspaceId: m.workspaceId,
          videoAssetId: m.assetId,
          finalCompositionSetId: m.finalCompositionSetId,
          type: "FINAL_VIDEO_COMPOSITION",
          status: JobStatus.QUEUED,
          currentAttemptId: null,
        },
        data: {
          status: JobStatus.RUNNING,
          startedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (!changed.count) return null;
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
            id: randomUUID(),
            jobId: m.jobId,
            attemptNumber: number + 1,
            workerId: this.config.workerId,
            heartbeatAt: now,
            leaseExpiresAt: new Date(
              now.getTime() + this.config.leaseDurationMs,
            ),
          },
        });
      await tx.processingJob.update({
        where: { id: m.jobId },
        data: { currentAttemptId: attempt.id },
      });
      return { ...m, attemptId: attempt.id, workerId: this.config.workerId };
    });
  }
  async heartbeat(c: Claim, now = new Date()) {
    return (
      (
        await this.db.jobAttempt.updateMany({
          where: {
            id: c.attemptId,
            jobId: c.jobId,
            workerId: c.workerId,
            status: AttemptStatus.RUNNING,
            job: { currentAttemptId: c.attemptId, status: JobStatus.RUNNING },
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
  async owns(c: Claim, now = new Date()) {
    return (
      (await this.db.jobAttempt.count({
        where: {
          id: c.attemptId,
          workerId: c.workerId,
          status: AttemptStatus.RUNNING,
          leaseExpiresAt: { gt: now },
          job: {
            id: c.jobId,
            currentAttemptId: c.attemptId,
            status: JobStatus.RUNNING,
          },
        },
      })) === 1
    );
  }
  private async require(c: Claim) {
    if (!(await this.owns(c))) throw new Error("STALE_COMPOSITION_CLAIM");
  }
  async process(raw: QueueMessage) {
    const claim = await this.claim(raw);
    if (!claim) return;
    const abort = new AbortController(),
      timer = setInterval(
        () =>
          void this.heartbeat(claim)
            .then((ok) => {
              if (!ok) abort.abort();
            })
            .catch(() => abort.abort()),
        this.config.heartbeatIntervalMs,
      );
    try {
      await this.execute(claim, abort.signal);
    } finally {
      clearInterval(timer);
    }
  }
  private async cancel(c: Claim) {
    const now = new Date();
    return this.db.$transaction(async (tx) => {
      const changed = await tx.processingJob.updateMany({
        where: {
          id: c.jobId,
          currentAttemptId: c.attemptId,
          status: JobStatus.CANCEL_REQUESTED,
        },
        data: {
          status: JobStatus.CANCELLED,
          cancelledAt: now,
          currentAttemptId: null,
          version: { increment: 1 },
        },
      });
      if (!changed.count) return false;
      await tx.jobStage.updateMany({
        where: {
          jobId: c.jobId,
          status: { in: [StageStatus.PENDING, StageStatus.RUNNING] },
        },
        data: { status: StageStatus.CANCELLED, cancelledAt: now },
      });
      await tx.jobAttempt.updateMany({
        where: { id: c.attemptId, status: AttemptStatus.RUNNING },
        data: { status: AttemptStatus.CANCELLED, finishedAt: now },
      });
      await tx.finalCompositionSet.updateMany({
        where: { id: c.finalCompositionSetId, status: "BUILDING" },
        data: {
          status: "CANCELLED",
          failureCode: "CANCELLED",
          failureMessage: "Final composition was cancelled",
        },
      });
      return true;
    });
  }
  private async stage(
    c: Claim,
    key: (typeof FINAL_COMPOSITION_STAGES)[number]["key"],
    work: () => Promise<void>,
  ) {
    if (await this.cancel(c)) throw new Error("COMPOSITION_CANCELLED");
    await this.require(c);
    await this.db.jobStage.updateMany({
      where: {
        jobId: c.jobId,
        key,
        status: { in: [StageStatus.PENDING, StageStatus.FAILED] },
      },
      data: {
        status: StageStatus.RUNNING,
        startedAt: new Date(),
        failedAt: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    await work();
    if (key === "FINALIZE_COMPOSITION") return;
    await this.require(c);
    const progress = FINAL_COMPOSITION_STAGES.find(
      (s) => s.key === key,
    )!.progress;
    await this.db.jobStage.updateMany({
      where: {
        jobId: c.jobId,
        key,
        status: StageStatus.RUNNING,
        job: { currentAttemptId: c.attemptId, status: JobStatus.RUNNING },
      },
      data: {
        status: StageStatus.SUCCEEDED,
        progress,
        completedAt: new Date(),
      },
    });
    await this.db.processingJob.updateMany({
      where: {
        id: c.jobId,
        currentAttemptId: c.attemptId,
        status: JobStatus.RUNNING,
      },
      data: { progress, version: { increment: 1 } },
    });
  }
  async execute(c: Claim, signal: AbortSignal) {
    const root = resolve(this.config.tempDir);
    await mkdir(root, { recursive: true });
    const scratch = await mkdtemp(
        join(root, `${c.finalCompositionSetId}-${c.attemptId}-`),
      ),
      source = join(scratch, "source.mp4"),
      ass = join(scratch, "captions.ass"),
      output = join(scratch, "final.mp4");
    let brokerOutput: MediaArtifactResult | undefined;
    let probe: MediaProbe | undefined,
      sha = "",
      encodeMs = 0,
      key = "";
    try {
      const set = await this.db.finalCompositionSet.findUniqueOrThrow({
          where: { id: c.finalCompositionSetId },
          include: {
            renderedClip: { include: { artifact: true } },
            captionSet: { include: { cues: { orderBy: { sequence: "asc" } } } },
            reframePlanSet: {
              include: { keyframes: { orderBy: { sequence: "asc" } } },
            },
          },
        }),
        clip = set.renderedClip,
        cues = set.captionSet.cues as CompositionCue[],
        keyframes = set.reframePlanSet.keyframes as CompositionKeyframe[],
        hasAudio = clip.audioCodec !== null;
      await this.stage(c, "VALIDATE_INPUTS", async () => {
        if (
          set.status !== "BUILDING" ||
          set.captionSet.status !== "READY" ||
          set.reframePlanSet.status !== "READY" ||
          set.captionSet.renderedClipId !== clip.id ||
          set.reframePlanSet.renderedClipId !== clip.id
        )
          throw new MediaValidationError(
            "COMPOSITION_INPUT_NOT_READY",
            "Composition inputs are not READY or do not share lineage",
          );
        if (
          set.captionSet.timelineDurationMs !== clip.actualDurationMs ||
          set.reframePlanSet.sourceDurationMs !== clip.actualDurationMs
        )
          throw new MediaValidationError(
            "COMPOSITION_LINEAGE_MISMATCH",
            "Input timelines do not match the rendered clip",
          );
        const firstKeyframeSequence =
          set.reframePlanSet.keyframes[0]?.sequence ?? 0;
        if (
          keyframes.length < 1 ||
          set.reframePlanSet.keyframes.some(
            (k, index) =>
              k.sequence !== firstKeyframeSequence + index ||
              k.timestampMs < 0 ||
              k.timestampMs > clip.actualDurationMs ||
              k.cropX < 0 ||
              k.cropY < 0 ||
              k.cropWidth <= 0 ||
              k.cropHeight <= 0 ||
              k.cropX + k.cropWidth > clip.width ||
              k.cropY + k.cropHeight > clip.height ||
              (index > 0 &&
                k.timestampMs <=
                  set.reframePlanSet.keyframes[index - 1]!.timestampMs),
          )
        )
          throw new MediaValidationError(
            "COMPOSITION_PLAN_INVALID",
            "Reframe keyframes are invalid",
          );
        if (
          cues.some(
            (cue, index) =>
              cue.sequence !== (cues[0]?.sequence ?? 0) + index ||
              cue.startMs < 0 ||
              cue.endMs <= cue.startMs ||
              cue.endMs > clip.actualDurationMs ||
              (index > 0 && cue.startMs < cues[index - 1]!.startMs),
          )
        )
          throw new MediaValidationError(
            "COMPOSITION_CAPTIONS_INVALID",
            "Caption cues are invalid",
          );
      });
      await this.stage(c, "PREPARE_SOURCE", async () => {
        if (this.mediaBroker) return;
        await this.objects.downloadToFile(clip.artifact.storageKey, source);
        if ((await hashFile(source)) !== clip.sha256)
          throw new MediaValidationError(
            "SOURCE_INTEGRITY_MISMATCH",
            "Rendered clip does not match its canonical SHA-256",
          );
      });
      await this.stage(c, "BUILD_COMPOSITION_PLAN", async () => {
        await writeFile(
          ass,
          serializeAssCaptions(cues, this.config.profile),
          "utf8",
        );
      });
      await this.stage(c, "RENDER_FINAL_VIDEO", async () => {
        const started = Date.now(),
          args = buildFinalCompositionArgs(
            source,
            ass,
            output,
            hasAudio,
            clip.width,
            clip.height,
            keyframes,
            this.config.profile,
          );
        if (this.mediaBroker) brokerOutput = await materializeIsolatedMedia(this.objects, this.mediaBroker, { operation: 'composition',
          workspaceId: c.workspaceId, assetId: c.assetId, attemptId: c.attemptId, sha256: clip.sha256, timeoutMs: this.config.processTimeoutMs }, output, signal);
        else if (this.tools) await this.tools.render(args, signal);
        else
          await runProcess(this.config.ffmpegPath, args, {
            timeoutMs: this.config.processTimeoutMs,
            signal,
            maxOutputBytes: 262144,
          });
        encodeMs = Date.now() - started;
      });
      await this.stage(c, "VERIFY_FINAL_VIDEO", async () => {
        probe = brokerOutput ? parseFfprobeJson(brokerOutput.probe) : this.tools
          ? await this.tools.probe(output, signal)
          : await probeMedia(
              this.config.ffprobePath,
              output,
              this.config.processTimeoutMs,
              signal,
            );
        validateFinalComposition(
          probe,
          clip.actualDurationMs,
          hasAudio,
          this.config.profile,
        );
        sha = await hashFile(output);
      });
      await this.stage(c, "PERSIST_FINAL_ARTIFACT", async () => {
        await this.require(c);
        key = finalSocialVideoStorageKey(
          c.workspaceId,
          c.finalCompositionSetId,
        );
        key = attemptArtifactKey(key, c.attemptId, sha);
        await this.objects.putFile(key, output, "video/mp4", signal);
        const metadata = await this.objects.getObjectMetadata(key);
        if (metadata.sizeBytes !== probe!.sizeBytes)
          throw new MediaValidationError(
            "FINAL_ARTIFACT_INVALID",
            "Stored final video size differs from verified output",
          );
      });
      await this.stage(c, "FINALIZE_COMPOSITION", async () => {
        await this.require(c);
        const version = (
            brokerOutput ? brokerOutput.executionVersion : this.tools
              ? await this.tools.version()
              : ((
                  await runProcess(this.config.ffmpegPath, ["-version"], {
                    timeoutMs: 10000,
                  })
                ).stdout.split(/\r?\n/)[0] ?? "ffmpeg unknown")
          ).slice(0, 255),
          now = new Date();
        await this.db.$transaction(async (tx) => {
          await lockMediaResult(tx,c,'STALE_COMPOSITION_CLAIM');
          const artifact = await tx.artifact.upsert({
            where: {
              jobId_type_artifactKey: {
                jobId: c.jobId,
                type: "FINAL_SOCIAL_VIDEO",
                artifactKey: `composition:${c.finalCompositionSetId}`,
              },
            },
            update: {},
            create: {
              workspaceId: c.workspaceId,
              jobId: c.jobId,
              videoAssetId: c.assetId,
              type: "FINAL_SOCIAL_VIDEO",
              artifactKey: `composition:${c.finalCompositionSetId}`,
              storageProvider: "s3-compatible",
              storageKey: key,
              contentType: "video/mp4",
              sizeBytes: BigInt(probe!.sizeBytes),
              sha256: sha,
              sourceSha256: clip.sha256,
              processingVersion: brokerOutput ? `${set.compositionVersion}|${brokerOutput.executionVersion}` : set.compositionVersion,
            },
          });
          await tx.finalRenderedVideo.upsert({
            where: { finalCompositionSetId: set.id },
            update: {},
            create: {
              finalCompositionSetId: set.id,
              artifactId: artifact.id,
              workspaceId: c.workspaceId,
              width: probe!.width,
              height: probe!.height,
              durationMs: probe!.durationMs,
              videoCodec: probe!.videoCodec,
              audioCodec: probe!.audioCodec ?? null,
              pixelFormat: probe!.pixelFormat ?? "",
              frameRate: probe!.frameRate,
              fileSizeBytes: BigInt(probe!.sizeBytes),
              sha256: sha,
              encodeDurationMs: encodeMs,
            },
          });
          await tx.jobStage.updateMany({
            where: {
              jobId: c.jobId,
              key: "FINALIZE_COMPOSITION",
              status: StageStatus.RUNNING,
            },
            data: {
              status: StageStatus.SUCCEEDED,
              progress: 100,
              completedAt: now,
            },
          });
          await tx.finalCompositionSet.update({
            where: { id: set.id },
            data: {
              status: "READY",
              ffmpegVersion: version,
              completedAt: now,
              failureCode: null,
              failureMessage: null,
            },
          });
          await tx.processingJob.update({
            where: { id: c.jobId },
            data: {
              status: JobStatus.SUCCEEDED,
              progress: 100,
              completedAt: now,
              currentAttemptId: null,
              result: {
                finalCompositionSetId: set.id,
                finalRenderedVideoSha256: sha,
              },
              version: { increment: 1 },
            },
          });
          await tx.jobAttempt.update({
            where: { id: c.attemptId },
            data: { status: AttemptStatus.SUCCEEDED, finishedAt: now },
          });
        });
      });
    } catch (error) {
      if (await this.cancel(c)) return;
      if (
        error instanceof Error &&
        (error.message === "STALE_COMPOSITION_CLAIM" ||
          error.message === "COMPOSITION_CANCELLED")
      )
        return;
      const code =
          error instanceof MediaValidationError
            ? error.code
            : "FINAL_COMPOSITION_FAILED",
        message = (
          error instanceof Error ? error.message : "Final composition failed"
        ).slice(0, 1000),
        now = new Date();
      await this.db.$transaction([
        this.db.jobStage.updateMany({
          where: { jobId: c.jobId, status: StageStatus.RUNNING },
          data: {
            status: StageStatus.FAILED,
            failedAt: now,
            errorCode: code,
            errorMessage: message,
          },
        }),
        this.db.processingJob.updateMany({
          where: {
            id: c.jobId,
            currentAttemptId: c.attemptId,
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
        }),
        this.db.jobAttempt.updateMany({
          where: { id: c.attemptId, status: AttemptStatus.RUNNING },
          data: {
            status: AttemptStatus.FAILED,
            finishedAt: now,
            errorCode: code,
            errorMessage: message,
          },
        }),
        this.db.finalCompositionSet.updateMany({
          where: { id: c.finalCompositionSetId, status: "BUILDING" },
          data: {
            status: "FAILED",
            failureCode: code,
            failureMessage: message,
          },
        }),
      ]);
      this.log.error(
        {
          jobId: c.jobId,
          finalCompositionSetId: c.finalCompositionSetId,
          errorCode: code,
        },
        "final composition failed",
      );
    } finally {
      await discardUnpublishedAttempt(this.db,this.objects,key,c.attemptId);
      await rm(scratch, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
}
async function hashFile(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest("hex");
}
