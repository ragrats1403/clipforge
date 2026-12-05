/** Real local Docker/FFmpeg adapter for the existing broker integration suite.
 * NOT native XFS/Landlock/seccomp evidence. Never used by application startup. */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { SealedMediaExecutor } from '../../../workers/jobs/src/native-media-executor.js';

export async function localCommand(binary: string, args: string[], timeoutMs = 60000, signal?: AbortSignal) {
  return new Promise<Buffer>((accept,reject)=>{
    const child=spawn(binary,args,{windowsHide:true,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs),stdio:['ignore','pipe','pipe']});
    let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0);
    child.stdout.on('data',(chunk:Buffer)=>{stdout=Buffer.concat([stdout,chunk]);if(stdout.length>1048576)child.kill();});
    child.stderr.on('data',(chunk:Buffer)=>{stderr=Buffer.concat([stderr,chunk]).subarray(-2000);});
    child.once('error',reject);child.once('close',code=>code===0?accept(stdout):reject(new Error('LOCAL_DOCKER_COMMAND_FAILED:'+code+':'+stderr.toString())));
  });
}
async function copyDescriptor(input:FileHandle,path:string){
  const size=(await input.stat()).size;if(size<=0||size>100000000)throw new Error('TEST_INPUT_BOUND');
  const bytes=Buffer.alloc(size);let offset=0;while(offset<size){const {bytesRead}=await input.read(bytes,offset,size-offset,offset);if(!bytesRead)throw new Error('TEST_INPUT_TRUNCATED');offset+=bytesRead;}
  await writeFile(path,bytes,{mode:0o444});return bytes;
}
export async function dockerMediaExecutor():Promise<SealedMediaExecutor>{
  const image=(await localCommand('docker',['image','inspect',process.env.LOCAL_MEDIA_EXECUTOR_IMAGE??'clipforge-s2d-executor:sprint-20261109','--format','{{.Id}}'])).toString().trim();
  if(!/^sha256:[a-f0-9]{64}$/.test(image))throw new Error('TEST_IMAGE_ID_INVALID');
  async function cleanup(name:string){
    await localCommand('docker',['rm','-f','-v',name],15000).catch(()=>undefined);
    const names=(await localCommand('docker',['container','ls','-aq','--filter',`name=^/${name}$`],10000)).toString().trim();
    if(names)throw new Error('TEST_CONTAINER_CLEANUP_FAILED');
  }
  async function container(input:FileHandle,command:string[],prepare?:(root:string)=>Promise<void>,signal?:AbortSignal){
    const root=await mkdtemp(join(tmpdir(),'cf-real-media-')),name='cf-real-media-'+randomUUID();
    try{
      await mkdir(join(root,'input'));await mkdir(join(root,'scratch'));await chmod(join(root,'scratch'),0o777);await copyDescriptor(input,join(root,'input/media'));
      await prepare?.(root);
      const result=await localCommand('docker',['run','--pull','never','--name',name,'--label','clipforge.test.media=1',
        '--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges:true','--memory','512m','--memory-swap','512m',
        '--pids-limit','16','--cpus','.5','--restart','no','--user','65534:65534',
        '--mount',`type=bind,src=${join(root,'input')},dst=/input,readonly`,
        '--mount',`type=bind,src=${join(root,'scratch')},dst=/scratch`,
        '--env','FONTCONFIG_FILE=/opt/executor/fonts/fonts.conf','--entrypoint',command[0]!,image,...command.slice(1)],60000,signal);
      return {stdout:result,bytes:prepare?await readFile(join(root,'scratch/result')):undefined};
    }catch(error){
      const state=await localCommand('docker',['container','inspect','--format','{{json .State}}',name],10000).catch(()=>Buffer.from('{}'));
      console.error(JSON.stringify({kind:'localDockerMediaFailure',scope:'NOT_NATIVE_ISOLATION',state:JSON.parse(state.toString()),message:String(error)}));
      throw error;
    }finally{
      // Exact UUID-owned test container only. Killing the CLI is not removal proof.
      await cleanup(name);
      await rm(root,{recursive:true,force:true});
    }
  }
  return{
    async transform(input,output,identity,plan,_timeout,signal){
      const result=await container(input,['python3','-B','-c',
        "import sys,json,subprocess,pathlib;sys.path.insert(0,'/opt/executor');import media_operations as ops;p=ops.validate(json.loads(pathlib.Path('/input/operation.json').read_text()));a=ops.compile_command(p);subprocess.run(a,check=True,timeout=50);pathlib.Path(a[-1]).rename('/scratch/result')"],async root=>{
        await writeFile(join(root,'input/operation.json'),JSON.stringify(plan),{mode:0o444});
        if(plan.captions!==null&&plan.captions!==undefined)await writeFile(join(root,'input/captions.ass'),plan.captions,{mode:0o444});
        const bytes=await readFile(join(root,'input/media'));if(createHash('sha256').update(bytes).digest('hex')!==identity.sha256)throw new Error('TEST_SEALED_INPUT_CHANGED');
      },signal);
      const bytes=result.bytes!;if(bytes.length>plan.maxOutputBytes)throw new Error('TEST_OUTPUT_BOUND');
      await output.write(bytes,0,bytes.length,0);
      return{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),executionVersion:'s2d-media-operations-v2@'+image};
    },
    async probeOutput(input,_identity,_timeout,signal){
      return(await container(input,['/usr/bin/ffprobe','-v','error','-threads','1','-protocol_whitelist','file','-format_whitelist',
        'mov,flac,jpeg_pipe,ppm_pipe','-show_format','-show_streams','-of','json','/input/media'],undefined,signal)).stdout.toString();
    },
  };
}
