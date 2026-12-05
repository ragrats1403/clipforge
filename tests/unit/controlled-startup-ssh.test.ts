import { mkdtempSync, readFileSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeWithInput, sshFailureEvidence, sshGuest, type SshTransport } from '../../prototypes/controlled-startup/adapter.js';
const directories: string[] = [];
function evidence() { const path = mkdtempSync(join(tmpdir(), 'clipforge-p3-ssh-')); directories.push(path); return path; }
afterEach(() => { for (const path of directories.splice(0)) { for (const name of readdirSync(path)) unlinkSync(join(path, name)); rmdirSync(path); } });
const success = { stdout: '{"kind":"containmentChecksPassed","data":true}\n{"kind":"quotaChecksPassed","data":true}\n' };
describe('Bounded SSH recovery without cloud access or another VM start', () => {
  it('accepts a successful command closing unused stdin but rejects lost script input', async () => {
    const options = { signal: new AbortController().signal, timeout: 10_000, killSignal: 'SIGKILL' as const, maxBuffer: 8192 };
    const args = ['-e', 'process.stdin.destroy();setTimeout(()=>process.exit(0),50)'];
    await expect(executeWithInput(process.execPath, args, options)).resolves.toEqual({ stdout: '' });
    await expect(executeWithInput(process.execPath, args, options, 'x'.repeat(1024 * 1024))).rejects.toThrow('SSH_STDIN_WRITE_FAILED');
  });
  it('streams a long script through stdin rather than shell argv, using a real local child', async () => {
    const payload = 'synthetic-data\n'.repeat(4000);
    const result = await executeWithInput(process.execPath, ['-e', 'let n=0;process.stdin.on("data",x=>n+=x.length);process.stdin.on("end",()=>console.log(n));'], { signal: new AbortController().signal, timeout: 10_000, killSignal: 'SIGKILL', maxBuffer: 8192 }, payload);
    expect(Number(result.stdout.trim())).toBe(Buffer.byteLength(payload));
  });
  it('retries connection refusal only after a control-plane RUNNING observation', async () => {
    const p = evidence(); const execute = vi.fn<SshTransport['execute']>().mockRejectedValueOnce({ code: 255, stdout: '', stderr: 'Connection refused token=secret-sentinel' }).mockResolvedValue(success);
    const isRunning = vi.fn<SshTransport['isRunning']>().mockResolvedValue(true);
    await sshGuest('reviewed script', new AbortController().signal, p, 'p3', false, 0, { execute, isRunning });
    expect(execute).toHaveBeenCalledTimes(2); expect(isRunning).toHaveBeenCalledOnce();
    expect(execute.mock.calls[1]![0]).toContain('--command=sudo python3 -');
    expect(execute.mock.calls[1]![2]).toBe('reviewed script');
    const log = readFileSync(join(p, 'ssh-failures.jsonl'), 'utf8'); expect(log).toContain('CONNECTION_REFUSED'); expect(log).not.toContain('secret-sentinel');
  });
  it('bounds repeated transient failures at three SSH attempts', async () => {
    const p = evidence(); const execute = vi.fn<SshTransport['execute']>().mockRejectedValue({ code: 255, stdout: '', stderr: 'Connection timed out' });
    const isRunning = vi.fn<SshTransport['isRunning']>().mockResolvedValue(true);
    await expect(sshGuest('script', new AbortController().signal, p, 'p3', false, 0, { execute, isRunning })).rejects.toThrow('SSH_COMMAND_FAILED');
    expect(execute).toHaveBeenCalledTimes(3); expect(isRunning).toHaveBeenCalledTimes(2);
  });
  it('never retries authorization failure or a stopped VM', async () => {
    for (const stderr of ['Permission denied', 'Connection refused']) {
      const p = evidence(); const execute = vi.fn<SshTransport['execute']>().mockRejectedValue({ code: 255, stdout: '', stderr });
      const isRunning = vi.fn<SshTransport['isRunning']>().mockResolvedValue(false);
      await expect(sshGuest('script', new AbortController().signal, p, 'p3', false, 0, { execute, isRunning })).rejects.toThrow('SSH_COMMAND_FAILED');
      expect(execute).toHaveBeenCalledOnce();
    }
  });
  it('does not retry if the guest produced output or cancellation was requested', async () => {
    for (const partial of ['', '{"kind":"containmentChecksPassed","data":false}']) {
      const p = evidence(); const abort = new AbortController(); if (!partial) abort.abort();
      const execute = vi.fn<SshTransport['execute']>().mockRejectedValue({ code: 255, stdout: partial, stderr: 'Connection refused' });
      const isRunning = vi.fn<SshTransport['isRunning']>().mockResolvedValue(true);
      await expect(sshGuest('script', abort.signal, p, 'p3', false, 0, { execute, isRunning })).rejects.toThrow('SSH_COMMAND_FAILED');
      expect(execute).toHaveBeenCalledOnce(); expect(isRunning).not.toHaveBeenCalled();
    }
  });
  it('retains only fixed error categories, sizes, and safe error codes', () => {
    expect(sshFailureEvidence({ code: 1, stderr: 'ABORTED: Multiple concurrent mutations were attempted. Please retry the request.' })).toMatchObject({ category: 'METADATA_MUTATION_CONFLICT', exitCode: 1 });
    expect(sshFailureEvidence({ code: 'E2BIG', stderr: 'private command', signal: 'SIGKILL' })).toMatchObject({ category: 'COMMAND_TOO_LARGE', exitCode: 'E2BIG', signal: 'SIGKILL' });
    expect(JSON.stringify(sshFailureEvidence({ code: 'private-code', stderr: 'credentials' }))).not.toContain('credentials');
  });
});
