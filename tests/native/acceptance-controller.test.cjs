'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { acceptancePassed, failureClass, nativeBudget, bootstrapBudget, storageDownloadScript, transferTiming, transferOperationTimeout, validateTransferPlan, transferParts, assemblyScript, prepareUploadScript, claimAuthorizedStart, storageDownloadRecoverable } = require(process.env.NATIVE_CONTROLLER_PATH);
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

test('only diagnosed positive ingestion assertion opens a cleaned same-boot correction window', () => {
  const lines = [{ kind: 'nativeAcceptanceFailure', data: { phase: 'INTEGRATED_CLIENT' } },
    { kind: 'nativeClientFailure', data: { stage: 'VALID_WORKER_JOB', code: 'ERR_ASSERTION', checkpoint: { available: true } } },
    { kind: 'nativeTargetGate', data: { passed: true } }, { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } }];
  assert.equal(failureClass(lines), 'RECOVERABLE_TEST_ERROR');
  assert.equal(failureClass(lines.slice(0, -1)), 'TARGET_VALIDATION_FAILED');
  assert.equal(failureClass([...lines, { kind: 'nativeCommandFailure', data: { signal: 9 } }]), 'HOST_CONTROL_SAFETY_FAILURE');
  assert.equal(failureClass([...lines, { kind: 'nativeRecoveryDiagnostic', data: { events: [{ kind: 'INVOCATION_FAILED', detail: 'WATCHDOG_NOT_READY' }] } }]), 'SECURITY_FAILURE');
  lines[1].data.stage = 'POST_RESULT_FENCE_REVOCATION';
  assert.equal(failureClass(lines), 'SECURITY_FAILURE');
});

test('nested production bridge termination signals remain a hard stop', () => {
  const lines = [{ kind: 'nativeAcceptanceFailure', data: { phase: 'INTEGRATED_CLIENT' } },
    { kind: 'nativeServiceDiagnostic', data: { cause: JSON.stringify({ kind: 'nativeRuntimeFailure', data: { signal: 'SIGABRT', originalCause: 'CHILD_SIGNAL' } }) } }];
  assert.equal(failureClass(lines), 'HOST_CONTROL_SAFETY_FAILURE');
});

test('only confirmed executor OOM is classified as a memory limit, never exit 137 alone', () => {
  const lines = killed => [{kind:'nativeAcceptanceFailure',data:{phase:'INTEGRATED_CLIENT'}},
    {kind:'nativeServiceDiagnostic',data:{cause:JSON.stringify({kind:'nativeRuntimeFailure',data:{
      sanitizedStderr:JSON.stringify({kind:'executorFailure',data:{containerExitCode:137,oomKilled:killed}})}})}}];
  assert.equal(failureClass(lines(true)), 'EXECUTOR_MEMORY_LIMIT');
  assert.notEqual(failureClass(lines(false)), 'EXECUTOR_MEMORY_LIMIT');
  assert.equal(failureClass([...lines(true),{kind:'nativeCommandFailure',data:{signal:9}}]), 'HOST_CONTROL_SAFETY_FAILURE');
  assert.equal(failureClass([...lines(true),{kind:'nativeRecoveryDiagnostic',data:{events:[{detail:'WATCHDOG_NOT_READY'}]}}]), 'SECURITY_FAILURE');
});

test('confirmed executor thread failure never opens an unchanged-image correction window', () => {
  const lines = [{ kind: 'nativeAcceptanceFailure', data: { phase: 'INTEGRATED_CLIENT' } },
    { kind: 'nativeClientFailure', data: { stage: 'VALID_WORKER_INGESTION_PROBE', code: 'MEDIA_ISOLATION_UNAVAILABLE', checkpoint: { available: true } } },
    { kind: 'nativeTargetGate', data: { passed: true } }, { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } }];
  const bridge = { signal: null, sanitizedStderr: JSON.stringify({ kind: 'executorFailure', data: {
    containerExitCode: 245, cliExitCode: 245, oomKilled: false, stderrCategories: ['RESOURCE_UNAVAILABLE','THREAD_CREATE_FAILED'],
  } }) };
  const diagnostic = { kind: 'nativeServiceDiagnostic', data: { cause: JSON.stringify({ kind: 'nativeRuntimeFailure', data: bridge }) } };
  assert.equal(failureClass([...lines, diagnostic]), 'EXECUTOR_THREAD_RESOURCE_FAILURE');
  assert.equal(failureClass([...lines, { kind: 'nativeServiceDiagnostic', data: { cause: 'THREAD_CREATE_FAILED' } }]), 'RECOVERABLE_TEST_ERROR');
  assert.equal(failureClass([...lines, diagnostic, { kind: 'nativeCommandFailure', data: { signal: 9 } }]), 'HOST_CONTROL_SAFETY_FAILURE');
  assert.equal(failureClass([...lines, diagnostic, { kind: 'nativeCommandFailure', data: { runtimeReason: 'WATCHDOG_NOT_READY' } }]), 'SECURITY_FAILURE');
});

