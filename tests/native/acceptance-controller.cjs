// Imports the separately compiled, verified controller adapter. Never bundle this
// entry with adapter.ts: its require.main guard must remain a module boundary.
'use strict';
const { SessionTransport, verifyLocalIdentity, verifyMasterConfiguration, probeIapBackend } = require('./acceptance-transport.cjs');
const { waitForGuestBackend } = require('./acceptance-readiness.cjs');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { TARGET, accessToken, createComputeAdapter, realClock, runSession,
  spawnVerifier, verifyStartedInstance, executeWithInput,
  parseGuestOutput } = require('./adapter.cjs');
const SESSION = process.env.NATIVE_ACCEPTANCE_SESSION ?? 'e839a1d7c6420fb5';
if (!/^[a-f0-9]{16}$/.test(SESSION)) throw Error('INVALID_ACCEPTANCE_SESSION');
const BUNDLE = '9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c';
const directory = path.join(require('node:os').homedir(), 'clipforge-native-acceptance-'+SESSION);
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const record = (kind, data) => fs.appendFileSync(path.join(directory, 'native-stages.jsonl'),
  JSON.stringify({ kind, data, at: new Date().toISOString() })+'\n', { mode: 0o600, flush: true });

function acceptancePassed(lines) {
  if (!lines.some(x => x.kind === 'nativeResourceSamples' && x.data?.stopped === true &&
      x.data.errors?.length === 0 && Object.values(x.data.executors ?? {}).length > 0 &&
      Object.values(x.data.executors).every(value => value['memory.max'] === 268435456 &&
        value['pids.max'] === 16 && value['memory.peak'] > 0))) return false;
  if (!lines.some(x => x.kind === 'nativeTargetGate' && x.data?.passed === true &&
      x.data.limits?.memoryBytes === 268435456 && x.data.limits?.pids === 16)) return false;
  if (!lines.some(x => x.kind === 'nativeThreadSecurity' && x.data?.passed === true &&
      ['pthreadCreation','networkDenied','outsideFilesystemDenied','sealedInputWriteDenied','pidExhaustionVerified'].every(key => x.data[key] === true) &&
      x.data.namespaceAndProcessClonesDenied === 11 && x.data.clone3Errno === 1 && x.data.pidsMax === 16 && x.data.finalPids === 1)) return false;
  const has = kind => lines.some(x => x.kind === kind && x.data === true);
  return has('nativeAcceptancePassed') && has('nativeClientChecksPassed') && has('containmentChecksPassed') && has('nativeRecoveryVerificationPassed') &&
    ['audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit','url-import-probe'].every(operation =>
      lines.some(x => x.kind === 'nativeMediaOperation' && x.data?.operation === operation && x.data.workerChain === true && x.data.jobSucceeded === true)) &&
    lines.some(x => x.kind === 'nativeBoundaryDenied' && x.data?.allDenied === true) &&
    ['bytes', 'inodes'].every(test => lines.some(x => x.kind === 'nativeQuotaBoundary' && x.data?.test === test)) &&
    ['bytes','inodes','open-descriptor-retry-idempotency'].every(test => lines.some(x => x.kind === 'nativeQuotaReclaimed' &&
      x.data?.test === test && x.data.verifiedAfterCleanup === true && ['-b','-i'].every(flag => x.data.kernelCounters?.[flag]?.used === 0 && x.data.kernelCounters[flag].hard === 0))) &&
    lines.some(x => x.kind === 'nativeFilesystemCleanup' && x.data?.unmounted === true && x.data.loopDetached === true && x.data.errors?.length === 0) &&
      ['timeout', 'cancellation', 'owner-interruption','cgroup-fallback'].every(test => lines.some(x => x.kind === 'nativeProcessRecovery' && x.data?.test === test && x.data.pidReaped && x.data.containerRemoved && x.data.scratchRemoved)) &&
    lines.some(x => x.kind === 'nativeAcceptanceCleanup' && x.data.cleaned);
}

