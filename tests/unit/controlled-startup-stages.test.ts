import { describe, expect, it, vi } from 'vitest';
import { parseStageOutput, runGuestStages, type StageRemote } from '../../prototypes/controlled-startup/stages.js';
import { safeRemoteDiagnostic } from '../../prototypes/controlled-startup/adapter.js';
const nonce = 'a'.repeat(32);
const containment = '{"kind":"containmentChecksPassed","data":true}\n';
const quota = [...['byteBoundary', 'bytePersistence', 'byte_buffered', 'byte_direct', 'inodeBoundary', 'inodePersistence', 'projectBoundary', 'restrictedSurfaces', 'unprivilegedProjectChange', 'unprivilegedProjectChange'].map(kind => ({ kind, data: {} })), { kind: 'evidenceAcknowledged', data: true }, { kind: 'quotaChecksPassed', data: true }, { kind: 'quotaCleanup', data: { cleaned: true } }].map(x => JSON.stringify(x)).join('\n');
function fixture(fail?: string, output = '') {
  const events: string[] = [];
  const command = vi.fn<StageRemote['command']>().mockImplementation(async stage => {
    events.push(stage);
    if (stage === fail) throw Object.assign(new Error('remote failure'), { code: 44, stdout: output, stderr: 'remote verifier failed' });
    if (stage === 'A-readiness') return `CLIPFORGE_READY_${nonce}\n1000\n0\nactive\n`;
    if (stage.includes('containment')) return containment;
    if (stage === 'B-residue') return '{"kind":"residueSafe","data":true}';
    if (stage === 'C-D-native-quota') return quota;
    return '';
  });
  const record = vi.fn(); const upload = vi.fn<StageRemote['upload']>().mockResolvedValue();
  return { events, command, record, upload, run: () => runGuestStages({ remote: { command, upload }, nonce, containmentScript: 'trusted', quotaLocalPath: '/local/quota.py', quotaSource: 'source', record }) };
}
describe('staged native verification', () => {
  it('gates quota behind readiness containment and residue, then verifies cleanup', async () => {
    const f = fixture(); await f.run();
    expect(f.events).toEqual(['A-readiness', 'A-containment', 'B-residue', 'C-D-native-quota', 'D-final-containment', 'script-cleanup']);
    expect(f.command.mock.calls.find(x => x[0] === 'C-D-native-quota')![1]).toContain('sha256sum -c --status');
    expect(f.command.mock.calls.every(x => x[1].length < 1000)).toBe(true);
  });
  it.each(['A-readiness', 'A-containment', 'B-residue'])('does not execute quota after %s fails', async stage => {
    const f = fixture(stage); await expect(f.run()).rejects.toThrow('remote failure'); expect(f.events).not.toContain('C-D-native-quota');
  });
  it('retains partial remote verifier output and rejects actual nonzero execution', async () => {
    const f = fixture('C-D-native-quota', '{"kind":"quotaFailure","data":{"detail":"EDQUOT check failed"}}');
    await expect(f.run()).rejects.toThrow(); expect(f.record).toHaveBeenCalledWith('C-D-partial', expect.any(Array)); expect(f.events).toContain('D-failure-containment'); expect(f.events.indexOf('D-failure-containment')).toBeLessThan(f.events.indexOf('script-cleanup')); expect(f.events.at(-1)).toBe('script-cleanup');
  });
  it('rejects malformed output and reports only its size', async () => {
    const f = fixture('C-D-native-quota', 'not json'); await expect(f.run()).rejects.toThrow();
    expect(f.record).toHaveBeenCalledWith('C-D-partial-invalid', { outputBytes: 8 });
    expect(() => parseStageOutput('garbage')).toThrow();
  });
  it('requires noninteractive root sudo result', async () => {
    const f = fixture(); f.command.mockResolvedValueOnce(`CLIPFORGE_READY_${nonce}\n1000\n1000\nactive`);
    await expect(f.run()).rejects.toThrow('STAGE_A_READINESS_FAILED'); expect(f.upload).not.toHaveBeenCalled();
  });
  it('records safe stderr indicators and actual code without secret text', () => {
    const result = safeRemoteDiagnostic({ code: 44, stdout: '{}', stderr: 'Traceback /private/path token=secret-sentinel a password is required' });
    expect(JSON.stringify(result)).not.toContain('secret-sentinel'); expect(JSON.stringify(result)).not.toContain('/private/path');
    expect(result.stderrIndicators).toContain('a password is required');
  });
});
