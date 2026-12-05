import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeNativeRuntime, sanitizedNativeStderr } from '../../workers/jobs/src/native-probe-executor.js';

const spawn = vi.hoisted(() => vi.fn());

it('preserves typed inner executor failure evidence without parser text or injected fields', () => {
  const input = { kind: 'executorFailure', data: { containerExitCode: 245, cliExitCode: 245, cliSignal: null,
    oomKilled: false, stderrBytes: 100, stderrSha256: 'a'.repeat(64),
    stderrCategories: ['RESOURCE_UNAVAILABLE', 'private-media'], secret: 'private-media' } };
  const output = sanitizedNativeStderr(Buffer.from(JSON.stringify(input)));
  expect(JSON.parse(output).data).toMatchObject({ containerExitCode: 245, cliExitCode: 245,
    stderrCategories: ['RESOURCE_UNAVAILABLE'], oomKilled: false });
  expect(output).not.toContain('private-media');
  expect(sanitizedNativeStderr(Buffer.from((JSON.stringify(input)+'\n').repeat(20))).length).toBeLessThanOrEqual(2048);
});
vi.mock('node:child_process', () => ({ spawn }));
let child: EventEmitter & { stdin: EventEmitter & { destroyed: boolean; write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> }; stdout: EventEmitter; stderr: EventEmitter; pid: number; exitCode: number | null; kill: ReturnType<typeof vi.fn> };
let log: ReturnType<typeof vi.spyOn>;
const config = { python: '/trusted/python', script: '/trusted/runtime', policy: '/trusted/policy', timeoutMs: 100, cleanupTimeoutMs: 50 };
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('process', { platform: 'linux', getuid: () => 0, pid: 101, kill: vi.fn() });
  child = Object.assign(new EventEmitter(), { stdin: Object.assign(new EventEmitter(), { destroyed: false, write: vi.fn(), end: vi.fn() }), stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 202, exitCode: null, kill: vi.fn() });
  spawn.mockReturnValue(child);
  log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const receipt = () => JSON.parse(String(log.mock.calls[0]?.[0])).data;

it('preserves signal, operation and bounded sanitized stderr without media or credentials', async () => {
  const pending = invokeNativeRuntime(config, 'execute', { id: '12345678-1234-4234-8234-123456789abc' });
  const rejected = expect(pending).rejects.toThrow('NATIVE_EXECUTOR_FAILED');
  child.stdout.emit('data', Buffer.from('{"output":"valid result"}'));
  child.stderr.emit('data', Buffer.from('Fatal Python error: _enter_buffered_busy secret=private certificate-content /private/media\n'+'private'.repeat(1000)));
  child.emit('close', null, 'SIGABRT'); await rejected;
  expect(receipt()).toMatchObject({ stage: 'execute', operation: 'probe', operationId: '12345678-1234-4234-8234-123456789abc', signal: 'SIGABRT', exitCode: null, originalCause: 'CHILD_SIGNAL', stderrTruncated: true, executorState: 'EXITED' });
  expect(receipt().sanitizedStderr).toContain('_enter_buffered_busy');
  expect(JSON.stringify(receipt())).not.toMatch(/private|certificate-content/);
});

it('retains the original timeout when the cleanup backstop later signals the child', async () => {
  const pending = invokeNativeRuntime(config, 'execute', {}); const rejected = expect(pending).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(150); child.emit('close', null, 'SIGKILL'); await rejected;
  expect(receipt()).toMatchObject({ originalCause: 'EXECUTION_TIMEOUT', cancelRequested: true, backstopIssued: true, signal: 'SIGKILL' });
});

it('distinguishes cancellation, typed runtime failure and successful close', async () => {
  const controller = new AbortController();
  const pending = invokeNativeRuntime(config, 'execute', {}, undefined, controller.signal); const rejected = expect(pending).rejects.toThrow();
  controller.abort(); child.emit('close', 1, null); await rejected;
  expect(receipt().originalCause).toBe('CANCELLED');
});

it('keeps the fixed runtime cause instead of replacing it with JSON or metadata errors', async () => {
  const pending = invokeNativeRuntime(config, 'execute', {}); const rejected = expect(pending).rejects.toMatchObject({ code: 'WATCHDOG_NOT_READY' });
  child.stdout.emit('data', Buffer.from('{"error":"MEDIA_ISOLATION_UNAVAILABLE","reason":"WATCHDOG_NOT_READY"}'));
  child.emit('close', 1, null); await rejected;
  expect(receipt()).toMatchObject({ originalCause: 'RUNTIME_REJECTED', runtimeReason: 'WATCHDOG_NOT_READY', exitCode: 1 });
});

it('does not log successful output or unrecognized stderr contents', async () => {
  expect(sanitizedNativeStderr(Buffer.from('uploaded secret contents'))).toBe('[unrecognized child stderr redacted]');
  const pending = invokeNativeRuntime(config, 'ready');
  child.stdout.emit('data', Buffer.from('{"ready":true}')); child.emit('close', 0, null);
  await expect(pending).resolves.toEqual({ ready: true }); expect(log).not.toHaveBeenCalled();
});

it('preserves safe spawn failure codes and does not let a diagnostic sink mask execution failure', async () => {
  const pending = invokeNativeRuntime(config, 'execute', {}); const rejected = expect(pending).rejects.toThrow('NATIVE_EXECUTOR_UNAVAILABLE');
  child.emit('error', Object.assign(new Error('private details'), { code: 'EACCES' })); await rejected;
  expect(receipt()).toMatchObject({ originalCause: 'SPAWN_EACCES', executorState: 'SPAWN_FAILED' });
  log.mockImplementation(() => { throw new Error('sink unavailable'); });
  const next = invokeNativeRuntime(config, 'execute', {}); const nextRejected = expect(next).rejects.toThrow('NATIVE_EXECUTOR_FAILED');
  child.emit('close', 1, null); await nextRejected;
});