function failureClass(lines) {
  const failure = lines.find(x => x.kind === 'nativeAcceptanceFailure')?.data;
  const client = lines.find(x => x.kind === 'nativeClientFailure')?.data;
  const commandFailures = lines.filter(x => x.kind === 'nativeCommandFailure');
  if (failure && commandFailures.some(x => x.data?.signal != null)) return 'HOST_CONTROL_SAFETY_FAILURE';
  const bridgeFailures = lines.filter(x => x.kind === 'nativeServiceDiagnostic').flatMap(x =>
    String(x.data?.cause ?? '').split('\n').flatMap(line => { try { const event = JSON.parse(line); return event.kind === 'nativeRuntimeFailure' ? [event.data] : []; } catch { return []; } }));
  if (failure && bridgeFailures.some(x => x?.signal != null)) return 'HOST_CONTROL_SAFETY_FAILURE';
  const text = JSON.stringify(lines.filter(x => ['nativeAcceptanceFailure', 'nativeServiceDiagnostic', 'nativeCommandFailure', 'nativeClientFailure', 'nativeRecoveryDiagnostic'].includes(x.kind)));
  if (failure && /CONTAINER_REMOVAL_UNCONFIRMED|HOST_CONTROL_FAILED|HOST_CONTROL_TIMEOUT|DOCKER_UNAVAILABLE|QUOTA_NOT_RECLAIMED/.test(failure.code ?? '')) return 'HOST_CONTROL_SAFETY_FAILURE';
  if (/BYPASS|LEGACY_|ORIGINAL_|UNSAFE_|NOT_ENFORCING|OWNERSHIP_|WATCHDOG_|SUPERVISOR_FAILED|QUOTA_ACCOUNTING|PROJECT_MUTATED|NO_NATIVE_QUOTA_REJECTION|HASH_MISMATCH|IMAGE_BOUNDARY|CGROUP_|LANDLOCK_|SECCOMP_|EXECUTOR_POLICY/.test(text)) return 'SECURITY_FAILURE';
  if (failure && bridgeFailures.some(value => {
    try { const detail = JSON.parse(value?.sanitizedStderr ?? '');
      return detail.kind === 'executorFailure' && detail.data?.oomKilled === true;
    } catch { return false; }
  })) return 'EXECUTOR_MEMORY_LIMIT';
  if (client && ['CERTIFICATE_REJECTION','WORKSPACE_ASSET_AUTHORIZATION','PATH_REJECTION','SOURCE_SUBSTITUTION','CORRUPT_MEDIA','POST_RESULT_FENCE_REVOCATION','CLIENT_INTERRUPTION'].includes(client.stage)) return 'SECURITY_FAILURE';
  // A confirmed thread-creation failure needs resource/security-policy review;
  // replaying the same image under the same restrictions cannot correct it.
  // Preserve signal/watchdog/security failures above as the stronger category.
  if (failure && bridgeFailures.some(bridge => String(bridge?.sanitizedStderr ?? '').split('\n').some(line => {
    try { const event = JSON.parse(line); return event.kind === 'executorFailure' &&
      Array.isArray(event.data?.stderrCategories) && event.data.stderrCategories.includes('THREAD_CREATE_FAILED'); }
    catch { return false; }
  }))) return 'EXECUTOR_THREAD_RESOURCE_FAILURE';
  if (failure?.phase === 'INTEGRATED_CLIENT' && ['ERR_ASSERTION','MEDIA_ISOLATION_UNAVAILABLE','MEDIA_PROCESSING_FAILED'].includes(client?.code) && client.checkpoint?.available === true &&
      ['VALID_WORKER_INGESTION_PROBE','VALID_WORKER_METADATA','VALID_WORKER_JOB','VALID_WORKER_ARTIFACTS'].includes(client.stage) &&
      lines.some(x => x.kind === 'nativeTargetGate' && x.data.passed === true) &&
      lines.some(x => x.kind === 'nativeAcceptanceCleanup' && x.data.cleaned === true)) return 'RECOVERABLE_TEST_ERROR';
  if (failure && ['DATABASE_STORAGE', 'TLS_AND_BROKER'].includes(failure.phase) &&
      lines.some(x => x.kind === 'nativeAcceptanceCleanup' && x.data.cleaned)) return 'RECOVERABLE_TEST_ERROR';
  return 'TARGET_VALIDATION_FAILED';
}

function nativeBudget(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw Error('INVALID_SESSION_ELAPSED');
  // Native SSH deadline is 450s; reserve 20s for establishing/closing its channel.
  const budget = Math.min(300, Math.floor((450000-elapsedMs)/1000)-20);
  if (budget < 265) throw Error('INSUFFICIENT_NATIVE_SESSION_BUDGET');
  return budget;
}

function bootstrapBudget(elapsedMs, privateStorage) {
  // GCS has its own prospective 60s phase check immediately before download.
  // Adding the old SCP reserve here rejects a healthy ~65s boot before that
  // more precise check can run. Actual elapsed/native/cleanup limits stay fixed.
  return nativeBudget(elapsedMs + (privateStorage ? 0 : 105000));
}

function storageDownloadScript(helperHash, destination) {
  if (!/^[a-f0-9]{64}$/.test(helperHash) || !/^\/tmp\/clipforge-native-[a-f0-9]{16}$/.test(destination)) throw Error('STORAGE_SCRIPT_INPUT_INVALID');
  return `set -eu; printf '%s  %s\\n' '${helperHash}' '${destination}/acceptance_storage.py' | sha256sum -c --status; python3 '${destination}/acceptance_storage.py' download --destination '${destination}/acceptance.tar.gz'`;
}

