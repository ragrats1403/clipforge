import { randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import type { ProbeIdentity } from '@clip/video-engine/isolated-probe';
import { MEDIA_OPERATIONS_VERSION } from '@clip/video-engine/isolated-media';
import { invokeNativeRuntime, type NativeExecutorConfig } from './native-probe-executor.js';
import type { MediaExecutionPlan } from './media-operation-plan.js';

export interface SealedMediaExecutor {
  transform(input: FileHandle, output: FileHandle, identity: ProbeIdentity, plan: MediaExecutionPlan,
    timeoutMs: number, signal: AbortSignal): Promise<{ bytes: number; sha256: string; executionVersion: string }>;
  probeOutput(input: FileHandle, identity: ProbeIdentity, timeoutMs: number, signal: AbortSignal): Promise<string>;
}

/** Trusted host bridge. Neither the worker nor the container sees a host output
 * pathname or output FD. The runtime copies from quota-controlled scratch only
 * after the confined process exits; broker validation precedes publication. */
export class NativeMediaExecutor implements SealedMediaExecutor {
  constructor(private readonly config: NativeExecutorConfig, private readonly id: string, private readonly workerId: string) {}
  async transform(input: FileHandle, output: FileHandle, identity: ProbeIdentity, plan: MediaExecutionPlan,
    timeoutMs: number, signal: AbortSignal) {
    const result = await invokeNativeRuntime(this.config, 'execute',
      { id: this.id, identity, timeoutMs, workerId: this.workerId, mediaOperation: plan }, input, signal, output);
    if (result.artifact?.version !== MEDIA_OPERATIONS_VERSION || !Number.isSafeInteger(result.artifact.bytes) ||
        result.artifact.bytes <= 0 || !/^[a-f0-9]{64}$/.test(result.artifact.sha256) ||
        !/^sha256:[a-f0-9]{64}$/.test(result.artifact.image)) throw new Error('NATIVE_MEDIA_ARTIFACT_INVALID');
    return { ...result.artifact, executionVersion: `${MEDIA_OPERATIONS_VERSION}@${result.artifact.image}` };
  }
  async probeOutput(input: FileHandle, identity: ProbeIdentity, timeoutMs: number, signal: AbortSignal) {
    const result = await invokeNativeRuntime(this.config, 'execute',
      { id: randomUUID(), identity, timeoutMs, workerId: this.workerId, derivedProbe: true }, input, signal);
    if (typeof result.output !== 'string') throw new Error('NATIVE_MEDIA_PROBE_INVALID');
    return result.output;
  }
}