test('unexpected guest signal and typed runtime security failures never open a correction window', () => {
  const failure = { kind: 'nativeAcceptanceFailure', data: { phase: 'TLS_AND_BROKER', code: 'COMMAND_FAILED_PYTHON3' } };
  const cleanup = { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } };
  assert.equal(failureClass([failure, cleanup, { kind: 'nativeCommandFailure', data: { signal: 9 } }]), 'HOST_CONTROL_SAFETY_FAILURE');
  assert.equal(failureClass([failure, cleanup, { kind: 'nativeCommandFailure', data: { runtimeReason: 'CGROUP_LIMIT_NOT_ENFORCED' } }]), 'SECURITY_FAILURE');
});
test('private GCS bootstrap uses actual elapsed time and retains its prospective transfer/native/cleanup deadline', () => {
  assert.equal(bootstrapBudget(65000, true), 300);
  assert.throws(() => bootstrapBudget(65000, false), /INSUFFICIENT_NATIVE_SESSION_BUDGET/);
  // A realistic subsequent residue/upload phase at T+80s can reserve all 60s
  // of GCS time without losing the unchanged minimum native allocation.
  assert.equal(nativeBudget(80000 + 60000), 290);
  assert.equal(bootstrapBudget(165000, true), 265);
  assert.throws(() => bootstrapBudget(166000, true), /INSUFFICIENT_NATIVE_SESSION_BUDGET/);
  assert.throws(() => nativeBudget(106000 + 60000), /INSUFFICIENT_NATIVE_SESSION_BUDGET/);
});
const fixture = () => [
  {kind:'nativeResourceSamples',data:{stopped:true,errors:[],executors:{example:{'memory.max':268435456,'pids.max':16,'memory.peak':1000000}}}},
  {kind:'nativeTargetGate',data:{passed:true,limits:{memoryBytes:268435456,pids:16}}},
  {kind:'nativeThreadSecurity',data:{passed:true,pthreadCreation:true,networkDenied:true,outsideFilesystemDenied:true,
    sealedInputWriteDenied:true,pidExhaustionVerified:true,namespaceAndProcessClonesDenied:11,clone3Errno:1,pidsMax:16,finalPids:1}},
  ...['audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit','url-import-probe']
    .map(operation => ({kind:'nativeMediaOperation',data:{operation,workerChain:true,jobSucceeded:true}})),
  ...['nativeAcceptancePassed', 'nativeClientChecksPassed', 'containmentChecksPassed', 'nativeRecoveryVerificationPassed'].map(kind => ({ kind, data: true })),
  { kind: 'nativeBoundaryDenied', data: { allDenied: true } },
  ...['bytes', 'inodes'].map(test => ({ kind: 'nativeQuotaBoundary', data: { test } })),
  ...['timeout', 'cancellation', 'owner-interruption','cgroup-fallback'].map(test => ({ kind: 'nativeProcessRecovery', data: { test, pidReaped: true,containerRemoved:true,scratchRemoved:true } })),
  ...['bytes','inodes','open-descriptor-retry-idempotency'].map(test => ({kind:'nativeQuotaReclaimed',data:{test,verifiedAfterCleanup:true,kernelCounters:{'-b':{used:0,hard:0},'-i':{used:0,hard:0}}}})),
  {kind:'nativeFilesystemCleanup',data:{unmounted:true,loopDetached:true,errors:[]}},
  { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } },
];