function transferTiming(started, now, bytes) {
  if (![started, now, bytes].every(Number.isFinite) || now < started || bytes <= 0) throw Error('INVALID_TRANSFER_TIMING');
  // The real cloud run measured roughly 2.4 MiB/s aggregate. Plan at 2 MiB/s,
  // retain 15s for assembly and 265s for the comprehensive native/cleanup gate.
  // A full ~330MB SCP fallback is no longer feasible; use verified private GCS.
  const deadline = Math.min(now+180000, started+165000);
  const estimatedMs = Math.ceil(bytes/(2*1024*1024))*1000+15000;
  if (now+estimatedMs > deadline) throw Error('INSUFFICIENT_TRANSFER_SESSION_BUDGET');
  nativeBudget(deadline-started);
  return { deadline, estimatedMs };
}

function transferOperationTimeout(deadline, now, bytes, measuredBytesPerSecond = 2*1024*1024) {
  const remaining = Math.floor(deadline-now-15000);
  // Each verified small chunk is the progress acknowledgment. Bound a stalled
  // operation using observed aggregate throughput and four active channels.
  const progress = bytes === undefined ? remaining : Math.min(45000,
    Math.max(15000, Math.ceil(bytes*4/Math.max(1, measuredBytesPerSecond)*2000)+5000));
  const timeout = Math.min(remaining, progress);
  if (!Number.isFinite(timeout) || timeout < 10000) throw Error('TRANSFER_BUDGET_EXHAUSTED');
  return timeout;
}

function storageDownloadRecoverable(error) {
  try {
    const value = JSON.parse(error.stdout);
    return value.passed === false && ['STORAGE_DOWNLOAD_DEADLINE', 'STORAGE_DOWNLOAD_RETRIES_EXHAUSTED'].includes(value.cause);
  } catch { return false; }
}

function validateTransferPlan(plan) {
  if (plan.bundleSha256 !== BUNDLE || !Number.isSafeInteger(plan.bundleBytes) || plan.bundleBytes <= 0 ||
      plan.bundleBytes > 512*1024*1024 || !Array.isArray(plan.parts) ||
      (plan.version === 2 ? !Number.isSafeInteger(plan.chunkBytes) || plan.chunkBytes < 65536 || plan.chunkBytes > 8*1024*1024 ||
        plan.parts.length < 1 || plan.parts.length > 64 : plan.parts.length !== 4) ||
      plan.parts.some((p, index) => p.name !== `bundle.part${index}` || !/^[a-f0-9]{64}$/.test(p.sha256) ||
        !Number.isSafeInteger(p.bytes) || p.bytes <= 0 || p.bytes > (plan.version === 2 ? plan.chunkBytes : 96*1024*1024) ||
        (plan.version === 2 && index < plan.parts.length-1 && p.bytes !== plan.chunkBytes)) ||
      plan.parts.reduce((sum, p) => sum+p.bytes, 0) !== plan.bundleBytes) throw Error('TRANSFER_PLAN_INVALID');
  return plan;
}

async function transferParts(parts, upload, assemble, cancel) {
  let firstFailure, next = 0;
  const outcomes = await Promise.allSettled(Array.from({ length: Math.min(4, parts.length) }, async () => {
    while (!firstFailure && next < parts.length) {
      const part = parts[next++];
      try { await upload(part); } catch (error) {
        if (!firstFailure) { firstFailure = error; cancel(); }
        throw error;
      }
    }
  }));
  const failed = outcomes.find(result => result.status === 'rejected');
  if (failed) throw firstFailure ?? failed.reason;
  await assemble();
}

function assemblyScript(destination, plan) {
  return `from pathlib import Path
import hashlib,json,os,stat
r=Path(${JSON.stringify(destination)})
p=json.loads(${JSON.stringify(JSON.stringify(plan))})
final=r/'acceptance.tar.gz'; temporary=r/'acceptance.tar.gz.partial'
def regular(file):
 s=file.lstat()
 assert stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1, 'UNSAFE_TRANSFER_FILE'
if final.exists() or final.is_symlink():
 regular(final)
 assert final.stat().st_size==p['bundleBytes'] and hashlib.sha256(final.read_bytes()).hexdigest()==p['bundleSha256'], 'ARTIFACT_INTEGRITY_FAILURE'
 print(json.dumps({'bundleSha256':p['bundleSha256'],'bytes':p['bundleBytes']}))
 raise SystemExit(0)
if temporary.exists() or temporary.is_symlink():
 regular(temporary);temporary.unlink()
full=hashlib.sha256()
with open(temporary,'xb') as output:
 for part in p['parts']:
  fd=os.open(r/part['name'],os.O_RDONLY|os.O_NOFOLLOW)
  with os.fdopen(fd,'rb') as source:
   st=os.fstat(source.fileno())
   assert stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_nlink==1 and st.st_size==part['bytes'], 'ARTIFACT_PART_INVALID'
   digest=hashlib.sha256()
   while chunk:=source.read(1048576):
    digest.update(chunk);full.update(chunk);output.write(chunk)
   assert digest.hexdigest()==part['sha256']
 output.flush();os.fsync(output.fileno())
assert full.hexdigest()==p['bundleSha256']
os.replace(temporary,final)
fd=os.open(r,os.O_RDONLY|os.O_DIRECTORY);os.fsync(fd);os.close(fd)
print(json.dumps({'bundleSha256':full.hexdigest(),'bytes':final.stat().st_size}))
`;
}

