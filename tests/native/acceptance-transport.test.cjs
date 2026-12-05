'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { SessionTransport, validateReadiness, verifyMasterConfiguration, verifyCommandConfiguration, commandPlan, launchMaster, ownedSocket } = require('./acceptance-transport.cjs');
const target = { project: 'inspiring-tower-423517-i6', zone: 'us-central1-a', name: 'clipforge-staging', id: '1495688738560510510' };
const wall = Date.parse('2026-11-03T12:00:00Z');
const config = () => ({ version: 1, ...target, instance: target.name, instanceId: target.id,
  authorizationSource: 'os-login', authorizationVerified: true, username: 'fixture_user',
  keyExpiresAt: new Date(wall+3600000).toISOString(), checkedAt: new Date(wall).toISOString(),
  keyFile: '/home/fixture/.ssh/key', publicKeyFile: '/home/fixture/.ssh/key.pub', knownHostsFile: '/home/fixture/.ssh/known_hosts',
  publicKeySha256: 'a'.repeat(64), knownHostsSha256: 'b'.repeat(64), metadataFingerprint: 'reviewed' });
function fixture(custom = {}) {
  let elapsed = 0; const calls = [], events = [], waits = []; const abort = new AbortController();
  const execute = async (tool, args, options, input, channel) => {
    calls.push({ tool, args, options, input, channel });
    return custom.execute ? custom.execute(tool, args, options, calls) : { stdout: '' };
  };
  const transport = new SessionTransport({ config: custom.config ?? config(), target, execute,
    signal: abort.signal, started: { requestedAt: new Date(wall).toISOString() }, now: () => elapsed,
    wallNow: () => wall+elapsed, sleep: async ms => { waits.push(ms); elapsed += ms; }, random: () => .5,
    verifyIdentity: custom.verifyIdentity ?? (() => {}), socketDirectory: '/tmp/cf-mux-test',
    startMaster: execute, profile: custom.profile,
    record: (kind, data) => events.push({ kind, data }) });
  return { transport, calls, events, waits, abort, advance: ms => { elapsed += ms; } };
}
const options = { deadline: 240000, timeout: 20000, idempotent: true };
const connectionError = () => Object.assign(Error('fixture'), { code: 255, stderr: 'Connection reset by peer token=never-log-this' });

