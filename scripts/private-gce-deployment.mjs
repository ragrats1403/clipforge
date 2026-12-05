// Full offline admission of the exact twelve-service private deployment.
import {readFileSync} from 'node:fs';
import {X509Certificate,createPrivateKey,createPublicKey} from 'node:crypto';
import {validatePrivateGceCompose} from './private-gce-profile.mjs';
import {privateBrokerBind} from '../workers/jobs/src/broker-bind.ts';
const contract=JSON.parse(readFileSync(new URL('../infrastructure/private-gce-deployment.contract.json',import.meta.url)));
const need=(ok,code)=>{if(!ok)throw Error(code);};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=value=>Object.keys(value??{}).sort();
export function validatePrivateGceSessionTls(input,expected,now=Date.now()){
 try{
  const ca=new X509Certificate(input.tls['ca.crt']);
  need(ca.ca&&ca.verify(ca.publicKey)&&Date.parse(ca.validFrom)<=now&&Date.parse(ca.validTo)>now+11000000,'PRIVATE_TLS_CA_INVALID');
  for(const role of ['frontend','broker','worker']){
   const cert=new X509Certificate(input.tls[role+'.crt']);
   need(cert.checkIssued(ca)&&cert.verify(ca.publicKey)&&Date.parse(cert.validFrom)<=now&&Date.parse(cert.validTo)>now+11000000,'PRIVATE_TLS_VALIDITY_INVALID');
   need(equal(cert.keyUsage,[role==='worker'?'1.3.6.1.5.5.7.3.2':'1.3.6.1.5.5.7.3.1']),'PRIVATE_TLS_ROLE_INVALID');
   if(role!=='worker')need(cert.checkHost(role==='frontend'?'clipforge-staging.internal':'media-broker.internal'),'PRIVATE_TLS_HOST_INVALID');
   const key=createPublicKey(createPrivateKey(input.tls[role+'.key'])).export({type:'spki',format:'der'});
   need(key.equals(cert.publicKey.export({type:'spki',format:'der'})),'PRIVATE_TLS_KEY_MISMATCH');
   if(role==='worker')need(cert.fingerprint256===expected.workerFingerprint,'PRIVATE_TLS_WORKER_PIN_MISMATCH');
  }
  return {status:'PRIVATE_SESSION_TLS_VALID',minimumValiditySeconds:11000};
 }catch(error){throw Error(/^PRIVATE_TLS_[A-Z_]+$/.test(error.message)?error.message:'PRIVATE_TLS_INVALID');}
}
export function validatePrivateGceDeployment(input,expected){
 const config=input?.compose,environment=input?.environment;
 need(config&&environment,'PRIVATE_OPERATOR_INPUT_REQUIRED');
 validatePrivateGceCompose(config,expected);
 const services=config.services;
 const project=expected.projectName??'clip-google-staging';
 need(equal(sorted(services),sorted(contract.services)),'PRIVATE_TWELVE_SERVICES_REQUIRED');
 need(equal(sorted(config.networks),contract.networks)&&Object.entries(config.networks).every(([name,value])=>value.internal===true&&!value.external&&(!value.name||value.name===project+'_'+name)),'PRIVATE_NETWORK_DECLARATIONS_INVALID');
 for(const [name,rule] of Object.entries(contract.services)){
  const service=services[name];
  need(!service.profiles?.length&&!service.build&&!service.env_file,'PRIVATE_RUNTIME_ONLY_REQUIRED');
  need(!service.privileged&&!service.cap_add?.length&&!service.devices?.length&&!service.network_mode&&!['host','service:'].some(x=>service.pid?.startsWith(x)||service.ipc?.startsWith(x)), 'PRIVATE_PRIVILEGE_DENIED');
  need(equal(sorted(service.networks??{default:null}),rule.networks),'PRIVATE_SERVICE_NETWORK_INVALID');
  for(const [key,value]of Object.entries(rule.resources))need(equal(service[key]??null,value),'PRIVATE_RESOURCE_CONTRACT_MISMATCH');
  const pin=expected.images[name]??contract.supportImages[name==='minio-init'?'minio':name];
  need(typeof pin==='string'?service.image===pin:[pin?.source,pin?.configId].includes(service.image),'PRIVATE_SERVICE_IMAGE_MISMATCH');
  if(expected.supportImages&&pin?.source)need(expected.supportImages[name==='minio-init'?'minio':name]?.configId===pin.configId,'PRIVATE_SUPPORT_CONTRACT_MISMATCH');
  const deps=service.depends_on??{};
  need(equal(sorted(deps),sorted(rule.dependencies)),'PRIVATE_DEPENDENCY_GRAPH_MISMATCH');
  for(const [dependency,condition]of Object.entries(rule.dependencies)){
   need(deps[dependency]?.condition===condition&&deps[dependency]?.required!==false,'PRIVATE_DEPENDENCY_CONDITION_MISMATCH');
   need(services[dependency]&&dependency!==name,'PRIVATE_DEPENDENCY_TARGET_INVALID');
   if(condition==='service_healthy')need(services[dependency].healthcheck&&!services[dependency].healthcheck.disable,'PRIVATE_DEPENDENCY_HEALTH_REQUIRED');
   if(condition==='service_completed_successfully')need(['migrate','minio-init'].includes(dependency),'PRIVATE_INITIALIZATION_GATE_REQUIRED');
  }
  need(equal(service.healthcheck??null,rule.healthcheck),'PRIVATE_READINESS_CONTRACT_MISMATCH');
  need(equal(service.command??null,rule.command)&&equal(service.entrypoint??null,rule.entrypoint),'PRIVATE_INITIALIZATION_COMMAND_MISMATCH');
  const mounts=service.volumes??[];
  need(mounts.length===rule.mounts.length&&new Set(mounts.map(x=>x.target)).size===mounts.length,'PRIVATE_MOUNT_INVENTORY_INCOMPLETE');
  for(const mount of mounts){
   const allowed=rule.mounts.find(x=>x.target===mount.target);
   need(allowed&&mount.type===allowed.type&&(mount.read_only??false)===allowed.read_only,'PRIVATE_MOUNT_CONTRACT_MISMATCH');
   if(mount.type==='volume')need(mount.source===allowed.source&&Object.hasOwn(config.volumes??{},mount.source),'PRIVATE_VOLUME_BINDING_MISMATCH');
   else need(mount.type==='bind'&&typeof mount.source==='string'&&mount.source.length>0&&mount.bind?.create_host_path===false,'PRIVATE_BIND_AUTOCREATE_DENIED');
  }
 }
 const used=new Set(Object.values(contract.services).flatMap(x=>x.mounts.filter(x=>x.type==='volume').map(x=>x.source)));
 need(equal([...used].sort(),sorted(config.volumes)),'PRIVATE_VOLUME_DECLARATIONS_MISMATCH');
 for(const [name,value]of Object.entries(config.volumes))need(!value?.external&&(!value?.name||value.name===project+'_'+name)&&(!value?.driver||value.driver==='local')&&!Object.keys(value?.driver_opts??{}).length,'PRIVATE_FOREIGN_VOLUME_DECLARATION');
 const seen=new Set(),active=new Set();
 function visit(name){need(!active.has(name),'PRIVATE_DEPENDENCY_CYCLE');if(seen.has(name))return;active.add(name);for(const dep of Object.keys(services[name].depends_on??{}))visit(dep);active.delete(name);seen.add(name);}
 for(const name of Object.keys(services))visit(name);
 need(environment.AUTH_MODE==='session'&&environment.DEV_AUTH_ENABLED==='false'&&environment.SESSION_COOKIE_SECURE==='true','PRIVATE_AUTH_CONFIGURATION_INVALID');
 need((environment.POSTGRES_DB==='clip_google_staging'||/^clip_(?:prisma|private|e2e|staging)[a-zA-Z0-9_]*$/.test(environment.POSTGRES_DB??'')),'ISOLATED_TEST_DATABASE_REQUIRED');
 if(environment.DEPLOYMENT_PROFILE===contract.environment.privateMailProfile||['api','worker'].some(n=>services[n].environment?.DEPLOYMENT_PROFILE===contract.environment.privateMailProfile))need(environment.DEPLOYMENT_PROFILE===contract.environment.privateMailProfile&&environment.POSTGRES_DB===contract.environment.databaseName&&environment.QUEUE_NAMESPACE===contract.environment.queueNamespace,'PRIVATE_MAIL_RUNTIME_BINDING_MISMATCH');
 let database;try{database=new URL(environment.DATABASE_URL);}catch{throw Error('PRIVATE_DATABASE_URL_INVALID');}
 need(database.hostname==='postgres'&&database.port==='5432'&&database.pathname==='/'+environment.POSTGRES_DB&&decodeURIComponent(database.username)===environment.POSTGRES_USER&&decodeURIComponent(database.password)===environment.POSTGRES_PASSWORD,'PRIVATE_DATABASE_BINDING_MISMATCH');
 for(const name of ['api','worker','migrate']){
  const env=services[name].environment??{};
  for(const key of ['DATABASE_URL','S3_ENDPOINT','S3_BUCKET','S3_ACCESS_KEY_ID','S3_SECRET_ACCESS_KEY','QUEUE_NAMESPACE'])need(env[key]===environment[key]&&typeof env[key]==='string'&&env[key].length>0,'PRIVATE_SERVICE_ENVIRONMENT_MISMATCH');
 }
 for(const key of ['POSTGRES_USER','POSTGRES_PASSWORD','POSTGRES_DB'])need(services.postgres.environment?.[key]===environment[key],'PRIVATE_POSTGRES_INITIALIZATION_MISMATCH');
 if(services.proxy.environment?.S3_BUCKET)need(services.proxy.environment.S3_BUCKET===environment.S3_BUCKET,'PRIVATE_CADDY_STORAGE_BINDING_MISMATCH');
 need(services.minio.environment?.MINIO_ROOT_USER===environment.S3_ACCESS_KEY_ID&&services.minio.environment?.MINIO_ROOT_PASSWORD===environment.S3_SECRET_ACCESS_KEY,'PRIVATE_MINIO_INITIALIZATION_MISMATCH');
 for(const key of ['S3_ACCESS_KEY_ID','S3_SECRET_ACCESS_KEY','S3_BUCKET'])need(services['minio-init'].environment?.[key]===environment[key],'PRIVATE_MINIO_INITIALIZATION_MISMATCH');
 const engine=expected.migrationEngine;
 need(engine?.mode==='immutable-image'&&engine.image===expected.images.migrate&&engine.commit==='0edf323efd1d98336f3f0a68684b56f689b900d3'&&engine.sha256==='29557c21d47da6f1695ec1a747cb6c607dade5e44e8b3e4fa687bd4dc226956d','PRIVATE_MIGRATION_ENGINE_CONTRACT_REQUIRED');
 need(!services.migrate.environment?.PRISMA_SCHEMA_ENGINE_BINARY||services.migrate.environment.PRISMA_SCHEMA_ENGINE_BINARY==='/opt/clipforge/schema-engine','PRIVATE_MIGRATION_ENGINE_OVERRIDE_DENIED');
 need(services.worker.environment?.MEDIA_BROKER_URL==='https://media-broker.internal:19443','PRIVATE_BROKER_ROUTE_INVALID');
 const hosts=services.worker.extra_hosts;
 need(Array.isArray(hosts)&&hosts.length===1&&/^media-broker\.internal[:=][0-9.]+$/.test(hosts[0])&&privateBrokerBind(hosts[0].replace('=',':').split(':')[1]),'PRIVATE_BROKER_GATEWAY_REQUIRED');
 need(new URL(environment.TRANSCRIPTION_ENDPOINT).hostname==='staging-whisper'&&new URL(environment.SEMANTIC_ENDPOINT).hostname==='ollama','PRIVATE_INFERENCE_ROUTE_INVALID');
 return {status:'OFFLINE_COMPLETE_DEPLOYMENT_VALIDATED',services:12,namedVolumes:used.size,initializers:['migrate','minio-init'],externalReadiness:contract.externalReadiness,nativeReadinessAccepted:false,deploymentAuthorized:false};
}

// Desktop uses the same contract; only verified immutable reference format and
// loopback transport are projected away before the strict admission gate.
export function validatePrivateLocalDeployment(input,expected){
 const copy=structuredClone(input),project=copy.compose.name;
 need(/^clip-parity-[a-f0-9]{12}$/.test(project),'PRIVATE_LOCAL_PROJECT_REQUIRED');
 const canonical={...expected.images,...Object.fromEntries(Object.entries(expected.supportImages).map(([k,v])=>[k,v.configId])), 'minio-init':expected.supportImages.minio.configId};
 for(const [name,service] of Object.entries(copy.compose.services)){
  need(service.image===expected.localImages[name]&&canonical[name],'PRIVATE_LOCAL_IMAGE_BINDING_REQUIRED');
  service.image=canonical[name];
  for(const port of service.ports??[])need(['proxy','private-staging-mailpit'].includes(name)&&port.host_ip==='127.0.0.1'&&port.target===(name==='proxy'?443:8025)&&['0',name==='proxy'?'18443':'18025'].includes(String(port.published)),'PRIVATE_LOCAL_LOOPBACK_ONLY');
  delete service.ports;
 }
 return validatePrivateGceDeployment(copy,{...expected,projectName:project});
}
