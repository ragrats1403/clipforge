import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';
import { thumbnailTimestampSeconds } from '@clip/shared';
import { MediaValidationError, validateRenderedClip, validateFinalComposition, type ClipRenderProfile } from '@clip/video-engine';
import { MEDIA_OPERATIONS_VERSION, parseMediaOperation, operationArtifactPrefix, validateOperationProbe,
  validateMediaArtifact, type MediaOperationBroker, type MediaOperationRequest, type MediaArtifactResult } from '@clip/video-engine/isolated-media';
import { authorizeMediaAttempt } from './media-authorization.js';
import { withSealedMediaInput } from './sealed-media-input.js';
import { assertIsolatedRenderProfile, operationOutput, type MediaExecutionPlan, type DerivedMediaPolicy } from './media-operation-plan.js';
import { authorizeDerivedMedia } from './derived-media-authorization.js';
import type { SealedMediaExecutor } from './native-media-executor.js';

/** Same host principal/DB/storage boundary as v1. Worker requests contain identity
 * and a selection ID only. All ranges, encoder settings and publication keys are
 * derived here. Attempt-scoped immutable keys cannot overwrite canonical results. */
export class AuthorizedMediaBroker implements MediaOperationBroker {
  private used = false;
  constructor(private readonly db: PrismaClient, private readonly objects: ObjectStorageProvider,
    private readonly workerId: string, private readonly stagingRoot: string, private readonly maxInputBytes: number,
    private readonly maxTimeoutMs: number, private readonly maxOutputBytes: number, private readonly profile: ClipRenderProfile,
    private readonly executor?: SealedMediaExecutor, private readonly operationId: string = randomUUID(),
    private readonly derivedPolicy?: DerivedMediaPolicy) {
    assertIsolatedRenderProfile(profile);
    if (!workerId || !Number.isSafeInteger(maxInputBytes) || maxInputBytes <= 0 ||
        !Number.isSafeInteger(maxTimeoutMs) || maxTimeoutMs <= 0 || maxTimeoutMs > 2147483647 ||
        !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < profile.maxOutputBytes ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId))
      throw new Error('INVALID_MEDIA_POLICY');
  }

  private async decision(request: MediaOperationRequest) {
    if (request.operation === 'reframe-frame' || request.operation === 'composition' || request.operation === 'enhanced-composition' || request.operation === 'clip-edit')
      return authorizeDerivedMedia(this.db, this.workerId, request, this.maxInputBytes, this.derivedPolicy);
    const value = await authorizeMediaAttempt(this.db, this.workerId, request, request.operation, this.maxInputBytes,
      request.operation === 'audio-window' ? request.artifactId : undefined);
    const asset = value.attempt.job.videoAsset!, metadata = asset.metadata[0];
    if (!metadata || metadata.sourceSha256 !== asset.sha256 ||
        !Number.isSafeInteger(Number(metadata.durationMs)) || Number(metadata.durationMs) <= 0 || Number(metadata.durationMs) > 86400000)
      throw new Error('MEDIA_NOT_AUTHORIZED');
    const plan: MediaExecutionPlan = { version: MEDIA_OPERATIONS_VERSION, operation: request.operation,
      maxOutputBytes: this.profile.maxOutputBytes };
    if (request.operation === 'thumbnail') plan.timestampMs = Math.round(thumbnailTimestampSeconds(Number(metadata.durationMs)/1000)*1000);
    if (request.operation === 'audio-window') {
      if (request.endMs > Number(metadata.durationMs)) throw new Error('MEDIA_NOT_AUTHORIZED');
      plan.startMs = request.startMs; plan.endMs = request.endMs;
      plan.maxOutputBytes = Math.min(plan.maxOutputBytes, Math.ceil((request.endMs-request.startMs)*32)+65536);
    }
    if (request.operation === 'clip') {
      const set = value.attempt.job.clipRenderSet!;
      const selection = set.finalSelectionSet.selections.find(row => row.id === request.selectionId &&
        row.workspaceId === request.workspaceId && row.selectionSetId === set.finalSelectionSetId);
      if (!selection || selection.finalStartMs < 0 || selection.finalEndMs <= selection.finalStartMs ||
          selection.finalEndMs > Number(metadata.durationMs)) throw new Error('MEDIA_NOT_AUTHORIZED');
      Object.assign(plan, { startMs: selection.finalStartMs, endMs: selection.finalEndMs,
        hasAudio: metadata.audioStreamCount > 0, crf: this.profile.crf, preset: this.profile.preset,
        audioBitrate: this.profile.audioBitrate, audioSampleRate: this.profile.audioSampleRate, maxDimension: this.profile.maxDimension });
    }
    return { source: value.source, plan, durationMs: Number(metadata.durationMs), composition: false as const,
      fence: JSON.stringify({ jobId: value.attempt.jobId, source: value.source, plan,
        metadataId: metadata.id, sourceSha256: metadata.sourceSha256, durationMs: String(metadata.durationMs),
        renderFingerprint: value.attempt.job.clipRenderSet?.configurationFingerprint }) };
  }

  async transform(value: MediaOperationRequest, signal?: AbortSignal): Promise<MediaArtifactResult> {
    const request = parseMediaOperation(value, this.maxTimeoutMs);
    if (!this.executor) throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media executor is unavailable');
    if (this.used) throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Media operation is already consumed');
    this.used = true;
    const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(request.timeoutMs)]) : AbortSignal.timeout(request.timeoutMs);
    const until = performance.now()+request.timeoutMs;
    const remaining = () => { combined.throwIfAborted(); const ms = Math.floor(until-performance.now());
      if (ms <= 0) throw new Error('MEDIA_DEADLINE'); return ms; };
    let published: string | undefined;
    try {
      combined.throwIfAborted(); const initial = await this.decision(request);
      const planBytes=Buffer.byteLength(JSON.stringify(initial.plan));
      if(planBytes>1048576 || initial.source.sizeBytes+planBytes+Buffer.byteLength(initial.plan.captions??'')>this.maxInputBytes)
        throw new Error('MEDIA_INPUT_BOUND');
      const revalidate = async () => { combined.throwIfAborted();
        if ((await this.decision(request)).fence !== initial.fence) throw new Error('MEDIA_LINEAGE_CHANGED');
        combined.throwIfAborted(); };
      return await withSealedMediaInput(this.objects, this.stagingRoot, initial.source, request.sha256, combined, async (input, scratch) => {
        await revalidate();
        const path = join(scratch, 'result.media');
        const output = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), 0o600);
        try {
          const artifact = await this.executor!.transform(input, output, { workspaceId: request.workspaceId,
            assetId: request.assetId, attemptId: request.attemptId, sha256: request.sha256 }, initial.plan, remaining(), combined);
          await revalidate(); const info = await output.stat(), named = await lstat(path);
          if (!info.isFile() || info.nlink !== 1 || !named.isFile() || named.isSymbolicLink() ||
              info.dev !== named.dev || info.ino !== named.ino || info.size <= 0 || info.size > this.maxOutputBytes ||
              info.size > initial.plan.maxOutputBytes || artifact.bytes !== info.size)
            throw new Error('MEDIA_OUTPUT_INVALID');
          const hash = createHash('sha256');
          for await (const chunk of output.createReadStream({ autoClose: false, start: 0, end: info.size-1 })) {
            combined.throwIfAborted(); hash.update(chunk);
          }
          const sha256 = hash.digest('hex'); if (sha256 !== artifact.sha256) throw new Error('MEDIA_OUTPUT_CHANGED');
          await chmod(path, 0o400);
          const verifyOutput = async () => {
            const current = await output.stat(), entry = await lstat(path);
            if (!entry.isFile() || entry.isSymbolicLink() || current.nlink !== 1 || entry.nlink !== 1 ||
                current.dev !== info.dev || current.ino !== info.ino || entry.dev !== info.dev || entry.ino !== info.ino ||
                current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== entry.ctimeMs)
              throw new Error('MEDIA_OUTPUT_CHANGED');
            const digest = createHash('sha256');
            for await (const chunk of output.createReadStream({ autoClose: false, start: 0, end: info.size-1 })) {
              combined.throwIfAborted(); digest.update(chunk);
            }
            if (digest.digest('hex') !== sha256) throw new Error('MEDIA_OUTPUT_CHANGED');
          };
          const probe = await this.executor!.probeOutput(output, { workspaceId: request.workspaceId, assetId: request.assetId,
            attemptId: request.attemptId, sha256 }, remaining(), combined);
          await verifyOutput();
          const metadata = validateOperationProbe(request.operation, probe, info.size);
          if (initial.composition) validateFinalComposition(metadata!, initial.durationMs, initial.plan.hasAudio!, this.derivedPolicy!.profile);
          if (request.operation === 'clip') validateRenderedClip(metadata!, initial.plan.endMs!-initial.plan.startMs!, this.profile);
          if (request.operation === 'proxy' && Math.abs(metadata!.durationMs-initial.durationMs) > 2000)
            throw new Error('MEDIA_OUTPUT_DURATION');
          if ((request.operation === 'audio' || request.operation === 'audio-window') &&
              Math.abs(Number(JSON.parse(probe).format.duration)*1000-(request.operation === 'audio-window' ? request.endMs-request.startMs : initial.durationMs)) >
              (request.operation === 'audio-window' ? 50 : 1000))
            throw new Error('MEDIA_OUTPUT_DURATION');
          await revalidate();
          const format = operationOutput[request.operation];
          published = `${operationArtifactPrefix(request)}${this.operationId}/${sha256}.${format.extension}`;
          const stored = await this.objects.putFile(published, path, format.contentType, combined);
          if (stored.sizeBytes !== info.size) throw new Error('MEDIA_PUBLICATION_CHANGED');
          await verifyOutput();
          await revalidate();
          const result = { operation: request.operation, storageKey: published, sha256, sizeBytes: info.size,
            contentType: format.contentType, probe, executionVersion: artifact.executionVersion };
          validateMediaArtifact(request, result); return result;
        } finally { await output.close(); }
      });
    } catch (error) {
      if (published) await this.objects.deleteObject(published, AbortSignal.timeout(5000)).catch(() => undefined);
      if (error instanceof MediaValidationError) throw error;
      throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Authorized isolated media operation failed');
    }
  }
}