test('actual OpenSSH parser verifies master, SSH and SCP and rejects insecure effective configurations', context => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cf-ssh-parser-'));
  const cfg = { ...config(), keyFile: (root+'/key').replaceAll('\\', '/'), knownHostsFile: (root+'/known_hosts').replaceAll('\\', '/') };
  // -G checks configuration only, but OpenSSH ignores nonexistent -i paths.
  fs.writeFileSync(cfg.keyFile, 'parser-only placeholder'); fs.writeFileSync(cfg.knownHostsFile, '');
  const plan = commandPlan(cfg, target, '/tmp/cf-mux-parser/master');
  const args = [...plan.master];
  // Configuration-only parsing never opens a connection or reads an identity.
  args[args.indexOf('/dev/null')] = process.platform === 'win32' ? 'NUL' : '/dev/null';
  let output;
  try { output = execFileSync('ssh', ['-G', ...args], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    fs.unlinkSync(cfg.keyFile); fs.unlinkSync(cfg.knownHostsFile); fs.rmdirSync(root);
    if (error.code === 'ENOENT') { context.skip('LOCAL_CAPABILITY_UNAVAILABLE: host OpenSSH parser required'); return; }
    throw error;
  }
  try {
    assert.match(output, /^controlmaster (?:true|yes)\r?$/m);
    assert.doesNotMatch(output, /^controlmaster (?:ask|autoask)\r?$/m);
    verifyMasterConfiguration(cfg, target);
    const outputs = [];
    verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', values => {
      const out = execFileSync('ssh', ['-G', ...values], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      outputs.push(out); return out;
    });
    const insecure = { controlmaster: ['ask', 'autoask'], batchmode: ['no'], controlpath: ['/tmp/wrong'],
      controlpersist: ['0'], passwordauthentication: ['yes'], kbdinteractiveauthentication: ['yes'],
      requesttty: ['force'], identityagent: ['SSH_AUTH_SOCK'], identitiesonly: ['no'], pubkeyauthentication: ['no'], numberofpasswordprompts: ['3'],
      stricthostkeychecking: ['no', 'accept-new'], userknownhostsfile: ['/dev/null'], hostkeyalias: ['wrong'],
      identityfile: ['/tmp/wrong'], preferredauthentications: ['password'], proxycommand: ['ssh other-host'] };
    for (let variant = 0; variant < 3; variant++) for (const [key, values] of Object.entries(insecure)) for (const value of values) {
      let calls = 0;
      assert.throws(() => verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', () => {
        const index = calls++, text = outputs[index];
        return index === variant ? text.replace(new RegExp('^'+key+' .*$', 'm'), key+' '+value) : text;
      }), /SSH_MASTER_CONFIGURATION_INVALID/, key+' '+variant);
    }
    for (let variant = 0; variant < 3; variant++) for (const key of ['stricthostkeychecking', 'userknownhostsfile', 'hostkeyalias']) {
      let calls = 0;
      assert.throws(() => verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', () => {
        const index = calls++, text = outputs[index];
        return index === variant ? text.replace(new RegExp('^'+key+' .*$', 'm'), '') : text;
      }), /SSH_MASTER_CONFIGURATION_INVALID/, 'missing '+key);
    }
    const malformed = commandPlan(cfg, target, '/tmp/cf-mux-parser/master');
    malformed.master.splice(malformed.master.indexOf('-M'), 0, '-o', 'ControlMaster=yes');
    assert.throws(() => verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', () => output, malformed), /SSH_MASTER_CONFIGURATION_INVALID/);
    const doubled = commandPlan(cfg, target, '/tmp/cf-mux-parser/master'); doubled.master.push('-M');
    assert.throws(() => verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', () => output, doubled), /SSH_MASTER_CONFIGURATION_INVALID/);
    const conflicting = commandPlan(cfg, target, '/tmp/cf-mux-parser/master'); conflicting.options.push('-o', 'ControlPath=/tmp/other');
    let calls = 0;
    assert.throws(() => verifyCommandConfiguration(cfg, target, '/tmp/cf-mux-parser/master', () => outputs[calls++], conflicting), /SSH_MASTER_CONFIGURATION_INVALID/);
  } finally { fs.unlinkSync(cfg.keyFile); fs.unlinkSync(cfg.knownHostsFile); fs.rmdirSync(root); }
});

test('pre-start parser gate rejects ask mode, missing output and parser failure', () => {
  for (const output of ['controlmaster ask\n', 'controlmaster autoask\n', '', 'controlmaster false\n']) {
    assert.throws(() => verifyMasterConfiguration(config(), target, () => output), /SSH_MASTER_CONFIGURATION_INVALID/);
  }
  assert.throws(() => verifyMasterConfiguration(config(), target, () => { throw Error('secret sentinel'); }), /SSH_MASTER_CONFIGURATION_INVALID/);
});

test('socket cleanup rejects regular files, symlinks and foreign owners before control commands', () => {
  assert(ownedSocket('/owned/socket', 1000, { lstatSync: () => ({ isSocket: () => true, uid: 1000 }) }));
  assert.equal(ownedSocket('/owned/socket', 1000, { lstatSync: () => { throw { code: 'ENOENT' }; } }), false);
  for (const value of [{ isSocket: () => false, uid: 1000 }, { isSocket: () => true, uid: 2000 }]) {
    assert.throws(() => ownedSocket('/owned/socket', 1000, { lstatSync: () => value }), /TRANSPORT_SOCKET_UNSAFE/);
  }
});