test('native acceptance requires actual target thread and negative evidence', () => {
  assert.equal(acceptancePassed(fixture().filter(x => x.kind !== 'nativeThreadSecurity')), false);
  const lines = fixture(); lines.find(x => x.kind === 'nativeThreadSecurity').data.networkDenied = false;
  assert.equal(acceptancePassed(lines), false);
  const oversized = fixture(); oversized.find(x => x.kind === 'nativeTargetGate').data.limits.memoryBytes = 536870912;
  assert.equal(acceptancePassed(oversized), false);
  const telemetry = fixture(); telemetry.find(x => x.kind === 'nativeResourceSamples').data.executors.example['memory.max'] = 536870912;
  assert.equal(acceptancePassed(telemetry), false);
});

test('exact GCS guest command verifies its helper with real POSIX printf/sha256sum before execution', () => {
  const destination='/tmp/clipforge-native-1111111111111111';
  const helper='import json,sys;print(json.dumps({"argv":sys.argv[1:]}))\n';
  const hash=createHash('sha256').update(helper).digest('hex');
  const setup=`import pathlib; p=pathlib.Path('${destination}');p.mkdir();(p/'acceptance_storage.py').write_bytes(bytes.fromhex('${Buffer.from(helper).toString('hex')}'))`;
  const run=command=>{
    if(process.platform==='linux'){
      const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
      const root=fs.mkdtempSync(path.join(os.tmpdir(),'cf-transport-unit-'));
      try{return execFileSync('/bin/sh',['-c',`python3 -c "${setup}"; ${command}`.replaceAll(destination,root+'/guest')],{encoding:'utf8',timeout:15000,stdio:'pipe'}).replaceAll(root+'/guest',destination);}finally{fs.rmSync(root,{recursive:true,force:true});}
    }
    return execFileSync('docker',['run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL',
    '--security-opt','no-new-privileges:true','--tmpfs','/tmp:rw,noexec,nosuid,size=1048576',
    '--entrypoint','/bin/sh','clipforge-ssh-roundtrip:local','-c',`python3 -c "${setup}"; ${command}`],{encoding:'utf8',timeout:15000,stdio:'pipe'});};
  assert.deepEqual(JSON.parse(run(storageDownloadScript(hash,destination))).argv,['download','--destination',destination+'/acceptance.tar.gz']);
  assert.throws(()=>run(storageDownloadScript('0'.repeat(64),destination)));
});

