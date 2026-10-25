/* global process, console */
// Offline validation ONLY: no Docker, cloud API, deployment, migration or secret output.
import {loadConfig} from '../packages/config/src/index.ts';
import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {URL,pathToFileURL} from 'node:url';
import {assembleReleaseManifest, COMPONENTS, RELEASE_REPOSITORY} from './ghcr-release-policy.mjs';
import {validateStagingModelProfile,validateStagingModelInventory,validateStagingModelCompose} from './staging-model-profile.mjs';

export function validateStagingRelease(lock, evidenceText) {
  if(lock?.schemaVersion!==1 || lock.repository!==RELEASE_REPOSITORY || lock.platform!=='linux/amd64' ||
    lock.deploymentAuthorized!==false || lock.releaseAcceptance!=='RELEASE_VERIFIED' ||
    !/^[a-f0-9]{40}$/.test(lock.sourceCommit ?? '') || !/^[a-f0-9]{64}$/.test(lock.evidenceSha256 ?? '')) throw Error('Invalid preparation lock');
  if(createHash('sha256').update(evidenceText).digest('hex')!==lock.evidenceSha256) throw Error('Release evidence checksum mismatch');
  const evidence=JSON.parse(evidenceText);
  if(evidence.sourceCommit!==lock.sourceCommit || evidence.workflowRunUrl!==lock.publicationRun ||
    Object.keys(lock.images ?? {}).sort().join(',')!==[...COMPONENTS].sort().join(',')) throw Error('Release identity mismatch');
  const reviews=evidence.images.map(i=>i.release?.manualAssociation?.evidence).filter(Boolean);
  const verified=assembleReleaseManifest(lock.sourceCommit,evidence.images,reviews);
  if(verified.acceptanceStatus!=='RELEASE_VERIFIED')throw Error('Release gates incomplete');
  for(const component of COMPONENTS){
    const image=verified.images.find(i=>i.image===`ghcr.io/${RELEASE_REPOSITORY}/clip-${component}`);
    if(lock.images[component]!==`${image.image}@${image.digest}`)throw Error('Image digest mismatch');
  }
  return {sourceCommit:lock.sourceCommit,images:4,status:'PREPARATION_VALIDATED',deploymentAuthorized:false};
}