test('real background child retaining stderr does not hang master readiness', async context => {
  if (process.platform === 'win32') {
    context.skip('LOCAL_CAPABILITY_UNAVAILABLE: Linux descendant lifetime; execute this check on Linux without starting Docker Desktop');
    return;
  }
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cf-master-test-'));
  const release = path.join(root, 'release'), finished = path.join(root, 'finished');
  const background = `const fs=require('node:fs');const done=()=>{fs.writeFileSync(${JSON.stringify(finished)},'done');process.exit(0)};setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)}))done()},10);setTimeout(done,5000).unref();`;
  const source = `const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e',${JSON.stringify(background)}],{stdio:['ignore','ignore',2]});child.unref();process.exit(0);`;
  try {
    // The grandchild cannot release stderr until readiness has resolved. A
    // pipe-EOF implementation times out, without a scheduling-speed assertion.
    await launchMaster(process.execPath, ['-e', source], { timeout: 2000 });
  } finally {
    fs.writeFileSync(release, 'release');
    const until = Date.now()+6000;
    while (!fs.existsSync(finished) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
    assert(fs.existsSync(finished), 'Owned background fixture must finish');
    fs.unlinkSync(release); fs.unlinkSync(finished); fs.rmdirSync(root);
  }
});

test('operations use direct SSH/SCP with one pinned IAP ControlMaster and no metadata-writing commands', async () => {
  const f = fixture();
  await Promise.all(Array.from({ length: 8 }, (_, i) => f.transport.run('part-'+i, 'scp', { source: '/tmp/bundle.part'+i, destination: '/tmp/owned/' }, options)));
  assert.equal(f.calls.filter(c => c.args.includes('-M')).length, 1);
  for (const c of f.calls) {
    assert(['ssh','scp'].includes(c.tool));
    assert(c.args.includes('StrictHostKeyChecking=yes'));
    assert(c.args.includes('UserKnownHostsFile='+config().knownHostsFile));
    assert(!c.args.some(a => /compute (ssh|scp)|import-ssh|set-metadata|expire-after/.test(a)));
    if (!c.args.includes('-M')) assert(c.args.includes('ProxyCommand=false'));
  }
  const proxy = f.calls.find(c => c.args.includes('-M')).args.find(a => a.startsWith('ProxyCommand='));
  assert(proxy.includes('compute start-iap-tunnel clipforge-staging 22 --listen-on-stdin'));
  assert.equal(f.calls.filter(c => c.tool === 'scp').length, 8);
  assert(f.calls.filter(c => c.tool === 'scp').every(c => !c.args.includes('-S') && c.args.includes('ControlPath=/tmp/cf-mux-test/master')));
  await f.transport.close();
});

test('startup rejects expired/missing/unauthorized identity, stale readiness, target changes and unsafe paths', () => {
  for (const value of [
    { ...config(), keyExpiresAt: new Date(wall-1).toISOString() },
    { ...config(), authorizationVerified: false }, { ...config(), authorizationSource: 'project-metadata' },
    { ...config(), checkedAt: new Date(wall-300001).toISOString() }, { ...config(), instanceId: 'different' },
    { ...config(), keyFile: '/tmp/key;cat-secret' }, { ...config(), knownHostsSha256: '' },
    { ...config(), username: 'root' },
  ]) assert.throws(() => validateReadiness(value, target, wall));
  assert.equal(validateReadiness({ ...config(), keyExpiresAt: null, keyPermanent: true }, target, wall).keyPermanent, true);
});

test('host-key, permission, key-expiration, metadata fingerprint and unexpected mutation failures never retry', async () => {
  const cases = [
    ['REMOTE HOST IDENTIFICATION HAS CHANGED', 'HOST_KEY_CHANGED'],
    ['Permission denied (publickey)', 'SSH_UNAUTHORIZED'], ['SSH key expired', 'SSH_AUTHORIZATION_EXPIRED'],
    ['412 Precondition fingerprint mismatch', 'METADATA_FINGERPRINT_CONFLICT'],
    ['ABORTED: Multiple concurrent mutations were attempted. Please retry the request.', 'UNEXPECTED_METADATA_MUTATION'],
  ];
  for (const [stderr, code] of cases) {
    const f = fixture({ execute: async () => { throw { code: 255, stderr: stderr+' secret-sentinel' }; } });
    await assert.rejects(f.transport.run('check', 'ssh', 'true', options), error => error.code === code);
    assert.equal(f.calls.length, 1); assert.equal(f.waits.length, 0);
    assert(!JSON.stringify(f.events).includes('secret-sentinel'));
  }
});

test('IAP backend establishment recovers with bounded exponential backoff and jitter', async () => {
  let masters = 0;
  const f = fixture({ execute: async (_, args) => {
    if (args.includes('-M') && ++masters < 3) throw { code: 255, stderr: "4003: failed to connect to backend" };
    return { stdout: '' };
  } });
  await f.transport.run('check', 'ssh', 'true', options);
  assert.equal(masters, 3); assert.deepEqual(f.waits, [375,625]);
  assert(f.waits.reduce((a,b) => a+b, 0) < 2000); await f.transport.close();
});

test('shared reconnect recovers an IAP interruption without concurrent reconnection storms', async () => {
  let failures = 0;
  const f = fixture({ execute: async (_, args) => {
    if (args.at(-1) === 'read' && failures++ < 4) {
      await new Promise(resolve => setImmediate(resolve)); throw connectionError();
    }
    return { stdout: '' };
  } });
  await Promise.all(Array.from({ length: 4 }, () => f.transport.run('read', 'ssh', 'read', options)));
  assert.equal(f.calls.filter(c => c.args.includes('-M')).length, 2);
  assert.equal(f.calls.filter(c => c.args.includes('exit')).length, 1);
  assert(!JSON.stringify(f.events).includes('never-log-this')); await f.transport.close();
});

test('partial SCP safely repeats its chunk; completed chunk after lost acknowledgment is reused', async () => {
  for (const completed of [false, true]) {
    let uploads = 0, rechecks = 0;
    const f = fixture({ execute: async tool => { if (tool === 'scp' && ++uploads === 1) throw connectionError(); return { stdout: '' }; } });
    await f.transport.run('part0', 'scp', { source: '/tmp/bundle.part0', destination: '/tmp/owned/' },
      { ...options, recover: async () => { rechecks++; return completed; } });
    assert.equal(rechecks, 1); assert.equal(uploads, completed ? 1 : 2); await f.transport.close();
  }
});

test('timeout is retried within the phase deadline and exhaustion never grows the acceptance window', async () => {
  const f = fixture({ execute: async tool => { if (tool === 'scp') throw { killed: true, signal: 'SIGKILL', stdout: '' }; return { stdout: '' }; } });
  await assert.rejects(f.transport.run('part0', 'scp', { source: '/tmp/p', destination: '/tmp/owned/' }, options));
  assert.equal(f.calls.filter(c => c.tool === 'scp').length, 2);
  f.advance(239500);
  const before = f.calls.length;
  await assert.rejects(f.transport.run('part1', 'ssh', 'true', options), /TRANSPORT_BUDGET_EXHAUSTED/);
  assert.equal(f.calls.length, before);
  await f.transport.close();
});

test('connect retry exhaustion is global across all operations', async () => {
  const f = fixture({ execute: async (_, args) => { if (args.includes('-M')) throw connectionError(); return { stdout: '' }; } });
  await assert.rejects(f.transport.run('check', 'ssh', 'true', options), /TRANSPORT_RETRY_EXHAUSTED/);
  await assert.rejects(f.transport.run('check2', 'ssh', 'true', options), /TRANSPORT_RETRY_EXHAUSTED/);
  assert.equal(f.calls.filter(c => c.args.includes('-M')).length, 3); await f.transport.close();
});

test('native guest output is preserved and never blindly replayed after interruption or command failure', async () => {
  for (const error of [Object.assign(connectionError(), { stdout: '{"kind":"quotaEvidenceReady"}\n' }),
    { code: 1, stdout: '{"kind":"nativeAcceptanceCleanup","data":{"cleaned":true}}\n', stderr: '' }]) {
    let ran = 0;
    const f = fixture({ execute: async (_, args) => { if (args.at(-1) === 'driver') { ran++; throw error; } return { stdout: '' }; } });
    await assert.rejects(f.transport.run('native-runtime', 'ssh', 'driver', { ...options, idempotent: false }), actual => actual === error);
    assert.equal(ran, 1);
    await f.transport.run('upload-cleanup', 'ssh', 'cleanup', options); await f.transport.close();
  }
});

test('independent STOP cancellation prevents recovery and still closes the owned master', async () => {
  const f = fixture(); await f.transport.run('check', 'ssh', 'true', options);
  f.abort.abort(); const before = f.calls.length;
  await assert.rejects(f.transport.run('upload', 'scp', {}, options), /CANCELLED/);
  assert.equal(f.calls.length, before); await f.transport.close();
  assert(f.events.some(e => e.kind === 'transport-cleanup-passed'));
});

test('watchdog cancellation interrupts an in-flight transfer without reconnecting', async () => {
  const f = fixture({ execute: async (tool, args, opts) => {
    if (tool === 'scp') return new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(Object.assign(Error('aborted'), { code: 'ABORT_ERR' })), { once: true });
    });
    return { stdout: '' };
  } });
  const pending = f.transport.run('part0', 'scp', { source: '/tmp/p', destination: '/tmp/owned/' }, options);
  await new Promise(resolve => setImmediate(resolve)); f.abort.abort();
  await assert.rejects(pending, /aborted/);
  assert.equal(f.calls.filter(c => c.args.includes('-M')).length, 1);
  await f.transport.close();
});

