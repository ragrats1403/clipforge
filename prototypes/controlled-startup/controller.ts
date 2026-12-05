/** Local R1-V controller core. No credentials, cloud SDK, CLI, or live transport.
 * A future adapter must run the watchdog in a separate process and bound every
 * RPC with the supplied AbortSignal. Importing this module performs no I/O.
 */
export type VmState = 'PROVISIONING' | 'STAGING' | 'RUNNING' | 'STOPPING' | 'TERMINATED';
export interface Instance {
  id: string;
  status: string;
  scheduling: {
    maxRunDuration?: { seconds?: string; nanos?: number };
    instanceTerminationAction?: string;
    automaticRestart?: boolean;
    terminationTime?: string;
  };
  resourcePolicies?: string[];
  lastStartTimestamp?: string;
  resourceStatus?: { scheduling?: { terminationTimestamp?: string } };
}
export interface StartReceipt {
  requestedAt: string; // RFC3339 wall time, for provider timestamp comparisons only
  requestedMonotonicMs: number; // same controller clock origin throughout session
  observedRunningAt: string;
}
export const POLICY = Object.freeze({
  nativeSeconds: 480,
  sessionMs: 600_000,
  // Google documents up to 30s additional delay before automatic stopping begins.
  automaticInitiationDelayMs: 30_000,
  earlyStopMs: 240_000,
  pollMs: 5_000,
  rpcMs: 10_000,
  stopRetryMs: 20_000,
});
export type RuntimeProfile = 'r1' | 'p3' | 'p3-complete' | 'native-acceptance' | 'private-e2e' | 'private-development';
export function runtimeLimits(profile: RuntimeProfile = 'r1') {
  if (!['r1', 'p3', 'p3-complete', 'native-acceptance', 'private-e2e', 'private-development'].includes(profile)) throw new SafetyError('RUNTIME_PROFILE_INVALID');
  // Review-only E2E envelope; selecting this profile does not authorize a start.
  if (profile === 'private-development') return { sessionMs: 6_000_000, earlyStopMs: 4_450_000 };
  if (profile === 'private-e2e') return { sessionMs: 2_100_000, earlyStopMs: 1_500_000 };
  if (profile === 'native-acceptance') return { sessionMs: 900_000, earlyStopMs: 480_000 };
  return profile === 'p3-complete' ? { sessionMs: 720_000, earlyStopMs: 420_000 } : profile === 'p3'
    ? { sessionMs: 900_000, earlyStopMs: 540_000 }
    : { sessionMs: POLICY.sessionMs, earlyStopMs: POLICY.earlyStopMs };
}
export class SafetyError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'SafetyError'; }
}
function requireSafe(condition: unknown, code: string): asserts condition {
  if (!condition) throw new SafetyError(code);
}

/** Strict calendar validation and nanosecond precision: no Date.parse rollover,
 * local-time interpretation, or conversion of wall time to elapsed time. */
export function timestampNs(value: unknown): bigint {
  requireSafe(typeof value === 'string', 'TIMESTAMP_MISSING');
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  requireSafe(m, 'TIMESTAMP_MALFORMED');
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  requireSafe(year >= 1970 && month >= 1 && month <= 12 && day >= 1 && hour < 24 && minute < 60 && second < 60, 'TIMESTAMP_MALFORMED');
  const calendar = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  requireSafe(calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day, 'TIMESTAMP_MALFORMED');
  const zone = m[8]!;
  requireSafe(zone !== '-00:00', 'TIMESTAMP_UNKNOWN_OFFSET');
  const zoneHour = zone === 'Z' ? 0 : Number(zone.slice(1, 3));
  const zoneMinute = zone === 'Z' ? 0 : Number(zone.slice(4));
  requireSafe(zoneHour < 24 && zoneMinute < 60, 'TIMESTAMP_MALFORMED');
  const offset = (zoneHour * 60 + zoneMinute) * 60_000 * (zone.startsWith('-') ? -1 : 1);
  return BigInt(calendar.getTime() - offset) * 1_000_000n + BigInt((m[7] ?? '').padEnd(9, '0'));
}

