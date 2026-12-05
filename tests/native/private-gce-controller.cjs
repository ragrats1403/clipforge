'use strict';
// Explicit one-start private E2E entry; independent parent supervises the verifier.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const ROOT=__dirname;
const DEVELOPMENT=process.argv.includes('--development')||process.argv.includes('private-development');
const PROFILE=DEVELOPMENT?'private-development':'private-e2e';
let sharedTransport;
let guestAttempt=0;
const need=(value,code)=>{if(!value)throw Error(code);};
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function boundPacketIdentity(directory){const sha=digest(path.join(directory,'guest-packet.tar.gz'));const gate=JSON.parse(fs.readFileSync(path.join(directory,'preflight.json')));need(gate.sourceFiles?.['guest-packet.tar.gz']===sha,'PREFLIGHT_PACKET_INTEGRITY');return sha;}
const checkpointStages={
 privateArtifactsVerified:'artifacts',privateFreshMediaAdmission:'media-admission',privateMigrationsVerified:'migrations',privateImageImportVerified:'images',
 privateVolumesVerified:'volumes',privateContainerCreateVerified:'containers',
 privateInitializersVerified:'initializers',privateReady:'broker-worker',
 privateCleanup:'cleanup',privateFailure:'failure',
};
function writeCheckpoint(file,value,exclusive=false){
 const target=exclusive?file:file+'.'+crypto.randomUUID()+'.tmp';
 fs.writeFileSync(target,JSON.stringify(value),{flag:'wx',mode:0o600,flush:true});
 if(!exclusive)fs.renameSync(target,file);
}
function checkpointBinding(directory){
 const gate=JSON.parse(fs.readFileSync(path.join(directory,'preflight.json')));
 for(const name of ['deployment.json','private-operator-input.json','guest-packet.tar.gz']){
  need(gate.sourceFiles[name]===digest(path.join(directory,name)),'CHECKPOINT_SOURCE_CHANGED');
 }
 const binding=crypto.createHash('sha256').update(JSON.stringify(gate.sourceFiles))
  .update(digest(path.join(directory,'start-1.json'))).digest('hex');
 const deployment=JSON.parse(fs.readFileSync(path.join(directory,'deployment.json')));
 if(deployment.mediaRootPolicy==='fresh-per-attempt-v1'){
  const diskAuthority=path.join(directory,'temporary-data-disk.json');
  need(fs.existsSync(diskAuthority)&&!fs.lstatSync(diskAuthority).isSymbolicLink(),'DATA_DISK_AUTHORITY_REQUIRED');
  return crypto.createHash('sha256').update(binding).update(digest(diskAuthority)).digest('hex');
 }
 return binding;
}
function claimVideo(directory,binding){
 const file=path.join(directory,'video-intent.json');
 need(!fs.existsSync(file),'VIDEO_OUTCOME_UNCERTAIN_NO_REPLAY');
 writeCheckpoint(file,{binding,at:new Date().toISOString()},true);
}
function checkpointStatus(directory){
 const gate=JSON.parse(fs.readFileSync(path.join(directory,'preflight.json')));
 for(const [name,expected] of Object.entries(gate.sourceFiles)){
  need(!path.isAbsolute(name)&&!name.includes('..')&&digest(path.join(directory,name))===expected,'CHECKPOINT_SOURCE_CHANGED');
 }
 const binding=checkpointBinding(directory), evidence=path.join(directory,'evidence');
 const stages={};
 for(const name of [...new Set(Object.values(checkpointStages)),'video']){
  const file=path.join(evidence,'checkpoint-'+name+'.json');
  if(!fs.existsSync(file))continue;
  const row=JSON.parse(fs.readFileSync(file));
  need(row.binding===binding,'STALE_DEPLOYMENT_CHECKPOINT');
  stages[name]=row;
 }
 const intent=path.join(evidence,'video-intent.json');
 if(fs.existsSync(intent))need(JSON.parse(fs.readFileSync(intent)).binding===binding,'STALE_DEPLOYMENT_CHECKPOINT');
 const file=path.join(directory,'shutdown.json');
 const shutdown=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
 return {stages,shutdown,videoMayHaveExecuted:fs.existsSync(intent),liveStateVerified:false};
}
function monitorPythonWatchdog(input, pid, nonce, parent=()=>process.ppid, now=()=>performance.now()){
 need(Number.isSafeInteger(pid)&&pid>1&&/^[a-f0-9]{32}$/.test(nonce??''),'WATCHDOG_IDENTITY_REQUIRED');
 let last, sequence=0, buffer='', failure, notify;
 const fail=code=>{if(!failure){failure=code;notify?.(code);}};
 const health=()=>{
  if(parent()!==pid)fail('PYTHON_WATCHDOG_EXITED');
  else if(last===undefined)fail('PYTHON_WATCHDOG_HEARTBEAT_MISSING');
  else if(now()-last>12000)fail('PYTHON_WATCHDOG_HEARTBEAT_STALE');
 };
 input.setEncoding('utf8');
 input.on('data',chunk=>{
  buffer+=chunk;
  if(buffer.length>4096)return fail('PYTHON_WATCHDOG_PROTOCOL_FAILURE');
  let end;
  while((end=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
   let beat;
   try{beat=JSON.parse(line);}catch{return fail('PYTHON_WATCHDOG_PROTOCOL_FAILURE');}
   if(beat?.pid!==pid||beat?.nonce!==nonce)return fail('PYTHON_WATCHDOG_IDENTITY_CHANGED');
   if(!Number.isSafeInteger(beat.sentAt)||beat.sentAt>Date.now()+1000||Date.now()-beat.sentAt>12000)return fail('PYTHON_WATCHDOG_HEARTBEAT_STALE');
   if(beat.seq!==sequence+1)return fail('PYTHON_WATCHDOG_PROTOCOL_FAILURE');
   sequence=beat.seq;last=now();
  }
 });
 input.on('end',()=>fail('PYTHON_WATCHDOG_PIPE_CLOSED'));
 input.on('error',()=>fail('PYTHON_WATCHDOG_PIPE_FAILED'));
 const timer=setInterval(()=>{if(last!==undefined||notify)health();},250);
 timer.unref();
 return {
  async ready(){for(let i=0;i<40&&last===undefined&&!failure;i++)await new Promise(r=>setTimeout(r,50));this.assertHealthy();},
  assertHealthy(){health();need(!failure,failure);},
  subscribe(callback){notify=callback;if(failure)callback(failure);return ()=>{notify=undefined;};},
  close(){clearInterval(timer);input.pause();},
 };
}
function windowBudget(start,now,development=DEVELOPMENT){const elapsed=now-start;need(Number.isFinite(elapsed)&&elapsed>=0,'CLOCK_ORIGIN_INVALID');return development?{elapsed,setup:2700000-elapsed,client:Math.min(1500000,4200000-elapsed),cleanup:4400000-elapsed}:{elapsed,setup:600000-elapsed,client:Math.min(600000,1320000-elapsed),cleanup:1470000-elapsed};}
function claimStart(directory,start,development=DEVELOPMENT){const authority=JSON.parse(fs.readFileSync(path.join(directory,'authorization.json')));need(authority.maximumStarts===1&&(development?authority.ceilingUsd===1&&authority.nativeSeconds===5400&&authority.externalSeconds===4500&&authority.terminationSeconds===6000:authority.ceilingUsd===.5&&authority.nativeSeconds===1800&&authority.externalSeconds===1500&&authority.terminationSeconds===2100),'AUTHORIZATION_ENVELOPE_INVALID');fs.writeFileSync(path.join(directory,'start-1.json'),JSON.stringify(start),{flag:'wx',mode:0o600});return 1;}
function guestFailure(guest){return guest.then(()=>{throw Error('GUEST_EXITED_BEFORE_CLIENT_COMPLETION');});}
function isSecurityBoundary(code){return /INTEGRITY|QUOTA|WATCHDOG|UNSAFE|OWNERSHIP|RESOURCE_PROTECTION|UNEXPECTED_|FOREIGN_|UNREVIEWED_|AUTHORIZATION|GLOBAL_PROJECT|ORIGINAL_SERVICE|DISK_RESERVE|_CHANGED|_BINDING_|_BOUNDARY|_POLICY_|TLS_|CERTIFICATE|CREDENTIAL|CACHE_NOT_QUIESCENT|FRESH_MEDIA_|CONTAINER_ABSENCE_UNPROVEN|CONTROLLERS_NOT_QUIESCENT/.test(code);}
function verifiedRecoveryCleanup(cleanup){if(!cleanup)return false;need(cleanup.cleaned===true&&(cleanup.cachePreserved===true||cleanup.ownedSessionRemoved===true||cleanup.freshDaemonsRemoved===true),'CLEANUP_QUARANTINE_REQUIRED');return true;}
function developmentRootClaim(control,transfer){return `umask 077; mkdir -p ${transfer}; sudo -n python3 - <<'OWNER'
import pathlib,json
p=pathlib.Path('/var/lib/clipforge-private-e2e-${control.session}')
assert not p.is_symlink()
if p.exists():
 assert p.stat().st_uid==0 and p.stat().st_mode&63==0
 assert json.loads((p/'authority.json').read_text())['authorityGroup']=='${control.authorityGroup}'
 assert (p/'cache-retained.json').is_file() or not pathlib.Path('/run/clipforge-media-isolated-${control.session}').exists()
else:
 p.mkdir(mode=448)
 (p/'authority.json').write_text(json.dumps({'authorityGroup':'${control.authorityGroup}'}))
OWNER`;}
function runtime(){return require(path.join(ROOT,'adapter.cjs'));}
async function verifyGuest(signal,api,start,record,assertHealthy){
 const attemptNumber=++guestAttempt;
 const {executeWithInput,TARGET,accessToken,realClock}=runtime();const {SessionTransport,verifyLocalIdentity,verifyMasterConfiguration,probeIapBackend}=require('./acceptance-transport.cjs');const {waitForGuestBackend}=require('./acceptance-readiness.cjs');
 const control=JSON.parse(fs.readFileSync(path.join(ROOT,'deployment.json'))),gate=JSON.parse(fs.readFileSync(path.join(ROOT,'preflight.json')));let transport,guest,readyResolve,readyReject;const ready=new Promise((yes,no)=>{readyResolve=yes;readyReject=no;});
 const diskAuthority=control.mediaRootPolicy==='fresh-per-attempt-v1'?JSON.parse(fs.readFileSync(path.join(ROOT,'temporary-data-disk.json'))):null;
 const sourcePrivate=JSON.parse(fs.readFileSync(path.join(ROOT,'private-operator-input.json')));const evidence=path.join(ROOT,'evidence');
 try{
  if(!sharedTransport) await waitForGuestBackend({api,clock:realClock,start,target:TARGET,signal,record,assertHealthy,readinessMs:180000,probe:options=>probeIapBackend(TARGET,options),readSerial:async serialSignal=>{const u=`https://compute.googleapis.com/compute/v1/projects/${TARGET.project}/zones/${TARGET.zone}/instances/${TARGET.name}/serialPort?port=1`;const r=await fetch(u,{signal:serialSignal,headers:{Authorization:'Bearer '+await accessToken()}});if(!r.ok)return{available:false,status:r.status};return{available:true,contents:String((await r.json()).contents??'')};}});
  const config=JSON.parse(fs.readFileSync(path.join(ROOT,'identity.json')));verifyLocalIdentity(config);verifyMasterConfiguration(config,TARGET);transport=sharedTransport??new SessionTransport({config,target:TARGET,execute:executeWithInput,record,signal,started:start,profile:PROFILE});if(DEVELOPMENT)sharedTransport=transport;
  const deadline=start.requestedMonotonicMs+(DEVELOPMENT?4400000:1470000);const command=(stage,payload,timeout=30000,input='',channel)=>transport.run(stage,'ssh',payload,{deadline,timeout,input,channel,idempotent:false});
  const publicArchive=path.join(ROOT,'guest-packet.tar.gz');const transfer='/tmp/clipforge-e2e-transfer-'+control.authorityGroup;
  if(DEVELOPMENT&&attemptNumber===1&&control.validateIdleReconnect===true){
   await command('idle-initial-proof','printf CLIPFORGE_IDLE_INITIAL');const idleBegan=performance.now(),initialGeneration=transport.generation;
   while(performance.now()-idleBegan<190000){assertHealthy();await new Promise(resolve=>setTimeout(resolve,1000));}
   await command('idle-survival-proof','printf CLIPFORGE_IDLE_SURVIVED');need(transport.generation===initialGeneration,'IDLE_MASTER_GENERATION_CHANGED');
   await transport.exitMaster();await command('idle-reconnect-proof','printf CLIPFORGE_RECONNECTED');need(transport.generation>initialGeneration,'IDLE_RECONNECT_NOT_PROVEN');
   record('native-idle-reconnect-pass',{idleMs:performance.now()-idleBegan,initialGeneration,generation:transport.generation,strictHostVerification:true,iapOnly:true});
  }
  if(DEVELOPMENT&&attemptNumber===1){
   const inspected=await command('retained-residue-inspection',`sudo -n python3 - ${control.session}`,120000,fs.readFileSync(path.join(ROOT,'scripts/private-gce-residue-inspect.py'),'utf8'));
   fs.writeFileSync(path.join(ROOT,'residue-inspection.json'),inspected.stdout,{mode:0o600});record('retained-residue-inspection',{captured:true});
   const review=path.join(ROOT,'residue-reviewed.json'),until=performance.now()+1200000;
   while(!fs.existsSync(review)){assertHealthy();need(performance.now()<until&&windowBudget(start.requestedMonotonicMs,performance.now()).cleanup>900000,'RESIDUE_REVIEW_DEADLINE');
    const request=path.join(ROOT,'residue-command.py');if(fs.existsSync(request)){const claimed=path.join(ROOT,'residue-command-'+Date.now()+'.py');fs.renameSync(request,claimed);const reply=await command('retained-residue-recovery',`sudo -n python3 - ${control.session}`,600000,fs.readFileSync(claimed,'utf8'));fs.writeFileSync(path.join(ROOT,'residue-command-result.json'),JSON.stringify({sourceSha256:digest(claimed),stdout:reply.stdout}),{mode:0o600});}
    await new Promise(r=>setTimeout(r,1000));}
   const decision=JSON.parse(fs.readFileSync(review));need(decision.session===control.session&&decision.inspectionSha256===digest(path.join(ROOT,'residue-inspection.json'))&&decision.approved===true,'RESIDUE_REVIEW_REQUIRED');
  }
  const archiveSha=boundPacketIdentity(ROOT);
  await command('private-root-claim',DEVELOPMENT?developmentRootClaim(control,transfer):`umask 077; mkdir ${transfer} && test ! -e /var/lib/clipforge-private-e2e-${control.session} && sudo -n install -d -m0700 /var/lib/clipforge-private-e2e-${control.session}`);
  await transport.run('private-packet','scp',{source:publicArchive,destination:transfer+'/packet.tar.gz'},{deadline,timeout:60000,idempotent:true});
  const root='/var/lib/clipforge-private-e2e-'+control.session,remotePacket=root+'/packet';
  await command('private-packet-verify',`sudo -n python3 -c "import pathlib,hashlib,tarfile; p=pathlib.Path('${transfer}/packet.tar.gz'); assert hashlib.sha256(p.read_bytes()).hexdigest()=='${archiveSha}'; d=pathlib.Path('${remotePacket}'); d.mkdir(mode=0o700,exist_ok=True); t=tarfile.open(p); assert sum(x.size for x in t)<134217728; t.extractall(d,filter='data')"`);
  const seconds=Math.floor((deadline-performance.now())/1000);need(seconds>=900,'INSUFFICIENT_E2E_RESERVE');
  // This small generation-bound control file contains no credentials.
  await command('bound-guest-budget',`sudo -n python3 -c "import json,pathlib; p=pathlib.Path('${remotePacket}/deployment.json'); j=json.loads(p.read_text()); j['guestSeconds']=min(${DEVELOPMENT?4200:1320},${seconds}); j['development']=${DEVELOPMENT?'True':'False'}; j['setupSeconds']=max(0,${Math.floor(windowBudget(start.requestedMonotonicMs,performance.now()).setup/1000)}); j['sourceCandidateSha256']='${diskAuthority?.sourceCandidateSha256??''}'; p.write_text(json.dumps(j))"`);
  const credential=JSON.parse(fs.readFileSync(path.join(ROOT,'staging-credential.json')));need((DEVELOPMENT&&attemptNumber>1)||credential.expiresAt>Date.now()/1000+(DEVELOPMENT?300:2100),'CONTROL_CREDENTIAL_WINDOW_TOO_SHORT');
  const nonce=crypto.randomBytes(16).toString('hex');const channel={token:nonce,record:value=>{record('guest',value);if(value.kind==='privateCleanup'&&value.data?.dataDiskUnmounted===true){
   need(value.data.cleaned===true&&value.data.evidenceAcknowledged===true&&diskAuthority&&value.data.dataDiskId===diskAuthority.disk.id&&value.data.dataDiskName===diskAuthority.disk.name&&value.data.dataDiskSession===control.session&&value.data.authorityGroup===control.authorityGroup,'DATA_DISK_CLEANUP_EVIDENCE_INVALID');
   const cleanupFile=path.join(ROOT,'data-disk-cleanup.json');fs.writeFileSync(cleanupFile,JSON.stringify({cleaned:true,dataDiskUnmounted:true,evidenceAcknowledged:true,diskId:value.data.dataDiskId,diskName:value.data.dataDiskName,uuid:value.data.dataDiskUuid,session:value.data.dataDiskSession,authorityGroup:value.data.authorityGroup,sourceCandidateSha256:diskAuthority.sourceCandidateSha256}),{flag:'wx',mode:0o600});
  }if(value.kind==='privateResourceViolation')process.send?.({type:'stop'});if(value.kind==='privateReady')readyResolve(value.data);}};
  record('native-execution-intent',{packetSha256:archiveSha});
  guest=command('private-deploy-and-cleanup',`sudo -n unshare --mount --propagation private -- python3 -B ${remotePacket}/tests/native/private_gce_guest.py --execute-private-e2e --session ${control.session} --packet ${remotePacket} --evidence-token ${nonce}`,Math.min(DEVELOPMENT?4300000:1440000,deadline-performance.now()),JSON.stringify({environment:sourcePrivate.environment,tls:sourcePrivate.tls,compose:sourcePrivate.compose,stagingCredential:credential,temporaryDataDisk:diskAuthority})+'\n',channel);
  guest.catch(error=>readyReject(error));
  const setup=windowBudget(start.requestedMonotonicMs,performance.now()).setup;need(setup>0,'SETUP_DEADLINE_EXHAUSTED');let setupTimer;const inventory=await Promise.race([ready,new Promise((_yes,no)=>{setupTimer=setTimeout(()=>no(Error('SETUP_DEADLINE_EXHAUSTED')),setup);})]).finally(()=>clearTimeout(setupTimer));
  need(/^\d+\.\d+\.\d+\.\d+$/.test(inventory.proxyIp)&&/^\d+\.\d+\.\d+\.\d+$/.test(inventory.mailpitIp),'PRIVATE_FORWARD_IDENTITY_INVALID');
  const forward=[...transport.plan.options,'-O','forward','-L','127.0.0.1:18443:'+inventory.proxyIp+':443','-L','127.0.0.1:18025:'+inventory.mailpitIp+':8025',transport.plan.host];
  await executeWithInput('ssh',forward,{signal,timeout:10000,killSignal:'SIGKILL',maxBuffer:16384});
  const time=windowBudget(start.requestedMonotonicMs,performance.now());need(time.client>=(DEVELOPMENT?1500000:600000),'INSUFFICIENT_CLIENT_WINDOW');
  const plan={baseUrl:'https://clipforge-staging.internal:18443',connectAddress:'127.0.0.1',session:control.session,workerConcurrency:1,deadlineMs:DEVELOPMENT?1500000:600000,fixtureSha256:control.fixtureSha256,releaseManifestSha256:gate.applicationReleaseSha256};fs.writeFileSync(path.join(ROOT,'client-plan.json'),JSON.stringify(plan),{mode:0o600});
  let passed=false;
  claimVideo(evidence,checkpointBinding(ROOT));
  try{
   const clientAbort=new AbortController();
   try{await Promise.race([guestFailure(guest),executeWithInput(process.execPath,[path.join(ROOT,'scripts/private-gce-operator.mjs'),'--plan',path.join(ROOT,'client-plan.json'),'--private-input',path.join(ROOT,'private-operator-input.json'),'--ca',path.join(ROOT,'ca.crt'),'--fixture',path.join(ROOT,'real-ai-short.mp4'),'--results',path.join(evidence,'client')],{signal:AbortSignal.any([signal,clientAbort.signal]),timeout:DEVELOPMENT?1500000:600000,killSignal:'SIGKILL',maxBuffer:262144})]);}finally{clientAbort.abort();}
   const result=JSON.parse(fs.readFileSync(path.join(evidence,'client/result.json')));need(result.status==='UPLOAD_TO_DOWNLOAD_PASS'&&result.outputs.length>0,'PRIVATE_CLIENT_NOT_ACCEPTED');record('cloud-client-pass',{outputs:result.outputs,assetId:result.assetId,runId:result.runId});passed=true;
  }finally{await command('private-finish',`sudo -n sh -c 'umask 077; printf ${passed?'PASS':'FAIL'} > ${root}/finish'`,15000);}
  const output=await guest;const lines=output.stdout.split('\n').filter(Boolean).map(x=>JSON.parse(x));need(lines.some(x=>x.kind==='privateE2ePassed'&&x.data===true)&&lines.some(x=>x.kind==='privateCleanup'&&x.data.cleaned&&x.data.unmounted&&x.data.loopDetached),'PRIVATE_NATIVE_CLEANUP_NOT_ACCEPTED');
 }finally{
  if(transport&&!DEVELOPMENT)await transport.close();
 }
}
async function child(){
 const {verifyStartedInstance,createComputeAdapter,accessToken,TARGET,realClock}=runtime();let heartbeat=performance.now(),used=false;process.on('disconnect',()=>process.exit(2));const record=(kind,data)=>{
 const evidence=path.join(ROOT,'evidence'),at=new Date().toISOString();
 fs.appendFileSync(path.join(evidence,'stages.jsonl'),JSON.stringify({kind,data,at})+'\n',{mode:0o600,flush:true});
 const stage=kind==='guest'?checkpointStages[data.kind]:kind==='cloud-client-pass'?'video':null;
 if(stage)writeCheckpoint(path.join(evidence,'checkpoint-'+stage+'.json'),
  {binding:checkpointBinding(ROOT),at,event:kind==='guest'?data.kind:kind,data:kind==='guest'?data.data:data});
 };
 process.on('message',message=>{if(message.type==='heartbeat')heartbeat=performance.now();if(message.type!=='run'||used)return;used=true;const start={...message.start,requestedMonotonicMs:performance.now()-message.elapsedAtDispatchMs};const healthy=()=>{need(process.connected&&performance.now()-heartbeat<20000,'WATCHDOG_HEARTBEAT_STALE');};
  const api=createComputeAdapter(accessToken);void verifyStartedInstance({api,clock:realClock,start,expectedId:TARGET.id,profile:PROFILE,nativeSeconds:DEVELOPMENT?5400:1800,guestTimeoutMs:DEVELOPMENT?4400000:1440000,watchdog:{assertHealthy:healthy,requestStop:()=>process.send?.({type:'stop'})},verifyGuest:async signal=>{let attempt=0;try{while(true){attempt++;const attemptBeganAt=Date.now();try{await verifyGuest(signal,api,start,record,healthy);return;}catch(error){if(!DEVELOPMENT)throw error;const rows=fs.readFileSync(path.join(ROOT,'evidence/stages.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x)).filter(x=>Date.parse(x.at)>=attemptBeganAt);const last=rows.filter(x=>x.kind==='guest'&&x.data.kind==='privateCleanup').at(-1);need(!sharedTransport?.fatal,'AUTHENTICATION_OR_HOST_IDENTITY_BOUNDARY');need(!fs.existsSync(path.join(ROOT,'evidence/video-intent.json')),'VIDEO_OUTCOME_UNCERTAIN_NO_REPLAY');const failure=rows.filter(x=>x.kind==='guest'&&x.data.kind==='privateFailure').at(-1)?.data?.data?.code??'';need(!isSecurityBoundary(failure),'SECURITY_OR_RESOURCE_BOUNDARY');if(!verifiedRecoveryCleanup(last?.data?.data)){need(!rows.some(x=>x.kind==='native-execution-intent'),'NATIVE_OUTCOME_UNCERTAIN_NO_REPLAY');need(sharedTransport?.connected,'UNPROVEN_PRE_EXECUTION_STATE');const c=JSON.parse(fs.readFileSync(path.join(ROOT,'deployment.json')));await sharedTransport.run('pre-execution-quiescence-proof','ssh',`sudo -n python3 -c "import pathlib; assert not pathlib.Path('/run/clipforge-media-isolated-${c.session}').exists(); assert not pathlib.Path('/run/clipforge-private-e2e-${c.session}').exists(); assert not pathlib.Path('/var/lib/clipforge-private-e2e-${c.session}/scratch.xfs').exists(); assert all(p.read_text().strip() not in ('dockerd','containerd','runc','ollama','postgres') for p in pathlib.Path('/proc').glob('[0-9]*/comm') if p.exists())"`,{deadline:start.requestedMonotonicMs+4400000,timeout:10000,idempotent:false});record('pre-execution-quiescence-proven',true);} record('development-recovery-needed',{attempt,category:runtime().sshFailureEvidence(error).category});const retry=path.join(ROOT,'retry-request.json');while(!fs.existsSync(retry)){healthy();need(performance.now()-start.requestedMonotonicMs<2500000,'DEVELOPMENT_RECOVERY_DEADLINE');await new Promise(r=>setTimeout(r,1000));}fs.unlinkSync(retry);record('development-retry',{attempt:attempt+1});}}}finally{if(sharedTransport)await sharedTransport.close();}}}).then(result=>process.send?.({type:'result',result}),error=>{record('private-verifier-failure',{category:/^[A-Z0-9_]{1,96}$/.test(error?.message??'')?error.message:'PRIVATE_VERIFIER_FAILED',...runtime().sshFailureEvidence(error)});process.send?.({type:'stop'});});
 });process.send?.({type:'ready'});
}
async function main(){
 const {runSession,createComputeAdapter,accessToken,realClock,spawnVerifier}=runtime();const gate=JSON.parse(fs.readFileSync(path.join(ROOT,'preflight.json')));need(gate.passed===true&&Date.now()-Date.parse(gate.checkedAt)<300000&&gate.controllerSha256===digest(__filename),'FRESH_BOUND_PREFLIGHT_REQUIRED');
 for(const [name,sha]of Object.entries(gate.sourceFiles))need(!path.isAbsolute(name)&&!name.includes('..')&&digest(path.join(ROOT,name))===sha,'PREFLIGHT_SOURCE_CHANGED');
 const transportModule=require('./acceptance-transport.cjs'),identity=JSON.parse(fs.readFileSync(path.join(ROOT,'identity.json')));transportModule.validateReadiness(identity,runtime().TARGET,Date.now(),Date.now()+transportModule.transportEnvelope(PROFILE).expiry);transportModule.verifyLocalIdentity(identity);transportModule.verifyMasterConfiguration(identity,runtime().TARGET);
 fs.mkdirSync(path.join(ROOT,'evidence'),{recursive:false,mode:0o700});const record=event=>{fs.appendFileSync(path.join(ROOT,'evidence/controller.jsonl'),JSON.stringify(event)+'\n',{mode:0o600,flush:true});console.log(JSON.stringify(event));};
 const watchdog=DEVELOPMENT?monitorPythonWatchdog(process.stdin,Number(process.env.CLIPFORGE_WATCHDOG_PID),process.env.CLIPFORGE_WATCHDOG_NONCE):undefined;
 try{
  await watchdog?.ready();
 const result=await runSession({watchdog,api:createComputeAdapter(accessToken),clock:realClock,profile:PROFILE,record,claimStart:start=>claimStart(ROOT,start),launchVerifier:stop=>spawnVerifier(stop,path.join(ROOT,'evidence'),path.join(ROOT,'tests/native/private_gce_guest.py'),__filename,PROFILE)});fs.writeFileSync(path.join(ROOT,'evidence/final.json'),JSON.stringify(result,null,2),{mode:0o600});
 }finally{watchdog?.close();}
}
module.exports={monitorPythonWatchdog,checkpointStatus,checkpointBinding,claimVideo,writeCheckpoint,windowBudget,claimStart,guestFailure,developmentRootClaim,isSecurityBoundary,verifiedRecoveryCleanup,boundPacketIdentity};
if(require.main===module&&process.argv[2]==='--checkpoint-status'){try{console.log(JSON.stringify(checkpointStatus(ROOT),null,2));}catch{console.error('CHECKPOINT_STATUS_UNAVAILABLE');process.exitCode=1;}}
else if(require.main===module){const action=process.argv[2]==='--verifier'?child:process.argv[2]==='--execute-private-e2e'?main:()=>{throw Error('EXPLICIT_PRIVATE_EXECUTION_REQUIRED');};void Promise.resolve().then(action).catch(error=>{const category=/^[A-Z0-9_]{1,100}$/.test(error?.message??'')?error.message:'PRIVATE_E2E_CONTROLLER_FAILED';fs.writeFileSync(path.join(ROOT,'controller-error.json'),JSON.stringify({category,beforeStartClaim:!fs.existsSync(path.join(ROOT,'start-1.json'))}),{mode:0o600});console.error(category+'; inspect bounded evidence');process.exitCode=1;});}