test('a security rejection on an established connection blocks subsequent work and still attempts local master cleanup', async () => {
  const f = fixture({ execute: async (_, args) => {
    if (args.at(-1) === 'forbidden') throw { code: 255, stderr: 'Permission denied (publickey)' };
    return { stdout: '' };
  } });
  await f.transport.run('check', 'ssh', 'true', options);
  await assert.rejects(f.transport.run('check', 'ssh', 'forbidden', options));
  const before = f.calls.length;
  await assert.rejects(f.transport.run('more', 'ssh', 'true', options), /SSH_UNAUTHORIZED/);
  assert.equal(f.calls.length, before); await f.transport.close();
});

test('cleanup errors remain failures rather than acceptance success', async () => {
  const f = fixture({ execute: async (_, args) => { if (args.includes('exit')) throw { code: 1, stderr: 'unexpected cleanup error' }; return { stdout: '' }; } });
  await f.transport.run('check', 'ssh', 'true', options);
  await assert.rejects(f.transport.close(), /TRANSPORT_CLEANUP_FAILED/);
  assert(!f.events.some(e => e.kind === 'transport-cleanup-passed'));
});

test('reserved data timeout cannot trigger a destructive replay at the assembly boundary', async () => {
  const f = fixture({ execute: async (tool) => {
    if (tool === 'scp') throw Object.assign(Error('timeout'), { killed: true, signal: 'SIGKILL' });
    return { stdout: '' };
  } });
  await assert.rejects(f.transport.run('upload-part', 'scp', { source: '/tmp/part', destination: '/tmp/' },
    { deadline: 10000, timeout: 8000, idempotent: true, retryOnTimeout: false }), /timeout/);
  assert.equal(f.calls.filter(c => c.tool === 'scp').length, 1);
  assert.equal(f.transport.connections, 1);
});

