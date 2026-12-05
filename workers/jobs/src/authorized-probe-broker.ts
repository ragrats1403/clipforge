import type { FileHandle } from 'node:fs/promises';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';
import { MediaValidationError } from '@clip/video-engine';
import type { ProbeBroker, ProbeIdentity } from '@clip/video-engine/isolated-probe';
import { authorizeMediaAttempt } from './media-authorization.js';
import { withSealedMediaInput } from './sealed-media-input.js';
import { authorizeImportProbe } from './import-probe-authorization.js';

/** Trusted host implementation must seal this descriptor into its own read-only
 * input mount before parsing. It must settle only after executor teardown, even
 * on cancellation. A worker scratch path never crosses this boundary. */
export interface SealedProbeExecutor {
  probe(input: FileHandle, identity: ProbeIdentity, timeoutMs: number, signal: AbortSignal): Promise<string>;
}

/** Broker service core. workerId must come from authenticated peer mapping,
 * never from a submitted request. No default/native-unconfined executor exists. */
export class AuthorizedProbeBroker implements ProbeBroker {
  constructor(
    private readonly db: PrismaClient,
    private readonly objects: ObjectStorageProvider,
    private readonly workerId: string,
    private readonly stagingRoot: string,
    private readonly maxUploadBytes: number,
    private readonly maxTimeoutMs: number,
    private readonly executor?: SealedProbeExecutor,
  ) {
    if (!workerId || !Number.isSafeInteger(maxUploadBytes) || maxUploadBytes <= 0 ||
        !Number.isSafeInteger(maxTimeoutMs) || maxTimeoutMs <= 0 || maxTimeoutMs > 2147483647)
      throw new Error('INVALID_PROBE_POLICY');
  }

  private async authorize(identity: ProbeIdentity) {
    try { return (await authorizeMediaAttempt(this.db, this.workerId, identity, 'probe', this.maxUploadBytes)).source; }
    catch (error) {
      if (!(error instanceof Error) || error.message !== 'MEDIA_NOT_AUTHORIZED') throw error;
      return authorizeImportProbe(this.db, this.workerId, identity, this.maxUploadBytes);
    }
  }

  async probe(request: ProbeIdentity & { operation: 'probe'; timeoutMs: number }, signal?: AbortSignal): Promise<string> {
    try { return await this.executeProbe(request, signal); }
    catch (error) {
      if (error instanceof MediaValidationError) throw error;
      throw new MediaValidationError('UNREADABLE_MEDIA', 'Authorized isolated probe failed');
    }
  }

  private async executeProbe(request: ProbeIdentity & { operation: 'probe'; timeoutMs: number }, signal?: AbortSignal): Promise<string> {
    // Validate independently of the worker client. Never spread unvalidated
    // input into storage, process, or database arguments.
    if (Object.keys(request).sort().join(',') !== 'assetId,attemptId,operation,sha256,timeoutMs,workspaceId' ||
        request.operation !== 'probe' ||
        ![request.workspaceId, request.assetId, request.attemptId].every(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)) ||
        typeof request.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(request.sha256) ||
        !Number.isSafeInteger(request.timeoutMs) || request.timeoutMs <= 0 || request.timeoutMs > this.maxTimeoutMs)
      throw new MediaValidationError('MEDIA_PATH_NOT_ALLOWED', 'Invalid isolated media request');
    if (!this.executor) throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media executor is unavailable');
    const identity = { workspaceId: request.workspaceId, assetId: request.assetId,
      attemptId: request.attemptId, sha256: request.sha256 };
    const deadline = AbortSignal.timeout(request.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      combined.throwIfAborted();
      const source = await this.authorize(identity);
      return await withSealedMediaInput(this.objects, this.stagingRoot, source, identity.sha256, combined, async input => {
      await this.authorize(identity);
      combined.throwIfAborted();
      let output: string;
      try { output = await this.executor!.probe(input, identity, request.timeoutMs, combined); }
      catch { throw new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Trusted media executor failed'); }
      combined.throwIfAborted();
      await this.authorize(identity);
      combined.throwIfAborted();
      if (typeof output !== 'string' || Buffer.byteLength(output) > 262144) throw new Error('PROBE_OUTPUT_LIMIT');
      return output;
      });
    } catch (error) {
      if (error instanceof MediaValidationError && error.code === 'MEDIA_ISOLATION_UNAVAILABLE') throw error;
      throw new MediaValidationError('UNREADABLE_MEDIA', 'Authorized isolated probe failed');
    }
  }
}
