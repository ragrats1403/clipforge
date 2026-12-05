// One real private GCE workflow. No deployment, Docker control, Stripe or automatic POST replay.
/* global AbortSignal */
import https from 'node:https';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { URL, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import process from 'node:process';
import console from 'node:console';

const uuid = value => /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value ?? '');
const need = (value, code) => { if (!value) throw Error(code); };
export function validatePrivateTransportPlan(plan) {
  const url = new URL(plan.baseUrl);
  need(url.origin === plan.baseUrl && url.protocol === 'https:' && url.hostname === 'clipforge-staging.internal' &&
    url.port === '18443' && !url.username && !url.password, 'PRIVATE_E2E_ORIGIN_REQUIRED');
  need(plan.connectAddress === '127.0.0.1' &&
    /^[a-f0-9]{16}$/.test(plan.session) && plan.workerConcurrency === 1, 'PRIVATE_E2E_IDENTITY_REQUIRED');
  need(Number.isSafeInteger(plan.deadlineMs) && plan.deadlineMs >= 1000 && plan.deadlineMs <= 1800000 &&
    /^[a-f0-9]{64}$/.test(plan.fixtureSha256) && /^[a-f0-9]{64}$/.test(plan.releaseManifestSha256), 'PRIVATE_E2E_BOUND_REQUIRED');
  return url;
}

export function validatePrivateVideoPlan(plan) {
  const origin = validatePrivateTransportPlan(plan);
  need(uuid(plan.userId) && uuid(plan.workspaceId), 'PRIVATE_E2E_IDENTITY_REQUIRED');
  return origin;
}

export async function registerPrivateOwner(call, credentials, baseUrl, readVerificationLink) {
  need(credentials.allowRegistration === true && credentials.allowEnrollment === true &&
    typeof credentials.email === 'string' && credentials.email.endsWith('@example.test') &&
    typeof credentials.password === 'string' && credentials.password.length >= 10, 'FRESH_OWNER_REGISTRATION_REQUIRED');
  const registered=JSON.parse((await call('POST','/api/auth/register',{
    email:credentials.email,password:credentials.password,displayName:'Private E2E Owner'
  })).bytes.toString());
  need(uuid(registered.user?.id) && uuid(registered.workspaceId), 'PRIVATE_REGISTRATION_CONTRACT');
  const link=new URL(await readVerificationLink(credentials.email));
  need(link.origin === baseUrl && link.pathname === '/verify-email' &&
    /^[A-Za-z0-9_-]{32,256}$/.test(link.searchParams.get('token') ?? ''), 'PRIVATE_VERIFICATION_LINK_REQUIRED');
  await call('POST','/api/auth/email-verification/verify',{token:link.searchParams.get('token')});
  return {userId:registered.user.id,workspaceId:registered.workspaceId};
}

export function createPrivateHttpsClient(plan, ca, { now = () => performance.now(), request = https.request } = {}) {
  const origin = validatePrivateTransportPlan(plan), deadline = now()+plan.deadlineMs;
  let cookie = '';
  return async function call(method, target, body, headers = {}) {
    const url = new URL(target, origin);
    need(url.origin === origin.origin && !url.username && !url.password, 'CROSS_ORIGIN_REQUEST_DENIED');
    const left = deadline-now(); need(left > 0, 'PRIVATE_E2E_DEADLINE');
    const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const response = await new Promise((accept, reject) => {
      const req = request(url, { method, ca, rejectUnauthorized: true, servername: origin.hostname,
        lookup: (_host, options, callback) => options?.all ? callback(null, [{ address: plan.connectAddress, family: 4 }]) : callback(null, plan.connectAddress, 4),
        signal: AbortSignal.timeout(Math.max(1, Math.min(30000, Math.floor(left)))),
        headers: { origin: origin.origin, ...(bytes ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}),
          ...headers, ...(cookie ? { cookie } : {}) }, timeout: Math.min(30000, left) }, res => {
        const chunks = []; let size = 0;
        res.on('data', chunk => { size += chunk.length; if (size > 128*1024*1024) res.destroy(Error('RESPONSE_LIMIT')); else chunks.push(chunk); });
        res.on('end', () => {
          const cookies = res.headers['set-cookie']; if (cookies?.length) cookie = cookies.map(x => x.split(';',1)[0]).join('; ');
          accept({ status: res.statusCode, bytes: Buffer.concat(chunks), headers: res.headers });
        });
        res.on('error', () => reject(Error('PRIVATE_HTTPS_RESPONSE_FAILED')));
      });
      req.on('timeout', () => req.destroy(Error('PRIVATE_HTTPS_TIMEOUT')));
      req.on('error', () => reject(Error('PRIVATE_HTTPS_REQUEST_FAILED')));
      req.end(bytes);
    });
    need(response.status >= 200 && response.status < 300, 'PRIVATE_HTTP_STATUS_'+response.status);
    return response;
  };
}

