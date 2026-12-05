'use strict';
// Real OpenSSH round trip for the existing portable gate. Run only inside the
// disposable, network-none SSH fixture image; no gcloud binary or account needed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { SessionTransport, commandPlan, launchMaster, verifyCommandConfiguration, probeIapBackend } = require('./acceptance-transport.cjs');

async function roundtrip(build) {
  assert.equal(process.platform, 'linux', 'LOCAL_CAPABILITY_UNAVAILABLE');
  assert.equal(process.env.CF_DISPOSABLE_SSH_FIXTURE, '1');
  const { executeWithInput, TARGET } = require(path.join(build, 'adapter.cjs'));
  const { prepareUploadScript, transferParts, assemblyScript, transferOperationTimeout } = require(path.join(build, 'native-controller.cjs'));
  const root = fs.mkdtempSync('/tmp/cf-ssh-roundtrip-'); fs.chmodSync(root, 0o700);
  const sha = data => crypto.createHash('sha256').update(data).digest('hex');
  const keygen = name => execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(root, name)], { stdio: 'pipe' });
  const events = [], proof = { version: 1, passed: false, cloudOperations: 0, proxyBoundary: 'LOCAL_SIMULATION_ONLY' };
  execFileSync('/usr/local/bin/python3', ['-B', '-m', 'unittest', 'discover', '-s', '/tests', '-p', 'test_acceptance_storage.py'], { stdio: 'pipe', timeout: 15000 });
  proof.storageProtocolTestsPassed = true;
  execFileSync('/usr/local/bin/python3', ['-B', '-m', 'unittest', 'discover', '-s', '/repo/tests/native', '-p', 'test_media_runtime.py'], { stdio: 'pipe', timeout: 30000 });
  proof.linuxLifecycleTestsPassed = true;
  execFileSync('/usr/local/bin/python3', ['-B', '-m', 'unittest', 'discover', '-s', '/repo/tests/native', '-p', 'test_acceptance_residue.py'], { stdio: 'pipe', timeout: 15000 });
  proof.residueOwnershipTestsPassed = true;
  let server, transport;
  const previousPath = process.env.PATH;
  const processesFor = socket => fs.readdirSync('/proc').filter(x => /^\d+$/.test(x)).filter(x => {
    try {
      const a = fs.readFileSync('/proc/'+x+'/cmdline').toString().split('\0');
      return path.basename(a[0]) === 'ssh' && (a.includes(socket) || a.includes('ControlPath='+socket));
    } catch { return false; }
  }).map(Number);
  const waitFor = async action => {
    const until = performance.now()+5000;
    while (performance.now() < until) { if (await action()) return; await new Promise(r => setTimeout(r, 25)); }
    throw Error('LOCAL_FIXTURE_READINESS_TIMEOUT');
  };
  try {
    keygen('client'); keygen('host'); keygen('wrong-host');
    fs.mkdirSync('/home/fixture/.ssh', { recursive: true, mode: 0o700 });
    execFileSync('chown', ['fixture:fixture', '/home/fixture', '/home/fixture/.ssh']);
    fs.copyFileSync(root+'/client.pub', '/home/fixture/.ssh/authorized_keys');
    fs.chmodSync('/home/fixture/.ssh/authorized_keys', 0o644);
    fs.mkdirSync('/run/sshd', { recursive: true });
    const hostPublic = fs.readFileSync(root+'/host.pub', 'utf8').trim();
    fs.writeFileSync(root+'/known_hosts', 'compute.'+TARGET.id+' '+hostPublic+'\n', { mode: 0o600 });
    const config = { version: 1, project: TARGET.project, zone: TARGET.zone, instance: TARGET.name, instanceId: TARGET.id,
      username: 'fixture', authorizationSource: 'os-login', authorizationVerified: true,
      keyPermanent: true, keyExpiresAt: null, checkedAt: new Date().toISOString(), metadataFingerprint: 'local-fixture-only',
      keyFile: root+'/client', publicKeyFile: root+'/client.pub', knownHostsFile: root+'/known_hosts',
      publicKeySha256: sha(fs.readFileSync(root+'/client.pub')), knownHostsSha256: sha(fs.readFileSync(root+'/known_hosts')) };
    fs.writeFileSync(root+'/sshd_config', [
      'Port 2222', 'ListenAddress 127.0.0.1', 'HostKey '+root+'/host', 'PidFile '+root+'/sshd.pid',
      'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PubkeyAuthentication yes',
      'AuthenticationMethods publickey', 'UsePAM no', 'PermitRootLogin no', 'AllowUsers fixture',
      'AuthorizedKeysFile .ssh/authorized_keys', 'StrictModes yes', 'AllowTcpForwarding no',
      'X11Forwarding no', 'PermitTunnel no', 'LogLevel VERBOSE', 'Subsystem sftp internal-sftp', '',
    ].join('\n'));
    const log = fs.openSync(root+'/sshd.log', 'w', 0o600);
    server = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', root+'/sshd_config'], { stdio: ['ignore', log, log] }); fs.closeSync(log);
    await waitFor(() => fs.existsSync(root+'/sshd.pid'));
    fs.mkdirSync(root+'/bin', { mode: 0o700 });
    fs.copyFileSync(path.join(__dirname, 'ssh-proxy-fixture.py'), root+'/bin/gcloud'); fs.chmodSync(root+'/bin/gcloud', 0o700);
    // A shebang is the only adaptation: production still executes its exact IAP argv.
    fs.writeFileSync(root+'/bin/gcloud', '#!/usr/local/bin/python3\n'+fs.readFileSync(root+'/bin/gcloud', 'utf8'));
    fs.writeFileSync(root+'/proxy-argv.json', JSON.stringify(['compute', 'start-iap-tunnel', TARGET.name, '22', '--listen-on-stdin',
      '--project='+TARGET.project, '--zone='+TARGET.zone, '--verbosity=warning', '--quiet']));
    process.env.CF_SSH_FIXTURE_ROOT = root; process.env.PATH = root+'/bin:'+previousPath;
    const backend = await probeIapBackend(TARGET, { timeout: 5000 });
    assert(backend.ready && backend.banner.startsWith('SSH-2.0-'));
    proof.unauthenticatedBackendProbePassed = true;
    const proxyEvents = () => fs.existsSync(root+'/proxy-events.jsonl') ? fs.readFileSync(root+'/proxy-events.jsonl', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
    const firstCommand = 'sudo -n python3 -';
    const firstInput = "import os,json\nassert os.geteuid()==0\nprint(json.dumps({'firstGuestCommandPassed':True}))\n";

    // Reproduce the prior bug with a real authenticated master, not just -G.
    const oldRoot = fs.mkdtempSync('/tmp/cf-mux-negative-'), oldSocket = oldRoot+'/master';
    const old = commandPlan(config, TARGET, oldSocket);
    const legacy = [...old.master]; legacy.splice(legacy.indexOf('-M'), 0, '-o', 'ControlMaster=yes');
    let denial;
    try {
      await launchMaster('ssh', legacy, { timeout: 10000 });
      await executeWithInput('ssh', old.control('check'), { timeout: 3000 });
      try { await executeWithInput('ssh', old.ssh(firstCommand), { timeout: 5000 }, firstInput); }
      catch (error) { denial = error; }
      assert(denial && denial.code === 255 && /Permission denied|refused/i.test(denial.stderr));
      proof.originalAskFailureReproduced = true;
      proof.originalFailure = { exitCode: denial.code, stdoutBytes: Buffer.byteLength(denial.stdout), stderrBytes: Buffer.byteLength(denial.stderr) };
    } finally {
      for (const pid of processesFor(oldSocket)) process.kill(pid, 'SIGTERM');
      await waitFor(() => processesFor(oldSocket).length === 0 && !fs.existsSync(oldSocket));
      fs.rmdirSync(oldRoot);
    }
    const proxyBaseline = proxyEvents().filter(x => x.kind === 'proxy-open').length;
    const started = { requestedAt: new Date().toISOString(), requestedMonotonicMs: performance.now() };
    transport = new SessionTransport({ config, target: TARGET, execute: executeWithInput,
      signal: AbortSignal.timeout(100000), started, record: (kind, data) => events.push({ kind, data }) });
    proof.effective = verifyCommandConfiguration(config, TARGET, transport.root+'/master');
    const deadline = performance.now()+90000;
    const ssh = (stage, command, input = '') => transport.run(stage, 'ssh', command, { deadline, timeout: 12000, idempotent: true, input });
    const first = await ssh('initial-containment', firstCommand, firstInput);
    assert.equal(JSON.parse(first.stdout).firstGuestCommandPassed, true); proof.firstGuestCommandPassed = true;
    const connection = async () => (await ssh('connection-reuse', 'python3 -c "import os;print(os.environ[\'SSH_CONNECTION\'])"')).stdout.trim();
    const initialConnection = await connection();
    assert.equal(await connection(), initialConnection); proof.subsequentCommandsPassed = true;

    const chunkBytes = 512*1024, artifact = crypto.randomBytes(40*chunkBytes), parts = [];
    for (let i = 0; i < 40; i++) {
      const bytes = artifact.subarray(i*chunkBytes, (i+1)*chunkBytes), name = 'bundle.part'+i;
      fs.writeFileSync(root+'/'+name, bytes); parts.push({ name, bytes: bytes.length, sha256: sha(bytes) });
    }
    const plan = { version: 2, chunkBytes, bundleBytes: artifact.length, bundleSha256: sha(artifact), parts };
    fs.writeFileSync(root+'/chunk-bytes', String(chunkBytes));
    const destination = '/tmp/cf-local-upload-'+crypto.randomBytes(8).toString('hex');
    fs.writeFileSync(root+'/remote-destination', destination);
    await ssh('prepare-upload', 'python3 -', prepareUploadScript(destination, plan));
    const partialSizes = [], reused = [], uploaded = [];
    const verified = async part => {
      const result = await ssh('check-'+part.name, 'python3 -',
        `from pathlib import Path\nimport hashlib,json\np=Path('${destination}/${part.name}'); n=p.stat().st_size if p.exists() else 0\nprint(json.dumps({'bytes':n,'verified':n==${part.bytes} and hashlib.sha256(p.read_bytes()).hexdigest()=='${part.sha256}'}))\n`);
      const receipt = JSON.parse(result.stdout); partialSizes.push(receipt.bytes); return receipt.verified;
    };
    fs.writeFileSync(root+'/throttle-upload', 'bounded slow-link regression');
    const scp = async part => transport.run('upload-'+part.name, 'scp', { source: root+'/'+part.name, destination: destination+'/' },
      { deadline, timeout: transferOperationTimeout(deadline, performance.now(), part.bytes), retryOnTimeout: false,
        idempotent: true, recover: () => verified(part) });
    await scp(parts[0]); assert(await verified(parts[0]));
    assert.equal(await connection(), initialConnection);
    assert.equal(proxyEvents().filter(x => x.kind === 'proxy-open').length-proxyBaseline, 1);
    proof.sharedConnectionReused = true;
    fs.writeFileSync(root+'/interrupt-once', 'armed');
    await transferParts(parts, async part => {
      if (await verified(part)) { reused.push(part.name); return; }
      await scp(part); assert(await verified(part)); uploaded.push(part.name);
    }, async () => {
      const assembled = JSON.parse((await ssh('assemble-upload', 'python3 -', assemblyScript(destination, plan))).stdout);
      assert.equal(assembled.bundleSha256, plan.bundleSha256); assert.equal(assembled.bytes, plan.bundleBytes);
    }, () => {});
    assert.deepEqual(reused, ['bundle.part0']); assert.equal(uploaded.length, 39);
    assert(partialSizes.some(n => n > 0 && n < chunkBytes), 'Real partial transfer must be observed: '+JSON.stringify(partialSizes));
    assert.equal(proxyEvents().filter(x => x.kind === 'proxy-interrupted').length, 1);
    assert(events.some(x => x.kind === 'transport-operation-failed' && x.data.stage.startsWith('upload-')));
    assert.equal(transport.connections, 2, 'One shared reconnection after the real interruption');
    fs.unlinkSync(root+'/throttle-upload'); proof.throttledTransferPassed = true;
    const finalHash = (await ssh('verify-sha256', 'sha256sum '+destination+'/acceptance.tar.gz')).stdout.split(/\s+/)[0];
    assert.equal(finalHash, plan.bundleSha256);
    proof.artifact = { bytes: artifact.length, sha256: finalHash, parts: parts.length, verifiedPartReused: reused,
      interruptedTransferRecovered: true, observedPartialBytes: partialSizes.filter(n => n > 0 && n < chunkBytes), masterConnections: transport.connections };
    await ssh('upload-cleanup', `rm -f -- '${destination}/acceptance.tar.gz' ${parts.map(p => `'${destination}/${p.name}'`).join(' ')}; rmdir -- '${destination}'`);
    const socket = transport.root+'/master', ownedRoot = transport.root;
    await transport.close(); transport = null;
    // OpenSSH acknowledges -O exit before its background process has exited.
    // Observe actual termination within the existing bounded readiness deadline.
    await waitFor(() => !fs.existsSync(ownedRoot) && processesFor(socket).length === 0);
    assert(!fs.existsSync(ownedRoot)); assert.equal(processesFor(socket).length, 0);
    proof.connectionClosedCleanly = true;
    // Real host-key mismatch must fail closed, without another master attempt.
    fs.writeFileSync(root+'/wrong_known_hosts', 'compute.'+TARGET.id+' '+fs.readFileSync(root+'/wrong-host.pub', 'utf8'));
    const wrong = { ...config, knownHostsFile: root+'/wrong_known_hosts', knownHostsSha256: sha(fs.readFileSync(root+'/wrong_known_hosts')) };
    transport = new SessionTransport({ config: wrong, target: TARGET, execute: executeWithInput,
      signal: AbortSignal.timeout(15000), started: { requestedAt: new Date().toISOString(), requestedMonotonicMs: performance.now() } });
    await assert.rejects(transport.run('host-key-negative', 'ssh', 'true', { deadline: performance.now()+10000, timeout: 8000 }), /HOST_KEY_CHANGED/);
    assert.equal(transport.connections, 1); await transport.close(); transport = null;
    proof.hostKeyMismatchRejected = true;
    proof.events = events; proof.proxyConnections = proxyEvents().filter(x => x.kind === 'proxy-open').length;
    proof.versions = { node: process.version, openssh: require('node:child_process').spawnSync('ssh', ['-V'], { encoding: 'utf8' }).stderr.trim() };
    proof.passed = true;
  } catch (error) {
    // Fixture-only logs contain generated paths/fingerprints, never key bytes.
    error.fixtureDiagnostic = 'transport events: '+JSON.stringify(events)+'\n'+(fs.existsSync(root+'/sshd.log') ? fs.readFileSync(root+'/sshd.log', 'utf8').slice(-3000) : '')+
      '\nproxy events: '+(fs.existsSync(root+'/proxy-events.jsonl') ? fs.readFileSync(root+'/proxy-events.jsonl', 'utf8') : 'none');
    throw error;
  } finally {
    if (transport) await transport.close().catch(() => { proof.cleanupFailure = true; });
    if (server) {
      server.kill('SIGTERM'); await waitFor(() => server.exitCode !== null || server.signalCode !== null);
    }
    process.env.PATH = previousPath; delete process.env.CF_SSH_FIXTURE_ROOT;
    fs.rmSync('/home/fixture/.ssh', { recursive: true, force: true });
    fs.rmSync(root, { recursive: true });
    proof.fixtureKeysRemoved = !fs.existsSync(root); proof.serverStopped = !server || server.exitCode !== null || server.signalCode !== null;
    assert(proof.fixtureKeysRemoved && proof.serverStopped && !proof.cleanupFailure);
  }
  return proof;
}

module.exports = { roundtrip };
if (require.main === module) roundtrip(process.argv[2]).then(proof => console.log(JSON.stringify(proof)), error => {
  console.error(error.stack); console.error(error.stderr ?? ''); console.error(error.fixtureDiagnostic ?? ''); process.exitCode = 1;
});