export function parseStagingEnv(text) {
  const values={};
  for(const line of text.split(/\r?\n/)){
    const value=line.trim();if(!value||value.startsWith('#'))continue;
    const match=/^([A-Z][A-Z0-9_]*)=(.*)$/.exec(value);
    if(!match||Object.hasOwn(values,match[1]))throw Error('Invalid or duplicate staging configuration key');
    values[match[1]]=match[2].replace(/^(["'])(.*)\1$/,'$2');
  }
  return values;
}

export function validateStagingEnvironment(e) {
  // Reuse the application policy; the offline validator must not invent a bypass.
  const privateMail=e.DEPLOYMENT_PROFILE==='private-staging-acceptance'||e.PRIVATE_STAGING_MAIL_SINK==='true';
  if(e.DEPLOYMENT_PROFILE!==undefined||e.PRIVATE_STAGING_MAIL_SINK!==undefined)loadConfig(e);
  const fixed={COMPOSE_PROJECT_NAME:'clip-google-staging',POSTGRES_DB:'clip_google_staging',QUEUE_NAMESPACE:'clip-google-staging',
    S3_BUCKET:'clip-google-staging',NODE_ENV:'production',AUTH_MODE:'session',DEV_AUTH_ENABLED:'false',SESSION_COOKIE_SECURE:'true',
    WORKER_CONCURRENCY:'1',NEXT_PUBLIC_API_URL:'/api',TRUST_PROXY:'true',S3_ENDPOINT:'http://minio:9000',
    REDIS_URL:'redis://redis:6379/0',EMAIL_PROVIDER:'smtp',SMTP_SECURE:privateMail?'false':'true',SMTP_PORT:privateMail?'1025':'465',
    TRANSCRIPTION_PROVIDER:'whisper-http',TRANSCRIPTION_ENDPOINT:'http://staging-whisper:8000/v1/audio/transcriptions',
    SEMANTIC_PROVIDER:'openai-compatible',SEMANTIC_ENDPOINT:'http://ollama:11434/v1/chat/completions',
    SEMANTIC_STRUCTURED_OUTPUT_MODE:'strict-json-schema',SEMANTIC_TIMEOUT_MS:'180000',SEMANTIC_REASONING_EFFORT:'none',SEMANTIC_MAX_OUTPUT_TOKENS:'1024',
    SEMANTIC_BATCH_SIZE:'8',SEMANTIC_PROVIDER_MAX_RETRIES:'2',REFINEMENT_BATCH_SIZE:'4',MAX_JOB_RETRIES:'3'};
  for(const[key,value]of Object.entries(fixed))if(e[key]!==value)throw Error(`Unsafe staging setting: ${key}`);
  validateStagingModelProfile(e);
  let publicUrl,db;try{publicUrl=new URL(e.APP_PUBLIC_URL);db=new URL(e.DATABASE_URL);}catch{throw Error('Invalid staging URL configuration');}
  if(publicUrl.protocol!=='https:'||publicUrl.origin!==e.APP_PUBLIC_URL||publicUrl.hostname!==e.STAGING_HOSTNAME||
    /(^localhost$|\.invalid$|^127\.|^0\.0\.0\.0$)/i.test(publicUrl.hostname)||publicUrl.username||publicUrl.password||
    e.WEB_ORIGIN!==publicUrl.origin||e.S3_PUBLIC_ENDPOINT!==publicUrl.origin)throw Error('Staging HTTPS origins must match');
  if(db.protocol!=='postgresql:'||db.hostname!=='postgres'||db.port!=='5432'||db.pathname!=='/clip_google_staging'||
    decodeURIComponent(db.username)!==e.POSTGRES_USER||decodeURIComponent(db.password)!==e.POSTGRES_PASSWORD)throw Error('Unsafe staging database identity');
  for(const key of ['POSTGRES_PASSWORD','S3_ACCESS_KEY_ID','S3_SECRET_ACCESS_KEY','ACTION_TOKEN_SIGNING_KEY','MFA_ENCRYPTION_KEY','METRICS_TOKEN',...(privateMail?[]:['SMTP_HOST','SMTP_USER','SMTP_PASSWORD'])]){
    if(!e[key]||/[<>]|inject|development-only|clip_dev_password|clip_dev_secret_key|\.invalid/i.test(e[key]))throw Error(`Unconfigured staging secret/setting: ${key}`);
  }
  if(!/^[A-Za-z0-9+/]{43}=$/.test(e.MFA_ENCRYPTION_KEY)||Buffer.from(e.MFA_ENCRYPTION_KEY,'base64').length!==32||
    ['ACTION_TOKEN_SIGNING_KEY','METRICS_TOKEN'].some(key=>e[key].length<32))throw Error('Invalid staging security key configuration');
  if(e.STRIPE_SECRET_KEY && !e.STRIPE_SECRET_KEY.startsWith('sk_test_'))throw Error('Stripe TEST MODE required');
  if(!['false','true'].includes(e.BILLING_ENABLED))throw Error('Explicit billing policy required');
  if(e.BILLING_ENABLED==='true' && ['STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','STRIPE_STARTER_PRICE_ID','STRIPE_CREATOR_PRICE_ID','STRIPE_PRO_PRICE_ID'].some(k=>!e[k]||/[<>]/.test(e[k])))throw Error('Staging TEST billing configuration incomplete');
  if(!/^ollama\/ollama@sha256:[a-f0-9]{64}$/.test(e.OLLAMA_IMAGE ?? ''))throw Error('Approved digest-pinned Ollama image required');
  return {environment:'google-staging',status:'CONFIGURATION_VALIDATED',modelIdentity:'PROVIDER_CHECK_PENDING',deploymentAuthorized:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2),allowed=['--lock-file','--evidence-file','--env-file','--model-inventory-file','--compose-config-file'];
    if(args.length%2||args.some((a,i)=>i%2===0&&!allowed.includes(a)))throw Error('Only offline validation arguments are supported');
    const options=Object.fromEntries(Array.from({length:args.length/2},(_,i)=>[args[i*2],args[i*2+1]]));
    if(!options['--evidence-file'])throw Error('Verified release evidence file is required');
    const lock=JSON.parse(await readFile(options['--lock-file']??'infrastructure/releases/staging-7d39f98.lock.json','utf8'));
    const result=validateStagingRelease(lock,await readFile(options['--evidence-file'],'utf8'));
    if((options['--model-inventory-file']||options['--compose-config-file'])&&!options['--env-file'])throw Error('Model validation requires the complete environment');
    if(options['--env-file']){
      const e=parseStagingEnv(await readFile(options['--env-file'],'utf8'));
      result.environment=validateStagingEnvironment(e);
      if(options['--model-inventory-file'])result.model=validateStagingModelInventory(e,JSON.parse(await readFile(options['--model-inventory-file'],'utf8')));
      if(options['--compose-config-file'])result.compose=validateStagingModelCompose(e,JSON.parse(await readFile(options['--compose-config-file'],'utf8')));
    }
    console.log(JSON.stringify(result));
  }catch{console.error('Offline staging validation FAILED; check reviewed evidence/configuration. No deployment performed.');process.exitCode=1;}
}
