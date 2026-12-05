import { spawn } from 'node:child_process';
import type { FileHandle } from 'node:fs/promises';
import type { ProbeIdentity } from '@clip/video-engine/isolated-probe';
import { MediaValidationError } from '@clip/video-engine';
import type { SealedProbeExecutor } from './authorized-probe-broker.js';

export interface NativeExecutorConfig { python: string; script: string; policy: string; timeoutMs: number; cleanupTimeoutMs: number }

/** Static diagnostic vocabulary only: parser text, paths, credentials and media
 * contents never cross into operator logs. Raw capture is capped separately. */
export function sanitizedNativeStderr(raw: Buffer): string {
  const text = raw.subarray(0, 4096).toString('utf8');
  const lines: string[] = [];
  if (text.includes('_enter_buffered_busy')) lines.push('Fatal Python error: _enter_buffered_busy [details redacted]');
  if (text.includes('Traceback (most recent call last):')) lines.push('Python traceback [frames redacted]');
  if (/MemoryError|out of memory|oom-kill/i.test(text)) lines.push('Memory failure diagnostic [details redacted]');
  if (/permission denied/i.test(text)) lines.push('Permission denied [details redacted]');
  for (const line of text.split('\n')) {
    if (lines.length >= 8) break;
    try {
      const value = JSON.parse(line);
      if (value?.kind !== 'executorFailure' || !value.data || typeof value.data !== 'object') continue;
      const data = value.data;
      const integer = (v: unknown) => Number.isSafeInteger(v) ? v : null;
      const allowed = ['RESOURCE_UNAVAILABLE','THREAD_CREATE_FAILED','ENCODER_OPEN_FAILED','UNKNOWN_ENCODER',
        'PERMISSION_DENIED','OPERATION_NOT_PERMITTED','INVALID_ARGUMENT','MISSING_FILE','HEADER_WRITE_FAILED',
        'FILTER_INIT_FAILED','NOT_IMPLEMENTED','NO_SPACE','EXECUTOR_ENTRY_FAILED','OUT_OF_MEMORY'];
      lines.push(JSON.stringify({ kind: 'executorFailure', data: {
        containerExitCode: integer(data.containerExitCode), cliExitCode: integer(data.cliExitCode),
        cliSignal: integer(data.cliSignal), oomKilled: data.oomKilled === true,
        stderrBytes: integer(data.stderrBytes),
        stderrSha256: typeof data.stderrSha256 === 'string' && /^[a-f0-9]{64}$/.test(data.stderrSha256) ? data.stderrSha256 : null,
        stderrCategories: allowed.filter(code => Array.isArray(data.stderrCategories) && data.stderrCategories.includes(code)),
      } }));
    } catch { /* Unrecognized child text never enters operator evidence. */ }
  }
  if (text && !lines.length) lines.push('[unrecognized child stderr redacted]');
  return lines.join('\n').slice(0, 2048);
}

/** This adapter runs only in the trusted Linux host service. Worker callers
 * cannot choose this executable, policy, inherited descriptor or operation ID. */
export class NativeProbeExecutor implements SealedProbeExecutor {
  constructor(private readonly config: NativeExecutorConfig, private readonly id: string, private readonly workerId: string) {}
  probe(input: FileHandle, identity: ProbeIdentity, timeoutMs: number, signal: AbortSignal): Promise<string> {
    return invokeNativeRuntime(this.config, 'execute', { id: this.id, identity, timeoutMs, workerId: this.workerId }, input, signal)
      .then(value => {
        if (typeof value.output !== 'string') throw new Error('NATIVE_EXECUTOR_FAILED');
        return value.output;
      });
  }
}