// Concern A: cloud configuration, usable before boot and again on RUNNING readback.
export function validateConfiguration(vm: Instance, expectedId: string, nativeSeconds: 360 | 480 | 600 | 660 | 720 | 1800 | 5400 = POLICY.nativeSeconds): void {
  requireSafe(vm.id === expectedId, 'INSTANCE_ID_MISMATCH');
  requireSafe(vm.scheduling.maxRunDuration?.seconds === String(nativeSeconds) && (vm.scheduling.maxRunDuration.nanos ?? 0) === 0, 'NATIVE_DURATION_INVALID');
  requireSafe(vm.scheduling.instanceTerminationAction === 'STOP', 'TERMINATION_ACTION_INVALID');
  requireSafe(vm.scheduling.automaticRestart === false, 'AUTOMATIC_RESTART_ENABLED_OR_UNKNOWN');
  requireSafe(!vm.scheduling.terminationTime, 'CONFLICTING_ABSOLUTE_TERMINATION_TIME');
  requireSafe(!vm.resourcePolicies?.length, 'INSTANCE_SCHEDULE_PRESENT');
}

// Concern B: the provider field is authoritative; never recursively select a
// similarly named configuration field or recompute a replacement deadline.
export function validateDeadline(vm: Instance, start: StartReceipt, now: string, expectedId: string, nativeSeconds: 360 | 480 | 600 | 660 | 720 | 1800 | 5400 = POLICY.nativeSeconds, profile: RuntimeProfile = 'r1') {
  validateConfiguration(vm, expectedId, nativeSeconds);
  requireSafe(vm.status === 'RUNNING', 'VM_NOT_RUNNING');
  const requested = timestampNs(start.requestedAt);
  const latestStart = timestampNs(vm.lastStartTimestamp);
  const observed = timestampNs(start.observedRunningAt);
  const checked = timestampNs(now);
  const raw = vm.resourceStatus?.scheduling?.terminationTimestamp;
  const deadline = timestampNs(raw);
  requireSafe(requested <= latestStart && latestStart <= observed && observed <= checked, 'STALE_OR_CONTRADICTORY_START_TIMES');
  requireSafe(deadline > checked, 'DEADLINE_EXPIRED');
  // Upper bounds, not equality/tolerance around latestStart. Earlier valid
  // provider deadlines are preserved. No undocumented clock-skew allowance.
  requireSafe(deadline <= latestStart + BigInt(nativeSeconds) * 1_000_000_000n, 'DEADLINE_EXCEEDS_NATIVE_DURATION');
  requireSafe(nativeSeconds !== 660 || profile === 'p3', 'RUNTIME_PROFILE_INVALID');
  requireSafe(nativeSeconds !== 720 || profile === 'native-acceptance', 'RUNTIME_PROFILE_INVALID');
  requireSafe(nativeSeconds !== 5400 || profile === 'private-development', 'RUNTIME_PROFILE_INVALID');
  requireSafe(profile !== 'private-development' || nativeSeconds === 5400, 'RUNTIME_PROFILE_INVALID');
  requireSafe(nativeSeconds !== 1800 || profile === 'private-e2e', 'RUNTIME_PROFILE_INVALID');
  requireSafe(profile !== 'private-e2e' || nativeSeconds === 1800, 'RUNTIME_PROFILE_INVALID');
  requireSafe(nativeSeconds !== 600 || profile === 'p3-complete', 'RUNTIME_PROFILE_INVALID');
  const envelopeMs = runtimeLimits(profile).sessionMs - POLICY.automaticInitiationDelayMs;
  requireSafe(deadline <= requested + BigInt(envelopeMs) * 1_000_000n, 'DEADLINE_EXCEEDS_SESSION_ENVELOPE');
  return { providerDeadline: raw!, latestSafePlannedStopOffsetMs: envelopeMs };
}

