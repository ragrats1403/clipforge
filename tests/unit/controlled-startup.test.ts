import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POLICY, timestampNs, validateConfiguration, validateDeadline,
  superviseShutdown, verifyStartedInstance,
  type Instance, type StartReceipt, type Clock, type Event,
} from '../../prototypes/controlled-startup/controller.js';

const captured = JSON.parse(readFileSync('tests/fixtures/controlled-startup/r1v-20261031.json', 'utf8')) as {
  instanceId: string; requestedAt: string; observedRunningAt: string;
  lastStartTimestamp: string; terminationTimestamp: string;
  maxRunDuration: { seconds: string; nanos: number };
  instanceTerminationAction: string; automaticRestart: boolean;
};
const id = captured.instanceId;
const receipt: StartReceipt = {
  requestedAt: captured.requestedAt, requestedMonotonicMs: 0,
  observedRunningAt: captured.observedRunningAt,
};
function instance(): Instance {
  return {
    id, status: 'RUNNING',
    scheduling: { maxRunDuration: { ...captured.maxRunDuration },
      instanceTerminationAction: captured.instanceTerminationAction,
      automaticRestart: captured.automaticRestart },
    lastStartTimestamp: captured.lastStartTimestamp,
    resourceStatus: { scheduling: { terminationTimestamp: captured.terminationTimestamp } },
  };
}
const checkedAt = '2026-10-31T03:03:54Z';
function deadline(vm = instance(), at = checkedAt, start = receipt) {
  return validateDeadline(vm, start, at, id);
}
function withDeadline(value: string) {
  const vm = instance(); vm.resourceStatus!.scheduling!.terminationTimestamp = value; return vm;
}

