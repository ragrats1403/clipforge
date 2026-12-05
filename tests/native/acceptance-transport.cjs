'use strict';
// Transport for the existing acceptance controller. No VM lifecycle or metadata
// mutation methods: only OpenSSH multiplexing and IAP start-iap-tunnel.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');

class TransportError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new TransportError(code); };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function iapArguments(target) {
  return ['compute', 'start-iap-tunnel', target.name, '22', '--listen-on-stdin',
    '--project='+target.project, '--zone='+target.zone, '--verbosity=warning', '--quiet'];
}

function probeIapBackend(target, { signal, timeout = 10000, spawnProcess = spawn } = {}) {
  // Read only the SSH identification banner. No SSH identity is offered and no
  // key/metadata command exists on this path. Real SSH later verifies the host.
  return new Promise(resolve => {
    if (signal?.aborted) { resolve({ ready: false, code: 'CANCELLED' }); return; }
    const child = spawnProcess('gcloud', iapArguments(target), { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', stderr = '', result, timer, killTimer;
    const finish = value => {
      if (result) return; result = value; clearTimeout(timer);
      child.stdin?.end(); child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1000);
    };
    const abort = () => finish({ ready: false, code: 'CANCELLED' });
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => finish({ ready: false, code: 'IAP_BACKEND_NOT_READY', cause: 'PROBE_DEADLINE' }), timeout);
    child.stdout?.on('data', chunk => {
      output = (output+chunk.toString()).slice(-8192);
      const banner = output.split('\n').map(x => x.replace(/\r$/, '')).find(x => /^SSH-2\.0-[\x20-\x7e]{1,160}$/.test(x));
      if (banner) finish({ ready: true, banner });
    });
    child.stderr?.on('data', chunk => { stderr = (stderr+chunk.toString()).slice(-16384); });
    child.on('error', () => finish({ ready: false, code: 'IAP_PROBE_LAUNCH_FAILED' }));
    child.on('close', () => {
      clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', abort);
      const code = classify({ code: 255, stderr });
      resolve(result ?? { ready: false, code: transient(code) ? 'IAP_BACKEND_NOT_READY' : code, cause: code });
    });
  });
}

function classify(error) {
  const stderr = typeof error?.stderr === 'string' ? error.stderr : '';
  if (error instanceof TransportError) return error.code;
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(stderr)) return 'HOST_KEY_CHANGED';
  if (/expired|expiration/i.test(stderr)) return 'SSH_AUTHORIZATION_EXPIRED';
  if (/Permission denied|not authorized|PERMISSION_DENIED|403 Forbidden|reauthentication|invalid_grant|no active account|valid credentials/i.test(stderr)) return 'SSH_UNAUTHORIZED';
  if (/fingerprint.*(mismatch|does not match)|conditionNotMet|412 Precondition/i.test(stderr)) return 'METADATA_FINGERPRINT_CONFLICT';
  if (/Multiple concurrent mutations|ABORTED:|409 Conflict/i.test(stderr)) return 'UNEXPECTED_METADATA_MUTATION';
  if (/failed to connect to backend|4003|Connection refused/i.test(stderr)) return 'IAP_BACKEND_UNAVAILABLE';
  if (/Connection timed out|connect.*timed out/i.test(stderr)) return 'CONNECT_TIMEOUT';
  if (error?.killed || error?.signal === 'SIGKILL' || error?.code === 'ETIMEDOUT') return 'TRANSFER_TIMEOUT';
  if (/Connection reset|Broken pipe|Connection closed|mux_client|Control socket connect|No such file or directory/i.test(stderr) && error?.code === 255) return 'IAP_INTERRUPTED';
  if (error?.code === 'ABORT_ERR') return 'CANCELLED';
  return 'REMOTE_OPERATION_FAILED';
}
const transient = code => ['IAP_BACKEND_UNAVAILABLE', 'CONNECT_TIMEOUT', 'IAP_INTERRUPTED', 'TRANSFER_TIMEOUT'].includes(code);
function sshDiagnostic(text) {
  const patterns = [/Connection closed by UNKNOWN port [0-9]+/, /Connection reset by peer/, /Broken pipe/, /Control socket connect[^\r\n]*?(?:No such file or directory|Connection refused)/, /Permission denied \(publickey\)/, /Host key verification failed/, /kex_exchange_identification: Connection closed by remote host/];
  return patterns.map(pattern => String(text ?? '').match(pattern)?.[0]).filter(Boolean).map(line => line.startsWith('Control socket connect') ? 'Control socket connect: '+(line.includes('No such file or directory') ? 'No such file or directory' : 'Connection refused') : line).join('\n').slice(0, 2048);
}
const details = error => ({ exitCode: typeof error?.code === 'number' ? error.code :
  ['ETIMEDOUT', 'ABORT_ERR', 'ENOENT'].includes(error?.code) ? error.code : null,
  signal: ['SIGKILL', 'SIGTERM'].includes(error?.signal) ? error.signal : null,
  stdoutBytes: typeof error?.stdout === 'string' ? Buffer.byteLength(error.stdout) : 0,
  stderrBytes: typeof error?.stderr === 'string' ? Buffer.byteLength(error.stderr) : 0,
  stderrDiagnostic: sshDiagnostic(error?.stderr),
  stderrSha256: typeof error?.stderr === 'string' ? sha(error.stderr) : null });