test('controller uses one retry owner, reserves native time, and binds transport sources and readiness before START', () => {
  const source = fs.readFileSync(require('node:path').join(__dirname, 'acceptance-controller.cjs'), 'utf8');
  assert(!/\['compute', '(ssh|scp)'/.test(source));
  assert(!source.includes('retryPart('));
  assert(source.includes('start.requestedMonotonicMs+280000'));
  assert(source.includes('transportModuleSha256') && source.includes('identityPreviewSha256'));
  assert(source.includes('readinessModuleSha256') && source.includes('authorizationModuleSha256'));
  assert(source.indexOf('await waitForGuestBackend(') < source.indexOf("'authorize'],"));
  assert(source.indexOf("'authorize'],") < source.indexOf('await verifyNative(signal, api, start)'));
  assert(source.indexOf('verifyLocalIdentity(readiness)') < source.indexOf('const result = await runSession'));
  assert(source.indexOf('verifyMasterConfiguration(readiness, TARGET)') < source.indexOf('const result = await runSession'));
  assert(source.includes('finally { await transport.close(); }'));
});


test('private E2E transport uses one original deadline without extending native authorization', () => {
  const native = fixture(); native.advance(470000);
  assert.throws(() => native.transport.timeout(1500000, 20000), /TRANSPORT_BUDGET_EXHAUSTED/);
  const e2e = fixture({profile:'private-e2e'}); e2e.advance(1200000);
  assert.equal(e2e.transport.timeout(1500000, 300000),270000);
  e2e.advance(269001);
  assert.throws(() => e2e.transport.timeout(1800000, 10000), /TRANSPORT_BUDGET_EXHAUSTED/);
});
test('private E2E rejects short-lived credentials and unknown profiles before connections', () => {
  assert.throws(() => fixture({profile:'private-e2e',config:{...config(),keyExpiresAt:new Date(wall+1800000).toISOString()}}), /SSH_AUTHORIZATION_EXPIRED/);
  assert.throws(() => fixture({profile:'unbounded'}), /TRANSPORT_PROFILE_INVALID/);
});


test('a stale idle master is reconciled before dispatching a non-idempotent operation', async () => {
  let live=false, masters=0, mutations=0;
  const f=fixture({execute:async(_,args)=>{if(args.includes('-M')){masters++;live=true;}else if(args.includes('check')&&!live)throw Object.assign(Error('idle master'),{code:255,stderr:'Control socket connect: No such file or directory'});else if(args.at(-1)==='mutation')mutations++;return {stdout:''};}});
  await f.transport.run('initial','ssh','true',options);f.advance(180000);live=false;
  await f.transport.run('after-review','ssh','mutation',{...options,idempotent:false});
  assert.equal(masters,2);assert.equal(mutations,1);assert.equal(f.transport.connections,2);
  assert(f.events.some(x=>x.kind==='transport-master-stale'));
});

test('an uncertain non-idempotent command is never replayed and its failed generation is retired', async () => {
  let mutations=0;
  const f=fixture({execute:async(_,args)=>{if(args.at(-1)==='mutation'){mutations++;throw Object.assign(Error('closed'),{code:255,stderr:'Connection closed by UNKNOWN port 65535 token=secret-sentinel'});}return {stdout:''};}});
  await assert.rejects(f.transport.run('mutation','ssh','mutation',{...options,idempotent:false}));
  assert.equal(mutations,1);assert.equal(f.transport.connected,false);
  const event=f.events.find(x=>x.kind==='transport-operation-failed');assert.equal(event.data.stderrDiagnostic,'Connection closed by UNKNOWN port 65535');assert.match(event.data.stderrSha256,/^[a-f0-9]{64}$/);assert(!JSON.stringify(f.events).includes('secret-sentinel'));
  await f.transport.run('read-only-health','ssh','true',options);assert.equal(f.transport.connections,2);assert.equal(mutations,1);
});

test('socket diagnostics cannot expose arbitrary path suffixes',async()=>{const f=fixture({execute:async()=>{throw {code:255,stderr:'Control socket connect /tmp/secret-sentinel: No such file or directory'};}});await assert.rejects(f.transport.run('probe','ssh','true',options));assert(!JSON.stringify(f.events).includes('secret-sentinel'));assert(f.events.some(x=>x.data.stderrDiagnostic==='Control socket connect: No such file or directory'));});