export async function authenticatePrivateOwner(call, credentials, code) {
  need(typeof credentials.email === 'string' && credentials.email.endsWith('@example.test') &&
    typeof credentials.password === 'string' && credentials.password.length >= 10, 'PRIVATE_TEST_CREDENTIALS_REQUIRED');
  await call('POST','/api/auth/login',{email:credentials.email,password:credentials.password});
  let me=JSON.parse((await call('GET','/api/auth/me')).bytes.toString());
  if(me.session?.assurance !== 'MFA_VERIFIED') {
    if(credentials.totpSecret) await call('POST','/api/auth/mfa/verify',{code:code(credentials.totpSecret)});
    else {
      need(credentials.allowEnrollment === true, 'MFA_ENROLLMENT_AUTHORIZATION_REQUIRED');
      const enrollment=JSON.parse((await call('POST','/api/auth/mfa/enrollment')).bytes.toString());
      await call('POST','/api/auth/mfa/enrollment/confirm',{code:code(enrollment.manualKey)});
    }
    me=JSON.parse((await call('GET','/api/auth/me')).bytes.toString());
  }
  need(me.session?.assurance === 'MFA_VERIFIED', 'PRIVATE_MFA_OWNER_REQUIRED');
}

export async function runPrivateVideo(plan, { call, fixture, resume, now = () => performance.now(), wait = sleep, save = async () => {} }) {
  validatePrivateVideoPlan(plan);
  need(fixture.length > 0 && fixture.length <= 16*1024*1024 &&
    createHash('sha256').update(fixture).digest('hex') === plan.fixtureSha256, 'FIXTURE_INTEGRITY_FAILURE');
  const deadline = now()+plan.deadlineMs, result = { session: plan.session, releaseManifestSha256: plan.releaseManifestSha256,
    fixtureSha256: plan.fixtureSha256, userId:plan.userId, workspaceId:plan.workspaceId, scope: 'PRIVATE_INTERNAL_OWNER_UPLOAD_TO_DOWNLOAD', status: 'RUNNING', outputs: [] };
  const json = async (method, path, body, headers) => JSON.parse((await call(method,path,body,headers)).bytes.toString());
  const checkpoint = async () => save({ ...result });
  const poll = async (path, ready) => {
    while (now() < deadline) {
      const value = await json('GET',path);
      need(!['FAILED','REJECTED','CANCELLED','DELETED'].includes(value.status), 'PRIVATE_WORKFLOW_REJECTED');
      if (ready(value)) return value;
      await wait(Math.min(2000, Math.max(0, deadline-now())));
    }
    throw Error('PRIVATE_E2E_DEADLINE');
  };
  try {
  result.stage='AUTHENTICATED_IDENTITY';
  const identity = await json('GET','/api/auth/me');
  need(identity.user?.id === plan.userId && identity.session?.assurance === 'MFA_VERIFIED' &&
    identity.workspaces?.some(x => x.workspace?.id === plan.workspaceId && x.role === 'OWNER'), 'PRIVATE_MFA_OWNER_REQUIRED');
  const workspaceHeaders = { 'x-workspace-id': plan.workspaceId };
  // Keep workspace authorization attached even to GET polling requests.
  const rawCall = call; call = (method,path,body,headers = {}) => rawCall(method,path,body,{ ...workspaceHeaders,...headers });
  if(resume){
    need(['session','releaseManifestSha256','fixtureSha256','userId','workspaceId'].every(key=>resume[key]===result[key]) &&
      [resume.assetId,resume.projectId,resume.workflowRunId].every(uuid),'STALE_OR_INCOMPLETE_VIDEO_CHECKPOINT');
    Object.assign(result,{assetId:resume.assetId,projectId:resume.projectId,workflowRunId:resume.workflowRunId});
    const media=await json('GET','/api/media/'+result.assetId);
    need(media.status==='READY'&&media.sha256===plan.fixtureSha256,'SEALED_SOURCE_HASH_MISMATCH');
  }else{
  await checkpoint();
  result.stage='UPLOAD';
  const upload = await json('POST','/api/media/uploads',{ fileName:'private-real-video.mp4',contentType:'video/mp4',sizeBytes:fixture.length });
  need(uuid(upload.assetId) && new URL(upload.uploadUrl).origin === plan.baseUrl, 'PRIVATE_UPLOAD_CONTRACT');
  result.assetId = upload.assetId; await checkpoint();
  await call('PUT',upload.uploadUrl,fixture,upload.requiredHeaders);
  await json('POST','/api/media/'+result.assetId+'/finalize');
  result.stage='SEALED_MEDIA_INSPECTION';
  const media = await poll('/api/media/'+result.assetId, value => value.status === 'READY');
  need(media.sha256 === plan.fixtureSha256, 'SEALED_SOURCE_HASH_MISMATCH');
  const project = await json('POST','/api/projects',{title:'Private GCE real video '+plan.session});
  need(uuid(project.id), 'PRIVATE_PROJECT_CONTRACT');result.projectId=project.id;await checkpoint();
  await json('POST','/api/projects/'+project.id+'/source',{videoAssetId:result.assetId});
  const prefix='/api/projects/'+project.id+'/workflow-runs';
  result.stage='REAL_AI_WORKFLOW';
  const run = await json('POST',prefix,{targetOutputProfile:'ENHANCED',presentationProfile:'BOLD_HIGHLIGHT'});
  need(uuid(run.id), 'PRIVATE_RUN_CONTRACT');result.workflowRunId=run.id;await checkpoint();
  }
  const prefix='/api/projects/'+result.projectId+'/workflow-runs';
  result.stage='REAL_AI_WORKFLOW';
  const completed=await poll(prefix+'/'+result.workflowRunId, value => value.status === 'COMPLETED');
  if(resume)need(completed.id===result.workflowRunId&&completed.sourceVideoAssetId===result.assetId,'RECOVERED_WORKFLOW_LINEAGE_MISMATCH');
  need([completed.transcriptId,completed.semanticRankingSetId,completed.finalSelectionSetId].every(uuid), 'REAL_AI_LINEAGE_REQUIRED');
  const transcript=await json('GET','/api/transcripts/'+completed.transcriptId);
  const ranking=await json('GET','/api/semantic-rankings/'+completed.semanticRankingSetId);
  const selection=await json('GET','/api/final-selection-sets/'+completed.finalSelectionSetId);
  need(transcript.status==='READY' && transcript.model==='Systran/faster-whisper-base.en' &&
    ranking.status==='READY' && ranking.model==='qwen3:8b' && ranking.evaluatedCount>0 &&
    selection.status==='READY' && selection.model==='qwen3:8b', 'REAL_AI_PROVIDER_IDENTITY_REQUIRED');
  result.providerRecords={transcriptId:completed.transcriptId,rankingSetId:completed.semanticRankingSetId,
    selectionSetId:completed.finalSelectionSetId,transcriptionModel:transcript.model,semanticModel:ranking.model};
  const clips = await json('GET',prefix+'/'+result.workflowRunId+'/clips');
  need(Array.isArray(clips) && clips.length > 0 && clips.every(x => x.status === 'READY'), 'PRIVATE_OUTPUTS_NOT_READY');
  for (const clip of clips) {
    result.stage='ARTIFACT_DOWNLOAD';
    need(uuid(clip.id), 'PRIVATE_CLIP_CONTRACT');
    const link=await json('GET',prefix+'/'+result.workflowRunId+'/clips/'+clip.id+'/download');
    need(new URL(link.url).origin === plan.baseUrl, 'CROSS_ORIGIN_DOWNLOAD_DENIED');
    const output=await call('GET',link.url);
    need(output.bytes.length > 12 && output.bytes.subarray(4,8).toString() === 'ftyp', 'OUTPUT_NOT_MP4');
    const video=clip.enhancedComposition?.video;
    need(video?.sha256 && createHash('sha256').update(output.bytes).digest('hex') === video.sha256, 'OUTPUT_HASH_MISMATCH');
    need(video.width===1080 && video.height===1920 && Number(video.durationMs)>0 && video.videoCodec==='h264' &&
      video.pixelFormat==='yuv420p' && Boolean(video.audioCodec) && Number(video.fileSizeBytes)===output.bytes.length, 'OUTPUT_METADATA_MISMATCH');
    result.outputs.push({clipId:clip.id,sha256:video.sha256,bytes:output.bytes.length,width:video.width,height:video.height,durationMs:video.durationMs});
    await save({ ...result }, { name:'clip-'+clip.id+'.mp4',bytes:output.bytes });
  }
  result.status='UPLOAD_TO_DOWNLOAD_PASS';await checkpoint();return result;
  } catch(error) {
    result.status='FAILED';result.failureCode=/^[A-Z0-9_]{1,96}$/.test(error?.message ?? '') ? error.message : 'PRIVATE_E2E_OPERATION_FAILED';
    await checkpoint();throw Error(result.failureCode);
  }
}

