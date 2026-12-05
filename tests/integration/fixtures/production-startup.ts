import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { unlink, writeFile } from 'node:fs/promises';
import type { PrismaClient } from '@clip/database';
import { localCommand } from './docker-media-executor.js';

async function unusedPort(){const server=createServer();await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const address=server.address();if(!address||typeof address==='string')throw Error('TEST_PORT');const port=address.port;
  await new Promise<void>(done=>server.close(()=>done()));return port;}
async function stop(child:ChildProcess){if(child.exitCode!==null||child.signalCode!==null)return;
  if(process.platform==='win32')await localCommand('taskkill',['/PID',String(child.pid),'/T','/F'],10000).catch(()=>undefined);
  else{try{process.kill(-child.pid!,'SIGTERM');}catch{/* Process may already have exited. */}await new Promise<void>(resolve=>{const timer=setTimeout(()=>{try{process.kill(-child.pid!,'SIGKILL');}catch{/* Process may already have exited. */}resolve();},3000);timer.unref();child.once('exit',()=>{clearTimeout(timer);resolve();});});}
}

/** Current compiled entrypoints, production admission and real DB/Redis/S3.
 * Broker readiness is the local real-mTLS fixture, NOT native host acceptance.
 * Inference endpoints remain selected but idle; no model performance claim. */