function ownedSocket(socket, uid, files = fs) {
  let value;
  try { value = files.lstatSync(socket); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!value.isSocket() || value.uid !== uid) fail('TRANSPORT_SOCKET_UNSAFE');
  return true;
}

function launchMaster(executable, args, { signal, timeout }) {
  // OpenSSH -f forks after authentication. Its background master can retain the
  // stderr pipe, so execFile's close callback is not a readiness signal. Resolve
  // the foreground parent's successful exit; drain bounded stderr in memory.
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new TransportError('CANCELLED')); return; }
    const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '', settled = false, exitCode;
    const finish = error => {
      if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (error) reject(Object.assign(error, { stderr, stdout: '' })); else resolve({ stdout: '' });
    };
    const abort = () => { child.kill('SIGKILL'); finish(Object.assign(Error('CANCELLED'), { code: 'ABORT_ERR' })); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(Object.assign(Error('CONNECT_TIMEOUT'), { code: 'ETIMEDOUT', signal: 'SIGKILL' })); }, timeout);
    child.stderr.on('data', chunk => { stderr = (stderr+chunk.toString()).slice(-16384); });
    child.on('error', finish);
    child.on('exit', code => {
      exitCode = code;
      if (code === 0) finish(); // Intentionally do not await inherited-pipe EOF.
    });
    child.on('close', () => { if (exitCode !== 0) finish(Object.assign(Error('SSH_MASTER_FAILED'), { code: exitCode })); stderr = ''; });
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function validateReadiness(config, target, now = Date.now(), requiredUntil = now+900000) {
  if (config?.version !== 1 || config.project !== target.project || config.zone !== target.zone ||
      config.instanceId !== target.id || config.instance !== target.name) fail('TRANSPORT_TARGET_MISMATCH');
  if (!['os-login', 'instance-metadata'].includes(config.authorizationSource) || config.authorizationVerified !== true) fail('SSH_AUTHORIZATION_REQUIRED');
  if (!(config.keyPermanent === true && config.keyExpiresAt === null) &&
      (!Number.isFinite(Date.parse(config.keyExpiresAt)) || Date.parse(config.keyExpiresAt) < requiredUntil)) fail('SSH_AUTHORIZATION_EXPIRED');
  const checked = Date.parse(config.checkedAt);
  if (!Number.isFinite(checked) || now-checked < 0 || now-checked > 300000) fail('TRANSPORT_READINESS_STALE');
  if (!/^[a-z_][a-z0-9_-]{0,63}$/.test(config.username) || config.username === 'root') fail('SSH_IDENTITY_INVALID');
  for (const field of ['keyFile', 'publicKeyFile', 'knownHostsFile']) {
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(config[field]) || config[field].split('/').includes('..')) fail('TRANSPORT_PATH_INVALID');
  }
  for (const field of ['publicKeySha256', 'knownHostsSha256']) if (!/^[a-f0-9]{64}$/.test(config[field])) fail('TRANSPORT_HASH_REQUIRED');
  if (typeof config.metadataFingerprint !== 'string' || !config.metadataFingerprint) fail('METADATA_FINGERPRINT_REQUIRED');
  return config;
}