// Execute the actual verifyNative function, with simulated cloud/SSH/filesystem
// boundaries and deterministic monotonic time. None of this is native evidence.
function lifecycleScenario(options={}) {
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const core=require(process.env.NATIVE_CORE_PATH);
  const adapter=require(path.join(path.dirname(process.env.NATIVE_CONTROLLER_PATH),'adapter.cjs'));
  const epoch=5000000,wall=Date.parse('2026-11-09T00:00:00Z');let elapsed=options.bootMs??65000,stoppingAt,closed=false,stopCalls=0;
  const events=[],stages=[],phaseTrace=[],files=new Map();const abort=new AbortController();
  const put=(name,value)=>files.set(name,typeof value==='string'?value:JSON.stringify(value));
  put('acceptance_residue.py','residue');put('acceptance_guest.py','driver');put('acceptance_storage.py','storage');put('containment.py','containment');
  put('preflight.json',{artifactTransport:'GCS_CAB',residueModuleSha256:createHash('sha256').update('residue').digest('hex')});put('transport-readiness.json',{});
  put('storage-staging.json',{generation:'123'});put('transfer-plan.json',{version:2,bundleSha256:'9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c',bundleBytes:100,chunkBytes:65536,parts:[{name:'bundle.part0',bytes:100,sha256:'0'.repeat(64)}]});
  const clock={monotonicMs:()=>epoch+elapsed,wallNow:()=>new Date(wall+elapsed).toISOString(),sleep:async ms=>{elapsed+=ms;}};
  const api={get:async()=>({id:adapter.TARGET.id,status:stoppingAt===undefined?'RUNNING':elapsed-stoppingAt>=15000?'TERMINATED':'STOPPING',
    lastStartTimestamp:new Date(wall+1000).toISOString(),scheduling:{maxRunDuration:{seconds:'720'},instanceTerminationAction:'STOP',automaticRestart:false},
    resourceStatus:{scheduling:{terminationTimestamp:new Date(wall+721000).toISOString()}}}),stop:async()=>{stopCalls++;stoppingAt??=elapsed;}};
  class SimulatedTransport {
    async run(stage,_kind,payload,settings){
      stages.push({stage,at:elapsed,deadline:settings.deadline-epoch,timeout:settings.timeout});
      assert.equal(settings.signal.aborted,false,'cleanup must have its own bounded signal after caller interruption');
      const operationDeadline=Math.min(settings.deadline,epoch+elapsed+settings.timeout);
      const advance=ms=>{const available=operationDeadline-epoch-elapsed;elapsed+=Math.max(0,Math.min(ms,available));if(ms>available)throw Error('SIMULATED_COMMAND_TIMEOUT');};
      advance(options.delays?.[stage]??(stage==='storage-download'?6000:1000));
      if(stage==='initial-containment')return{stdout:JSON.stringify({kind:'containmentChecksPassed',data:true})};
      if(stage==='prior-residue-cleanup')return{stdout:JSON.stringify({kind:'priorResidueCleanup',data:{passed:true,pathsAbsent:true}})};
      if(stage==='prepare-upload')return{stdout:'{}'};
      if(stage==='storage-download'){
        if(options.interruptedDownload&&!stages.some(x=>x.stage==='storage-retried')){stages.push({stage:'storage-retried'});throw Object.assign(Error('INJECTED_INTERRUPTION'),{stdout:JSON.stringify({passed:false,cause:'STORAGE_DOWNLOAD_DEADLINE'})});}
        return{stdout:JSON.stringify({sha256:options.badHash?'0'.repeat(64):'9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c',bytes:100,generation:'123'})};
      }
      if(stage==='native-runtime'){
        const budget=Number(payload.match(/--budget-seconds '(\d+)'/)[1]);assert.ok(budget>=265&&budget<=300);
        if(options.interruptedCommand){abort.abort();throw Error('INJECTED_COMMAND_INTERRUPTION');}
        const nativeDeadline=elapsed+budget*1000;
        for(const [phase,ms] of Object.entries(options.nativePhases??{imageLoading:10000,xfsLifecycle:30000,watchdogRecovery:20000,brokerProbe:25000,mediaOperations:40000,guestCleanup:15000})){
          if(elapsed+ms>nativeDeadline){elapsed=nativeDeadline;throw Error('SIMULATED_NATIVE_DEADLINE');}
          advance(ms);phaseTrace.push({phase,elapsed});
        }
        for(const line of fixture())settings.channel.record(line);
        return{stdout:fixture().map(x=>JSON.stringify(x)).join('\n')};
      }
      if(stage==='upload-cleanup'&&options.failedCleanup)throw Error('INJECTED_CLEANUP_FAILURE');
      return{stdout:'{}'};
    }
    async close(){closed=true;}
  }
  const simulationModule={exports:{}};
  const stubRequire=name=>{
    if(name==='node:perf_hooks')return{performance:{now:()=>epoch+elapsed}};
    if(name==='node:os')return{homedir:()=>'/simulation'};
    if(name==='node:fs')return{readFileSync:(p,encoding)=>{const s=files.get(path.basename(p));if(s===undefined)throw Error('SIMULATED_FILE_MISSING');return encoding?s:Buffer.from(s);},
      appendFileSync:(_p,line)=>events.push(JSON.parse(line)),writeFileSync:(p,data)=>put(path.basename(p),data),existsSync:()=>false};
    if(name==='./acceptance-transport.cjs')return{SessionTransport:SimulatedTransport};
    if(name==='./acceptance-readiness.cjs')return{};
    if(name==='./adapter.cjs')return{...adapter,executeWithInput:async(_p,_a,o)=>{
      const delay=options.credentialMs??2000;elapsed+=Math.min(delay,o.timeout);if(delay>o.timeout)throw Error('SIMULATED_CREDENTIAL_TIMEOUT');
      return{stdout:JSON.stringify({token:'simulated-token-not-a-credential',expiresAt:new Date(Date.now()+3600000).toISOString()})};}};
    return require(name);
  };
  vm.runInNewContext(fs.readFileSync(process.env.NATIVE_CONTROLLER_PATH,'utf8'),{require:stubRequire,module:simulationModule,exports:simulationModule.exports,process:{env:{NATIVE_ACCEPTANCE_SESSION:'1111111111111111'}},__filename:process.env.NATIVE_CONTROLLER_PATH,Date,Buffer,AbortSignal,AbortController,setTimeout,clearTimeout,console});
  const start={requestedAt:new Date(wall).toISOString(),requestedMonotonicMs:epoch,observedRunningAt:new Date(wall+2000).toISOString()};
  return{run:async()=>{
    const result=await core.verifyStartedInstance({api,clock,start,expectedId:adapter.TARGET.id,profile:'native-acceptance',nativeSeconds:720,guestTimeoutMs:480000,
      watchdog:{assertHealthy:()=>{if(options.watchdogFailure)throw Error('INJECTED_WATCHDOG_FAILURE');},requestStop:()=>{}},verifyGuest:signal=>simulationModule.exports.verifyNative(AbortSignal.any([signal,abort.signal]),api,start)});
    const terminated=await core.superviseShutdown({api,clock,start,expectedId:adapter.TARGET.id,profile:'native-acceptance',stopRequested:()=>true,record:()=>{}});
    return{result,terminated,events,stages,phaseTrace,closed,stopCalls,elapsed};
  }};
}