async function main() {
  const args=process.argv.slice(2), option=key => args[args.indexOf(key)+1];
  need(args.includes('--plan') && (args.includes('--session-file') !== args.includes('--credentials-file')) && args.includes('--fixture') && args.includes('--ca') && args.includes('--evidence-dir'), 'EXPLICIT_PRIVATE_E2E_INPUTS_REQUIRED');
  const plan=JSON.parse(await readFile(option('--plan'),'utf8'));validatePrivateVideoPlan(plan);
  const session=args.includes('--session-file') ? JSON.parse(await readFile(option('--session-file'),'utf8')) : undefined;
  if(session) need(session.userId===plan.userId && session.workspaceId===plan.workspaceId &&
    typeof session.cookie==='string' && /^clip_session=[A-Za-z0-9_-]+$/.test(session.cookie), 'MFA_SESSION_FILE_REQUIRED');
  const client=createPrivateHttpsClient(plan,await readFile(option('--ca')));
  const call=(method,path,body,headers={}) => client(method,path,body,{ ...headers,...(session ? {cookie:session.cookie} : {}) });
  const root=resolve(option('--evidence-dir'));await mkdir(root,{recursive:!args.includes('--resume-result'),mode:0o700});
  need(!(await import('node:fs')).existsSync(resolve(root,'result.json')), 'FRESH_E2E_EVIDENCE_DIRECTORY_REQUIRED');
  if(args.includes('--credentials-file')) {
    const {totp}=await import('../tests/e2e/totp.mjs');
    await authenticatePrivateOwner(call,JSON.parse(await readFile(option('--credentials-file'),'utf8')),totp);
  }
  const resume=args.includes('--resume-result')?JSON.parse(await readFile(option('--resume-result'),'utf8')):undefined;
  need(!resume||session,'RECOVERY_REQUIRES_EXISTING_MFA_SESSION');
  await runPrivateVideo(plan,{call,resume,fixture:await readFile(option('--fixture')),
    save:async(value,file) => { await writeFile(resolve(root,'result.json'),JSON.stringify(value,null,2),{mode:0o600});
      if(file) await writeFile(resolve(root,file.name),file.bytes,{flag:'wx',mode:0o600}); }});
  console.log('PRIVATE_UPLOAD_TO_DOWNLOAD_PASS');
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main().catch(() => { console.error('PRIVATE_E2E_FAILED; inspect owned result IDs; do not replay POSTs or log credentials');process.exitCode=1; });