export async function verifyProductionStartup(db:PrismaClient,root:string,endpoint:string){
  const session=randomBytes(8).toString('hex'),role='cf_boot_'+session,password=randomBytes(24).toString('hex');
  const access='cf'+session,secret=randomBytes(24).toString('hex'),signing=randomBytes(32).toString('hex'),mfa=randomBytes(32).toString('base64'),metrics=randomBytes(24).toString('hex');
  const database=new URL(process.env.INTEGRATION_DATABASE_URL!);if(!/^clip_integration_/.test(database.pathname.slice(1))||!['localhost','127.0.0.1','[::1]'].includes(database.hostname))throw Error('DISPOSABLE_LOCAL_DATABASE_REQUIRED');
  const name='cf-startup-'+session,network=name+'-network',children:ChildProcess[]=[];
  let madeNetwork=false,madeContainer=false,madeRole=false;
  const envFile=join(root,'startup-minio.env');await writeFile(envFile,`MINIO_ROOT_USER=${access}\nMINIO_ROOT_PASSWORD=${secret}\n`,{mode:0o600});
  try{
    await db.$executeRawUnsafe(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
    madeRole=true;
    await db.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${database.pathname.slice(1)}" TO "${role}"`);
    await db.$executeRawUnsafe(`GRANT USAGE, CREATE ON SCHEMA public TO "${role}"`);
    await db.$executeRawUnsafe(`GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await db.$executeRawUnsafe(`GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    database.username=role;database.password=password;
    const image=(await localCommand('docker',['image','inspect','quay.io/minio/minio:latest','--format','{{.Id}}'])).toString().trim();
    await localCommand('docker',['network','create',network]);madeNetwork=true;
    await localCommand('docker',['run','-d','--pull','never','--name',name,'--label','clipforge.test.startup=1','--restart','no','--network',network,
      '--memory','256m','--publish','127.0.0.1::9000','--env-file',envFile,'--tmpfs','/data:rw,noexec,nosuid,size=67108864',image,'server','/data']);madeContainer=true;
    const inspection=JSON.parse((await localCommand('docker',['container','inspect',name])).toString())[0];
    const bindings=inspection.NetworkSettings.Ports['9000/tcp'];if(!bindings?.length||bindings.some((x:{HostIp:string})=>x.HostIp!=='127.0.0.1'))throw Error('TEST_PUBLIC_PORT');
    const storage=`http://127.0.0.1:${bindings[0].HostPort}`,apiPort=await unusedPort(),workerPort=await unusedPort();
    await writeFile(join(root,'.env'),'# Explicit empty startup fixture; never load repository credentials.\n',{mode:0o600});
    const environment={...process.env,NODE_ENV:'production',DATABASE_URL:database.toString(),REDIS_URL:'redis://127.0.0.1:6379',QUEUE_NAMESPACE:name,
      S3_ENDPOINT:storage,S3_PUBLIC_ENDPOINT:'https://storage.fixture.invalid',S3_BUCKET:'startup-fixture',S3_REGION:'us-east-1',S3_ACCESS_KEY_ID:access,S3_SECRET_ACCESS_KEY:secret,S3_FORCE_PATH_STYLE:'true',
      API_HOST:'127.0.0.1',API_PORT:String(apiPort),WORKER_HEALTH_PORT:String(workerPort),WORKER_ID:'real-local-media',WORKER_CONCURRENCY:'1',
      AUTH_MODE:'session',DEV_AUTH_ENABLED:'false',SESSION_COOKIE_SECURE:'true',WEB_ORIGIN:'https://fixture.invalid',APP_PUBLIC_URL:'https://fixture.invalid',
      EMAIL_PROVIDER:'smtp',SMTP_HOST:'smtp.fixture.invalid',ACTION_TOKEN_SIGNING_KEY:signing,MFA_ENCRYPTION_KEY:mfa,METRICS_TOKEN:metrics,
      TRANSCRIPTION_PROVIDER:'whisper-http',TRANSCRIPTION_MODEL:'base.en',TRANSCRIPTION_ENDPOINT:'http://127.0.0.1:18080/transcribe',
      SEMANTIC_PROVIDER:'openai-compatible',SEMANTIC_MODEL:'qwen3:8b',SEMANTIC_ENDPOINT:'http://127.0.0.1:11434/v1/chat/completions',SEMANTIC_API_KEY:'local-unused',
      MEDIA_BROKER_URL:endpoint,MEDIA_BROKER_CA_FILE:join(root,'ca.crt'),MEDIA_BROKER_CERT_FILE:join(root,'client.crt'),MEDIA_BROKER_KEY_FILE:join(root,'client.key'),
      REFRAME_PROVIDER:'local-onnx-face',REFRAME_MODEL_PATH:resolve('.models/reframe/version-RFB-320.onnx'),REFRAME_MODEL_SHA256:'34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017',
      BILLING_ENABLED:'false',MEDIA_PROCESS_TIMEOUT_MS:'60000',RENDER_PROCESS_TIMEOUT_MS:'60000',
      FINAL_COMPOSITION_PROCESS_TIMEOUT_MS:'60000',REFRAME_PROCESS_TIMEOUT_MS:'60000'};
    const loader=pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const logs:string[]=[];
    function launch(entry:string,extra:Record<string,string>={}){
      const child=spawn(process.execPath,['--import',loader,resolve(entry)],{cwd:root,env:{...environment,...extra},windowsHide:true,
        detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});children.push(child);
      for(const stream of [child.stdout,child.stderr])stream?.on('data',(chunk:Buffer)=>{logs.push(chunk.toString());if(logs.join('').length>65536)void stop(child);});
      child.on('error',error=>logs.push(error.message));return child;
    }
    const worker=launch('workers/jobs/dist/main.js');
    async function ready(port:number,child:ChildProcess){const end=Date.now()+45000;
      while(Date.now()<end&&child.exitCode===null){try{const response=await fetch(`http://127.0.0.1:${port}/health/ready`,{signal:AbortSignal.timeout(1500)});if(response.ok)return;}catch{/* Process may already have exited. */}
        await new Promise(resolve=>setTimeout(resolve,100));}
      const redacted=logs.join('').replaceAll(password,'[REDACTED]').replaceAll(secret,'[REDACTED]').replaceAll(signing,'[REDACTED]').replaceAll(mfa,'[REDACTED]').replaceAll(metrics,'[REDACTED]');
      throw Error('LOCAL_PRODUCTION_STARTUP_FAILED:'+redacted.slice(-6000));}
    await ready(workerPort,worker);
    const api=launch('apps/api/dist/main.js');await ready(apiPort,api);
    if((await fetch(`http://127.0.0.1:${apiPort}/metrics`,{signal:AbortSignal.timeout(3000)})).status!==401)throw Error('TEST_METRICS_AUTH');
    if(!(await fetch(`http://127.0.0.1:${apiPort}/metrics`,{headers:{Authorization:'Bearer '+metrics},signal:AbortSignal.timeout(3000)})).ok)throw Error('TEST_AUTHENTICATED_METRICS');
    const rejected=launch('workers/jobs/dist/main.js',{MEDIA_BROKER_CA_FILE:join(root,'missing-ca.crt'),WORKER_HEALTH_PORT:String(await unusedPort())});
    await new Promise<void>((done,reject)=>{const timer=setTimeout(()=>reject(Error('TEST_UNAVAILABLE_BROKER_NOT_REJECTED')),10000);timer.unref();
      rejected.once('exit',code=>{clearTimeout(timer);if(code)done();else reject(Error('TEST_UNAVAILABLE_BROKER_ACCEPTED'));});});
    return{apiReady:true,workerReady:true,realDatabaseRedisStorage:true,productionMode:true,brokerUnavailableRejected:true,metricsAuthenticated:true,
      model:'qwen3:8b',reframeProvider:'local-onnx-face',inference:'NOT_RUN',nativeHostSecurity:'NOT_CLAIMED'};
  }finally{
    for(const child of children)await stop(child);
    if(madeContainer)await localCommand('docker',['rm','-f','-v',name],15000);
    if(madeNetwork)await localCommand('docker',['network','rm',network],15000);
    if(madeRole){await db.$executeRawUnsafe(`DROP OWNED BY "${role}"`);await db.$executeRawUnsafe(`DROP ROLE IF EXISTS "${role}"`);}
    await unlink(envFile).catch(()=>undefined);await unlink(join(root,'.env')).catch(()=>undefined);
  }
}