function verifyLocalIdentity(config) {
  for (const field of ['keyFile', 'publicKeyFile', 'knownHostsFile']) {
    const stat = fs.lstatSync(config[field]);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() ||
        (stat.mode & (field === 'keyFile' ? 0o077 : 0o022))) fail('SSH_IDENTITY_FILE_UNSAFE');
  }
  if (sha(fs.readFileSync(config.publicKeyFile)) !== config.publicKeySha256 ||
      sha(fs.readFileSync(config.knownHostsFile)) !== config.knownHostsSha256) fail('SSH_IDENTITY_CHANGED');
  const derived = require('node:child_process').execFileSync('ssh-keygen', ['-y', '-P', '', '-f', config.keyFile],
    { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (derived.trim().split(/\s+/).slice(0,2).join(' ') !== fs.readFileSync(config.publicKeyFile, 'utf8').trim().split(/\s+/).slice(0,2).join(' ')) fail('SSH_IDENTITY_CHANGED');
}

function commandPlan(config, target, socket) {
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(socket) || socket.length > 100) fail('CONTROL_SOCKET_PATH_INVALID');
  const host = config.username+'@compute.'+target.id;
  const options = ['-F', '/dev/null', '-o', 'ControlPath='+socket, '-i', config.keyFile,
    '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
    '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no',
    '-o', 'PubkeyAuthentication=yes', '-o', 'PreferredAuthentications=publickey',
    '-o', 'NumberOfPasswordPrompts=0', '-o', 'RequestTTY=no',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile='+config.knownHostsFile,
    '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'HostKeyAlias=compute.'+target.id,
    '-o', 'CheckHostIP=no', '-o', 'UpdateHostKeys=no', '-o', 'ConnectionAttempts=1',
    '-o', 'ConnectTimeout=15', '-o', 'ControlMaster=no', '-o', 'ControlPersist=10800', '-o', 'ProxyCommand=false'];
  // Only this initial master command starts IAP. No gcloud SSH/SCP command can
  // enter the operation path, so it cannot provision keys or update metadata.
  const proxy = 'gcloud '+iapArguments(target).join(' ');
  // -M is the sole master selector. Combining ControlMaster=yes with -M
  // changes OpenSSH to interactive "ask" mode, which denies unattended slaves
  // (including -O exit), even after successful authentication and -O check.
  const master = options.filter((value, index) => value !== 'ControlMaster=no' &&
    !(value === '-o' && options[index+1] === 'ControlMaster=no'));
  master[master.indexOf('ProxyCommand=false')] = 'ProxyCommand='+proxy;
  master.push('-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=2', '-f', '-M', '-N', host);
  return { host, options, master, control: action => [...options, '-O', action, host],
    ssh: command => [...options, '-T', host, command],
    // Identical options for SSH and SCP; no positional removal of SSH-only flags.
    scp: (source, destination) => [...options, source, host+':'+destination] };
}