for(const [name,options,passed] of [
  ['representative boot, transfer, image/XFS/watchdog/broker/media and cleanup',{},true],
  ['delayed native phases retain shutdown reserve',{nativePhases:{imageLoading:25000,xfsLifecycle:50000,watchdogRecovery:40000,brokerProbe:35000,mediaOperations:65000,guestCleanup:20000}},true],
  ['interrupted download resumes within one absolute phase',{interruptedDownload:true},true],
  ['late boot refuses admission without spending cleanup reserve',{bootMs:170000},false],
  ['stalled upload stops before native execution',{delays:{'upload-driver':90000}},false],
  ['stalled GCS operation cannot renew phase deadline',{delays:{'storage-download':90000}},false],
  ['credential stall is bounded',{credentialMs:90000},false],
  ['checksum mismatch never executes native work',{badHash:true},false],
  ['interrupted native command still attempts owned cleanup',{interruptedCommand:true},false],
  ['native work exhausts its allocation without consuming STOP reserve',{nativePhases:{imageLoading:10000,xfsLifecycle:300000}},false],
  ['failed cleanup cannot produce PASS',{failedCleanup:true},false],
  ['watchdog failure dispatches external STOP',{watchdogFailure:true},false],
])test('SIMULATED full native lifecycle: '+name,async()=>{
  const r=await lifecycleScenario(options).run();assert.equal(r.result.verificationPassed,passed);assert.equal(r.terminated.state,'TERMINATED');
  assert.ok(r.stopCalls>=1);assert.ok(r.elapsed<480000);assert.equal(r.terminated.runtimeAccepted,true);
  if(!options.watchdogFailure)assert.equal(r.closed,true);
  if(passed){assert.equal(r.phaseTrace.length,6);assert.ok(r.events.some(x=>x.kind==='upload-cleanup-passed'));}
  if(options.interruptedCommand)assert.ok(r.stages.some(x=>x.stage==='upload-cleanup'));
  if(options.badHash)assert.ok(!r.stages.some(x=>x.stage==='native-runtime'));
  if(options.interruptedDownload){const transfers=r.stages.filter(x=>x.stage==='storage-download');assert.equal(transfers.length,2);assert.equal(transfers[0].deadline,transfers[1].deadline);}
});

test('complete acceptance requires every executed worker/media operation, never just the legacy probe marker', () => {
  for (const operation of ['audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit','url-import-probe']) {
    assert.equal(acceptancePassed(fixture().filter(line => !(line.kind === 'nativeMediaOperation' && line.data.operation === operation))), false);
    assert.equal(acceptancePassed(fixture().map(line => line.kind === 'nativeMediaOperation' && line.data.operation === operation ?
      {...line,data:{...line.data,workerChain:false}} : line)), false);
  }
});

test('cleanup return or container absence cannot replace independent zero counters, process and filesystem proofs', () => {
  for(const kind of ['nativeQuotaReclaimed','nativeFilesystemCleanup'])assert.equal(acceptancePassed(fixture().filter(line=>line.kind!==kind)),false);
  const changed=fixture().map(line=>line.kind==='nativeQuotaReclaimed'?{...line,data:{...line.data,kernelCounters:{'-b':{used:1,hard:0},'-i':{used:0,hard:0}}}}:line);
  assert.equal(acceptancePassed(changed),false);
  assert.equal(acceptancePassed(fixture().filter(line=>!(line.kind==='nativeProcessRecovery'&&line.data.test==='cgroup-fallback'))),false);
});

