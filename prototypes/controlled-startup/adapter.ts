import { createHash, randomBytes } from 'node:crypto';
import { runGuestStages } from './stages.js';
import { execFile, fork, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  validateConfiguration, validateDeadline, superviseShutdown, verifyStartedInstance,
  SafetyError, runtimeLimits, type RuntimeProfile, type Instance, type Clock, type ControlPlane, type StartReceipt,
} from './controller.js';

export const TARGET = Object.freeze({
  project: 'inspiring-tower-423517-i6', zone: 'us-central1-a',
  name: 'clipforge-staging', id: '1495688738560510510', nativeSeconds: 360 as const,
});
const command = promisify(execFile);
export const realClock: Clock = {
  monotonicMs: () => performance.now(), wallNow: () => new Date().toISOString(),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
};
export interface LivePlane extends ControlPlane { start(signal: AbortSignal): Promise<unknown> }
type Request = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;
export function createComputeAdapter(token: () => Promise<string>, request: Request = fetch): LivePlane {
  const base = `https://compute.googleapis.com/compute/v1/projects/${TARGET.project}/zones/${TARGET.zone}/instances/${TARGET.name}`;
  let startUsed = false;
  async function call(method: 'GET' | 'POST', suffix: '' | '/start' | '/stop', signal: AbortSignal) {
    const response = await request(base + suffix, {
      method, signal, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    if (!response.ok) throw new SafetyError(`COMPUTE_HTTP_${response.status}`);
    return await response.json();
  }
  return {
    async get(signal) {
      const raw: unknown = await call('GET', '', signal);
      if (!raw || typeof raw !== 'object') throw new SafetyError('INSTANCE_RESPONSE_INVALID');
      const vm = raw as Instance;
      if (vm.id !== TARGET.id || typeof vm.status !== 'string' || !vm.scheduling) throw new SafetyError('INSTANCE_RESPONSE_INVALID');
      return vm;
    },
    start(signal) {
      if (startUsed) throw new SafetyError('START_ALREADY_ATTEMPTED');
      startUsed = true; return call('POST', '/start', signal);
    },
    stop: signal => call('POST', '/stop', signal),
  };
}

export interface VerifierProcess {
  ready: Promise<void>;
  run(start: StartReceipt): void;
  heartbeat(): void;
  cancel(): void;
  outcome(): unknown;
}
export async function runSession(options: {
  api: LivePlane; clock: Clock;
  launchVerifier(stop: () => void): VerifierProcess;
  claimStart(start: StartReceipt): void;
  record(event: object): void;
  profile?: RuntimeProfile;
  watchdog?: {assertHealthy():void; subscribe(callback:(code:string)=>void):()=>void};
}) {
  const { api, clock, record } = options;
  const profile = options.profile ?? 'r1';
  const limits = runtimeLimits(profile);
  const nativeSeconds = profile === 'private-development' ? 5400 : profile === 'private-e2e' ? 1800 : profile === 'native-acceptance' ? 720 : profile === 'p3-complete' ? 600 : profile === 'p3' ? 660 : 360;
  const before = await api.get(AbortSignal.timeout(10_000));
  validateConfiguration(before, TARGET.id, nativeSeconds);
  if (before.status !== 'TERMINATED') throw new SafetyError('PREFLIGHT_NOT_TERMINATED');
  let stop = false, seenActive = false, startFailed = false;
  const child = options.launchVerifier(() => { stop = true; });
  await child.ready; // process/IPC readiness established BEFORE one start request
  const start: StartReceipt = { requestedAt: clock.wallNow(), requestedMonotonicMs: clock.monotonicMs(), observedRunningAt: clock.wallNow() };
  try { options.watchdog?.assertHealthy(); options.claimStart(start); }
  catch (error) { child.cancel(); throw error; }
  record({ code: 'ONE_START_REQUEST', at: start.requestedAt });
  let observedStart: string | undefined;
  let stopInFlight: Promise<unknown> | undefined;
  const fencedStop = async (signal: AbortSignal) => {
    if(profile !== 'private-development') return api.stop(signal);
    if(stopInFlight) return stopInFlight;
    stopInFlight = (async () => {
      const live = await api.get(signal);
      if(live.id !== TARGET.id) throw new SafetyError('STOP_INSTANCE_ID_MISMATCH');
      if(live.status === 'TERMINATED') return;
      const boot = live.lastStartTimestamp;
      const requested = Date.parse(start.requestedAt);
      const actual = Date.parse(boot ?? '');
      if(!boot || boot === before.lastStartTimestamp || !Number.isFinite(actual) ||
         actual < requested || actual > requested + 120_000 ||
         (observedStart && observedStart !== boot)) throw new SafetyError('STOP_START_IDENTITY_UNPROVEN');
      observedStart = boot;
      return api.stop(signal);
    })();
    try { return await stopInFlight; } finally { stopInFlight = undefined; }
  };
  const emergency = (code: string) => {
    stop = true;
    child.cancel();
    record({code,at:clock.wallNow()});
    void fencedStop(AbortSignal.timeout(10_000)).catch(() => record({code:'EMERGENCY_STOP_API_FAILURE'}));
  };
  const unsubscribe = options.watchdog?.subscribe(emergency);
  // Independent timer can dispatch STOP while a GET or child SSH is outstanding.
  const earlyTimer = setTimeout(() => {
    stop = true; record({ code: 'EXTERNAL_STOP_DEADLINE', at: clock.wallNow() });
    void fencedStop(AbortSignal.timeout(10_000)).catch(() => record({ code: 'EARLY_STOP_API_FAILURE' }));
  }, limits.earlyStopMs);
  // Parent IS the external watchdog. Main verification lives in a separate child;
  // child crash/hang cannot stop parent polling or its four-minute STOP trigger.
  let verificationDispatched = false;
  const monitoredApi: ControlPlane = {
    async get(signal) {
      child.heartbeat();
      const vm = await api.get(signal);
      if (vm.status !== 'TERMINATED') seenActive = true;
      if (vm.status === 'RUNNING' && !verificationDispatched && !stop) {
        const observed = { ...start, observedRunningAt: clock.wallNow() };
        verificationDispatched = true;
        try {
          const validated = validateDeadline(vm, observed, clock.wallNow(), TARGET.id, nativeSeconds, profile);
          record({ code: 'RUNNING_GUARD_VERIFIED', at: observed.observedRunningAt,
            latestStart: vm.lastStartTimestamp, providerDeadline: validated.providerDeadline });
          observedStart = vm.lastStartTimestamp;
          child.run(observed);
        } catch (error) {
          stop = true; record({ code: error instanceof SafetyError ? error.code : 'VERIFIER_DISPATCH_FAILED' });
        }
      }
      return vm;
    },
    async stop(signal) { stop = true; record({ code: 'STOP_REQUEST', at: clock.wallNow() }); return fencedStop(signal); },
  };
  // Observe start rejection immediately. No unhandled promise rejection race.
  const begin = api.start(AbortSignal.timeout(10_000)).then(
    () => record({ code: 'START_ACKNOWLEDGED', at: clock.wallNow() }),
    error => { startFailed = true; stop = true; record({ code: error instanceof SafetyError ? error.code : 'START_API_FAILURE' }); },
  );
  try {
    const terminated = await superviseShutdown({
      api: monitoredApi, clock, start, expectedId: TARGET.id, profile,
      stopRequested: () => stop,
      // A pre-start TERMINATED read cannot prematurely complete supervision.
      terminationEligible: () => seenActive || (startFailed && clock.monotonicMs() - start.requestedMonotonicMs >= limits.sessionMs),
      record: event => record({ ...event, at: clock.wallNow() }),
    });
    await begin;
    const result = { ...terminated, verifier: child.outcome(), startFailed, startCount: 1 };
    record({ code: 'SESSION_TERMINATED', at: clock.wallNow(), ...result });
    return result;
  } finally { clearTimeout(earlyTimer); unsubscribe?.(); child.cancel(); }
}

export function spawnVerifier(stop: () => void, evidence: string, guestScript: string, executable = __filename, profile: RuntimeProfile = 'r1'): VerifierProcess {
  let outcome: unknown = null;
  const child: ChildProcess = fork(executable, ['--verifier', evidence, guestScript, profile], {
    detached: false, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  let resolveReady: () => void;
  let rejectReady: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const readyTimer = setTimeout(() => { rejectReady(new SafetyError('VERIFIER_NOT_READY')); child.kill('SIGKILL'); }, 10_000);
  child.on('message', (message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const m = message as { type?: string; result?: unknown };
    if (m.type === 'ready') { clearTimeout(readyTimer); resolveReady(); }
    if (m.type === 'stop') stop();
    if (m.type === 'result') { outcome = m.result; stop(); }
  });
  child.on('error', () => { stop(); rejectReady(new SafetyError('VERIFIER_PROCESS_ERROR')); });
  child.on('exit', (exitCode, signal) => {
    clearTimeout(readyTimer); stop();
    if (outcome === null) outcome = { failure: 'VERIFIER_EXITED', exitCode, signal };
    rejectReady(new SafetyError('VERIFIER_EXITED_BEFORE_READY'));
  });
  const send = (value: object) => { if (child.connected) child.send(value, () => {}); else stop(); };
  return { ready,
    run: start => send({ type: 'run', start, elapsedAtDispatchMs: performance.now() - start.requestedMonotonicMs }),
    heartbeat: () => send({ type: 'heartbeat' }),
    cancel: () => { clearTimeout(readyTimer); if (child.exitCode === null) child.kill('SIGKILL'); },
    outcome: () => outcome,
  };
}

let cachedToken: string | undefined, tokenExpiry = 0;
let tokenRefresh: Promise<string> | undefined;
export async function accessToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiry - 5000) return cachedToken;
  if (tokenRefresh) return tokenRefresh;
  tokenRefresh = (async () => {
    const { stdout } = await command('gcloud', ['config', 'config-helper', '--force-auth-refresh', '--format=json', '--quiet'], { timeout: 8_000, maxBuffer: 16_384 });
    const value = JSON.parse(stdout).credential;
    const expiry = Date.parse(value.token_expiry);
    if (typeof value.access_token !== 'string' || value.access_token.length < 40 || !(expiry > Date.now())) throw new SafetyError('SOURCE_CREDENTIAL_EXPIRED');
    cachedToken = value.access_token; tokenExpiry = expiry; return cachedToken;
  })();
  try { return await tokenRefresh; } finally { tokenRefresh = undefined; }
}
export { verifyStartedInstance };
export function parseGuestOutput(stdout: string) {
  const lines = stdout.split('\n').filter(Boolean).map(line => {
    const raw: unknown = JSON.parse(line);
    if (!raw || typeof raw !== 'object' || typeof (raw as { kind?: unknown }).kind !== 'string') throw new SafetyError('GUEST_RESPONSE_INVALID');
    const value = raw as { kind: string; data?: unknown };
    return { kind: value.kind, data: value.data };
  });
  return { lines, containment: lines.some(line => line.kind === 'containmentChecksPassed' && line.data === true) };
}
export function recoverableQuotaSetup(lines: { kind: string; data: unknown }[]) {
  const safe = lines.some(x => x.kind === 'containmentChecksPassed' && x.data === true);
  const clean = lines.some(x => x.kind === 'quotaCleanup' && (x.data as { cleaned?: boolean })?.cleaned === true);
  const failure = lines.find(x => x.kind === 'quotaFailure')?.data as { detail?: string } | undefined;
  return safe && clean && /^(COMMAND_FAILED:(xfs_quota|xfs_io|mkfs.xfs|apt-get)|QUOTA_REPORT_ROW_MISSING|PROJECT_STAT_MISSING|NEAR_LIMIT_NOT_REACHED)/.test(failure?.detail ?? '');
}
export function sshFailureEvidence(error: unknown) {
  const value = (error && typeof error === 'object' ? error : {}) as { code?: unknown; signal?: unknown; stdout?: unknown; stderr?: unknown };
  const stderr = typeof value.stderr === 'string' ? value.stderr : '';
  const stdout = typeof value.stdout === 'string' ? value.stdout : '';
  const category = /Permission denied|not authorized|IAM_PERMISSION_DENIED/i.test(stderr) ? 'AUTHORIZATION_FAILED'
    : /ABORTED: Multiple concurrent mutations were attempted\. Please retry the request\./.test(stderr) ? 'METADATA_MUTATION_CONFLICT'
    : /Connection refused/i.test(stderr) ? 'CONNECTION_REFUSED'
    : /Connection timed out|connect.*timed out/i.test(stderr) ? 'CONNECT_TIMEOUT'
    : /failed to connect to backend|Error while connecting.*4003/i.test(stderr) ? 'IAP_BACKEND_UNAVAILABLE'
    : value.code === 'E2BIG' ? 'COMMAND_TOO_LARGE' : 'SSH_UNCLASSIFIED';
  return { category, exitCode: typeof value.code === 'number' ? value.code : ['E2BIG', 'ETIMEDOUT', 'ABORT_ERR'].includes(String(value.code)) ? String(value.code) : null,
    signal: ['SIGKILL', 'SIGTERM'].includes(String(value.signal)) ? String(value.signal) : null,
    stdoutBytes: Buffer.byteLength(stdout), stderrBytes: Buffer.byteLength(stderr) };
}
export interface SshTransport {
  execute(args: string[], options: { signal: AbortSignal; timeout: number; killSignal: 'SIGKILL'; maxBuffer: number }, input?: string): Promise<{ stdout: string }>;
  isRunning(signal: AbortSignal): Promise<boolean>;
}
export interface EvidenceChannel { token: string; record(line: { kind: string; data: unknown }): void }
export class EvidenceDecoder {
  private pending = '';
  private acknowledged = false;
  constructor(private channel: EvidenceChannel, private acknowledge: (text: string) => void) {}
  feed(chunk: string) {
    this.pending += chunk;
    if (Buffer.byteLength(this.pending) > 64 * 1024) throw new SafetyError('EVIDENCE_LINE_TOO_LARGE');
    let newline: number;
    while ((newline = this.pending.indexOf('\n')) >= 0) {
      const text = this.pending.slice(0, newline); this.pending = this.pending.slice(newline + 1);
      const line: unknown = JSON.parse(text);
      if (!line || typeof line !== 'object' || typeof (line as { kind?: unknown }).kind !== 'string') throw new SafetyError('EVIDENCE_LINE_INVALID');
      const value = line as { kind: string; data: unknown };
      this.channel.record(value); // durable append finishes BEFORE ACK
      if (value.kind === 'quotaEvidenceReady') {
        if (this.acknowledged || (value.data as { token?: unknown })?.token !== this.channel.token) throw new SafetyError('EVIDENCE_TOKEN_INVALID');
        this.acknowledge(`ACK:${this.channel.token}\n`); this.acknowledged = true;
      }
    }
  }
  finish() { if (this.pending || !this.acknowledged) throw new SafetyError('EVIDENCE_INCOMPLETE'); }
}
export function executeWithInput(executable: string, args: string[], options: Parameters<SshTransport['execute']>[1], input = '', channel?: EvidenceChannel): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    let inputFailed = false;
    let protocolFailure: unknown;
    const child = execFile(executable, args, { ...options, encoding: 'utf8' }, (error, stdout, stderr) => {
      try { decoder?.finish(); } catch (failure) { protocolFailure ??= failure; }
      if (protocolFailure) reject(Object.assign(protocolFailure, { stdout, stderr }));
      else if (error) reject(Object.assign(error, { stdout, stderr }));
      else if (inputFailed) reject(new SafetyError('SSH_STDIN_WRITE_FAILED'));
      else resolve({ stdout });
    });
    const decoder = channel ? new EvidenceDecoder(channel, text => child.stdin?.end(text)) : undefined;
    if (decoder) child.stdout?.on('data', (chunk: string) => {
      try { decoder.feed(chunk); } catch (failure) { protocolFailure = failure; child.kill('SIGKILL'); }
    });
    // A successful control command can close its unused stdin before end('')
    // completes. No bytes were lost in that case. Script/ACK writes remain fatal.
    child.stdin?.on('error', () => { inputFailed = Boolean(input) || Boolean(channel); });
    if (channel) { if (input) child.stdin?.write(input); }
    else child.stdin?.end(input);
  });
}
export async function sshGuest(script: string, signal: AbortSignal, evidence: string, profile: RuntimeProfile = 'r1', retried = false, connectionAttempt = 0, injected?: SshTransport): Promise<void> {
  const transport = injected ?? {
    execute: (args, options, input) => executeWithInput('gcloud', args, options, input),
    isRunning: async readSignal => (await createComputeAdapter(accessToken).get(readSignal)).status === 'RUNNING',
  } satisfies SshTransport;
  let stdout: string;
  try {
    ({ stdout } = await transport.execute(['compute', 'ssh', TARGET.name,
    `--project=${TARGET.project}`, `--zone=${TARGET.zone}`, '--tunnel-through-iap',
    '--quiet', '--ssh-key-expire-after=15m', '--ssh-flag=-o ConnectTimeout=15',
    '--ssh-flag=-o ConnectionAttempts=1', '--command=sudo python3 -', '--', '-T'],
    { signal, timeout: profile === 'private-e2e' ? 1_450_000 : profile === 'p3' ? 440_000 : 80_000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 }, script));
  } catch (error) {
    const diagnostic = sshFailureEvidence(error);
    appendFileSync(join(evidence, 'ssh-failures.jsonl'), JSON.stringify({ ...diagnostic, connectionAttempt, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
    // Same-boot retries are only for empty-output transient connection failures.
    // Confirm RUNNING using the control plane; never start a stopped VM via SSH.
    if (diagnostic.stdoutBytes === 0 && connectionAttempt < 2 && !signal.aborted &&
      ['CONNECTION_REFUSED', 'CONNECT_TIMEOUT', 'IAP_BACKEND_UNAVAILABLE'].includes(diagnostic.category) &&
      await transport.isRunning(AbortSignal.any([signal, AbortSignal.timeout(10_000)]))) {
      return sshGuest(script, signal, evidence, profile, retried, connectionAttempt + 1, transport);
    }
    // Retain safe JSON already emitted if the probe detected a workload and
    // exited early. Never persist execFile's error message (it embeds argv).
    const partial = (error as { stdout?: unknown }).stdout;
    if (typeof partial === 'string') {
      try {
        const { lines } = parseGuestOutput(partial);
        writeFileSync(join(evidence, 'guest-partial.json'), JSON.stringify(lines), { mode: 0o600 });
        if (profile === 'p3' && !retried && recoverableQuotaSetup(lines)) {
          // One bounded same-boot correction opportunity for the trusted operator.
          // Never wait on containment, cleanup, or genuine enforcement failures.
          writeFileSync(join(evidence, 'quota-retry-needed.json'), JSON.stringify({ recoverableSetup: true, at: new Date().toISOString() }), { mode: 0o600 });
          const until = performance.now() + 90_000;
          while (!signal.aborted && performance.now() < until) {
            const retry = join(evidence, 'guest-retry.py');
            if (existsSync(retry)) return await sshGuest(readFileSync(retry, 'utf8'), signal, evidence, profile, true, connectionAttempt, transport);
            await realClock.sleep(1_000);
          }
        }
      }
      catch { /* no trusted guest projection available; fixed classification below */ }
    }
    throw new SafetyError('SSH_COMMAND_FAILED');
  }
  // Guest script emits only the reviewed JSON projection. No stderr persistence.
  const { lines, containment } = parseGuestOutput(stdout);
  writeFileSync(join(evidence, 'guest.json'), JSON.stringify(lines, null, 2), { mode: 0o600 });
  if (!containment) throw new SafetyError('GUEST_CONTAINMENT_NOT_PROVEN');
  if (profile === 'p3' && !lines.some(line => line.kind === 'quotaChecksPassed' && line.data === true)) throw new SafetyError('QUOTA_ENFORCEMENT_NOT_PROVEN');
}

export function safeRemoteDiagnostic(error: unknown) {
  const value = error as { stderr?: unknown };
  // Fixed, useful diagnostic phrases only. Never persist command strings, host
  // identities, traceback source lines, credentials, or arbitrary stderr.
  const stderr = typeof value.stderr === 'string' ? value.stderr : '';
  const phrases = ['Permission denied', 'Connection refused', 'Connection timed out',
    'No such file or directory', 'a password is required', 'command not found',
    'SyntaxError', 'Traceback', 'EDQUOT', 'Disk quota exceeded', 'Read-only file system'];
  return { ...sshFailureEvidence(error), stderrIndicators: phrases.filter(x => stderr.includes(x)) };
}
async function stagedGuest(signal: AbortSignal, evidence: string, scriptPath: string, api: LivePlane) {
  const nonce = randomBytes(16).toString('hex');
  const record = (stage: string, data: unknown) => appendFileSync(join(evidence, 'stages.jsonl'), JSON.stringify({ stage, at: new Date().toISOString(), data }) + '\n', { mode: 0o600, flush: true });
  const common = [`--project=${TARGET.project}`, `--zone=${TARGET.zone}`, '--tunnel-through-iap', '--quiet'];
  const execute = async (stage: string, args: string[], timeout: number, input?: string) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if ((await api.get(AbortSignal.any([signal, AbortSignal.timeout(10_000)]))).status !== 'RUNNING') throw new SafetyError('SSH_REQUIRES_RUNNING');
      try {
        const channel = stage.startsWith('C-D-native-quota') ? { token: nonce, record: (line: { kind: string; data: unknown }) => record('guest-stream', line) } : undefined;
        const result = await executeWithInput('gcloud', args, { signal, timeout, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 }, input ?? '', channel);
        record(stage, { exitCode: 0, stdoutBytes: Buffer.byteLength(result.stdout) });
        return result.stdout;
      } catch (error) {
        const diagnostic = safeRemoteDiagnostic(error); record(stage, { attempt, ...diagnostic });
        if (diagnostic.stdoutBytes === 0 && attempt < 2 && !signal.aborted && ['CONNECTION_REFUSED', 'CONNECT_TIMEOUT', 'IAP_BACKEND_UNAVAILABLE'].includes(diagnostic.category)) continue;
        throw error;
      }
    }
    throw new SafetyError('SSH_ATTEMPTS_EXHAUSTED');
  };
  const quotaLocalPath = join(evidence, 'quota.py');
  await runGuestStages({ nonce, containmentScript: readFileSync(scriptPath, 'utf8'),
    quotaLocalPath, quotaSource: readFileSync(quotaLocalPath, 'utf8'), record,
    correction: async previousHash => {
      writeFileSync(join(evidence, 'correction-needed.json'), JSON.stringify({ previousHash, at: new Date().toISOString(), maximumWaitSeconds: 75 }), { mode: 0o600 });
      const until = performance.now() + 75_000;
      while (!signal.aborted && performance.now() < until) {
        const source = join(evidence, 'quota-correction.py');
        const approval = join(evidence, 'correction-reviewed.json');
        if (existsSync(source) && existsSync(approval)) {
          const review = JSON.parse(readFileSync(approval, 'utf8')) as { previousHash?: string; correctedHash?: string; diagnosis?: string; testsPassed?: boolean };
          const content = readFileSync(source, 'utf8');
          if (review.previousHash !== previousHash || review.correctedHash !== createHash('sha256').update(content).digest('hex') || !review.diagnosis || review.testsPassed !== true) throw new SafetyError('CORRECTION_REVIEW_INVALID');
          return { path: source, source: content };
        }
        await realClock.sleep(1_000);
      }
      throw new SafetyError('CORRECTION_WINDOW_EXPIRED');
    },
    remote: {
      command: (stage, cmd, input, timeout = 40_000) => execute(stage, ['compute', 'ssh', TARGET.name, ...common,
        '--ssh-key-expire-after=15m', '--ssh-flag=-T', '--ssh-flag=-o ConnectTimeout=15', '--ssh-flag=-o ConnectionAttempts=1', `--command=${cmd}`], timeout, input),
      upload: async (source, destination) => { await execute('B-script-upload', ['compute', 'scp', ...common, source, `${TARGET.name}:${destination}`], 40_000); },
    },
  });
}

async function childMain(evidence: string, scriptPath: string, profile: RuntimeProfile) {
  let heartbeat = performance.now();
  const api = createComputeAdapter(accessToken);
  let used = false;
  process.on('disconnect', () => process.exit(2));
  await accessToken(); // credentials ready before child readiness, not during STOP
  process.on('message', (message: { type?: string; start?: StartReceipt; elapsedAtDispatchMs?: number }) => {
    if (message.type === 'heartbeat') heartbeat = performance.now();
    if (message.type !== 'run' || !message.start || used) return;
    used = true;
    const elapsedMs = message.elapsedAtDispatchMs;
    if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= runtimeLimits(profile).earlyStopMs) {
      process.send?.({ type: 'stop' }); return;
    }
    // Transfer elapsed duration across process clock origins, never wall time.
    const start = { ...message.start, requestedMonotonicMs: performance.now() - elapsedMs };
    void verifyStartedInstance({ api, clock: realClock, start, expectedId: TARGET.id, profile,
      nativeSeconds: profile === 'private-development' ? 5400 : profile === 'private-e2e' ? 1800 : profile === 'native-acceptance' ? 720 : profile === 'p3-complete' ? 600 : profile === 'p3' ? 660 : 360, guestTimeoutMs: profile === 'private-e2e' ? 1_440_000 : profile === 'p3-complete' ? 360_000 : profile === 'p3' ? 450_000 : 90_000,
      watchdog: {
        assertHealthy: () => { if (!process.connected || performance.now() - heartbeat > 20_000) throw new SafetyError('WATCHDOG_HEARTBEAT_STALE'); },
        requestStop: () => { process.send?.({ type: 'stop' }); },
      },
      verifyGuest: signal => profile === 'p3-complete' ? stagedGuest(signal, evidence, scriptPath, api) : sshGuest(readFileSync(scriptPath, 'utf8'), signal, evidence, profile),
    }).then(result => { process.send?.({ type: 'result', result }); }, () => { process.send?.({ type: 'stop' }); });
  });
  process.send?.({ type: 'ready' });
}

