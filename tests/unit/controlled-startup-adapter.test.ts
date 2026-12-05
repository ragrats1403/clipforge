import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createComputeAdapter, parseGuestOutput, recoverableQuotaSetup, runSession, spawnVerifier, TARGET, type LivePlane } from '../../prototypes/controlled-startup/adapter.js';
import { validateConfiguration, validateDeadline, runtimeLimits, type Instance, type Clock, type StartReceipt } from '../../prototypes/controlled-startup/controller.js';
const requestedAt = '2026-10-31T03:03:18.220318Z';
function vm(status = 'RUNNING'): Instance {
  return { id: TARGET.id, status, scheduling: { maxRunDuration: { seconds: '360', nanos: 0 }, instanceTerminationAction: 'STOP', automaticRestart: false },
    lastStartTimestamp: '2026-10-31T03:03:48.212Z', resourceStatus: { scheduling: { terminationTimestamp: '2026-10-31T03:09:19.166267Z' } } };
}
describe('Live adapter parsing and six-minute gate, offline transport', () => {
  it('permits a bounded setup correction only after containment and successful cleanup', () => {
    const lines = [{ kind: 'containmentChecksPassed', data: true }, { kind: 'quotaCleanup', data: { cleaned: true } }, { kind: 'quotaFailure', data: { detail: 'QUOTA_REPORT_ROW_MISSING' } }];
    expect(recoverableQuotaSetup(lines)).toBe(true);
    expect(recoverableQuotaSetup(lines.slice(1))).toBe(false);
    expect(recoverableQuotaSetup(lines.filter(x => x.kind !== 'quotaCleanup'))).toBe(false);
    expect(recoverableQuotaSetup([...lines.slice(0, 2), { kind: 'quotaFailure', data: { detail: 'NO_KERNEL_EDQUOT' } }])).toBe(false);
  });
  it('requires the explicit P3 profile for the approved eleven-minute native limit', () => {
    const value = vm(); value.scheduling.maxRunDuration!.seconds = '660';
    value.resourceStatus!.scheduling!.terminationTimestamp = '2026-10-31T03:14:19Z';
    const start = { requestedAt, requestedMonotonicMs: 0, observedRunningAt: '2026-10-31T03:03:54Z' };
    expect(() => validateDeadline(value, start, '2026-10-31T03:03:55Z', TARGET.id, 660)).toThrow('RUNTIME_PROFILE_INVALID');
    expect(validateDeadline(value, start, '2026-10-31T03:03:55Z', TARGET.id, 660, 'p3').providerDeadline).toBe('2026-10-31T03:14:19Z');
    expect(runtimeLimits('p3')).toEqual({ sessionMs: 900_000, earlyStopMs: 540_000 });
    expect(runtimeLimits()).toEqual({ sessionMs: 600_000, earlyStopMs: 240_000 });
  });
  it('replays the actual R1-V2 provider response through the adapter without cloud access', async () => {
    const recorded = JSON.parse(readFileSync('tests/fixtures/controlled-startup/r1v2-20261031.json', 'utf8')) as Instance & { requestedAt: string; observedRunningAt: string };
    const api = createComputeAdapter(async () => 'test-only', async () => ({ ok: true, status: 200, json: async () => recorded }));
    const actual = await api.get(new AbortController().signal);
    expect(validateDeadline(actual, { requestedAt: recorded.requestedAt, observedRunningAt: recorded.observedRunningAt, requestedMonotonicMs: 0 }, recorded.observedRunningAt, TARGET.id, 360).providerDeadline).toBe('2026-10-31T06:27:23.408154Z');
  });
  it('parses the recorded response shape through the actual adapter and parameterized validator', async () => {
    const request = vi.fn(async () => ({ ok: true, status: 200, json: async () => vm() }));
    const api = createComputeAdapter(async () => 'test-only-ephemeral-token', request);
    const response = await api.get(new AbortController().signal);
    const start: StartReceipt = { requestedAt, requestedMonotonicMs: 0, observedRunningAt: '2026-10-31T03:03:54Z' };
    expect(validateDeadline(response, start, '2026-10-31T03:03:55Z', TARGET.id, 360).providerDeadline).toBe('2026-10-31T03:09:19.166267Z');
    expect(() => validateConfiguration(response, TARGET.id)).toThrow('NATIVE_DURATION_INVALID');
  });
  it('uses only the fixed target and start/stop endpoints, with no start retry', async () => {
    const request = vi.fn(async () => ({ ok: true, status: 200, json: async () => vm() }));
    const api = createComputeAdapter(async () => 'not-a-real-token', request); const signal = new AbortController().signal;
    await api.start(signal); expect(() => api.start(signal)).toThrow('START_ALREADY_ATTEMPTED'); await api.stop(signal);
    expect(request.mock.calls).toHaveLength(2);
    const calls = request.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(call => call[0].split('/').at(-1))).toEqual(['start', 'stop']);
    expect(calls.every(call => call[1].method === 'POST' && call[1].signal === signal)).toBe(true);
  });
  it('never includes a provider error body in its exception', async () => {
    const api = createComputeAdapter(async () => 'test', async () => ({ ok: false, status: 403, json: async () => ({ secret: 'never-read' }) }));
    await expect(api.get(new AbortController().signal)).rejects.toThrow('COMPUTE_HTTP_403');
  });
  it('rejects a wrong instance response', async () => {
    const api = createComputeAdapter(async () => 'test', async () => ({ ok: true, status: 200, json: async () => ({ ...vm(), id: 'wrong' }) }));
    await expect(api.get(new AbortController().signal)).rejects.toThrow('INSTANCE_RESPONSE_INVALID');
  });
  it('rejects an eight-minute response when the approved limit is six minutes', () => {
    const value = vm(); value.scheduling.maxRunDuration!.seconds = '480';
    expect(() => validateConfiguration(value, TARGET.id, 360)).toThrow('NATIVE_DURATION_INVALID');
  });
  it('accepts the retained guest kind/data contract, not an invented top-level boolean', () => {
    expect(parseGuestOutput('{"kind":"protectedProcesses","data":{}}\n{"kind":"containmentChecksPassed","data":true}\n').containment).toBe(true);
    expect(() => parseGuestOutput('{"containment":true}')).toThrow('GUEST_RESPONSE_INVALID');
    expect(parseGuestOutput('{"kind":"containmentChecksPassed","data":false}').containment).toBe(false);
    expect(parseGuestOutput('').containment).toBe(false);
  });
});

