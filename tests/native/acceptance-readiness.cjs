'use strict';
// Diagnostic-first stage of the existing acceptance controller. No VM start,
// policy writes, key registration or transport fallback occurs in this module.
const crypto = require('node:crypto');

function summarizeBoot(contents) {
  // eslint-disable-next-line no-control-regex -- Serial logs contain ANSI ESC sequences that must be stripped.
  const clean = contents.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  const marker = clean.lastIndexOf('Linux version');
  const latest = marker >= 0 ? clean.slice(marker) : '';
  const patterns = {
    kernelPanic: /kernel panic/i, emergency: /emergency mode|you are in emergency/i,
    filesystemFailure: /EXT4-fs error|I\/O error|failed to mount|dependency failed for.*file system/i,
    outOfMemory: /out of memory|oom-killer/i,
    sshFailed: /failed to start.*(?:ssh|secure shell)|ssh(?:d)?\.service.*failed/i,
    sshStarted: /started.*(?:OpenSSH|OpenBSD Secure Shell|ssh\.service)|listening on.*port 22/i,
    guestAgentFailed: /(?:google.*guest|guest.*agent).*failed/i,
    legacyStarted: /started.*(?:docker application container|containerd container runtime|ollama)/i,
  };
  const indicators = Object.keys(patterns).filter(key => patterns[key].test(latest));
  let classification = 'UNKNOWN_GUEST_FAILURE';
  if (indicators.some(x => ['kernelPanic', 'emergency', 'filesystemFailure', 'outOfMemory'].includes(x))) classification = 'VM_BOOT_FAILURE';
  else if (indicators.includes('sshFailed') && !indicators.includes('sshStarted')) classification = 'SSHD_UNAVAILABLE';
  return { latestBootMarkerSeen: marker >= 0, classification, indicators,
    serialSha256: crypto.createHash('sha256').update(contents).digest('hex') };
}

async function waitForGuestBackend({ api, clock, start, target, signal, readSerial, probe, record, assertHealthy,
  readinessMs = 110000, pollMs = 5000 }) {
  const deadline = start.requestedMonotonicMs+readinessMs;
  let attempts = 0, previousSerial, backendRefusalObserved = false, lastBoot = { classification: 'UNKNOWN_GUEST_FAILURE', indicators: [] };
  while (!signal.aborted && clock.monotonicMs() < deadline) {
    assertHealthy();
    const vm = await api.get(AbortSignal.any([signal, AbortSignal.timeout(10000)]));
    if (vm.id !== target.id || ['STOPPING', 'TERMINATED'].includes(vm.status)) throw Error('READINESS_VM_NOT_RUNNING');
    if (vm.status !== 'RUNNING') throw Error('READINESS_VM_STATE_CHANGED');
    const serial = await readSerial(AbortSignal.any([signal, AbortSignal.timeout(5000)]));
    if (serial.available) {
      lastBoot = summarizeBoot(serial.contents);
      if (lastBoot.serialSha256 !== previousSerial) { record('boot-diagnostics', lastBoot); previousSerial = lastBoot.serialSha256; }
      if (lastBoot.indicators.includes('legacyStarted')) throw Error('UNEXPECTED_LEGACY_WORKLOAD');
      if (lastBoot.classification === 'VM_BOOT_FAILURE') throw Error('VM_BOOT_FAILURE');
    } else record('serial-unavailable', { status: serial.status });
    const remaining = deadline-clock.monotonicMs();
    if (remaining < 1000) break;
    const result = await probe({ signal, timeout: Math.min(10000, remaining) }); attempts++;
    backendRefusalObserved ||= result.cause === 'IAP_BACKEND_UNAVAILABLE';
    record('backend-readiness-probe', { attempt: attempts, ready: result.ready, code: result.code, cause: result.cause });
    if (result.ready) {
      const proof = { version: 1, instanceId: target.id, project: target.project, zone: target.zone, instance: target.name,
        requestedAt: start.requestedAt, providerLastStart: vm.lastStartTimestamp, checkedAt: clock.wallNow(),
        banner: result.banner, attempts, outcome: 'BACKEND_AVAILABLE',
        classification: backendRefusalObserved ? 'TRANSIENT_STARTUP_RACE' : 'UNKNOWN_GUEST_FAILURE',
        causeProven: backendRefusalObserved, boot: lastBoot };
      record('backend-ready', proof); return proof;
    }
    if (result.code !== 'IAP_BACKEND_NOT_READY') throw Error(result.code);
    // A readiness poll, not an assumed boot delay. Re-read boot progress and
    // provider state before every bounded unauthenticated TCP probe.
    const pause = Math.min(pollMs, deadline-clock.monotonicMs());
    if (pause > 0) await clock.sleep(pause);
  }
  record('backend-unavailable', { attempts, classification: lastBoot.classification, boot: lastBoot });
  throw Error('IAP_BACKEND_READINESS_EXHAUSTED');
}

module.exports = { summarizeBoot, waitForGuestBackend };