async function main() {
  if (process.argv[2] === '--verifier') return childMain(process.argv[3]!, process.argv[4]!, process.argv[5] as RuntimeProfile);
  if (!['--execute-r1v2', '--execute-p3', '--execute-p3-complete-1', '--execute-p3-security', '--execute-p3-final'].includes(process.argv[2] ?? '')) throw new SafetyError('EXPLICIT_AUTHORIZATION_FLAG_REQUIRED');
  const profile: RuntimeProfile = ['--execute-p3-complete-1', '--execute-p3-security', '--execute-p3-final'].includes(process.argv[2] ?? '') ? 'p3-complete' : process.argv[2] === '--execute-p3' ? 'p3' : 'r1';
  const evidence = join(homedir(), process.argv[2] === '--execute-p3-final' ? 'clipforge-p3-final-20261031' : process.argv[2] === '--execute-p3-security' ? 'clipforge-p3-security-20261031' : profile === 'p3-complete' ? 'clipforge-p3-complete-20261031/attempt-1' : profile === 'p3' ? 'clipforge-p3-20261031' : 'clipforge-r1v2-20261031');
  const guest = join(evidence, 'guest.py');
  readFileSync(guest); // Fail BEFORE start if the reviewed verifier is unavailable.
  mkdirSync(evidence, { recursive: true, mode: 0o700 });
  const api = createComputeAdapter(accessToken);
  const record = (event: object) => { appendFileSync(join(evidence, 'supervisor.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 }); console.log(JSON.stringify(event)); };
  const result = await runSession({ api, clock: realClock, record, profile,
    claimStart: start => writeFileSync(join(evidence, 'start-request.json'), JSON.stringify(start), { flag: 'wx', mode: 0o600 }),
    launchVerifier: stop => spawnVerifier(stop, evidence, guest, __filename, profile),
  });
  writeFileSync(join(evidence, 'final.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
}
if (require.main === module) void main().catch(error => { console.error(error instanceof SafetyError ? error.code : 'CONTROLLER_FAILURE'); process.exitCode = 1; });