export interface Clock {
  monotonicMs(): number;
  wallNow(): string;
  sleep(ms: number): Promise<void>;
}
export interface ControlPlane {
  get(signal: AbortSignal): Promise<Instance>;
  stop(signal: AbortSignal): Promise<unknown>;
}
export interface ExternalWatchdog {
  assertHealthy(): void; // process liveness + recent IPC heartbeat, not guest SSH
  requestStop(): void; // signal the already running independent process
  // Deliberately no disable/stop-watchdog method accessible to verifier.
}
export interface Event { code: string; elapsedMs: number }
function code(error: unknown): string {
  // Never log raw provider messages, command output, HTTP bodies or credentials.
  return error instanceof SafetyError ? error.code : 'UNEXPECTED_FAILURE';
}
function elapsed(clock: Clock, start: StartReceipt): number {
  const ms = clock.monotonicMs() - start.requestedMonotonicMs;
  requireSafe(Number.isFinite(ms) && ms >= 0, 'MONOTONIC_CLOCK_INVALID');
  return ms;
}
async function rpc<T>(call: (signal: AbortSignal) => Promise<T>, timeoutMs: number = POLICY.rpcMs): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([call(abort.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new SafetyError('API_TIMEOUT')); }, timeoutMs);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

/** Concern D: called in a separate process by the future transport adapter.
 * This routine has no dependency on deadline validation or guest verification.
 * STOP acknowledgements are not termination proof. On errors, keep supervising.
 * The 600s limit marks acceptance FAILED; it never terminates recovery polling.
 */
export async function superviseShutdown(options: {
  api: ControlPlane; clock: Clock; start: StartReceipt; expectedId: string;
  stopRequested(): boolean; record(event: Event): void;
  terminationEligible?(): boolean;
  profile?: RuntimeProfile;
}) {
  const { api, clock, start, record } = options;
  const limits = runtimeLimits(options.profile);
  let lastStop = -Infinity;
  let lastElapsed = -Infinity;
  let budgetFailed = false;
  let priorState: string | undefined;
  let lifecycleAccepted = true;
  for (;;) {
    const ms = elapsed(clock, start);
    requireSafe(ms >= lastElapsed, 'MONOTONIC_CLOCK_REGRESSED');
    lastElapsed = ms;
    if (ms >= limits.sessionMs && !budgetFailed) {
      budgetFailed = true; record({ code: 'SESSION_BUDGET_EXCEEDED', elapsedMs: ms });
    }
    try {
      const vm = await rpc(signal => api.get(signal));
      requireSafe(vm.id === options.expectedId, 'INSTANCE_ID_MISMATCH');
      if (vm.status === 'TERMINATED' && options.terminationEligible?.() === false) {
        record({ code: 'WAITING_FOR_START_OBSERVATION', elapsedMs: elapsed(clock, start) });
        if(options.profile==='private-development')requireSafe(elapsed(clock,start)<limits.sessionMs,'TERMINATION_DEADLINE_EXHAUSTED');
        await clock.sleep(POLICY.pollMs);
        continue;
      }
      const states: readonly VmState[] = ['PROVISIONING', 'STAGING', 'RUNNING', 'STOPPING', 'TERMINATED'];
      record({ code: `STATE_${states.includes(vm.status as VmState) ? vm.status : 'UNEXPECTED'}`, elapsedMs: elapsed(clock, start) });
      const order = states.indexOf(vm.status as VmState);
      const previousOrder = states.indexOf(priorState as VmState);
      if (order === -1 || (priorState !== undefined && previousOrder > order)) {
        lifecycleAccepted = false;
        record({ code: 'UNEXPECTED_STATE_TRANSITION', elapsedMs: elapsed(clock, start) });
      }
      priorState = vm.status;
      if (vm.status === 'TERMINATED') {
        const confirmedMs = elapsed(clock, start);
        if (confirmedMs >= limits.sessionMs && !budgetFailed) {
          budgetFailed = true; record({ code: 'SESSION_BUDGET_EXCEEDED', elapsedMs: confirmedMs });
        }
        return { state: 'TERMINATED' as const, confirmedElapsedMs: confirmedMs, runtimeAccepted: !budgetFailed, lifecycleAccepted };
      }
      const expected = ['PROVISIONING', 'STAGING', 'RUNNING', 'STOPPING'].includes(vm.status);
      const mustStop = options.stopRequested() || ms >= limits.earlyStopMs || !expected || !lifecycleAccepted;
      if (mustStop && vm.status !== 'STOPPING' && ms - lastStop >= POLICY.stopRetryMs) {
        lastStop = ms;
        try { await rpc(signal => api.stop(signal)); record({ code: 'STOP_ACKNOWLEDGED', elapsedMs: elapsed(clock, start) }); }
        catch (error) { record({ code: `STOP_${code(error)}`, elapsedMs: elapsed(clock, start) }); }
      }
    } catch (error) {
      record({ code: `READ_${code(error)}`, elapsedMs: elapsed(clock, start) });
      // Do not assume a failed GET means stopped. Request STOP on the fixed,
      // prevalidated target even when status cannot be obtained.
      if (ms - lastStop >= POLICY.stopRetryMs) {
        lastStop = ms;
        try { await rpc(signal => api.stop(signal)); }
        catch (stopError) { record({ code: `STOP_${code(stopError)}`, elapsedMs: elapsed(clock, start) }); }
      }
    }
    if(options.profile==='private-development')requireSafe(elapsed(clock,start)<limits.sessionMs,'TERMINATION_DEADLINE_EXHAUSTED');
    await clock.sleep(POLICY.pollMs);
  }
}

