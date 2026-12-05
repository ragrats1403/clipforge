'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { summarizeBoot, waitForGuestBackend } = require('./acceptance-readiness.cjs');
const { probeIapBackend, iapArguments } = require('./acceptance-transport.cjs');
const target = { id: '1495688738560510510', project: 'inspiring-tower-423517-i6', zone: 'us-central1-a', name: 'clipforge-staging' };
function fixture(results, overrides = {}) {
  let elapsed = 0, index = 0;
  const events = [];
  return { events, options: { api: { get: async () => ({ id: target.id, status: 'RUNNING', lastStartTimestamp: 'boot' }) },
    clock: { monotonicMs: () => elapsed, wallNow: () => new Date(elapsed).toISOString(), sleep: async ms => { elapsed += ms; } },
    start: { requestedAt: new Date(0).toISOString(), requestedMonotonicMs: 0 }, target,
    signal: new AbortController().signal, assertHealthy: () => {}, record: (kind, data) => events.push({ kind, data }),
    readSerial: async () => ({ available: true, contents: 'Linux version fixture\nStarted OpenBSD Secure Shell server' }),
    probe: async () => { elapsed += 1000; return results[Math.min(index++, results.length-1)]; }, readinessMs: 16000,
    ...overrides } };
}
test('readiness requires actual TCP banner, rechecks boot state and retains original deadline', async () => {
  const f = fixture([{ ready: false, code: 'IAP_BACKEND_NOT_READY', cause: 'IAP_BACKEND_UNAVAILABLE' }, { ready: true, banner: 'SSH-2.0-fixture' }]);
  const proof = await waitForGuestBackend(f.options);
  assert.equal(proof.attempts, 2); assert.equal(proof.classification, 'TRANSIENT_STARTUP_RACE');
  assert.equal(proof.providerLastStart, 'boot'); assert.equal(proof.requestedAt, f.options.start.requestedAt);
  const deadlineOnly = fixture([{ ready: false, code: 'IAP_BACKEND_NOT_READY', cause: 'PROBE_DEADLINE' }, { ready: true, banner: 'SSH-2.0-fixture' }]);
  const uncertain = await waitForGuestBackend(deadlineOnly.options);
  assert.equal(uncertain.classification, 'UNKNOWN_GUEST_FAILURE'); assert.equal(uncertain.causeProven, false);
  const failed = fixture([{ ready: false, code: 'IAP_BACKEND_NOT_READY' }]);
  await assert.rejects(waitForGuestBackend(failed.options), /READINESS_EXHAUSTED/);
  assert.equal(failed.events.at(-1).data.classification, 'UNKNOWN_GUEST_FAILURE');
});
test('serial classifies only latest boot; security and integrity failures stop before authentication', async () => {
  assert.equal(summarizeBoot('Linux version old\nKernel panic\nLinux version new\nStarted OpenSSH').classification, 'UNKNOWN_GUEST_FAILURE');
  assert.equal(summarizeBoot('Linux version test\nFailed to start ssh.service').classification, 'SSHD_UNAVAILABLE');
  for (const text of ['Kernel panic', 'You are in emergency mode', 'EXT4-fs error']) {
    const f = fixture([], { readSerial: async () => ({ available: true, contents: 'Linux version test\n'+text }) });
    await assert.rejects(waitForGuestBackend(f.options), /VM_BOOT_FAILURE/);
  }
  const f = fixture([], { readSerial: async () => ({ available: true, contents: 'Linux version test\nStarted Docker Application Container Engine' }) });
  await assert.rejects(waitForGuestBackend(f.options), /UNEXPECTED_LEGACY/);
});
test('readiness never retries authorization or watchdog failures', async () => {
  for (const code of ['SSH_UNAUTHORIZED', 'SSH_AUTHORIZATION_EXPIRED', 'HOST_KEY_CHANGED', 'REMOTE_OPERATION_FAILED', 'METADATA_FINGERPRINT_CONFLICT']) {
    const f = fixture([{ ready: false, code }]);
    await assert.rejects(waitForGuestBackend(f.options), new RegExp(code));
    assert.equal(f.events.filter(e => e.kind === 'backend-readiness-probe').length, 1);
  }
  const unhealthy = fixture([], { assertHealthy: () => { throw Error('WATCHDOG_HEARTBEAT_STALE'); } });
  await assert.rejects(waitForGuestBackend(unhealthy.options), /WATCHDOG_HEARTBEAT_STALE/);
});
test('unauthenticated probe uses exact IAP argv, reads split banner and cleans process', async () => {
  let killed = false;
  const result = await probeIapBackend(target, { spawnProcess: (tool, args) => {
    assert.equal(tool, 'gcloud'); assert.deepEqual(args, iapArguments(target));
    assert(!args.some(x => /key|ssh-keys|metadata/.test(x)));
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { killed = true; setImmediate(() => child.emit('close')); };
    setImmediate(() => { child.stdout.write('SSH-2.'); child.stdout.write('0-test\r\n'); }); return child;
  } });
  assert(result.ready && killed); assert.equal(result.banner, 'SSH-2.0-test');
});