function prepareUploadScript(destination, plan, previous = '/tmp/clipforge-native-a26f8c90e5147bd3') {
  return `from pathlib import Path
import os,stat,hashlib,json
r=Path(${JSON.stringify(destination)}); old=Path(${JSON.stringify(previous)})
p=json.loads(${JSON.stringify(JSON.stringify(plan))})
r.mkdir(mode=0o700)
reused=[]
if old.exists() or old.is_symlink():
 assert not old.is_symlink() and old.is_dir() and old.stat().st_uid==os.getuid(), 'UNSAFE_OLD_UPLOAD'
 entries=list(old.iterdir())
 for f in entries:
  st=f.lstat()
  assert f.name in ('acceptance.tar.gz','acceptance_guest.py') and stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_nlink==1, 'UNSAFE_OLD_UPLOAD_ENTRY'
 source=old/'acceptance.tar.gz'
 if source.exists():
  assert source.stat().st_size<=p['bundleBytes'], 'UNSAFE_OLD_UPLOAD_SIZE'
  with source.open('rb') as incoming:
   for part in p['parts']:
    data=incoming.read(part['bytes'])
    if len(data)==part['bytes'] and hashlib.sha256(data).hexdigest()==part['sha256']:
     with (r/part['name']).open('xb') as output: output.write(data)
     reused.append(part['name'])
 for f in entries: f.unlink()
 old.rmdir()
print(json.dumps({'reusedParts':reused,'oldUploadAbsent':not old.exists()}))
`;
}