function verifyMasterConfiguration(config, target, parse = (args =>
  require('node:child_process').execFileSync('ssh', ['-G', ...args],
    { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))) {
  return verifyCommandConfiguration(config, target, '/tmp/cf-mux-preflight/master', parse);
}

function verifyCommandConfiguration(config, target, socket, parse = (args =>
  require('node:child_process').execFileSync('ssh', ['-G', ...args],
    { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })), plan = commandPlan(config, target, socket)) {
  const expectedProxy = commandPlan(config, target, socket).master.find(x => x.startsWith('ProxyCommand=')).slice('ProxyCommand='.length);
  const variants = { master: plan.master, ssh: plan.ssh('true'), scp: [...plan.options, plan.host] };
  const proof = {};
  for (const [kind, values] of Object.entries(variants)) {
    const args = [...values], settings = new Set();
    // Reject conflicting selectors, including duplicate -M which enables ask.
    if (args.filter(x => x === '-M').length !== (kind === 'master' ? 1 : 0)) fail('SSH_MASTER_CONFIGURATION_INVALID');
    for (let index = 0; index < args.length; index++) {
      if (args[index] !== '-o') continue;
      const name = args[index+1].split('=')[0].toLowerCase();
      if (settings.has(name) || (kind === 'master' && name === 'controlmaster')) fail('SSH_MASTER_CONFIGURATION_INVALID');
      settings.add(name);
    }
    // -G is configuration-only: no tunnel, authentication or identity mutation.
    if (process.platform === 'win32') args[args.indexOf('/dev/null')] = 'NUL';
    let output;
    try { output = parse(args); } catch { fail('SSH_MASTER_CONFIGURATION_INVALID'); }
    const actual = {};
    for (const line of output.split(/\r?\n/)) {
      const space = line.indexOf(' ');
      if (space < 1) continue;
      const key = line.slice(0, space), value = line.slice(space+1);
      (actual[key] ??= []).push(value);
    }
    const one = key => actual[key]?.length === 1 ? actual[key][0] : undefined;
    const matches = (key, expected) => {
      const value = one(key);
      if (expected instanceof RegExp ? !expected.test(value ?? '') : value !== expected) fail('SSH_MASTER_CONFIGURATION_INVALID');
    };
    for (const key of ['batchmode', 'identitiesonly', 'pubkeyauthentication', 'stricthostkeychecking']) matches(key, /^(yes|true)$/);
    for (const key of ['passwordauthentication', 'kbdinteractiveauthentication', 'checkhostip', 'updatehostkeys', 'requesttty']) matches(key, /^(no|false)$/);
    matches('controlmaster', kind === 'master' ? /^(yes|true)$/ : /^(no|false)$/);
    matches('controlpath', socket); matches('controlpersist', '10800');
    matches('identityagent', 'none'); matches('identityfile', config.keyFile);
    matches('preferredauthentications', 'publickey'); matches('numberofpasswordprompts', '0');
    matches('userknownhostsfile', config.knownHostsFile); matches('globalknownhostsfile', '/dev/null');
    matches('hostkeyalias', 'compute.'+target.id); matches('user', config.username);
    matches('hostname', 'compute.'+target.id); matches('proxycommand', kind === 'master' ? expectedProxy : 'false');
    proof[kind] = Object.fromEntries(Object.keys(actual).filter(key => [
      'controlmaster', 'controlpath', 'controlpersist', 'batchmode', 'proxycommand', 'identityfile', 'identityagent',
      'identitiesonly', 'preferredauthentications', 'passwordauthentication', 'kbdinteractiveauthentication',
      'stricthostkeychecking', 'userknownhostsfile', 'globalknownhostsfile', 'hostkeyalias', 'requesttty',
    ].includes(key)).map(key => [key, one(key)]));
  }
  return proof;
}

function transportEnvelope(profile) {
  if (!['native-acceptance', 'private-e2e', 'private-development'].includes(profile)) fail('TRANSPORT_PROFILE_INVALID');
  return profile === 'private-development' ? { expiry: 4500000, transport: 4400000 } : profile === 'private-e2e' ? { expiry: 2100000, transport: 1470000 } : { expiry: 900000, transport: 470000 };
}

class SessionTransport {
  constructor({ config, target, execute, record = () => {}, signal, started, now = () => performance.now(),
                sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random,
                wallNow = Date.now, verifyIdentity = verifyLocalIdentity, socketDirectory, startMaster = launchMaster, profile = 'native-acceptance' }) {
    if (!['native-acceptance', 'private-e2e', 'private-development'].includes(profile)) fail('TRANSPORT_PROFILE_INVALID');
    const envelope = transportEnvelope(profile);
    validateReadiness(config, target, wallNow(), Date.parse(started.requestedAt)+envelope.expiry);
    verifyIdentity(config);
    this.config = config; this.target = target; this.execute = execute; this.record = record;
    this.signal = signal; this.started = started; this.now = now; this.sleep = sleep; this.random = random;
    this.sessionDeadline = (started.requestedMonotonicMs ?? now())+envelope.transport;
    this.wallNow = wallNow; this.verifyIdentity = verifyIdentity;
    this.startMaster = startMaster;
    this.root = socketDirectory ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cf-mux-'));
    if (!socketDirectory) fs.chmodSync(this.root, 0o700);
    this.ownsRoot = !socketDirectory;
    this.plan = commandPlan(config, target, path.posix.join(this.root, 'master'));
    this.connected = false; this.connecting = null; this.connections = 0; this.generation = 0;
    this.generationAbort = new AbortController(); this.closed = false; this.fatal = null;
  }
  timeout(deadline, requested) {
    if (!Number.isFinite(deadline) || !Number.isFinite(requested) || requested <= 0) fail('TRANSPORT_DEADLINE_REQUIRED');
    if (this.closed || this.signal.aborted) fail('CANCELLED');
    if (this.fatal) fail(this.fatal);
    const remaining = Math.floor(Math.min(deadline, this.sessionDeadline)-this.now());
    if (remaining < 1000) fail('TRANSPORT_BUDGET_EXHAUSTED');
    return Math.min(requested, remaining);
  }
  async backoff(attempt, deadline) {
    const delay = Math.min(2000, 250*2**attempt)+Math.floor(this.random()*250);
    if (deadline-this.now() < delay+1000) fail('TRANSPORT_BUDGET_EXHAUSTED');
    await this.sleep(delay);
    this.timeout(deadline, 1000);
  }
  async connect(deadline) {
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      if (this.connected) {
        try {
          await this.execute('ssh', this.plan.control('check'), { signal: this.signal, timeout: this.timeout(deadline, 3000), killSignal: 'SIGKILL', maxBuffer: 16384 });
          return;
        } catch (error) {
          const code = classify(error); this.record('transport-master-stale', { code, ...details(error) });
          if (!transient(code)) { this.fatal = code; throw new TransportError(code); }
          this.connected = false; this.generationAbort.abort();
        }
      }
      while (this.connections < 3) {
        this.verifyIdentity(this.config);
        if (!this.config.keyPermanent && Date.parse(this.config.keyExpiresAt) < this.wallNow()+30000) fail('SSH_AUTHORIZATION_EXPIRED');
        this.connections++;
        try {
          // Exit any previous owned master before reusing its socket path.
          if (this.connections > 1) await this.exitMaster();
          await this.startMaster('ssh', this.plan.master, { signal: this.signal, timeout: this.timeout(deadline, 20000) });
          await this.execute('ssh', this.plan.control('check'), { signal: this.signal, timeout: this.timeout(deadline, 3000), killSignal: 'SIGKILL', maxBuffer: 16384 });
          this.generation++; this.generationAbort = new AbortController(); this.connected = true;
          this.record('transport-connected', { generation: this.generation, attempts: this.connections }); return;
        } catch (error) {
          const code = classify(error); this.record('transport-connect-failed', { code, attempt: this.connections, ...details(error) });
          if (!transient(code)) { this.fatal = code; throw new TransportError(code); }
          if (this.connections >= 3) fail('TRANSPORT_RETRY_EXHAUSTED');
          await this.backoff(this.connections-1, deadline);
        }
      }
      fail('TRANSPORT_RETRY_EXHAUSTED');
    })();
    try { await this.connecting; } finally { this.connecting = null; }
  }
  async run(stage, kind, payload, { deadline, timeout, input = '', channel, idempotent = false, signal = this.signal, recover, retryOnTimeout = true } = {}) {
    if (!['ssh', 'scp'].includes(kind)) fail('TRANSPORT_OPERATION_INVALID');
    for (let attempt = 0; attempt < 2; attempt++) {
      this.timeout(deadline, timeout);
      if (signal.aborted) fail('CANCELLED');
      await this.connect(deadline);
      const generation = this.generation, group = this.generationAbort;
      const args = kind === 'ssh' ? this.plan.ssh(payload) : this.plan.scp(payload.source, payload.destination);
      const began = this.now();
      try {
        if (attempt && recover && await recover()) {
          this.record('transport-operation-reused', { stage }); return { stdout: '' };
        }
        const result = await this.execute(kind, args, { signal: AbortSignal.any([this.signal, signal, group.signal]),
          timeout: this.timeout(deadline, timeout), killSignal: 'SIGKILL', maxBuffer: 262144 }, input, channel);
        this.record('transport-operation-complete', { stage, elapsedMs: this.now()-began }); return result;
      } catch (error) {
        const code = signal.aborted || this.signal.aborted ? 'CANCELLED' : group.signal.aborted ? 'IAP_INTERRUPTED' : classify(error);
        const partialOutput = typeof error.stdout === 'string' && error.stdout.length > 0;
        this.record('transport-operation-failed', { stage, code, attempt, partialOutput, ...details(error) });
        if (!transient(code)) {
          if (['HOST_KEY_CHANGED', 'SSH_UNAUTHORIZED', 'SSH_AUTHORIZATION_EXPIRED', 'METADATA_FINGERPRINT_CONFLICT', 'UNEXPECTED_METADATA_MUTATION'].includes(code)) {
            this.fatal = code; this.generationAbort.abort();
          }
          throw error; // Preserve guest stdout for the existing diagnostic/fence path.
        }
        if (generation === this.generation && this.connected) { this.connected = false; group.abort(); }
        if (!idempotent || partialOutput || attempt || this.signal.aborted || (code === 'TRANSFER_TIMEOUT' && !retryOnTimeout)) throw error;
        await this.backoff(attempt, deadline);
      }
    }
  }
  async exitMaster() {
    // A missing/dead owned socket is normal after IAP interruption. Authentication
    // or host-key errors are never ignored by connection/operation recovery.
    const socket = path.posix.join(this.root, 'master');
    const uid = process.getuid?.() ?? null;
    ownedSocket(socket, uid);
    try { await this.execute('ssh', this.plan.control('exit'), { timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 16384 }); }
    catch (error) { if (!/Control socket connect|No such file|Connection refused/i.test(error.stderr ?? '')) throw new TransportError('TRANSPORT_CLEANUP_FAILED'); }
    if (ownedSocket(socket, uid)) {
      await this.sleep(50);
      if (ownedSocket(socket, uid)) {
        let dead = false;
        try { await this.execute('ssh', this.plan.control('check'), { timeout: 1000, killSignal: 'SIGKILL', maxBuffer: 16384 }); }
        catch (error) { if (/Control socket connect|No such file|Connection refused/i.test(error.stderr ?? '')) dead = true; }
        if (!dead) fail('TRANSPORT_CLEANUP_FAILED');
        // A killed master can leave a stale pathname. Never let OpenSSH fall
        // back to a non-multiplexed session because bind found that pathname.
        if (ownedSocket(socket, uid)) fs.unlinkSync(socket);
      }
    }
  }
  async close() {
    this.closed = true; this.generationAbort.abort();
    await this.exitMaster();
    if (this.ownsRoot) {
      fs.rmdirSync(this.root);
    }
    this.record('transport-cleanup-passed', true);
  }
}

module.exports = { transportEnvelope, SessionTransport, TransportError, classify, transient, validateReadiness, verifyLocalIdentity, verifyMasterConfiguration, verifyCommandConfiguration, commandPlan, launchMaster, ownedSocket, iapArguments, probeIapBackend };