test('structured watchdog failure remains an immediate security stop, never a recoverable replay', () => {
  for (const code of ['HOST_CONTROL_FAILED', 'QUOTA_NOT_RECLAIMED', 'DOCKER_UNAVAILABLE']) {
    const cause = JSON.stringify({ kind: 'watchdogFailure', boundary: 'WATCHDOG_RECONCILIATION_FAILED', code });
    assert.equal(failureClass([{ kind: 'nativeAcceptanceFailure', data: { phase: 'TLS_AND_BROKER' } },
      { kind: 'nativeServiceDiagnostic', data: { service: 'watchdog.log', cause } },
      { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } }]), 'SECURITY_FAILURE');
  }
});

test('small resumable transfers fit while full SCP fallback cannot consume comprehensive native reserves', () => {
  const timing = transferTiming(0, 96000, 3*1024*1024);
  assert.equal(timing.deadline, 165000);
  assert(timing.estimatedMs <= 20000);
  assert.equal(transferOperationTimeout(timing.deadline, 96000), 54000);
  assert(nativeBudget(timing.deadline) >= 265);
  assert.throws(() => transferTiming(0, 0, 331237165), /INSUFFICIENT_TRANSFER_SESSION_BUDGET/);
  assert.throws(() => transferTiming(0, 120000, 331237165), /INSUFFICIENT_TRANSFER_SESSION_BUDGET/);
  assert.throws(() => transferOperationTimeout(276000, 252000), /TRANSFER_BUDGET_EXHAUSTED/);
  assert.equal(transferOperationTimeout(276000, 96000, 8*1024*1024, 2*1024*1024), 37000);
  assert.equal(transferOperationTimeout(276000, 96000, 8*1024*1024, 1024), 45000);
});

test('small-chunk plan preserves bounded sizes and forty chunks never exceed four active channels', async () => {
  const parts = Array.from({ length: 40 }, (_, i) => ({ name: 'bundle.part'+i, bytes: 8*1024*1024, sha256: 'a'.repeat(64) }));
  const plan = { version: 2, chunkBytes: 8*1024*1024, bundleSha256: '9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c', bundleBytes: 40*8*1024*1024, parts };
  assert.equal(validateTransferPlan(plan), plan);
  assert.throws(() => validateTransferPlan({ ...plan, chunkBytes: 16*1024*1024 }));
  let active = 0, peak = 0, done = 0;
  await transferParts(parts, async () => { active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 1)); active--; done++; },
    () => assert.equal(done, 40), () => assert.fail('unexpected cancellation'));
  assert.equal(peak, 4);
});

test('only typed immutable bootstrap-data failures permit range resume; authorization and integrity never replay', () => {
  for (const cause of ['STORAGE_DOWNLOAD_DEADLINE', 'STORAGE_DOWNLOAD_RETRIES_EXHAUSTED']) {
    assert(storageDownloadRecoverable({ stdout: JSON.stringify({ passed: false, cause }) }));
  }
  for (const cause of ['STORAGE_HTTP_403', 'ARTIFACT_INTEGRITY_FAILURE', 'CAB_CREDENTIAL_EXPIRED']) {
    assert(!storageDownloadRecoverable({ stdout: JSON.stringify({ passed: false, cause }) }));
  }
  assert(!storageDownloadRecoverable({ stdout: 'native guest output' }));
  assert(!storageDownloadRecoverable({ stdout: JSON.stringify({ token: 'synthetic' }) }));
});