function session(mode: 'crash' | 'hang' | 'ssh-failure') {
  let ms = 0; let stopped = false; let startCalls = 0; let getCalls = 0;
  const events: object[] = [];
  const clock: Clock = {
    monotonicMs: () => ms, wallNow: () => new Date(Date.parse(requestedAt) + ms).toISOString(),
    sleep: async amount => { ms += amount; await new Promise(resolve => setTimeout(resolve, 2)); },
  };
  const api: LivePlane = {
    async get() {
      getCalls++;
      if (!startCalls) return vm('TERMINATED');
      if (stopped && ms >= 300_000) return vm('TERMINATED');
      if (stopped) return vm('STOPPING');
      if (ms < 40_000) return vm('STAGING');
      return vm('RUNNING');
    },
    async start() { startCalls++; return { status: 'DONE' }; },
    async stop() { stopped = true; return { status: 'DONE' }; },
  };
  const options = { api, clock, record: (event: object) => events.push(event), claimStart: vi.fn(),
    launchVerifier: (stop: () => void) => spawnVerifier(stop, 'unused', mode, resolve('tests/fixtures/controlled-startup/verifier-process.cjs')) };
  return { options, events, starts: () => startCalls, reads: () => getCalls };
}
describe('Actual child process versus independent parent watchdog, no cloud/SSH', () => {
  it('the P3 execution path uses its explicit guard and nine-minute independent STOP', async () => {
    const h = session('hang'); const get = h.options.api.get;
    h.options.api.get = async signal => { const value = await get(signal); value.scheduling.maxRunDuration!.seconds = '660'; value.resourceStatus!.scheduling!.terminationTimestamp = '2026-10-31T03:14:19Z'; return value; };
    const result = await runSession({ ...h.options, profile: 'p3' });
    expect(result.state).toBe('TERMINATED'); expect(h.starts()).toBe(1);
    const stop = h.events.find(event => (event as { code: string }).code === 'STOP_REQUEST') as { at: string };
    expect(Date.parse(stop.at) - Date.parse(requestedAt)).toBe(540_000);
    expect(result.confirmedElapsedMs).toBeLessThan(900_000);
  });
  it.each(['crash', 'hang', 'ssh-failure'] as const)('supervises %s through actual process IPC until TERMINATED', async mode => {
    const h = session(mode); const result = await runSession(h.options);
    expect(h.starts()).toBe(1); expect(h.reads()).toBeGreaterThan(20);
    expect(result).toMatchObject({ state: 'TERMINATED', runtimeAccepted: true, startCount: 1 });
    const stop = h.events.find(event => (event as {code:string}).code === 'STOP_REQUEST') as {at:string};
    expect(Date.parse(stop.at) - Date.parse(requestedAt)).toBeLessThanOrEqual(240_000);
    if (mode !== 'hang') expect(result.verifier).not.toBeNull();
  });
  it('does not start when the native guard is wrong', async () => {
    const h = session('hang'); h.options.api.get = async () => { const value = vm('TERMINATED'); value.scheduling.instanceTerminationAction = 'DELETE'; return value; };
    await expect(runSession(h.options)).rejects.toThrow('TERMINATION_ACTION_INVALID'); expect(h.starts()).toBe(0);
  });
  it('does not start if process readiness fails', async () => {
    const h = session('hang'); h.options.launchVerifier = () => ({ ready: Promise.reject(new Error('fixture failed')), run() {}, heartbeat() {}, cancel() {}, outcome() { return null; } });
    await expect(runSession(h.options)).rejects.toThrow('fixture failed'); expect(h.starts()).toBe(0);
  });
  it('recovers an API GET error while keeping the real child supervised', async () => {
    const h = session('hang'); const get = h.options.api.get; let calls = 0;
    h.options.api.get = async signal => { calls++; if (calls === 4) throw new Error('injected GET failure'); return get(signal); };
    expect((await runSession(h.options)).state).toBe('TERMINATED'); expect(h.starts()).toBe(1);
  });
  it('recovers a failed STOP without a second start', async () => {
    const h = session('hang'); const stop = h.options.api.stop; let failed = false;
    h.options.api.stop = async signal => { if (!failed) { failed = true; throw new Error('injected STOP failure'); } return stop(signal); };
    expect((await runSession(h.options)).state).toBe('TERMINATED'); expect(h.starts()).toBe(1);
  });
});
