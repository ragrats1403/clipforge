import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

export interface ProcessRunnerOptions { timeoutMs: number; signal?: AbortSignal | undefined; maxOutputBytes?: number | undefined; }
const active = new Map<ChildProcess, () => void>();
function mediaEnvironment(): NodeJS.ProcessEnv {
  const allowed = new Set(['path','systemroot','windir','temp','tmp','tmpdir','lang','lc_all','lc_ctype','tz','fontconfig_path','fontconfig_file']);
  return Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.has(key.toLowerCase())));
}
export function activeMediaProcessCount(): number { return active.size; }
export function abortActiveMediaProcesses(): void { for (const terminate of active.values()) terminate(); }

// This supervisor bounds lifecycle and captured output, not parser syscalls,
// filesystem access, CPU time, address space or scratch-volume consumption.
export async function runProcess(executable: string, args: string[], options: ProcessRunnerOptions): Promise<{ stdout: string; stderr: string }> {
  if (process.env.NODE_ENV === 'production' && !(args.length === 1 && args[0] === '-version'))
    throw Object.assign(new Error('Production media execution requires the isolated host runtime'), { code: 'MEDIA_ISOLATION_UNAVAILABLE' });
  if (options.signal?.aborted) throw new Error('Media process cancelled');
  const max = options.maxOutputBytes ?? 1_048_576;
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0 || !Number.isSafeInteger(max) || max <= 0)
    throw new Error('Invalid media process limits');
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, env: mediaEnvironment(), detached: process.platform !== 'win32', stdio: ['ignore','pipe','pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    let outSize = 0, errSize = 0, settled = false, failure: Error | undefined, escalation: NodeJS.Timeout | undefined;
    const killTree = (force: boolean) => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        // Windows lacks POSIX process groups. Use the trusted system utility,
        // numeric PID and fixed arguments only, never a shell or user command.
        const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows','System32','taskkill.exe'), ['/PID',String(child.pid),'/T','/F'], {shell:false,windowsHide:true,stdio:'ignore'});
        killer.on('error', () => { child.kill('SIGKILL'); });
      } else {
        try { process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM'); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL'); }
      }
    };
    const terminate = (reason = 'Media process cancelled') => {
      if (failure || settled) return;
      failure = new Error(reason); killTree(false);
      escalation = setTimeout(() => killTree(true), 1000); escalation.unref();
    };
    // Shutdown may exit the supervisor immediately: do not depend on a future
    // escalation timer to kill the POSIX group at that boundary.
    active.set(child, () => { terminate(); killTree(true); });
    const append = (parts: Buffer[], chunk: Buffer, size: number) => { if (size < max) parts.push(chunk.subarray(0, Math.max(0, max-size))); };
    child.stdout.on('data', (chunk: Buffer) => { append(out,chunk,outSize);outSize+=chunk.length;if(outSize>max)terminate('Media process output limit exceeded'); });
    child.stderr.on('data', (chunk: Buffer) => { append(err,chunk,errSize);errSize+=chunk.length;if(errSize>max)terminate('Media process output limit exceeded'); });
    const timer = setTimeout(() => terminate('Media process deadline exceeded'),options.timeoutMs);
    const aborted = () => terminate();
    options.signal?.addEventListener('abort',aborted,{once:true});
    if(options.signal?.aborted)aborted();
    const cleanup = () => { active.delete(child);clearTimeout(timer);if(escalation)clearTimeout(escalation);options.signal?.removeEventListener('abort',aborted); };
    child.on('error',error=>{if(settled)return;settled=true;cleanup();reject(failure??error);});
    child.on('close',code=>{
      if(settled)return;
      // A parent that exits may have left descendants in its POSIX group.
      // Kill the remaining group before reporting completion.
      if(process.platform!=='win32')killTree(true);
      settled=true;cleanup();
      const stdout=Buffer.concat(out).toString('utf8'),stderr=Buffer.concat(err).toString('utf8');
      if(failure)reject(failure);
      else if(code===0)resolve({stdout,stderr});
      else reject(new Error(`Media process exited with code ${code}: ${stderr.slice(-4000)}`));
    });
  });
}