async function verifyNative(signal, api, start) {
  const gate = JSON.parse(fs.readFileSync(path.join(directory, 'preflight.json')));
  const privateStorage = gate.artifactTransport === 'GCS_CAB';
  const config = JSON.parse(fs.readFileSync(path.join(directory, 'transport-readiness.json')));
  const transport = new SessionTransport({ config, target: TARGET, execute: executeWithInput, record,
    signal, started: start });
  const ssh = command => ({ kind: 'ssh', payload: command });
  const scp = (source, destination) => ({ kind: 'scp', payload: { source, destination } });
  let transferDeadline = start.requestedMonotonicMs+280000;
  let runningCheck;
  const execute = async (stage, operation, timeout, input = '', channel, operationSignal = signal, recover, phaseDeadline = Infinity) => {
    if (!runningCheck) runningCheck = api.get(AbortSignal.any([operationSignal, AbortSignal.timeout(10000)]))
      .finally(() => { runningCheck = undefined; });
    if ((await runningCheck).status !== 'RUNNING') throw Error('SSH_REQUIRES_RUNNING');
    const deadline = Math.min(phaseDeadline, start.requestedMonotonicMs+(stage === 'native-runtime' ? 450000 : stage === 'upload-cleanup' ? 470000 : 280000));
    return transport.run(stage, operation.kind, operation.payload, { timeout, input, channel, signal: operationSignal, recover,
      retryOnTimeout: operation.kind !== 'scp',
      deadline: stage.startsWith('upload-') && stage !== 'upload-cleanup' || stage.startsWith('check-') || stage === 'assemble-upload' ? Math.min(deadline, transferDeadline) : deadline,
      idempotent: ['initial-containment', 'upload-cleanup', 'assemble-upload', 'storage-download'].includes(stage) || stage.startsWith('check-') || operation.kind === 'scp' });
  };
  try {
    const containment = fs.readFileSync(path.join(directory, 'containment.py'), 'utf8');
    const initial = await execute('initial-containment', ssh('sudo -n python3 -'), 40000, containment);
    const initialLines = parseGuestOutput(initial.stdout).lines;
    record('initial-containment', initialLines);
    if (!initialLines.some(x => x.kind === 'containmentChecksPassed' && x.data === true)) throw Error('INITIAL_CONTAINMENT_FAILED');
    const bootstrapElapsed = performance.now()-start.requestedMonotonicMs;
    record('native-bootstrap-budget', { elapsedMs: Math.ceil(bootstrapElapsed), transport: privateStorage ? 'GCS_CAB' : 'IAP_CHUNKS' });
    bootstrapBudget(bootstrapElapsed, privateStorage);
    const residuePath = path.join(directory, 'acceptance_residue.py');
    if (digest(residuePath) !== gate.residueModuleSha256) throw Error('RESIDUE_REVIEW_REQUIRED');
    const residue = await execute('prior-residue-cleanup', ssh('sudo -n python3 - cleanup'), 35000, fs.readFileSync(residuePath, 'utf8'));
    const residueLines = parseGuestOutput(residue.stdout).lines;
    record('prior-residue', residueLines);
    if (!residueLines.some(x => x.kind === 'priorResidueCleanup' && x.data?.passed === true && x.data?.pathsAbsent === true))
      throw Error('PRIOR_RESIDUE_NOT_CLEAN');
    if (!privateStorage) transferTiming(start.requestedMonotonicMs, performance.now(), 330991877);
    const destination = `/tmp/clipforge-native-${SESSION}`;
    const plan = validateTransferPlan(JSON.parse(fs.readFileSync(path.join(directory, 'transfer-plan.json'))));
    let prepared = false;
    let driverHash = digest(path.join(directory, 'acceptance_guest.py'));
    const runDriver = async () => {
      const token = crypto.randomBytes(16).toString('hex');
      const budget = nativeBudget(performance.now()-start.requestedMonotonicMs);
      const cmd = `set -eu; printf '%s  %s\n' '${driverHash}' '${destination}/acceptance_guest.py' | sha256sum -c --status; sudo -n python3 -B '${destination}/acceptance_guest.py' --bundle '${destination}/acceptance.tar.gz' --sha256 '${BUNDLE}' --session '${SESSION}' --evidence-token '${token}' --budget-seconds '${budget}'`;
      return execute('native-runtime', ssh(cmd), Math.min(315000, 460000-(performance.now()-start.requestedMonotonicMs)), '',
        { token, record: line => record('guest-stream', line) });
    };
    let output;
    try {
      // Ownership is established by exclusive mkdir inside this reviewed script.
      // A preparation failure cannot authorize deletion of an existing directory.
      const preparation = await execute('prepare-upload', ssh('python3 -'), 20000, prepareUploadScript(destination, plan)); prepared = true;
      record('upload-preparation', JSON.parse(preparation.stdout));
      if (privateStorage) {
        const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'storage-staging.json')));
        await execute('upload-driver', scp(path.join(directory, 'acceptance_guest.py'), destination+'/'), 20000);
        await execute('upload-storage-helper', scp(path.join(directory, 'acceptance_storage.py'), destination+'/'), 20000);
        const helperHash = digest(path.join(directory, 'acceptance_storage.py'));
        const command = storageDownloadScript(helperHash, destination);
        let downloaded;
        const storageDeadline = performance.now()+60000;
        nativeBudget(storageDeadline-start.requestedMonotonicMs);
        for (let attempt = 0; attempt < 2; attempt++) {
          // Both attempts share one phase deadline; no retry renews any budget.
          const remainingStorage = () => Math.floor(storageDeadline-performance.now());
          if (remainingStorage() < 30000) throw Error('INSUFFICIENT_TRANSFER_SESSION_BUDGET');
          // Only the restricted STS credential crosses pinned SSH stdin. Never
          // record captured credentials or put them in argv/environment.
          const issued = await executeWithInput('python3', [path.join(directory, 'acceptance_storage.py'), 'credential', '--root', directory],
            { timeout: Math.min(30000, remainingStorage()-15000), signal, maxBuffer: 16384 });
          const credential = JSON.parse(issued.stdout);
          if (typeof credential.token !== 'string' || Date.parse(credential.expiresAt)-Date.now() < 120000) throw Error('CAB_CREDENTIAL_INVALID');
          try {
            const downloadBudget = Math.min(35, Math.floor(remainingStorage()/1000)-5);
            if (downloadBudget < 10) throw Error('INSUFFICIENT_TRANSFER_SESSION_BUDGET');
            downloaded = await execute('storage-download', ssh(command+' --budget-seconds '+downloadBudget), (downloadBudget+5)*1000, JSON.stringify({ manifest, credential }), undefined, signal, undefined, storageDeadline);
            break;
          } catch (error) {
            if (attempt || !storageDownloadRecoverable(error)) throw error;
            record('storage-download-resume', { nextAttempt: 2, generation: manifest.generation });
          }
        }
        const receipt = JSON.parse(downloaded.stdout);
        if (receipt.sha256 !== BUNDLE || receipt.bytes !== plan.bundleBytes || receipt.generation !== manifest.generation) throw Error('STORAGE_TRANSFER_INTEGRITY_FAILURE');
        record('bundle-transfer-complete', { ...receipt, transport: 'GCS_CAB', sourceCredentialForwarded: false });
      } else {
      const timing = transferTiming(start.requestedMonotonicMs, performance.now(), plan.bundleBytes);
      transferDeadline = timing.deadline; record('transfer-budget', timing);
      const transferBegan = performance.now();
      let verifiedBytes = 0, measuredRate = 2*1024*1024;
      const transferAbort = new AbortController();
      const transferSignal = AbortSignal.any([signal, transferAbort.signal]);
      const verified = async part => {
        const result = await execute('check-'+part.name, ssh(`python3 -c "import pathlib,hashlib; p=pathlib.Path('${destination}/${part.name}'); print('VERIFIED' if p.is_file() and not p.is_symlink() and p.stat().st_size==${part.bytes} and hashlib.sha256(p.read_bytes()).hexdigest()=='${part.sha256}' else 'MISSING')"`), 15000);
        return result.stdout.trim() === 'VERIFIED';
      };
      await transferParts(plan.parts, async part => {
        if (await verified(part)) { record('upload-part-reused', { part: part.name, bytes: part.bytes }); return; }
        const began = performance.now();
        const timeout = transferOperationTimeout(transferDeadline, performance.now(), part.bytes, measuredRate);
        await execute('upload-'+part.name, scp(path.join(directory, part.name), destination+'/'), timeout, '', undefined, transferSignal, () => verified(part));
        if (!await verified(part)) throw Error('ARTIFACT_PART_INTEGRITY_FAILURE');
        verifiedBytes += part.bytes;
        measuredRate = verifiedBytes/Math.max(.001, (performance.now()-transferBegan)/1000);
        record('transfer-progress', { verifiedBytes, bundleBytes: plan.bundleBytes, measuredBytesPerSecond: measuredRate,
          remainingEstimatedMs: Math.ceil((plan.bundleBytes-verifiedBytes)/measuredRate*1000)+15000,
          remainingPhaseMs: transferDeadline-performance.now(), chunk: part.name, sha256: part.sha256 });
        record('upload-part-complete', { part: part.name, bytes: part.bytes, elapsedMs: performance.now()-began });
      }, async () => {
        await execute('upload-driver', scp(path.join(directory, 'acceptance_guest.py'), destination+'/'), 20000);
        const result = await execute('assemble-upload', ssh('python3 -'), 30000, assemblyScript(destination, plan));
        const receipt = JSON.parse(result.stdout);
        if (receipt.bundleSha256 !== BUNDLE || receipt.bytes !== plan.bundleBytes) throw Error('TRANSFER_ASSEMBLY_INVALID');
        record('bundle-transfer-complete', receipt);
      }, () => transferAbort.abort());
      }
      try { output = (await runDriver()).stdout; }
      catch (error) {
        const partial = typeof error.stdout === 'string' ? parseGuestOutput(error.stdout).lines : [];
        const classification = failureClass(partial);
        record('native-failure-classification', { classification });
        if (classification !== 'RECOVERABLE_TEST_ERROR' || performance.now()-start.requestedMonotonicMs >= 260000) throw error;
        record('correction-needed', { previousHash: driverHash, maximumWaitSeconds: 50 });
        const until = Math.min(performance.now()+50000, start.requestedMonotonicMs+260000);
        let corrected = false;
        while (!signal.aborted && performance.now() < until) {
          const source = path.join(directory, 'correction_guest.py'), review = path.join(directory, 'correction-reviewed.json');
          if (fs.existsSync(source) && fs.existsSync(review)) {
            const approval = JSON.parse(fs.readFileSync(review));
            if (approval.previousHash !== driverHash || approval.correctedHash !== digest(source) || approval.testsPassed !== true ||
                approval.classification !== 'RECOVERABLE_TEST_ERROR') throw Error('CORRECTION_REVIEW_INVALID');
            driverHash = approval.correctedHash;
            await execute('correction-upload', scp(source, destination+'/acceptance_guest.py'), 20000);
            corrected = true; break;
          }
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        if (!corrected) throw error;
        output = (await runDriver()).stdout;
      }
    } finally {
      // Only the exact freshly created upload directory; guest-owned root scratch
      // cleanup remains the guest driver's responsibility.
      const cleanupSignal = AbortSignal.timeout(Math.max(1, Math.min(15000, start.requestedMonotonicMs+470000-performance.now())));
      if (prepared) await execute('upload-cleanup', ssh(`set -eu; if [ ! -e '${destination}' ] && [ ! -L '${destination}' ]; then exit 0; fi; test ! -L '${destination}'; test "$(stat -c %u '${destination}')" = "$(id -u)"; rm -f -- '${destination}/acceptance.tar.gz' '${destination}/acceptance.tar.gz.partial' '${destination}/acceptance.tar.gz.download.lock' '${destination}/acceptance_guest.py' '${destination}/acceptance_storage.py' ${plan.parts.map(p => `'${destination}/${p.name}'`).join(' ')}; rmdir -- '${destination}'`), 15000, '', undefined, cleanupSignal).catch(error => {
        record('upload-cleanup-failed', true);
        throw new Error('UPLOAD_CLEANUP_FAILED', { cause: error });
      });
      if (prepared) record('upload-cleanup-passed', true);
    }
    const lines = [...initialLines, ...parseGuestOutput(output).lines];
    fs.writeFileSync(path.join(directory, 'native-guest.json'), JSON.stringify(lines, null, 2), { mode: 0o600 });
    if (!acceptancePassed(lines)) throw Error('NATIVE_ACCEPTANCE_INCOMPLETE');
  } catch (error) {
    record('native-controller-failure', { code: /^[A-Z0-9_]{1,80}$/.test(error.message ?? '') ? error.message : 'UNEXPECTED_CONTROLLER_ERROR', elapsedMs: Math.ceil(performance.now()-start.requestedMonotonicMs) });
    throw error;
  } finally { await transport.close(); }
}