test('reviewed recovery authorization permits exactly one start including storage reservation', () => {
  const fs = require('node:fs'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cf-budget-'));
  try {
    fs.writeFileSync(path.join(root,'authorization.json'), JSON.stringify({ maxStarts: 1, ceilingUsd: .50, perStartPlanningUsd: .30 }));
    assert.equal(claimAuthorizedStart(root, 'fixture', {}), 1);
    assert.throws(() => claimAuthorizedStart(root, 'concurrent', {}), /AUTHORIZED_STARTS_EXHAUSTED/);
    fs.unlinkSync(path.join(root,'active-start.json'));
    assert.throws(() => claimAuthorizedStart(root, 'second', {}), /AUTHORIZED_STARTS_EXHAUSTED/);
    fs.writeFileSync(path.join(root,'authorization.json'), JSON.stringify({ maxStarts: 3, ceilingUsd: 1.5, perStartPlanningUsd: .30 }));
    assert.throws(() => claimAuthorizedStart(root, 'expanded', {}), /AUTHORIZED_BUDGET_INVALID/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('transfer and correction work cannot consume the reserved native execution and channel budget', () => {
  assert.equal(nativeBudget(0), 300);
  assert.equal(nativeBudget(130000), 300);
  assert.equal(nativeBudget(165000), 265);
  assert.throws(() => nativeBudget(165001), /INSUFFICIENT_NATIVE_SESSION_BUDGET/);
  assert.throws(() => nativeBudget(NaN), /INVALID_SESSION_ELAPSED/);
});
test('only cleaned ordinary fixture/configuration failures permit same-boot correction', () => {
  const error = [{ kind: 'nativeAcceptanceFailure', data: { phase: 'DATABASE_STORAGE', code: 'COMMAND_FAILED_DOCKER' } }];
  assert.equal(failureClass(error), 'TARGET_VALIDATION_FAILED');
  error.push({ kind: 'nativeAcceptanceCleanup', data: { cleaned: true } });
  assert.equal(failureClass(error), 'RECOVERABLE_TEST_ERROR');
  error.push({ kind: 'nativeServiceDiagnostic', data: { cause: 'WATCHDOG_NOT_READY' } });
  assert.equal(failureClass(error), 'SECURITY_FAILURE');
});
test('unconfirmed host control is a hard stop even after successful disposable teardown', () => {
  for (const code of ['CONTAINER_REMOVAL_UNCONFIRMED', 'HOST_CONTROL_FAILED', 'HOST_CONTROL_TIMEOUT', 'DOCKER_UNAVAILABLE', 'QUOTA_NOT_RECLAIMED']) {
    assert.equal(failureClass([{ kind: 'nativeAcceptanceFailure', data: { phase: 'TLS_AND_BROKER', code } },
      { kind: 'nativeAcceptanceCleanup', data: { cleaned: true } }]), 'HOST_CONTROL_SAFETY_FAILURE');
  }
});
test('all native evidence categories and successful cleanup are required', () => {
  assert.equal(acceptancePassed(fixture()), true);
  for (let i = 0; i < fixture().length; i++) {
    assert.equal(acceptancePassed(fixture().filter((_, index) => index !== i)), false);
  }
});
test('simulated historical quota evidence cannot satisfy native acceptance', () => {
  assert.equal(acceptancePassed([{ kind: 'quotaChecksPassed', data: true }, { kind: 'containmentChecksPassed', data: true }]), false);
});
test('a surviving process or failed cleanup cannot satisfy acceptance', () => {
  for (const kind of ['nativeProcessRecovery', 'nativeAcceptanceCleanup']) {
    const values = fixture();
    values.find(x => x.kind === kind).data = kind === 'nativeProcessRecovery' ? { test: 'timeout', pidReaped: false } : { cleaned: false };
    assert.equal(acceptancePassed(values), false);
  }
});

test('transfer plan rejects traversal, substituted bundle identity and inconsistent lengths', () => {
  const plan = { bundleSha256: '9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c', bundleBytes: 16,
    parts: [0,1,2,3].map(i => ({ name: 'bundle.part'+i, bytes: 4, sha256: 'a'.repeat(64) })) };
  assert.equal(validateTransferPlan(plan), plan);
  assert.throws(() => validateTransferPlan({ ...plan, bundleSha256: 'b'.repeat(64) }));
  assert.throws(() => validateTransferPlan({ ...plan, bundleBytes: 17 }));
  assert.throws(() => validateTransferPlan({ ...plan, parts: [{ ...plan.parts[0], name: '../escape' }, ...plan.parts.slice(1)] }));
});

test('part transfers run concurrently and assembly waits for all four', async () => {
  let active = 0, peak = 0, finished = 0, assembled = false;
  await transferParts([0,1,2,3], async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 10)); active--; finished++;
  }, async () => { assert.equal(finished, 4); assembled = true; }, () => assert.fail('Unexpected cancellation'));
  assert.equal(peak, 4); assert(assembled);
});

test('failed transfer cancels peers, settles all operations and never assembles', async () => {
  let completed = 0, cancelled = 0;
  await assert.rejects(transferParts([0,1,2,3], async part => {
    await new Promise(resolve => setTimeout(resolve, part === 0 ? 15 : 5)); completed++;
    if (part === 1) throw Error('transport failed');
    if (cancelled) throw Error('peer cancelled');
  }, () => assert.fail('Must not assemble partial data'), () => { cancelled++; }), /transport failed/);
  assert.equal(completed, 4); assert.equal(cancelled, 1);
});

test('real Linux assembly verifies every part and the complete archive; corruption is rejected', () => {
  const bytes = Buffer.from('synthetic approved transfer bytes'.repeat(16));
  const chunks = [bytes.subarray(0,128), bytes.subarray(128,256), bytes.subarray(256,384), bytes.subarray(384)];
  const sha = data => createHash('sha256').update(data).digest('hex');
  const plan = { bundleSha256: sha(bytes), bundleBytes: bytes.length,
    parts: chunks.map((data, index) => ({ name: 'bundle.part'+index, bytes: data.length, sha256: sha(data) })) };
  const setup = "from pathlib import Path\nr=Path('/tmp/parts');r.mkdir()\n"+
    chunks.map((chunk, index) => `(r/'bundle.part${index}').write_bytes(bytes.fromhex('${chunk.toString('hex')}'))`).join('\n')+'\n';
  const args = ['run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL',
    '--user','65534:65534','--security-opt','no-new-privileges:true','--tmpfs','/tmp:rw,noexec,nosuid,size=1048576,mode=1777',
    '--entrypoint','python3','clipforge-isolated-daemon-proof:local','-B','-c'];
  const execute=(file,argv,options)=>{
    if(process.platform!=='linux')return execFileSync(file,argv,options);
    const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'cf-assembly-unit-'));
    try{return execFileSync('python3',['-B','-c',argv.at(-1).replaceAll('/tmp/',root+'/')],options);}finally{fs.rmSync(root,{recursive:true,force:true});}
  };
  const output = execute('docker', [...args, setup+assemblyScript('/tmp/parts', plan)], { encoding: 'utf8', timeout: 15000 });
  assert.equal(JSON.parse(output).bundleSha256, plan.bundleSha256);
  const repeat = execute('docker', [...args, setup+assemblyScript('/tmp/parts', plan)+assemblyScript('/tmp/parts', plan)], { encoding: 'utf8', timeout: 15000 });
  assert.equal(repeat.trim().split('\n').length, 2);
  const interrupted = execute('docker', [...args, setup+"(r/'acceptance.tar.gz.partial').write_bytes(b'interrupted')\n"+assemblyScript('/tmp/parts', plan)], { encoding: 'utf8', timeout: 15000 });
  assert.equal(JSON.parse(interrupted).bundleSha256, plan.bundleSha256);
  assert.throws(() => execute('docker', [...args, setup+"(r/'acceptance.tar.gz').write_bytes(b'corrupted-final')\n"+assemblyScript('/tmp/parts', plan)], { stdio: 'pipe', timeout: 15000 }));
  assert.throws(() => execute('docker', [...args,
    setup+"(r/'bundle.part2').write_bytes(b'changed')\n"+assemblyScript('/tmp/parts', plan)], { stdio: 'pipe', timeout: 15000 }));
  const prefix = "from pathlib import Path\nr=Path('/tmp/old');r.mkdir()\n"+
    `(r/'acceptance.tar.gz').write_bytes(bytes.fromhex('${bytes.subarray(0,300).toString('hex')}'))\n`;
  const receipt = execute('docker', [...args, prefix+prepareUploadScript('/tmp/new', plan, '/tmp/old')], { encoding: 'utf8', timeout: 15000 });
  assert.deepEqual(JSON.parse(receipt), { reusedParts: ['bundle.part0','bundle.part1'], oldUploadAbsent: true });
  assert.throws(() => execute('docker', [...args,
    "from pathlib import Path\nr=Path('/tmp/old');r.mkdir();(r/'unknown').write_text('preserve')\n"+
    prepareUploadScript('/tmp/new', plan, '/tmp/old')], { stdio: 'pipe', timeout: 15000 }));
});
