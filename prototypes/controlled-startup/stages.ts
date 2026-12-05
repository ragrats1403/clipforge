import { createHash } from 'node:crypto';
import { SafetyError } from './controller.js';

export interface GuestLine { kind: string; data: unknown }
export interface StageRemote {
  command(stage: string, command: string, input?: string, timeoutMs?: number): Promise<string>;
  upload(source: string, destination: string): Promise<void>;
}
export function parseStageOutput(stdout: string): GuestLine[] {
  return stdout.split('\n').filter(Boolean).map(line => {
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== 'object' || typeof (value as GuestLine).kind !== 'string') throw new SafetyError('REMOTE_PROTOCOL_INVALID');
    return { kind: (value as GuestLine).kind, data: (value as GuestLine).data };
  });
}
export function quotaEvidenceComplete(lines: GuestLine[]) {
  const required = ['byteBoundary', 'bytePersistence', 'byte_buffered', 'byte_direct', 'inodeBoundary', 'inodePersistence', 'projectBoundary', 'restrictedSurfaces'];
  return required.every(kind => lines.some(x => x.kind === kind)) &&
    lines.filter(x => x.kind === 'unprivilegedProjectChange').length === 2 &&
    lines.some(x => x.kind === 'evidenceAcknowledged' && x.data === true) &&
    lines.some(x => x.kind === 'quotaChecksPassed' && x.data === true) &&
    lines.some(x => x.kind === 'quotaCleanup' && (x.data as { cleaned?: boolean })?.cleaned === true);
}
export function recoverableHarnessEvidence(lines: GuestLine[]) {
  const failure = lines.find(x => x.kind === 'quotaFailure')?.data as { detail?: string } | undefined;
  return lines.some(x => x.kind === 'quotaCleanup' && (x.data as { cleaned?: boolean })?.cleaned === true) &&
    lines.filter(x => x.kind === 'unprivilegedProjectChange').length === 2 &&
    typeof failure?.detail === 'string' && /^(NEAR_LIMIT_NOT_REACHED|COMMAND_FAILED:(xfs_io|xfs_quota)|INODE_DIRECTORY_ACCOUNTING_FAILED)/.test(failure.detail);
}
export async function runGuestStages(options: {
  remote: StageRemote; nonce: string; containmentScript: string;
  quotaLocalPath: string; quotaSource: string;
  record(stage: string, data: unknown): void;
  correction?(previousHash: string): Promise<{ path: string; source: string }>;
}) {
  const { remote, record } = options;
  if (!/^[a-f0-9]{32}$/.test(options.nonce)) throw new SafetyError('STAGE_NONCE_INVALID');
  const marker = `CLIPFORGE_READY_${options.nonce}`;
  const ready = await remote.command('A-readiness', `set -eu; printf '%s\\n' '${marker}'; id -u; sudo -n id -u; systemctl is-active google-guest-agent.service`);
  const values = ready.trim().split(/\r?\n/);
  if (values.length !== 4 || values[0] !== marker || !/^\d+$/.test(values[1]!) || Number(values[1]) === 0 || values[2] !== '0' || values[3] !== 'active') throw new SafetyError('STAGE_A_READINESS_FAILED');
  record('A-readiness', { passed: true, markerMatched: true, nonrootSshUser: true, noninteractiveSudo: true, guestAgent: 'active' });
  async function containment(stage: string) {
    let output = await remote.command(stage, 'sudo -n python3 -', options.containmentScript);
    if (!output.trim()) {
      // Short, previously verified R1 probe only; never inline the large verifier.
      output = await remote.command(`${stage}-short-heredoc`, `sudo -n python3 - <<'CF_${options.nonce}'\n${options.containmentScript}\nCF_${options.nonce}\n`);
    }
    const lines = parseStageOutput(output);
    record(stage, lines);
    if (!lines.some(x => x.kind === 'containmentChecksPassed' && x.data === true)) throw new SafetyError('STAGE_A_CONTAINMENT_FAILED');
  }
  await containment('A-containment');
  const path = `/tmp/clipforge-p3-client-${options.nonce}.py`;
  let digest = createHash('sha256').update(options.quotaSource).digest('hex');
  await remote.upload(options.quotaLocalPath, path);
  const prefix = () => `set -eu; printf '%s  %s\\n' '${digest}' '${path}' | sha256sum -c --status; sudo -n python3 '${path}'`;
  let verified = false;
  try {
    const residue = parseStageOutput(await remote.command('B-residue', prefix() + ' --residue-only'));
    record('B-residue', residue);
    if (!residue.some(x => x.kind === 'residueSafe' && x.data === true)) throw new SafetyError('STAGE_B_RESIDUE_UNSAFE');
    let quota: GuestLine[];
    try { quota = parseStageOutput(await remote.command('C-D-native-quota', prefix() + ` --quota-test --evidence-token=${options.nonce}`, undefined, 290_000)); }
    catch (error) {
      const stdout = (error as { stdout?: unknown }).stdout;
      let partial: GuestLine[] = [];
      if (typeof stdout === 'string') {
        try { partial = parseStageOutput(stdout); record('C-D-partial', partial); }
        catch { record('C-D-partial-invalid', { outputBytes: Buffer.byteLength(stdout) }); }
      }
      if (!options.correction || !recoverableHarnessEvidence(partial)) throw error;
      record('correction-window', { previousHash: digest, securityFailuresNeverRetried: true });
      const corrected = await options.correction(digest);
      digest = createHash('sha256').update(corrected.source).digest('hex');
      await remote.upload(corrected.path, path);
      record('corrected-source', { digest });
      quota = parseStageOutput(await remote.command('C-D-native-quota-corrected', prefix() + ` --quota-test --evidence-token=${options.nonce}`, undefined, 180_000));
    }
    record('C-D-native-quota', quota);
    if (!quotaEvidenceComplete(quota)) throw new SafetyError('STAGE_D_QUOTA_OR_CLEANUP_FAILED');
    await containment('D-final-containment');
    verified = true;
    record('all-stages', { passed: true });
  } finally {
    try { if (!verified) await containment('D-failure-containment'); }
    finally {
    await remote.command('script-cleanup', `set -eu; rm -- '${path}'; test ! -e '${path}'`);
    record('script-cleanup', { removed: true });
    }
  }
}