async function child() {
  let heartbeat = performance.now(), used = false;
  const api = createComputeAdapter(accessToken);
  await accessToken();
  process.on('disconnect', () => process.exit(2));
  process.on('message', message => {
    if (message.type === 'heartbeat') heartbeat = performance.now();
    if (message.type !== 'run' || used || !message.start) return;
    used = true;
    if (!Number.isFinite(message.elapsedAtDispatchMs) || message.elapsedAtDispatchMs < 0 || message.elapsedAtDispatchMs >= 480000) {
      process.send?.({ type: 'stop' }); return;
    }
    const start = { ...message.start, requestedMonotonicMs: performance.now()-message.elapsedAtDispatchMs };
    void verifyStartedInstance({ api, clock: realClock, start, expectedId: TARGET.id, profile: 'native-acceptance',
      // The core clamps this to earlyStopMs - elapsed, so it is the same
      // absolute T+480s bound as the independent parent, not a fresh 8 minutes.
      nativeSeconds: 720, guestTimeoutMs: 480000,
      watchdog: {
        assertHealthy: () => { if (!process.connected || performance.now()-heartbeat > 20000) throw Error('WATCHDOG_HEARTBEAT_STALE'); },
        requestStop: () => process.send?.({ type: 'stop' }),
      }, verifyGuest: async signal => {
        const proof = await waitForGuestBackend({ api, clock: realClock, start, target: TARGET, signal, record,
          assertHealthy: () => { if (!process.connected || performance.now()-heartbeat > 20000) throw Error('WATCHDOG_HEARTBEAT_STALE'); },
          readSerial: async serialSignal => {
            const url = `https://compute.googleapis.com/compute/v1/projects/${TARGET.project}/zones/${TARGET.zone}/instances/${TARGET.name}/serialPort?port=1`;
            const response = await fetch(url, { signal: serialSignal, headers: { Authorization: `Bearer ${await accessToken()}` } });
            if (!response.ok) return { available: false, status: response.status };
            const value = await response.json(); return { available: true, contents: String(value.contents ?? '') };
          }, probe: options => probeIapBackend(TARGET, options) });
        fs.writeFileSync(path.join(directory, 'backend-ready.json'), JSON.stringify(proof), { flag: 'wx', mode: 0o600 });
        // Registration is impossible until the bounded, unauthenticated IAP
        // banner probe above succeeds. The preflight owns its one-write claim.
        await executeWithInput('python3', [path.join(directory, 'acceptance_preflight.py'), 'authorize'], { timeout: 60000, signal });
        nativeBudget(performance.now()-start.requestedMonotonicMs);
        await verifyNative(signal, api, start);
      },
    }).then(result => process.send?.({ type: 'result', result }), () => process.send?.({ type: 'stop' }));
  });
  process.send?.({ type: 'ready' });
}