export function invokeNativeRuntime(config: NativeExecutorConfig, mode: 'check' | 'check-media' | 'ready' | 'execute',
  payload?: object, input?: FileHandle, signal?: AbortSignal, artifactOutput?: FileHandle): Promise<{
    output?: string; ready?: boolean; version?: string; operationsVersion?: string;
    artifact?: { bytes: number; sha256: string; version: string; image: string };
  }> {
  if (process.platform !== 'linux' || process.getuid?.() !== 0)
    return Promise.reject(new MediaValidationError('MEDIA_ISOLATION_UNAVAILABLE', 'Native Linux media host is required'));
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(config.python, ['-B', config.script, mode, '--config', config.policy], {
      detached: true, windowsHide: true,
      env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C', PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe', ...(input ? [input.fd] : []), ...(artifactOutput ? [artifactOutput.fd] : [])],
    });
    const stdin = child.stdin!, stdout = child.stdout!, stderr = child.stderr!;
    let output = Buffer.alloc(0), failed = false, stderrBytes = 0, stderrCapture = Buffer.alloc(0);
    let originalCause: string | undefined, backstopIssued = false, cancelRequested = false;
    const fail = (cause: string) => { failed = true; originalCause ??= cause; };
    const cancel = () => { cancelRequested = true; if (!stdin.destroyed) stdin.write('{"cancel":true}\n'); };
    const abort = () => { fail('CANCELLED'); cancel(); };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => { fail('EXECUTION_TIMEOUT'); cancel(); }, config.timeoutMs);
    const backstop = setTimeout(() => {
      fail('CLEANUP_BACKSTOP'); backstopIssued = true;
      // Kill the trusted bridge only. The independent watchdog owns exact
      // executor/container/quota reclamation after bridge death.
      if (child.pid && child.exitCode === null) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }, config.timeoutMs + config.cleanupTimeoutMs);
    stdout.on('data', (chunk: Buffer) => {
      if (output.length + chunk.length > 524288) { fail('OUTPUT_LIMIT'); cancel(); }
      else output = Buffer.concat([output, chunk]);
    });
    stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrCapture.length < 4096) stderrCapture = Buffer.concat([stderrCapture, chunk.subarray(0, 4096-stderrCapture.length)]);
    });
    stdin.on('error', () => { fail('STDIN_ERROR'); });
    const finish = () => {
      clearTimeout(timer); clearTimeout(backstop); signal?.removeEventListener('abort', abort);
    };
    let reported = false;
    const report = (code: number | null, terminationSignal: NodeJS.Signals | null, cause: string, runtimeReason?: string) => {
      if (reported) return; reported = true;
      const id = (payload as { id?: unknown } | undefined)?.id;
      const operation = (payload as { mediaOperation?: { operation?: unknown } } | undefined)?.mediaOperation?.operation;
      try { console.error(JSON.stringify({ kind: 'nativeRuntimeFailure', data: {
        operationId: typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id) ? id : null,
        stage: mode, operation: typeof operation === 'string' && ['audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit'].includes(operation) ? operation : 'probe',
        originalCause: originalCause ?? cause, runtimeReason: runtimeReason ?? null,
        exitCode: code, signal: terminationSignal, childPid: child.pid ?? null, brokerPid: process.pid,
        brokerState: 'RUNNING', executorState: code === null && terminationSignal === null ? 'SPAWN_FAILED' : 'EXITED',
        cancelRequested, backstopIssued, stdoutBytes: output.length, stderrBytes,
        stderrTruncated: stderrBytes > stderrCapture.length, sanitizedStderr: sanitizedNativeStderr(stderrCapture),
      } })); } catch { /* A failed diagnostic sink must not replace the execution error. */ }
    };
    child.once('error', error => {
      finish();
      const code = (error as NodeJS.ErrnoException).code;
      report(null, null, code && ['ENOENT','EACCES','EPERM','EMFILE','ENFILE','ENOMEM','EAGAIN','ENOEXEC'].includes(code) ? 'SPAWN_'+code : 'SPAWN_FAILED');
      reject(new Error('NATIVE_EXECUTOR_UNAVAILABLE'));
    });
    child.once('close', (code, terminationSignal) => {
      finish();
      try {
        const result = JSON.parse(output.toString('utf8'));
        if (result?.error && typeof result.reason === 'string' && /^[A-Z0-9_]{1,64}$/.test(result.reason)) {
          report(code, terminationSignal, 'RUNTIME_REJECTED', result.reason);
          reject(Object.assign(new Error('NATIVE_EXECUTOR_FAILED'), { code: result.reason })); return;
        }
        if (failed || code !== 0 || signal?.aborted || !result || typeof result !== 'object' || result.error) {
          report(code, terminationSignal, terminationSignal ? 'CHILD_SIGNAL' : 'INVALID_RESULT');
          throw new Error('NATIVE_EXECUTOR_FAILED');
        }
        resolve(result);
      } catch { report(code, terminationSignal, terminationSignal ? 'CHILD_SIGNAL' : 'INVALID_JSON'); reject(new Error('NATIVE_EXECUTOR_FAILED')); }
    });
    if (payload) stdin.write(JSON.stringify(payload) + '\n');
    else stdin.end();
  });
}
