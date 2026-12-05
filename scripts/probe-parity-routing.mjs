/* global process */
import {readFile,writeFile} from 'node:fs/promises';
import {createPrivateHttpsClient,registerPrivateOwner,authenticatePrivateOwner,runPrivateVideo} from './private-gce-upload-e2e.mjs';
import {readOwnerVerificationLink} from './private-gce-operator.mjs';
import {totp} from '../tests/e2e/totp.mjs';
const input=JSON.parse(await readFile(process.argv[2],'utf8'));
const plan={baseUrl:'https://clipforge-staging.internal:18443',connectAddress:'127.0.0.1',session:'0000000000000001',workerConcurrency:1,deadlineMs:60000,fixtureSha256:'0'.repeat(64),releaseManifestSha256:'0'.repeat(64)};
const transportOnly=process.argv.includes('--transport-only');
if(process.argv[4]&&!transportOnly)Object.assign(plan,JSON.parse(await readFile(process.argv[5],'utf8')),{deadlineMs:1800000});
const call=createPrivateHttpsClient(plan,input.tls['ca.crt']);
const need=(v,c)=>{if(!v)throw Error(c);};
try{
 const login=await call('GET','/login');need(login.status===200,'PARITY_LOGIN_FAILED');
 const asset=login.bytes.toString().match(/\/_next\/static\/[^" ]+\.js/)?.[0];need(asset,'PARITY_STATIC_MISSING');await call('GET',asset);
 await call('GET','/api/health/ready');
 let privateStorage=false;try{await call('GET','/'+input.environment.S3_BUCKET+'/');}catch(e){privateStorage=e.message==='PRIVATE_HTTP_STATUS_403';}need(privateStorage,'PARITY_STORAGE_ROUTE_OR_PRIVACY_FAILED');
 let denied=false;try{await call('GET','/api/metrics');}catch(e){denied=e.message==='PRIVATE_HTTP_STATUS_404';}need(denied,'PARITY_METRICS_EXPOSED');
 const transport={transportStatus:'PASS',tls:'VERIFIED',caddy:true,nextLoginAndStatic:true,apiStorageRedisReady:true,privateStorageRoute:true,privateMetricsDenied:true};
 if(transportOnly){await writeFile(process.argv[3],JSON.stringify({...transport,status:'PARTIAL_NATIVE_WORKER_UNAVAILABLE',registrationEmailAndMfa:'NOT_RUN',videoE2e:'NOT_RUN'}),{mode:0o600});process.exit(0);}
 const identity=await registerPrivateOwner(call,input.ownerCredentials,plan.baseUrl,email=>readOwnerVerificationLink('http://127.0.0.1:18025',email));
 await authenticatePrivateOwner(call,input.ownerCredentials,totp);
 const me=JSON.parse((await call('GET','/api/auth/me')).bytes.toString());need(me.session.assurance==='MFA_VERIFIED','PARITY_MFA_FAILED');
 let videoE2e='NOT_RUN';
 if(process.argv[4]&&!transportOnly){
  Object.assign(plan,identity);
  const result=await runPrivateVideo(plan,{call,fixture:await readFile(process.argv[4]),save:async(value,file)=>{
   await writeFile(process.argv[3]+'.video.json',JSON.stringify(value),{mode:0o600});
   if(file)await writeFile(process.argv[3]+'.mp4',file.bytes,{flag:'wx',mode:0o600});
  }});
  need(result.status==='UPLOAD_TO_DOWNLOAD_PASS','PARITY_VIDEO_FAILED');videoE2e='PASS';
 }
 await writeFile(process.argv[3],JSON.stringify({...transport,status:'PASS',registrationEmailAndMfa:true,videoE2e}),{mode:0o600});
}catch(e){await writeFile(process.argv[3],JSON.stringify({status:'FAIL',code:/^[A-Z0-9_]{1,100}$/.test(e.message)?e.message:'PARITY_ROUTING_FAILED'}),{mode:0o600});process.exitCode=1;}