async function main() {
  const gate = JSON.parse(fs.readFileSync(path.join(directory, 'preflight.json')));
  if (!gate.passed || gate.session !== SESSION || gate.bundleSha256 !== BUNDLE ||
      Date.now()-Date.parse(gate.checkedAt) > 300000 || gate.driverSha256 !== digest(path.join(directory, 'acceptance_guest.py')) ||
      gate.transferPlanSha256 !== digest(path.join(directory, 'transfer-plan.json')) ||
      gate.transportModuleSha256 !== digest(path.join(directory, 'acceptance-transport.cjs')) ||
      gate.diagnosticFirst !== true ||
      gate.identityPreviewSha256 !== digest(path.join(directory, 'identity-preview.json')) ||
      gate.readinessModuleSha256 !== digest(path.join(directory, 'acceptance-readiness.cjs')) ||
      gate.authorizationModuleSha256 !== digest(path.join(directory, 'acceptance_preflight.py')) ||
      (gate.artifactTransport === 'GCS_CAB' && (gate.storageModuleSha256 !== digest(path.join(directory, 'acceptance_storage.py')) ||
        gate.storageManifestSha256 !== digest(path.join(directory, 'storage-staging.json')) ||
        !Number.isFinite(Date.parse(gate.controlPlaneCredentialExpiresAt)) || Date.parse(gate.controlPlaneCredentialExpiresAt)-Date.now() < 900000)) ||
      gate.controllerSha256 !== digest(__filename) || gate.residueModuleSha256 !== digest(path.join(directory, 'acceptance_residue.py')) ||
      digest(path.join(directory, 'acceptance.tar.gz')) !== BUNDLE) throw Error('REVIEWED_PREFLIGHT_REQUIRED');
  if (gate.adapterSha256 !== digest(path.join(directory, 'adapter.cjs'))) throw Error('REVIEWED_ADAPTER_REQUIRED');
  if (!/^[a-f0-9]{16}$/.test(gate.authorityGroup ?? '')) throw Error('AUTHORIZED_GROUP_REQUIRED');
  const authority = path.join(require('node:os').homedir(), 'clipforge-native-recovery-'+gate.authorityGroup);
  if (gate.authorizationSha256 !== digest(path.join(authority, 'authorization.json'))) throw Error('AUTHORIZED_GROUP_CHANGED');
  const readiness = JSON.parse(fs.readFileSync(path.join(directory, 'identity-preview.json')));
  verifyLocalIdentity(readiness);
  verifyMasterConfiguration(readiness, TARGET);
  const api = createComputeAdapter(accessToken);
  const result = await runSession({ api, clock: realClock, profile: 'native-acceptance',
    record: event => { record('supervisor', event); console.log(JSON.stringify(event)); },
    claimStart: start => {
      if (fs.existsSync(path.join(directory, 'start-request.json'))) throw Error('START_ALREADY_CLAIMED');
      const index = claimAuthorizedStart(authority, SESSION, start);
      fs.writeFileSync(path.join(directory, 'start-request.json'), JSON.stringify(start), { flag: 'wx', mode: 0o600 });
      record('authorized-group-start', { group: gate.authorityGroup, index, maximum: 1 });
    },
    launchVerifier: stop => spawnVerifier(stop, directory, path.join(directory, 'acceptance_guest.py'), __filename, 'native-acceptance'),
  });
  fs.writeFileSync(path.join(directory, 'final.json'), JSON.stringify(result, null, 2), { mode: 0o600 });
}