describe('R1-V-F deadline verification (offline)', () => {
  it('reproduces the original exact-offset rejection from captured timestamps', () => {
    const delta = Number(timestampNs(captured.terminationTimestamp) - timestampNs(captured.lastStartTimestamp)) / 1e9;
    expect(delta).toBeCloseTo(450.954267, 6);
    expect(Math.abs(delta - 480) <= 15).toBe(false);
  });
  it('accepts the same historical provider deadline without special-casing it', () => {
    expect(deadline().providerDeadline).toBe(captured.terminationTimestamp);
    expect(Number(timestampNs(captured.terminationTimestamp) - timestampNs(captured.requestedAt)) / 1e9).toBeCloseTo(480.945949, 6);
  });
  it('accepts an exact expected deadline when all start timestamps agree', () => {
    const vm = withDeadline('2026-10-31T03:11:18.220318Z');
    vm.lastStartTimestamp = receipt.requestedAt;
    expect(deadline(vm).providerDeadline).toBe('2026-10-31T03:11:18.220318Z');
  });
  it('accepts a deadline aligned with the earlier start request', () => {
    expect(deadline(withDeadline('2026-10-31T03:11:18.220318Z'))).toBeDefined();
  });
  it('accepts a deadline aligned with latest-start within the independent envelope', () => {
    expect(deadline(withDeadline('2026-10-31T03:11:48.212Z'))).toBeDefined();
  });
  it('handles a delayed RUNNING observation without moving the provider deadline', () => {
    expect(deadline(instance(), '2026-10-31T03:06:00Z', { ...receipt, observedRunningAt: '2026-10-31T03:05:50Z' }).providerDeadline).toBe(captured.terminationTimestamp);
  });
  it('preserves nanosecond precision and equivalent UTC offsets', () => {
    expect(timestampNs('2026-10-31T11:03:18.220318001+08:00')).toBe(timestampNs('2026-10-31T03:03:18.220318001Z'));
    expect(timestampNs('2026-10-31T03:03:18.220318001Z') - timestampNs(captured.requestedAt)).toBe(1n);
    expect(deadline(withDeadline('2026-10-31T11:11:19.166267000+08:00'))).toBeDefined();
  });
  it('rejects a missing provider timestamp even if a lookalike field exists', () => {
    const vm = instance(); delete vm.resourceStatus;
    Object.assign(vm, { terminationTimestamp: captured.terminationTimestamp });
    expect(() => deadline(vm)).toThrow('TIMESTAMP_MISSING');
  });
  it.each(['bad', '2026-02-30T03:00:00Z', '2026-10-31T25:00:00Z', '2026-10-31T03:00:00', '2026-10-31T03:00:00+24:00', '2026-10-31T03:00:60Z', '2026-10-31T03:00:00.1234567891Z', '2026-10-31T03:00:00-00:00'])(
    'rejects malformed/ambiguous timestamps: %s', value => expect(() => deadline(withDeadline(value))).toThrow(),
  );
  it('rejects expired and exactly-now timestamps', () => {
    expect(() => deadline(instance(), captured.terminationTimestamp)).toThrow('DEADLINE_EXPIRED');
    expect(() => deadline(instance(), '2026-10-31T03:12:00Z')).toThrow('DEADLINE_EXPIRED');
  });
  it('rejects implausible extension beyond latest-start plus configured duration', () => {
    expect(() => deadline(withDeadline('2026-10-31T03:11:48.212000001Z'))).toThrow('DEADLINE_EXCEEDS_NATIVE_DURATION');
  });
  it('rejects a late boot/deadline outside the 570s planned-stop envelope', () => {
    const vm = withDeadline('2026-10-31T03:13:00Z'); vm.lastStartTimestamp = '2026-10-31T03:05:00Z';
    expect(() => deadline(vm, '2026-10-31T03:05:02Z', { ...receipt, observedRunningAt: '2026-10-31T03:05:01Z' })).toThrow('DEADLINE_EXCEEDS_SESSION_ENVELOPE');
  });
  it('preserves a valid but conservatively earlier provider deadline', () => {
    expect(deadline(withDeadline('2026-10-31T03:04:10Z')).providerDeadline).toBe('2026-10-31T03:04:10Z');
  });
  it.each(['479', '481', '7200', undefined])('rejects incorrect duration %s', seconds => {
    const vm = instance(); vm.scheduling.maxRunDuration = seconds === undefined ? {} : { seconds };
    expect(() => deadline(vm)).toThrow('NATIVE_DURATION_INVALID');
  });
  it('rejects nonzero duration nanos', () => {
    const vm = instance(); vm.scheduling.maxRunDuration!.nanos = 1;
    expect(() => deadline(vm)).toThrow('NATIVE_DURATION_INVALID');
  });
  it('rejects DELETE', () => {
    const vm = instance(); vm.scheduling.instanceTerminationAction = 'DELETE';
    expect(() => deadline(vm)).toThrow('TERMINATION_ACTION_INVALID');
  });
  it.each([true, undefined])('rejects enabled or unknown automatic restart %s', value => {
    const vm = instance(); if (value === undefined) delete vm.scheduling.automaticRestart; else vm.scheduling.automaticRestart = value;
    expect(() => deadline(vm)).toThrow('AUTOMATIC_RESTART_ENABLED_OR_UNKNOWN');
  });
  it('rejects schedule attachment and conflicting absolute termination configuration', () => {
    const vm = instance(); vm.resourcePolicies = ['unexpected'];
    expect(() => deadline(vm)).toThrow('INSTANCE_SCHEDULE_PRESENT');
    delete vm.resourcePolicies; vm.scheduling.terminationTime = captured.terminationTimestamp;
    expect(() => deadline(vm)).toThrow('CONFLICTING_ABSOLUTE_TERMINATION_TIME');
  });
  it('rejects stale latest-start, missing latest-start, and contradictory observation times', () => {
    const vm = instance(); vm.lastStartTimestamp = '2026-10-30T03:00:00Z';
    expect(() => deadline(vm)).toThrow('STALE_OR_CONTRADICTORY_START_TIMES');
    delete vm.lastStartTimestamp; expect(() => deadline(vm)).toThrow('TIMESTAMP_MISSING');
    expect(() => deadline(instance(), '2026-10-31T03:03:50Z')).toThrow('STALE_OR_CONTRADICTORY_START_TIMES');
  });
  it('rejects wrong instance identity and unexpected state', () => {
    const vm = instance(); vm.id = 'other'; expect(() => deadline(vm)).toThrow('INSTANCE_ID_MISMATCH');
    vm.id = id; vm.status = 'STOPPING'; expect(() => deadline(vm)).toThrow('VM_NOT_RUNNING');
  });
  it('supports pre-boot configuration checks without a provider deadline', () => {
    const vm = instance(); vm.status = 'TERMINATED'; delete vm.resourceStatus;
    expect(() => validateConfiguration(vm, id)).not.toThrow();
  });
  it('accepts the envelope boundary but rejects one nanosecond beyond it', () => {
    const vm = withDeadline('2026-10-31T03:12:48.220318Z');
    vm.lastStartTimestamp = '2026-10-31T03:05:00Z';
    const start = { ...receipt, observedRunningAt: '2026-10-31T03:05:01Z' };
    expect(deadline(vm, '2026-10-31T03:05:02Z', start)).toBeDefined();
    vm.resourceStatus!.scheduling!.terminationTimestamp = '2026-10-31T03:12:48.220318001Z';
    expect(() => deadline(vm, '2026-10-31T03:05:02Z', start)).toThrow('DEADLINE_EXCEEDS_SESSION_ENVELOPE');
  });
  it('is not tied to historical dates and rejects a contradictory start-before-request', () => {
    const vm = instance();
    vm.lastStartTimestamp = '2026-11-01T03:03:48.212Z';
    vm.resourceStatus!.scheduling!.terminationTimestamp = '2026-11-01T03:11:19.166267Z';
    const start = { ...receipt, requestedAt: '2026-11-01T03:03:18.220318Z', observedRunningAt: '2026-11-01T03:03:53.482163Z' };
    expect(deadline(vm, '2026-11-01T03:03:54Z', start)).toBeDefined();
    expect(() => deadline(vm, '2026-11-01T03:03:54Z', { ...start, requestedAt: '2026-11-01T03:03:49Z' })).toThrow('STALE_OR_CONTRADICTORY_START_TIMES');
  });
});

