import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { abortActiveMediaProcesses, activeMediaProcessCount, localMediaInputArgs, runProcess } from '@clip/video-engine';

let root = '';
afterEach(async () => { vi.unstubAllEnvs(); abortActiveMediaProcesses(); if(root)await rm(root,{recursive:true,force:true});root=''; });
async function scratch(){return root ||= await mkdtemp(join(tmpdir(),'clip-process-security-'));}
async function until(check:()=>Promise<boolean>){const end=Date.now()+8000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw new Error('Fixture readiness deadline');}
it.each(['https://example.invalid/a','http://127.0.0.1/a','file:/etc/passwd','pipe:0','concat:a|b','../secret','a/../secret','-show_help','\\\\server\\share\\media','//server/share/media','a\0b'])('rejects unsafe input path %j',path=>{expect(()=>localMediaInputArgs(path)).toThrow('local application file');});
it('keeps a local filename with shell metacharacters as one argument',async()=>{
 const value='literal; & spaces';const r=await runProcess(process.execPath,['-e','process.stdout.write(process.argv[1])',value],{timeoutMs:5000});expect(r.stdout).toBe(value);
 expect(localMediaInputArgs('source.media')).toEqual(['-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,flac','-i','source.media']);
});
it('does not inherit application credentials or runtime injection variables',async()=>{
 vi.stubEnv('DATABASE_URL','disposable-sentinel');vi.stubEnv('MFA_ENCRYPTION_KEY','disposable-sentinel');vi.stubEnv('NODE_OPTIONS','--no-warnings');
 const r=await runProcess(process.execPath,['-e','process.stdout.write(JSON.stringify([process.env.DATABASE_URL,process.env.MFA_ENCRYPTION_KEY,process.env.NODE_OPTIONS]))'],{timeoutMs:5000});
 expect(JSON.parse(r.stdout)).toEqual([null,null,null]);
});
it('does not start a pre-cancelled process',async()=>{
 const marker=join(await scratch(),'should-not-exist');const controller=new AbortController();controller.abort();
 await expect(runProcess(process.execPath,['-e','require("fs").writeFileSync(process.argv[1],"started")',marker],{timeoutMs:5000,signal:controller.signal})).rejects.toThrow('cancelled');
 await expect(readFile(marker)).rejects.toMatchObject({code:'ENOENT'});expect(activeMediaProcessCount()).toBe(0);
});
it.each(['stdout','stderr'])('bounds excessive %s and cleans up the process',async stream=>{
 await expect(runProcess(process.execPath,['-e',`process.${stream}.write('x'.repeat(65536));setInterval(()=>{},1000)`],{timeoutMs:5000,maxOutputBytes:1024})).rejects.toThrow('output limit');expect(activeMediaProcessCount()).toBe(0);
});
it('rejects deadline termination even if the process attempts a successful exit',async()=>{
 await expect(runProcess(process.execPath,['-e','process.on("SIGTERM",()=>process.exit(0));setInterval(()=>{},1000)'],{timeoutMs:500})).rejects.toThrow('deadline');expect(activeMediaProcessCount()).toBe(0);
});
it('cancels a process tree and leaves no writing descendant',async()=>{
 const dir=await scratch(),ready=join(dir,'ready'),heartbeat=join(dir,'heartbeat');const controller=new AbortController();
 const grandchild='const fs=require("fs");fs.writeFileSync(process.argv[1],"ready");setInterval(()=>fs.appendFileSync(process.argv[2],"x"),20)';
 const script=`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)},...process.argv.slice(1)],{stdio:'inherit'});setInterval(()=>{},1000)`;
 const observed=runProcess(process.execPath,['-e',script,ready,heartbeat],{timeoutMs:10000,signal:controller.signal}).then(value=>({value,error:undefined}),error=>({value:undefined,error}));
 await until(async()=>readFile(ready).then(()=>true,()=>false));controller.abort();const result=await observed;expect(result.error).toBeInstanceOf(Error);expect(String(result.error)).toContain('cancelled');expect(activeMediaProcessCount()).toBe(0);
 const before=await readFile(heartbeat).catch(()=>Buffer.alloc(0));await new Promise(r=>setTimeout(r,150));expect(await readFile(heartbeat).catch(()=>Buffer.alloc(0))).toEqual(before);
});
it('revokes all supervised media processes on worker shutdown',async()=>{
 const ready=join(await scratch(),'ready');const observed=runProcess(process.execPath,['-e','require("fs").writeFileSync(process.argv[1],"ready");setInterval(()=>{},1000)',ready],{timeoutMs:10000}).then(()=>null,e=>e);
 await until(async()=>readFile(ready).then(()=>true,()=>false));expect(activeMediaProcessCount()).toBe(1);abortActiveMediaProcesses();expect(String(await observed)).toContain('cancelled');expect(activeMediaProcessCount()).toBe(0);
});
it('cleans up spawn errors and rejects invalid limits',async()=>{
 await expect(runProcess(join(await scratch(),'absent'),[],{timeoutMs:1000})).rejects.toMatchObject({code:'ENOENT'});expect(activeMediaProcessCount()).toBe(0);
 await expect(runProcess(process.execPath,[],{timeoutMs:0})).rejects.toThrow('limits');
});
it('accepts ordinary local paths without interpreting filename contents',async()=>{const path=join(await scratch(),'source ; literal.media');await writeFile(path,'synthetic');expect(localMediaInputArgs(path).at(-1)).toBe(path);});
