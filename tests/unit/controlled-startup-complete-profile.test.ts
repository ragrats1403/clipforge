import { expect, it, vi } from 'vitest';
import { runtimeLimits, validateConfiguration, verifyStartedInstance } from '../../prototypes/controlled-startup/controller.js';
it('uses the new authorization limits independently from historical P3', () => {
  expect(runtimeLimits('p3-complete')).toEqual({ sessionMs: 720000, earlyStopMs: 420000 });
  const vm = { id: 'fixed', status: 'TERMINATED', scheduling: { maxRunDuration: { seconds: '600' }, instanceTerminationAction: 'STOP', automaticRestart: false } };
  expect(() => validateConfiguration(vm, 'fixed', 600)).not.toThrow();
  expect(() => validateConfiguration(vm, 'fixed', 660)).toThrow();
});
it('bounds native acceptance by the explicitly authorized twelve/eight/fifteen-minute envelope', () => {
  expect(runtimeLimits('native-acceptance')).toEqual({ sessionMs: 900000, earlyStopMs: 480000 });
  const vm = { id: 'fixed', status: 'TERMINATED', scheduling: { maxRunDuration: { seconds: '720' }, instanceTerminationAction: 'STOP', automaticRestart: false } };
  expect(() => validateConfiguration(vm, 'fixed', 720)).not.toThrow();
  expect(() => validateConfiguration(vm, 'fixed', 600)).toThrow();
  expect(() => validateConfiguration({ ...vm, scheduling: { ...vm.scheduling, automaticRestart: true } }, 'fixed', 720)).toThrow();
});
it('clamps the native verifier to the original absolute eight-minute deadline after time spent booting and transferring', async () => {
  vi.useFakeTimers();
  try {
    let elapsed = 200000;
    const startAt = Date.parse('2026-11-03T12:00:00Z');
    const api = { get: vi.fn(async () => ({ id: 'fixed', status: 'RUNNING',
      lastStartTimestamp: new Date(startAt+1000).toISOString(),
      scheduling: { maxRunDuration: { seconds: '720' }, instanceTerminationAction: 'STOP', automaticRestart: false },
      resourceStatus: { scheduling: { terminationTimestamp: new Date(startAt+721000).toISOString() } } })), stop: vi.fn(async () => ({})) };
    const requestStop = vi.fn(); const entered = vi.fn(); let done = false;
    const pending = verifyStartedInstance({ api,
      clock: { monotonicMs: () => elapsed, wallNow: () => new Date(startAt+elapsed).toISOString(), sleep: async () => {} },
      start: { requestedAt: new Date(startAt).toISOString(), requestedMonotonicMs: 0, observedRunningAt: new Date(startAt+2000).toISOString() },
      expectedId: 'fixed', profile: 'native-acceptance', nativeSeconds: 720, guestTimeoutMs: 480000,
      watchdog: { assertHealthy: () => {}, requestStop },
      verifyGuest: signal => { entered(); return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })); },
    }).then(result => { done = true; return result; });
    await vi.advanceTimersByTimeAsync(0); expect(entered).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(279999); expect(done).toBe(false);
    elapsed = 480000; await vi.advanceTimersByTimeAsync(1);
    expect((await pending).verificationPassed).toBe(false);
    expect(requestStop).toHaveBeenCalledOnce(); expect(api.stop).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});