function harness(initialMs = 40_000) {
  let ms = initialMs;
  const clock: Clock = {
    monotonicMs: () => ms,
    wallNow: () => new Date(Date.parse(receipt.requestedAt) + ms).toISOString(),
    sleep: async amount => { ms += amount; },
  };
  const events: Event[] = [];
  const api = { get: vi.fn(async () => instance()), stop: vi.fn(async () => ({ status: 'DONE' })) };
  let active = true; let signalled = false;
  const watchdog = {
    assertHealthy: vi.fn(() => { if (!active) throw new Error('watchdog unavailable'); }),
    requestStop: vi.fn(() => { signalled = true; }),
  };
  const verifyGuest = vi.fn(async (signal: AbortSignal) => { signal.throwIfAborted(); });
  const base = { api, clock, start: receipt, expectedId: id };
  return {
    ...base, events, watchdog, verifyGuest,
    setMs: (value: number) => { ms = value; },
    deactivate: () => { active = false; },
    active: () => active,
    verify: () => verifyStartedInstance({ ...base, watchdog, verifyGuest }),
    supervise: () => superviseShutdown({ ...base, stopRequested: () => signalled, record: event => events.push(event) }),
  };
}
afterEach(() => { vi.useRealTimers(); });

describe('R1-V-F controller/watchdog integration with injected in-memory ports only', () => {
  it('requires independent watchdog health before guest verification', async () => {
    const h = harness(); h.deactivate();
    expect((await h.verify()).verificationPassed).toBe(false);
    expect(h.verifyGuest).not.toHaveBeenCalled(); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('keeps watchdog active and signals STOP when deadline validation fails', async () => {
    const h = harness(); h.api.get.mockResolvedValue(withDeadline('bad'));
    const result = await h.verify();
    expect(result).toMatchObject({ verificationPassed: false, failure: 'TIMESTAMP_MALFORMED', terminationConfirmed: false });
    expect(h.watchdog.requestStop).toHaveBeenCalledOnce(); expect(h.active()).toBe(true);
    expect(h.verifyGuest).not.toHaveBeenCalled(); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('provider API failure cannot skip fail-closed STOP or leak error text', async () => {
    const h = harness(); h.api.get.mockRejectedValue(new Error('secret token sentinel'));
    expect(await h.verify()).toMatchObject({ failure: 'UNEXPECTED_FAILURE', verificationPassed: false });
    expect(h.api.stop).toHaveBeenCalledOnce(); expect(h.active()).toBe(true);
  });
  it('guest exceptions leave watchdog active and request fail-closed STOP', async () => {
    const h = harness(); h.verifyGuest.mockRejectedValue(new Error('private path sentinel'));
    expect((await h.verify()).verificationPassed).toBe(false);
    expect(h.active()).toBe(true); expect(h.watchdog.requestStop).toHaveBeenCalledOnce();
  });
  it('STOP failure is not silently treated as termination', async () => {
    const h = harness(); h.api.stop.mockRejectedValue(new Error('denied'));
    expect(await h.verify()).toMatchObject({ verificationPassed: false, failure: 'STOP_UNEXPECTED_FAILURE', terminationConfirmed: false });
  });
  it('IPC failure does not prevent the main STOP attempt', async () => {
    const h = harness(); h.watchdog.requestStop.mockImplementation(() => { throw new Error('IPC'); });
    expect((await h.verify()).failure).toBe('WATCHDOG_SIGNAL_FAILED');
    expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('success still requires separate actual TERMINATED confirmation', async () => {
    const h = harness();
    expect(await h.verify()).toMatchObject({ verificationPassed: true, terminationConfirmed: false });
    expect(h.verifyGuest).toHaveBeenCalledOnce(); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('fails closed at the four-minute cutoff using monotonic elapsed time', async () => {
    const h = harness(POLICY.earlyStopMs);
    expect((await h.verify()).failure).toBe('VERIFICATION_WINDOW_EXPIRED');
    expect(h.verifyGuest).not.toHaveBeenCalled(); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('guest overrun cannot pass and cannot disable watchdog', async () => {
    const h = harness(); h.verifyGuest.mockImplementation(async () => { h.setMs(241_000); });
    expect((await h.verify()).failure).toBe('VERIFICATION_WINDOW_EXPIRED'); expect(h.active()).toBe(true);
  });
  it('watchdog stops at four minutes independently of any verifier call', async () => {
    const h = harness(235_000);
    h.api.get.mockImplementation(async () => ({ ...instance(), status: h.clock.monotonicMs() >= 250_000 ? 'TERMINATED' : 'RUNNING' }));
    expect((await h.supervise()).runtimeAccepted).toBe(true);
    expect(h.api.stop).toHaveBeenCalledOnce();
    expect(h.events.find(x => x.code === 'STOP_ACKNOWLEDGED')!.elapsedMs).toBe(240_000);
    expect(h.verifyGuest).not.toHaveBeenCalled();
  });
  it('STOPPING is polled through 136 seconds of shutdown rather than accepted as stopped', async () => {
    const h = harness(240_000);
    h.api.get.mockImplementation(async () => ({ ...instance(), status: h.clock.monotonicMs() >= 380_000 ? 'TERMINATED' : h.clock.monotonicMs() === 240_000 ? 'RUNNING' : 'STOPPING' }));
    const result = await h.supervise();
    expect(result.confirmedElapsedMs).toBe(380_000); expect(h.api.get.mock.calls.length).toBeGreaterThan(25);
    expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('long STOPPING fails runtime acceptance but continues recovery until actual TERMINATED', async () => {
    const h = harness(590_000);
    h.api.get.mockImplementation(async () => ({ ...instance(), status: h.clock.monotonicMs() < 620_000 ? 'STOPPING' : 'TERMINATED' }));
    expect(await h.supervise()).toMatchObject({ runtimeAccepted: false, confirmedElapsedMs: 620_000 });
    expect(h.events.filter(x => x.code === 'SESSION_BUDGET_EXCEEDED')).toHaveLength(1);
  });
  it('a STOP RPC failure is recorded and retried without pretending it succeeded', async () => {
    const h = harness(240_000); h.api.stop.mockRejectedValueOnce(new Error('secret sentinel'));
    h.api.get.mockImplementation(async () => ({ ...instance(), status: h.clock.monotonicMs() < 270_000 ? 'RUNNING' : 'TERMINATED' }));
    expect((await h.supervise()).state).toBe('TERMINATED');
    expect(h.api.stop).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(h.events)).not.toContain('secret sentinel');
    expect(h.events.some(x => x.code === 'STOP_UNEXPECTED_FAILURE')).toBe(true);
  });
  it('unknown/suspended transition causes immediate STOP instead of early success', async () => {
    const h = harness(); h.api.get.mockResolvedValueOnce({ ...instance(), status: 'SUSPENDED' }).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.supervise()).state).toBe('TERMINATED');
    expect(h.api.stop).toHaveBeenCalledOnce(); expect(h.events[0]!.code).toBe('STATE_UNEXPECTED');
  });
  it('wrong target response never counts as TERMINATED', async () => {
    const h = harness(); h.api.get.mockResolvedValueOnce({ ...instance(), id: 'other', status: 'TERMINATED' }).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.supervise()).confirmedElapsedMs).toBe(45_000);
    expect(h.events[0]!.code).toBe('READ_INSTANCE_ID_MISMATCH');
  });
  it('read failures retain supervision and request STOP on the prevalidated target', async () => {
    const h = harness(); h.api.get.mockRejectedValueOnce(new Error('GET failed')).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.supervise()).state).toBe('TERMINATED'); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('bounds and aborts a hung STOP RPC, records timeout, and continues state polling', async () => {
    vi.useFakeTimers(); const h = harness(240_000); let aborted = false;
    h.api.stop.mockImplementationOnce(async (signal?: AbortSignal) => {
      signal?.addEventListener('abort', () => { aborted = true; }); return new Promise<never>(() => {});
    });
    h.api.get.mockResolvedValueOnce(instance()).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    const pending = h.supervise(); await vi.runAllTimersAsync();
    expect((await pending).state).toBe('TERMINATED'); expect(aborted).toBe(true);
    expect(h.events.some(x => x.code === 'STOP_API_TIMEOUT')).toBe(true);
  });
  it('a hung provider read triggers fail-closed STOP and leaves external watchdog active', async () => {
    vi.useFakeTimers(); const h = harness(); h.api.get.mockImplementationOnce(() => new Promise<never>(() => {}));
    const pending = h.verify(); await vi.runAllTimersAsync();
    expect((await pending).failure).toBe('API_TIMEOUT'); expect(h.api.stop).toHaveBeenCalledOnce(); expect(h.active()).toBe(true);
  });
  it('uses monotonic time even if the wall clock is adjusted', async () => {
    const h = harness(240_000); h.clock.wallNow = () => '2000-01-01T00:00:00Z';
    h.api.get.mockResolvedValueOnce(instance()).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.supervise()).runtimeAccepted).toBe(true); expect(h.api.stop).toHaveBeenCalledOnce();
  });
  it('rejects a STOPPING-to-RUNNING regression and requests STOP immediately', async () => {
    const h = harness();
    h.api.get.mockResolvedValueOnce({ ...instance(), status: 'STOPPING' })
      .mockResolvedValueOnce(instance()).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.supervise()).lifecycleAccepted).toBe(false);
    expect(h.api.stop).toHaveBeenCalledOnce();
    expect(h.events.some(x => x.code === 'UNEXPECTED_STATE_TRANSITION')).toBe(true);
  });
  it('the external supervisor completes even after the verifier has failed', async () => {
    const h = harness(); h.api.get.mockResolvedValueOnce(withDeadline('bad')).mockResolvedValue({ ...instance(), status: 'TERMINATED' });
    expect((await h.verify()).verificationPassed).toBe(false);
    expect(h.active()).toBe(true);
    expect(await h.supervise()).toMatchObject({ state: 'TERMINATED', runtimeAccepted: true });
  });
});
