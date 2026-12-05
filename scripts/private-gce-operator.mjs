/* global fetch, AbortSignal */
// Private operator client: normal registration/email/MFA; no direct database seeding.
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import process from 'node:process';
import console from 'node:console';
import {setTimeout as sleep} from 'node:timers/promises';
import {createPrivateHttpsClient,registerPrivateOwner,authenticatePrivateOwner,runPrivateVideo} from './private-gce-upload-e2e.mjs';
import {totp} from '../tests/e2e/totp.mjs';
const need=(v,c)=>{if(!v)throw Error(c);};
export async function readOwnerVerificationLink(base,email,{request=fetch,now=()=>performance.now(),wait=sleep}={}){
 need(base==='http://127.0.0.1:18025' && email.endsWith('@example.test'),'PRIVATE_MAIL_SINK_REQUIRED');const end=now()+60000;
 while(now()<end){
  const response=await request(base+'/api/v1/messages',{signal:AbortSignal.timeout(5000)});need(response.ok,'PRIVATE_MAIL_SINK_FAILED');
  const list=await response.json(),message=list.messages?.find(x=>x.Subject==='Verify your email'&&x.To?.some(t=>t.Address.toLowerCase()===email.toLowerCase()));
  if(message){need(/^[A-Za-z0-9_-]{1,128}$/.test(message.ID),'PRIVATE_MAIL_ID_INVALID');const r=await request(base+'/api/v1/message/'+message.ID,{signal:AbortSignal.timeout(5000)});need(r.ok,'PRIVATE_MAIL_SINK_FAILED');const detail=await r.json();const link=detail.Text?.match(/https?:\/\/[^\s]+/)?.[0];if(link)return link;}
  await wait(Math.min(1000,Math.max(0,end-now())));
 }
 throw Error('PRIVATE_VERIFICATION_MAIL_TIMEOUT');
}
async function main(){
 const args=process.argv.slice(2),option=k=>args[args.indexOf(k)+1];for(const k of ['--plan','--private-input','--ca','--fixture','--results'])need(args.includes(k),'PRIVATE_OPERATOR_INPUT_REQUIRED');
 const plan=JSON.parse(await readFile(option('--plan'),'utf8')),privateInput=JSON.parse(await readFile(option('--private-input'),'utf8')),root=resolve(option('--results'));
 await mkdir(root,{recursive:false,mode:0o700});let stage='PRIVATE_TLS_ROUTING';
 const save=async data=>writeFile(root+'/operator.json',JSON.stringify({stage,...data},null,2),{mode:0o600});await save({status:'STARTED'});
 const client=createPrivateHttpsClient(plan,await readFile(option('--ca')));
 try{
  const page=await client('GET','/login');need(page.status===200,'PRIVATE_FRONTEND_FAILED');const asset=page.bytes.toString().match(/\/_next\/static\/[^" ]+\.js/);need(asset,'PRIVATE_STATIC_ASSET_MISSING');await client('GET',asset[0]);
  let denied=false;try{await client('GET','/api/metrics');}catch(e){denied=e.message==='PRIVATE_HTTP_STATUS_404';if(!denied)throw e;}need(denied,'PRIVATE_METRICS_NOT_DENIED');
  stage='FRESH_OWNER_REGISTRATION';await save({status:'RUNNING'});const identity=await registerPrivateOwner(client,privateInput.ownerCredentials,plan.baseUrl,email=>readOwnerVerificationLink('http://127.0.0.1:18025',email));
  stage='MFA_ENROLLMENT';await save({status:'RUNNING',...identity});await authenticatePrivateOwner(client,privateInput.ownerCredentials,totp);Object.assign(plan,identity);
  const me=JSON.parse((await client('GET','/api/auth/me')).bytes.toString());need(me.user.id===identity.userId&&me.session.assurance==='MFA_VERIFIED'&&me.workspaces.some(x=>x.workspace.id===identity.workspaceId&&x.role==='OWNER'),'PRIVATE_OWNER_LINEAGE_FAILED');
  await writeFile(root+'/bound-plan.json',JSON.stringify(plan,null,2),{mode:0o600});stage='UPLOAD_TO_DOWNLOAD';await save({status:'RUNNING',...identity});
  const result=await runPrivateVideo(plan,{call:client,fixture:await readFile(option('--fixture')),save:async(value,file)=>{if(file)await writeFile(root+'/'+file.name,file.bytes,{flag:'wx',mode:0o600,flush:true});await writeFile(root+'/result.pending.json',JSON.stringify(value,null,2),{mode:0o600,flush:true});await rename(root+'/result.pending.json',root+'/result.json');}});
  await save({status:result.status,...identity,outputs:result.outputs});console.log('PRIVATE_CLOUD_UPLOAD_TO_DOWNLOAD_PASS');
 }catch(e){await save({status:'FAILED',code:/^[A-Z0-9_]{1,96}$/.test(e.message)?e.message:'PRIVATE_OPERATOR_FAILED'});throw e;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('PRIVATE_OPERATOR_FAILED; inspect protected structured evidence');process.exitCode=1;});
