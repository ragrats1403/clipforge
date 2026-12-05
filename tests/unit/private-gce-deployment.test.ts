import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {validatePrivateGceDeployment,validatePrivateLocalDeployment} from '../../scripts/private-gce-deployment.mjs';
const contract=JSON.parse(readFileSync('infrastructure/private-gce-deployment.contract.json','utf8'));
const release=JSON.parse(readFileSync('infrastructure/releases/private-gce-e2e.lock.json','utf8'));
const expected={images:Object.fromEntries(Object.entries(release.images).map(([k,v]:any)=>[k,v.image])),migrationEngine:release.migrationEngine};
function fixture(){
 const environment:Record<string,string>={AUTH_MODE:'session',DEV_AUTH_ENABLED:'false',SESSION_COOKIE_SECURE:'true',POSTGRES_DB:'clip_private_fixture',POSTGRES_USER:'fixture',POSTGRES_PASSWORD:'fixture-only',DATABASE_URL:'postgresql://fixture:fixture-only@postgres:5432/clip_private_fixture',S3_ENDPOINT:'http://minio:9000',S3_BUCKET:'fixture',S3_ACCESS_KEY_ID:'fixture-only',S3_SECRET_ACCESS_KEY:'fixture-only',QUEUE_NAMESPACE:'fixture',MEDIA_BROKER_URL:'https://media-broker.internal:19443',TRANSCRIPTION_ENDPOINT:'http://staging-whisper:8000/v1/audio/transcriptions',SEMANTIC_ENDPOINT:'http://ollama:11434/v1',WORKER_CONCURRENCY:'1',OLLAMA_NUM_PARALLEL:'1'};
 const compose:any={name:'clip-google-staging',networks:Object.fromEntries(contract.networks.map((n:string)=>[n,{internal:true}])),volumes:{},services:{}};
 for(const [name,rule]of Object.entries(contract.services) as any){
  const mounts=rule.mounts.map((m:any)=>({...m,...(m.type==='bind'?{source:'/private/prepared/'+m.target.split('/').at(-1),bind:{create_host_path:false}}:{})}));
  for(const m of mounts)if(m.type==='volume')compose.volumes[m.source]={};
  compose.services[name]={...rule.resources,networks:Object.fromEntries(rule.networks.map((n:string)=>[n,{}])),image:expected.images[name]??contract.supportImages[name==='minio-init'?'minio':name].source,restart:'no',pull_policy:'never',environment:{...environment},depends_on:Object.fromEntries(Object.entries(rule.dependencies).map(([k,v])=>[k,{condition:v,required:true}])),volumes:mounts,healthcheck:structuredClone(rule.healthcheck),command:structuredClone(rule.command),entrypoint:structuredClone(rule.entrypoint)};
 }
 compose.services.worker.scale=1;compose.services.worker.extra_hosts=['media-broker.internal=172.30.247.1'];compose.services.minio.environment={MINIO_ROOT_USER:environment.S3_ACCESS_KEY_ID,MINIO_ROOT_PASSWORD:environment.S3_SECRET_ACCESS_KEY};
 return {compose,environment};
}
describe('complete private deployment admission before VM startup',()=>{
 it('admits all twelve services and ten named volumes without accepting runtime health',()=>expect(validatePrivateGceDeployment(fixture(),expected)).toMatchObject({services:12,namedVolumes:10,nativeReadinessAccepted:false,deploymentAuthorized:false}));
 it.each(Object.keys(contract.services))('rejects a changed image for %s',(name)=>{const p=fixture();p.compose.services[name].image='unverified:latest';expect(()=>validatePrivateGceDeployment(p,expected)).toThrow();});
 it.each([
  ['missing service',(p:any)=>delete p.compose.services.web],
  ['missing mount',(p:any)=>p.compose.services.worker.volumes.pop()],
  ['duplicate mount',(p:any)=>p.compose.services.proxy.volumes.push(p.compose.services.proxy.volumes[0])],
  ['undeclared volume',(p:any)=>delete p.compose.volumes['postgres-data']],
  ['external volume',(p:any)=>p.compose.volumes['worker-scratch'].external=true],
  ['host bind creation',(p:any)=>p.compose.services.proxy.volumes.find((x:any)=>x.type==='bind').bind.create_host_path=true],
  ['missing dependency',(p:any)=>delete p.compose.services.api.depends_on.migrate],
  ['initializer bypass',(p:any)=>p.compose.services.api.depends_on.migrate.condition='service_started'],
  ['missing health gate',(p:any)=>delete p.compose.services.postgres.healthcheck],
  ['changed initializer',(p:any)=>p.compose.services['minio-init'].command=['unreviewed']],
  ['changed migrator command',(p:any)=>p.compose.services.migrate.command=['db','push']],
  ['foreign database',(p:any)=>p.environment.DATABASE_URL='postgresql://fixture:fixture-only@production:5432/clip_private_fixture'],
  ['split queue binding',(p:any)=>p.compose.services.api.environment.QUEUE_NAMESPACE='other'],
  ['split storage credentials',(p:any)=>p.compose.services.minio.environment.MINIO_ROOT_PASSWORD='other'],
  ['host privilege',(p:any)=>p.compose.services.worker.privileged=true],
  ['resource quota drift',(p:any)=>p.compose.services.ollama.mem_limit='16000000000'],
  ['public broker gateway',(p:any)=>p.compose.services.worker.extra_hosts=['media-broker.internal=8.8.8.8']],
  ['public mail network',(p:any)=>p.compose.networks['private-mail'].internal=false],
  ['public exposure',(p:any)=>p.compose.services.proxy.ports=['443:443']],
  ['foreign inference',(p:any)=>p.environment.SEMANTIC_ENDPOINT='https://public.example/v1'],
 ])('rejects %s',(_,mutate)=>{const p=fixture();mutate(p);expect(()=>validatePrivateGceDeployment(p,expected)).toThrow();});
 it('rejects a different Schema Engine contract',()=>expect(()=>validatePrivateGceDeployment(fixture(),{...expected,migrationEngine:{...expected.migrationEngine,sha256:'0'.repeat(64)}})).toThrow('PRIVATE_MIGRATION_ENGINE_CONTRACT_REQUIRED'));
});

