import { describe, expect, it, vi } from 'vitest';
import { EvidenceDecoder, executeWithInput } from '../../prototypes/controlled-startup/adapter.js';
import { quotaEvidenceComplete, recoverableHarnessEvidence } from '../../prototypes/controlled-startup/stages.js';
const token = 'a'.repeat(32);
describe('durable streamed quota evidence', () => {
  it('records fragmented lines before issuing exactly one acknowledgment', () => {
    const order: string[] = [];
    const decoder = new EvidenceDecoder({ token, record: x => order.push(x.kind) }, x => order.push(x));
    decoder.feed('{"kind":"byteBoundary","data":'); decoder.feed('{} }\n');
    decoder.feed(JSON.stringify({ kind: 'quotaEvidenceReady', data: { token } }) + '\n'); decoder.finish();
    expect(order).toEqual(['byteBoundary', 'quotaEvidenceReady', `ACK:${token}\n`]);
  });
  it('rejects malformed, incomplete, oversized and mismatched evidence', () => {
    for (const input of ['not-json\n', '{"kind":"quotaEvidenceReady","data":{"token":"wrong"}}\n', 'x'.repeat(65537)]) {
      const decoder = new EvidenceDecoder({ token, record: vi.fn() }, vi.fn()); expect(() => decoder.feed(input)).toThrow();
    }
    const decoder = new EvidenceDecoder({ token, record: vi.fn() }, vi.fn()); decoder.feed('{"kind":'); expect(() => decoder.finish()).toThrow('EVIDENCE_INCOMPLETE');
  });
  it('exchanges an actual child-process acknowledgment before cleanup output', async () => {
    const kinds: string[] = [];
    const source = `console.log(JSON.stringify({kind:'quotaEvidenceReady',data:{token:'${token}'}}));let text='';process.stdin.on('data',x=>text+=x);process.stdin.on('end',()=>{if(text!=='ACK:${token}\\n')process.exit(3);console.log(JSON.stringify({kind:'quotaCleanup',data:{cleaned:true}}));});`;
    await executeWithInput(process.execPath, ['-e', source], { signal: new AbortController().signal, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 8192 }, '', { token, record: x => kinds.push(x.kind) });
    expect(kinds).toEqual(['quotaEvidenceReady', 'quotaCleanup']);
  });
  it('retains streamed partial output when the caller aborts an actual child', async () => {
    const controller = new AbortController(); const kinds: string[] = [];
    await expect(executeWithInput(process.execPath, ['-e', "console.log(JSON.stringify({kind:'byteBoundary',data:{}}));setInterval(()=>{},1000);"], { signal: controller.signal, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 8192 }, '', { token, record: x => { kinds.push(x.kind); controller.abort(); } })).rejects.toThrow();
    expect(kinds).toEqual(['byteBoundary']);
  });
  it('never accepts summary-only success or failed cleanup', () => {
    expect(quotaEvidenceComplete([{ kind: 'quotaChecksPassed', data: true }, { kind: 'quotaCleanup', data: { cleaned: true } }])).toBe(false);
    expect(quotaEvidenceComplete([{ kind: 'quotaChecksPassed', data: true }, { kind: 'quotaCleanup', data: { cleaned: false } }])).toBe(false);
  });
  it('never opens a correction window for security failure or unproved cleanup', () => {
    const base = [{ kind: 'unprivilegedProjectChange', data: {} }, { kind: 'unprivilegedProjectChange', data: {} }];
    expect(recoverableHarnessEvidence([...base, { kind: 'quotaCleanup', data: { cleaned: true } }, { kind: 'quotaFailure', data: { detail: 'PROJECT_ID_OR_INHERITANCE_CHANGED' } }])).toBe(false);
    expect(recoverableHarnessEvidence([...base, { kind: 'quotaCleanup', data: { cleaned: false } }, { kind: 'quotaFailure', data: { detail: 'NEAR_LIMIT_NOT_REACHED' } }])).toBe(false);
    expect(recoverableHarnessEvidence([...base, { kind: 'quotaCleanup', data: { cleaned: true } }, { kind: 'quotaFailure', data: { detail: 'NEAR_LIMIT_NOT_REACHED' } }])).toBe(true);
  });
});