function claimAuthorizedStart(authority, session, start) {
  const budget = JSON.parse(fs.readFileSync(path.join(authority, 'authorization.json')));
  if (budget.maxStarts !== 1 || budget.ceilingUsd !== .50 || budget.perStartPlanningUsd !== .30 ||
      fs.existsSync(path.join(authority, 'blocked.json'))) throw Error('AUTHORIZED_BUDGET_INVALID');
  const existing = fs.readdirSync(authority).filter(name => /^start-[0-9]+\.json$/.test(name));
  if (existing.length >= 1 || (existing.length+1)*budget.perStartPlanningUsd+.20 > budget.ceilingUsd) throw Error('AUTHORIZED_STARTS_EXHAUSTED');
  const lock = path.join(authority, 'active-start.json');
  fs.writeFileSync(lock, JSON.stringify({ session }), { flag: 'wx', mode: 0o600 });
  const index = existing.length+1;
  fs.writeFileSync(path.join(authority, 'start-'+index+'.json'), JSON.stringify({ session, start, planningUsd: .30 }), { flag: 'wx', mode: 0o600 });
  return index;
}

module.exports = { acceptancePassed, failureClass, nativeBudget, bootstrapBudget, storageDownloadScript, verifyNative, transferTiming, transferOperationTimeout, validateTransferPlan, transferParts, assemblyScript, prepareUploadScript, claimAuthorizedStart, storageDownloadRecoverable };
if (require.main === module) {
  const mode = process.argv[2];
  const action = mode === '--verifier' ? child : mode === '--execute-native-acceptance' ? main : async () => { throw Error('EXPLICIT_AUTHORIZATION_FLAG_REQUIRED'); };
  void action().catch(() => { console.error('NATIVE_CONTROLLER_FAILED'); process.exitCode = 1; });
}