/** Concerns A/B/C separated from D. The independent watchdog must already be
 * running before a live adapter submits its one start request. This module has
 * no start method and is not an authorized live runner. */
export async function verifyStartedInstance(options: {
  api: ControlPlane; clock: Clock; start: StartReceipt; expectedId: string;
  watchdog: ExternalWatchdog;
  nativeSeconds?: 360 | 480 | 600 | 660 | 720 | 1800 | 5400;
  guestTimeoutMs?: 30_000 | 90_000 | 360_000 | 420_000 | 450_000 | 480_000 | 1_440_000 | 4_400_000;
  profile?: RuntimeProfile;
  verifyGuest(signal: AbortSignal): Promise<void>;
}) {
  const { api, clock, start, watchdog } = options;
  const limits = runtimeLimits(options.profile);
  let failure: string | undefined;
  try {
    watchdog.assertHealthy();
    requireSafe(elapsed(clock, start) < limits.earlyStopMs, 'VERIFICATION_WINDOW_EXPIRED');
    const vm = await rpc(signal => api.get(signal));
    validateDeadline(vm, start, clock.wallNow(), options.expectedId, options.nativeSeconds, options.profile);
    watchdog.assertHealthy();
    // Guest adapter must enforce its own shorter timeout and heartbeat checks.
    await rpc(signal => options.verifyGuest(signal), Math.min(options.guestTimeoutMs ?? 30_000, limits.earlyStopMs - elapsed(clock, start)));
    watchdog.assertHealthy();
    requireSafe(elapsed(clock, start) < limits.earlyStopMs, 'VERIFICATION_WINDOW_EXPIRED');
  } catch (error) { failure = code(error); }
  finally {
    // IPC first: a main GET/STOP failure cannot prevent independent early STOP.
    try { watchdog.requestStop(); }
    catch { failure ??= 'WATCHDOG_SIGNAL_FAILED'; }
    try { await rpc(signal => api.stop(signal)); }
    catch (error) { failure ??= `STOP_${code(error)}`; }
  }
  // A transport ACK never constitutes a successful verification or termination.
  return { verificationPassed: failure === undefined, failure, terminationConfirmed: false as const };
}
