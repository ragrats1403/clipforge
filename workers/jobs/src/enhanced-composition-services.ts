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
import {
  CAPTION_PRESENTATION_PROFILES,
  buildCaptionPresentation,
  serializeCaptionPresentationAss,
  type PresentationCueInput,
  type PresentationSourceWord,
} from "@clip/caption-engine";
import type { ObjectStorageProvider } from "@clip/storage";
import {
  ENHANCED_COMPOSITION_STAGES,
  enhancedSocialVideoStorageKey,
  queueMessageSchema,
  type QueueMessage,
} from "@clip/shared";
import {
  buildFinalCompositionArgs,
  MediaValidationError,
  probeMedia,
  runProcess,
  validateFinalComposition,
  parseFfprobeJson,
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
  enhancedCompositionSetId: string;
  attemptId: string;
  workerId: string;
};
export interface EnhancedCompositionTools {
  render(args: string[], signal: AbortSignal): Promise<void>;
  probe(path: string, signal: AbortSignal): Promise<MediaProbe>;
  version(): Promise<string>;
}
export class EnhancedCompositionJobProcessor {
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
      encoderThreads: number;
      profile: FinalCompositionProfile;
    },
    private readonly log: Logger,
    private readonly tools?: EnhancedCompositionTools,
    private readonly mediaBroker?: MediaOperationBroker,
  ) {}
  async claim(raw: QueueMessage): Promise<Claim | null> {
    const m = queueMessageSchema.parse(raw);
    if (m.jobType !== "ENHANCED_VIDEO_COMPOSITION") return null;
    return this.db.$transaction(async (tx) => {
      const changed = await tx.processingJob.updateMany({
        where: {
          id: m.jobId,
          workspaceId: m.workspaceId,
          videoAssetId: m.assetId,
          enhancedCompositionSetId: m.enhancedCompositionSetId,
          type: "ENHANCED_VIDEO_COMPOSITION",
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
    if (!(await this.owns(c)))
      throw new Error("STALE_ENHANCED_COMPOSITION_CLAIM");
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
      await tx.enhancedCompositionSet.updateMany({
        where: { id: c.enhancedCompositionSetId, status: "BUILDING" },
        data: {
          status: "CANCELLED",
          failureCode: "CANCELLED",
          failureMessage: "Enhanced composition was cancelled",
        },
      });
      return true;
    });
  }
  private async stage(
    c: Claim,
    key: (typeof ENHANCED_COMPOSITION_STAGES)[number]["key"],
    work: () => Promise<void>,
  ) {
    if (await this.cancel(c)) throw new Error("ENHANCED_COMPOSITION_CANCELLED");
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
    if (key === "FINALIZE_ENHANCED_COMPOSITION") return;
    await this.require(c);
    const progress = ENHANCED_COMPOSITION_STAGES.find(
      (stage) => stage.key === key,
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
        join(root, `${c.enhancedCompositionSetId}-${c.attemptId}-`),
      ),
      source = join(scratch, "source.mp4"),
      ass = join(scratch, "presentation.ass"),
      output = join(scratch, "final.mp4");
    let brokerOutput: MediaArtifactResult | undefined;
    let probe: MediaProbe | undefined,
      sha = "",
      encodeMs = 0,
      key = "",
      highlightableWordCount = 0,
      fallbackCueCount = 0;
    try {
      const set = await this.db.enhancedCompositionSet.findUniqueOrThrow({
          where: { id: c.enhancedCompositionSetId },
          include: {
            renderedClip: {
              include: {
                artifact: true,
                finalClipSelection: { include: { selectionSet: true } },
              },
            },
            captionSet: { include: { cues: { orderBy: { sequence: "asc" } } } },
            reframePlanSet: {
              include: { keyframes: { orderBy: { sequence: "asc" } } },
            },
          },
        }),
        clip = set.renderedClip,
        cues = set.captionSet.cues,
        keyframes = set.reframePlanSet.keyframes as CompositionKeyframe[],
        transcriptId = set.captionSet.transcriptId,
        words = await this.db.transcriptWord.findMany({
          where: { transcriptId },
          orderBy: { index: "asc" },
        }),
        hasAudio = clip.audioCodec !== null,
        profile = CAPTION_PRESENTATION_PROFILES[set.presentationProfile];
      await this.stage(c, "VALIDATE_INPUTS", async () => {
        if (
          set.status !== "BUILDING" ||
          set.captionSet.status !== "READY" ||
          set.reframePlanSet.status !== "READY" ||
          set.captionSet.renderedClipId !== clip.id ||
          set.reframePlanSet.renderedClipId !== clip.id
        )
          throw new MediaValidationError(
            "ENHANCED_COMPOSITION_INPUT_NOT_READY",
            "Enhanced composition inputs are not READY or do not share lineage",
          );
        if (
          set.captionSet.timelineDurationMs !== clip.actualDurationMs ||
          set.reframePlanSet.sourceDurationMs !== clip.actualDurationMs
        )
          throw new MediaValidationError(
            "ENHANCED_COMPOSITION_LINEAGE_MISMATCH",
            "Input timelines do not match",
          );
        const firstKeyframeSequence =
          set.reframePlanSet.keyframes[0]?.sequence ?? 0;
        if (
          keyframes.length < 1 ||
          set.reframePlanSet.keyframes.some(
            (frame, index) =>
              frame.sequence !== firstKeyframeSequence + index ||
              frame.timestampMs < 0 ||
              frame.timestampMs > clip.actualDurationMs ||
              frame.cropX < 0 ||
              frame.cropY < 0 ||
              frame.cropWidth <= 0 ||
              frame.cropHeight <= 0 ||
              frame.cropX + frame.cropWidth > clip.width ||
              frame.cropY + frame.cropHeight > clip.height ||
              (index > 0 &&
                frame.timestampMs <=
                  set.reframePlanSet.keyframes[index - 1]!.timestampMs),
          )
        )
          throw new MediaValidationError(
            "ENHANCED_COMPOSITION_PLAN_INVALID",
            "Reframe keyframes are invalid",
          );
        const firstSequence = cues[0]?.sequence ?? 0;
        if (
          cues.some(
            (cue, index) =>
              cue.sequence !== firstSequence + index ||
              cue.startMs < 0 ||
              cue.endMs <= cue.startMs ||
              cue.endMs > clip.actualDurationMs ||
              (index > 0 && cue.startMs < cues[index - 1]!.startMs),
          )
        )
          throw new MediaValidationError(
            "ENHANCED_CAPTIONS_INVALID",
            "Caption cues are invalid",
          );
      });
      await this.stage(c, "PREPARE_SOURCE", async () => {
        if (this.mediaBroker) return;
        await this.objects.downloadToFile(clip.artifact.storageKey, source);
        if ((await hashFile(source)) !== clip.sha256)
          throw new MediaValidationError(
            "SOURCE_INTEGRITY_MISMATCH",
            "Phase 1G rendered clip SHA-256 mismatch",
          );
      });
      let presentation: ReturnType<typeof buildCaptionPresentation> | undefined;
      await this.stage(c, "BUILD_CAPTION_PRESENTATION", async () => {
        presentation = buildCaptionPresentation(
          cues as PresentationCueInput[],
          words as PresentationSourceWord[],
          clip.requestedStartMs,
          clip.actualDurationMs,
          profile,
        );
        highlightableWordCount = presentation.highlightableWordCount;
        fallbackCueCount = presentation.fallbackCueCount;
        await writeFile(
          ass,
          serializeCaptionPresentationAss(presentation),
          "utf8",
        );
      });
      await this.stage(c, "BUILD_COMPOSITION_PLAN", async () => {
        if (!presentation || presentation.cueCount !== cues.length)
          throw new MediaValidationError(
            "CAPTION_PRESENTATION_INVALID",
            "Caption presentation could not be built",
          );
      });
      await this.stage(c, "RENDER_ENHANCED_VIDEO", async () => {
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
          ),
          renderArgs = [
            ...args.slice(0, -1),
            "-threads",
            String(this.config.encoderThreads),
            args.at(-1)!,
          ];
        if (this.mediaBroker) brokerOutput = await materializeIsolatedMedia(this.objects, this.mediaBroker, { operation: 'enhanced-composition',
          workspaceId: c.workspaceId, assetId: c.assetId, attemptId: c.attemptId, sha256: clip.sha256, timeoutMs: this.config.processTimeoutMs }, output, signal);
        else if (this.tools) await this.tools.render(renderArgs, signal);
        else
          await runProcess(this.config.ffmpegPath, renderArgs, {
            timeoutMs: this.config.processTimeoutMs,
            signal,
            maxOutputBytes: 262144,
          });
        encodeMs = Date.now() - started;
      });
      await this.stage(c, "VERIFY_ENHANCED_VIDEO", async () => {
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
      await this.stage(c, "PERSIST_ENHANCED_ARTIFACT", async () => {
        await this.require(c);
        key = enhancedSocialVideoStorageKey(
          c.workspaceId,
          c.enhancedCompositionSetId,
        );
        key = attemptArtifactKey(key, c.attemptId, sha);
        await this.objects.putFile(key, output, "video/mp4", signal);
        if (
          (await this.objects.getObjectMetadata(key)).sizeBytes !==
          probe!.sizeBytes
        )
          throw new MediaValidationError(
            "ENHANCED_ARTIFACT_INVALID",
            "Stored enhanced video size differs from verified output",
          );
      });
      await this.stage(c, "FINALIZE_ENHANCED_COMPOSITION", async () => {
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
          await lockMediaResult(tx,c,'STALE_ENHANCED_COMPOSITION_CLAIM');
          const artifact = await tx.artifact.upsert({
            where: {
              jobId_type_artifactKey: {
                jobId: c.jobId,
                type: "FINAL_ENHANCED_SOCIAL_VIDEO",
                artifactKey: `enhanced:${set.id}`,
              },
            },
            update: {},
            create: {
              workspaceId: c.workspaceId,
              jobId: c.jobId,
              videoAssetId: c.assetId,
              type: "FINAL_ENHANCED_SOCIAL_VIDEO",
              artifactKey: `enhanced:${set.id}`,
              storageProvider: "s3-compatible",
              storageKey: key,
              contentType: "video/mp4",
              sizeBytes: BigInt(probe!.sizeBytes),
              sha256: sha,
              sourceSha256: clip.sha256,
              processingVersion: brokerOutput ? `${set.compositionVersion}|${brokerOutput.executionVersion}` : set.compositionVersion,
            },
          });
          await tx.enhancedRenderedVideo.upsert({
            where: { enhancedCompositionSetId: set.id },
            update: {},
            create: {
              enhancedCompositionSetId: set.id,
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
              realTimeFactor: encodeMs / clip.actualDurationMs,
            },
          });
          await tx.jobStage.updateMany({
            where: {
              jobId: c.jobId,
              key: "FINALIZE_ENHANCED_COMPOSITION",
              status: StageStatus.RUNNING,
            },
            data: {
              status: StageStatus.SUCCEEDED,
              progress: 100,
              completedAt: now,
            },
          });
          await tx.enhancedCompositionSet.update({
            where: { id: set.id },
            data: {
              status: "READY",
              highlightableWordCount,
              fallbackCueCount,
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
              result: { enhancedCompositionSetId: set.id, sha256: sha },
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
        (error.message === "STALE_ENHANCED_COMPOSITION_CLAIM" ||
          error.message === "ENHANCED_COMPOSITION_CANCELLED")
      )
        return;
      const code =
          error instanceof MediaValidationError
            ? error.code
            : "ENHANCED_COMPOSITION_FAILED",
        message = (
          error instanceof Error ? error.message : "Enhanced composition failed"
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
        this.db.enhancedCompositionSet.updateMany({
          where: { id: c.enhancedCompositionSetId, status: "BUILDING" },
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
          enhancedCompositionSetId: c.enhancedCompositionSetId,
          errorCode: code,
        },
        "enhanced composition failed",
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