function localFixture(){
 const input=fixture(),project='clip-parity-0123456789ab';const localImages:Record<string,string>={};input.compose.name=project;
 for(const [n,v]of Object.entries(input.compose.volumes) as any)v.name=project+'_'+n;
 for(const [n,v]of Object.entries(input.compose.networks) as any)v.name=project+'_'+n;
 for(const [n,v]of Object.entries(input.compose.services) as any){v.image=expected.images[n]??contract.supportImages[n==='minio-init'?'minio':n].configId;localImages[n]=v.image;}
 input.compose.services.proxy.ports=[{host_ip:'127.0.0.1',target:443,published:'18443'}];
 return {input,expected:{...expected,supportImages:contract.supportImages,localImages}};
}
describe('local transport projection retains the strict private contract',()=>{
 it('admits the same twelve services through loopback only',()=>{const f=localFixture();expect(validatePrivateLocalDeployment(f.input,f.expected)).toMatchObject({services:12,namedVolumes:10});});
 it('never allows local transport in native cloud admission',()=>{const f=localFixture();expect(()=>validatePrivateGceDeployment(f.input,{...f.expected,projectName:f.input.compose.name})).toThrow('PRIVATE_NO_RESTART_OR_PORTS_REQUIRED');});
 it('rejects public local ports',()=>{const f=localFixture();f.input.compose.services.proxy.ports[0].host_ip='0.0.0.0';expect(()=>validatePrivateLocalDeployment(f.input,f.expected)).toThrow('PRIVATE_LOCAL_LOOPBACK_ONLY');});
 it('rejects unexpected loopback targets',()=>{const f=localFixture();f.input.compose.services.api.ports=[{host_ip:'127.0.0.1',target:3001,published:'18443'}];expect(()=>validatePrivateLocalDeployment(f.input,f.expected)).toThrow('PRIVATE_LOCAL_LOOPBACK_ONLY');});
 it('rejects an image alias not verified against the pinned release',()=>{const f=localFixture();f.input.compose.services.worker.image='foreign:latest';expect(()=>validatePrivateLocalDeployment(f.input,f.expected)).toThrow('PRIVATE_LOCAL_IMAGE_BINDING_REQUIRED');});
 it('rejects reuse of an existing project namespace',()=>{const f=localFixture();f.input.compose.name='clip-production';expect(()=>validatePrivateLocalDeployment(f.input,f.expected)).toThrow('PRIVATE_LOCAL_PROJECT_REQUIRED');});
});

describe('private mail runtime names and Caddy storage binding',()=>{
 it('rejects the old disposable database/queue strings that the pinned application rejects',()=>{const p=fixture();p.environment.DEPLOYMENT_PROFILE='private-staging-acceptance';expect(()=>validatePrivateGceDeployment(p,expected)).toThrow('PRIVATE_MAIL_RUNTIME_BINDING_MISMATCH');});
 it('rejects a differently bound Caddy bucket',()=>{const p=fixture();p.compose.services.proxy.environment.S3_BUCKET='wrong-bucket';expect(()=>validatePrivateGceDeployment(p,expected)).toThrow('PRIVATE_CADDY_STORAGE_BINDING_MISMATCH');});
});

describe('offline Whisper launch',()=>{
 it('rejects runtime dependency synchronization on the isolated network',()=>{const p=fixture();p.compose.services['staging-whisper'].command=['uv','run','uvicorn','--factory','faster_whisper_server.main:create_app'];expect(()=>validatePrivateGceDeployment(p,expected)).toThrow('PRIVATE_INITIALIZATION_COMMAND_MISMATCH');});
});
