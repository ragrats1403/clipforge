"""Cloud Shell gates and stopped-only safeguard restoration; never starts a VM."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile
import os
import re
import stat

PROJECT = 'inspiring-tower-423517-i6'
ZONE = 'us-central1-a'
NAME = 'clipforge-staging'
SESSION = os.environ.get('NATIVE_ACCEPTANCE_SESSION', 'e839a1d7c6420fb5')
if not re.fullmatch('[a-f0-9]{16}', SESSION):
    raise RuntimeError('INVALID_ACCEPTANCE_SESSION')
BUNDLE = '9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c'
ROOT = Path.home() / ('clipforge-native-acceptance-'+SESSION)
PRIOR = Path.home() / 'clipforge-p3-final-20261031'


def need(value, code):
    if not value:
        raise RuntimeError(code)


def require_native_binding(manifest, driver):
    proof = manifest.get('nativeAcceptancePolicy', {})
    need(proof.get('memoryBytes') == 268435456 and proof.get('pids') == 16 and
         proof.get('driverSha256') == digest(driver) and
         manifest.get('acceptanceHarnessSourceFiles', {}).get('harness/acceptance_guest.py') == digest(driver),
         'NATIVE_RESOURCE_POLICY_UNBOUND')


def require_thread_compatibility(portable, manifest, source_root):
    """Bind the real local thread gate to the exact next native image/archive."""
    need(manifest.get('executorThreadPolicy', {}).get('id') == 'musl-pthread-exact-flags-v1' and
         manifest['executorThreadPolicy'].get('cloneFlags') == '0x7d0f00', 'THREAD_POLICY_MANIFEST_REQUIRED')
    proof = portable.get('threadCompatibility', {})
    image = next(row for row in manifest['images'] if row['role'] == 'executor')
    need(proof.get('passed') is True and proof.get('cleanupPassed') is True and
         proof.get('executorImage') == manifest['executorImage'] == image['id'] and
         proof.get('imageId') == image['sourceStoreId'] and
         proof.get('imageArchiveSha256') == manifest['imageArchive']['sha256'], 'THREAD_COMPATIBILITY_PROOF_REQUIRED')
    sources = proof.get('sourceFiles', {})
    required = ('workers/media-isolation/executor.py', 'prototypes/native-xfs/verify.py',
                'tests/native/executor_thread_checks.py', 'tests/native/run_executor_operation.py')
    need(all(sources.get(name) == hashlib.sha256((source_root/name).read_bytes()).hexdigest() for name in required),
         'THREAD_COMPATIBILITY_SOURCE_CHANGED')
    cases = proof.get('cases', {}); proxy = cases.get('proxy', {}); kernel = cases.get('kernel', {})
    need(proxy.get('executorExitCode') == 0 and (proxy.get('artifactBytes') or 0) > 0 and
         all(kernel.get(key) is True for key in ('pthreadCreation', 'networkDenied', 'outsideFilesystemDenied',
                                                'sealedInputWriteDenied', 'pidExhaustionVerified')) and
         kernel.get('peakPids') == kernel.get('pidsMax') == 16 and kernel.get('finalPids') == 1 and
         kernel.get('namespaceAndProcessClonesDenied') == 11 and kernel.get('clone3Errno') == 1 and
         all(key+' 0' in str(kernel.get('memoryEvents', '')).splitlines() for key in ('max', 'oom', 'oom_kill')) and
         cases.get('probe', {}).get('ffprobeThreadCreationDenied') is True and
         cases.get('corrupt', {}).get('executorExitCode') not in (None, 0) and not cases['corrupt'].get('artifactBytes'),
         'THREAD_COMPATIBILITY_CASES_INCOMPLETE')


def command(*args):
    return subprocess.check_output(['gcloud', *args, '--project='+PROJECT, '--quiet'], timeout=40)


def read(*args):
    return json.loads(command(*args, '--format=json'))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def latest_containment(stages):
    return any(line.get('kind') == 'initial-containment' and isinstance(line.get('data'), list) and
               any(isinstance(item, dict) and item.get('kind') == 'containmentChecksPassed' and item.get('data') is True
                   for item in line['data']) for line in stages)


def require_transport_only_stopped_boot(vm, final, preservation, cleanup, stages):
    """Bind the intervening ask-mode failure; never treat it as fresh guest proof."""
    need(final.get('state') == 'TERMINATED' and final.get('startCount') == 1 and
         final.get('verifier', {}).get('verificationPassed') is False and
         preservation.get('status') == 'TERMINATED' and
         preservation.get('lastStartTimestamp') == vm.get('lastStartTimestamp') == '2026-11-03T04:27:42.077-08:00' and
         preservation.get('lastStopTimestamp') == vm.get('lastStopTimestamp') == '2026-11-03T04:29:04.039-08:00',
         'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE')
    failures = [x.get('data', {}) for x in stages if x.get('kind') == 'transport-operation-failed']
    need(len(failures) == 1 and failures[0].get('stage') == 'initial-containment' and
         failures[0].get('code') == 'SSH_UNAUTHORIZED' and failures[0].get('exitCode') == 255 and
         failures[0].get('stdoutBytes') == 0 and failures[0].get('partialOutput') is False and
         not any(x.get('kind') in ('transport-operation-complete', 'guest-stream', 'initial-containment', 'upload-preparation') for x in stages) and
         cleanup.get('state') == 'TERMINATED' and cleanup.get('keyRemoved') is True and
         cleanup.get('guestCommandsCompleted') == 0 and cleanup.get('nativeRan') is False and
         cleanup.get('ownedSocketDirectoryAbsent') is True and cleanup.get('ownedTransportProcesses') == [],
         'TRANSPORT_ONLY_BOOT_UNPROVEN')


def require_backend_only_stopped_boot(vm, final, preservation, cleanup, stages):
    need(final.get('state') == 'TERMINATED' and final.get('startCount') == 1 and
         final.get('verifier', {}).get('verificationPassed') is False and preservation.get('status') == 'TERMINATED' and
         vm.get('lastStartTimestamp') == preservation.get('lastStartTimestamp') == '2026-11-04T02:04:43.264-08:00' and
         vm.get('lastStopTimestamp') == preservation.get('lastStopTimestamp') == '2026-11-04T02:07:27.471-08:00',
         'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE')
    need(not any(x.get('kind') in ('transport-operation-complete', 'guest-stream', 'initial-containment', 'upload-preparation') for x in stages) and
         any(x.get('kind') == 'transport-cleanup-passed' and x.get('data') is True for x in stages) and
         cleanup.get('state') == 'TERMINATED' and cleanup.get('keyRemoved') is True and
         cleanup.get('nativeRan') is False and cleanup.get('completedGuestCommands') == 0 and
         cleanup.get('transportCleanupPassed') is True and cleanup.get('ownedTransportProcesses') == [], 'TRANSPORT_ONLY_BOOT_UNPROVEN')


def require_clean_upload_stopped_boot(vm, final, preservation, cleanup, stages):
    """Bind the completed diagnostic/upload-only boot; never renew its start."""
    need(final.get('state') == 'TERMINATED' and final.get('startCount') == 1 and
         final.get('verifier', {}).get('verificationPassed') is False and preservation.get('status') == 'TERMINATED' and
         vm.get('lastStartTimestamp') == preservation.get('lastStartTimestamp') == '2026-11-04T03:09:46.451-08:00' and
         vm.get('lastStopTimestamp') == preservation.get('lastStopTimestamp') == '2026-11-04T03:14:19.803-08:00',
         'INTERVENING_BOOT_INVALIDATES_MASK_EVIDENCE')
    allowed = {'initial-containment', 'prepare-upload', 'upload-cleanup', *('check-bundle.part'+str(i) for i in range(4))}
    need(latest_containment(stages) and
         not any(x.get('kind') == 'guest-stream' for x in stages) and
         all(x.get('data', {}).get('stage') in allowed for x in stages if x.get('kind') == 'transport-operation-complete') and
         all(any(x.get('kind') == kind and x.get('data') is True for x in stages)
             for kind in ('upload-cleanup-passed', 'transport-cleanup-passed')) and
         cleanup.get('state') == 'TERMINATED' and cleanup.get('keyRemoved') is True and
         cleanup.get('nativeRan') is False and cleanup.get('bundleAssembled') is False and
         cleanup.get('uploadCleanupPassed') is True and cleanup.get('transportCleanupPassed') is True and
         cleanup.get('ownedProcesses') == [], 'CLEAN_UPLOAD_BOOT_UNPROVEN')


def require_controller_pin_refresh(baseline, current, baseline_hash, current_hash):
    need(hashlib.sha256(baseline).hexdigest() == baseline_hash and
         hashlib.sha256(current).hexdigest() == current_hash, 'CONTROLLER_PIN_SOURCE_MISMATCH')
    old = b"const BUNDLE = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522';"
    new = ("const BUNDLE = '"+BUNDLE+"';").encode()
    candidate = baseline.replace(old, new)
    if candidate != current and b'function acceptancePassed(' in candidate:
        start, end = candidate.index(b'function acceptancePassed('), candidate.index(b'function failureClass(')
        fresh_start, fresh_end = current.index(b'function acceptancePassed('), current.index(b'function failureClass(')
        revised = current[fresh_start:fresh_end]
        need(hashlib.sha256(revised).hexdigest() == 'c70d06a21109e7f558b9974141da13a23d6b6b88e2f14b2da75e2f9608a48332', 'UNREVIEWED_ACCEPTANCE_PREDICATE')
        candidate = candidate[:start]+revised+candidate[end:]
    if candidate != current and b'function failureClass(' in candidate:
        start, end = candidate.index(b'function failureClass('), candidate.index(b'function nativeBudget(')
        fresh_start, fresh_end = current.index(b'function failureClass('), current.index(b'function nativeBudget(')
        revised = current[fresh_start:fresh_end]
        need(hashlib.sha256(revised).hexdigest() == 'b46fb777ea902bbc722a165737023f8d7b82a764145eb5786b7f59e872df3965', 'UNREVIEWED_CONTROLLER_CLASSIFICATION')
        candidate = candidate[:start]+revised+candidate[end:]
    need(baseline.count(old) == 1 and candidate == current,
         'CONTROLLER_CHANGE_REQUIRES_NEW_TRANSPORT_PROOF')


def require_pin_only_source(baseline_path, current_path, baseline_hash, updates):
    baseline = baseline_path.read_bytes()
    need(hashlib.sha256(baseline).hexdigest() == baseline_hash, 'PIN_BASELINE_CHANGED')
    for old, new in updates:
        need(baseline.count(old.encode()) == 1, 'PIN_BASELINE_AMBIGUOUS')
        baseline = baseline.replace(old.encode(), new.encode())
    need(baseline == current_path.read_bytes(), 'NON_PIN_SOURCE_CHANGE_REQUIRES_PORTABLE_VALIDATION')


def require_local_transport(portable, transport_hash, controller_hash, adapter_hash, readiness_hash=None, controller_sources=None):
    proof = portable.get('transportRoundtrip', {})
    if proof.get('sourceFiles', {}).get('tests/native/acceptance-controller.cjs') != controller_hash:
        need(controller_sources is not None, 'REAL_LOCAL_SSH_ROUNDTRIP_REQUIRED')
        require_controller_pin_refresh(*controller_sources,
            proof.get('sourceFiles', {}).get('tests/native/acceptance-controller.cjs'), controller_hash)
    need(portable.get('transportRoundtripPassed') is True and
         all(proof.get(key) is True for key in ('passed', 'cleanupPassed', 'firstGuestCommandPassed',
             'subsequentCommandsPassed', 'sharedConnectionReused', 'connectionClosedCleanly', 'hostKeyMismatchRejected',
             'fixtureKeysRemoved', 'serverStopped', 'linuxLifecycleTestsPassed')) and
         proof.get('artifact', {}).get('interruptedTransferRecovered') is True and
         proof.get('compiledAdapterSha256') == adapter_hash and
         proof.get('sourceFiles', {}).get('tests/native/acceptance-transport.cjs') == transport_hash,
         'REAL_LOCAL_SSH_ROUNDTRIP_REQUIRED')
    if readiness_hash is not None:
        need(proof.get('unauthenticatedBackendProbePassed') is True and
             proof.get('sourceFiles', {}).get('tests/native/acceptance-readiness.cjs') == readiness_hash,
             'LOCAL_BACKEND_READINESS_PROOF_REQUIRED')


def require_reviewed_quarantined_boot(vm, final, preservation, stages, key, storage):
    need(vm.get('status') == preservation.get('status') == final.get('state') == 'TERMINATED' and
         final.get('startCount') == 1 and
         all(vm.get(k) == preservation.get(k) for k in ('lastStartTimestamp', 'lastStopTimestamp')) and
         vm.get('lastStartTimestamp') == '2026-11-09T02:46:51.268-08:00' and
         vm.get('lastStopTimestamp') == '2026-11-09T02:50:38.565-08:00', 'REVIEWED_QUARANTINE_BOOT_CHANGED')
    values = [s['data'] for s in stages if s.get('kind') == 'guest-stream' and isinstance(s.get('data'), dict)]
    has = lambda kind, predicate: any(v.get('kind') == kind and predicate(v.get('data', {})) for v in values)
    need(latest_containment(stages) and
         has('nativeAcceptanceFailure', lambda d: d.get('phase') == 'TLS_AND_BROKER' and d.get('code') == 'COMMAND_FAILED_PYTHON3') and
         has('nativeAcceptanceCleanup', lambda d: d.get('cleaned') is False and d.get('mappingHashesUnchanged') is True and d.get('errors') == ['DAEMON_DIRECTORY_CLEANUP']) and
         has('nativeFilesystemCleanup', lambda d: d.get('unmounted') is True and d.get('loopDetached') is True and d.get('errors') == []) and
         has('nativeCleanupFailure', lambda d: d.get('resource') == 'run' and d.get('errno') == 16) and
         key.get('keyRemoved') is True and storage.get('bucketDeleted') is True and storage.get('objectDeleted') is True and
         storage.get('group') == '33e8250f8e4cf643', 'REVIEWED_QUARANTINE_EVIDENCE_INCOMPLETE')


def require_group_closed_boot(vm, final, preservation, cleanup, stages, session):
    need(final.get('state') == 'TERMINATED' and final.get('startCount') == 1 and
         preservation.get('status') == 'TERMINATED' and cleanup.get('session') == session and
         all(vm.get(k) == preservation.get(k) for k in ('lastStartTimestamp', 'lastStopTimestamp')) and
         cleanup.get('keyRemoved') is True and cleanup.get('ownedProcesses') == [] and
         cleanup.get('uploadCleanupPassed') is True and cleanup.get('transportCleanupPassed') is True and
         cleanup.get('nativeRan') is False and cleanup.get('securityFailure') is False and latest_containment(stages),
         'AUTHORIZED_GROUP_PREVIOUS_BOOT_UNPROVEN')


def require_reviewed_recovery_boot(vm, final, preservation, stages):
    need(vm.get('lastStartTimestamp') == preservation.get('lastStartTimestamp') == '2026-11-04T08:12:09.670-08:00' and
         vm.get('lastStopTimestamp') == preservation.get('lastStopTimestamp') == '2026-11-04T08:16:01.157-08:00' and
         vm.get('status') == preservation.get('status') == final.get('state') == 'TERMINATED' and final.get('startCount') == 1,
         'REVIEWED_RECOVERY_BOOT_CHANGED')
    lines = [entry['data'] for entry in stages if entry.get('kind') == 'guest-stream']
    need(any(entry.get('kind') == 'nativeEnvironment' and entry['data'].get('originalContainmentPassed') is True for entry in lines) and
         any(entry.get('kind') == 'nativeBoundaryDenied' and entry['data'].get('allDenied') is True for entry in lines) and
         any(entry.get('kind') == 'nativeAcceptanceFailure' and entry['data'].get('phase') == 'NATIVE_PROCESS_RECOVERY' and
             entry['data'].get('code') == 'NATIVE_SERVICE_READINESS_TIMEOUT' for entry in lines) and
         any(entry.get('kind') == 'nativeAcceptanceCleanup' and entry['data'].get('mappingHashesUnchanged') is True for entry in lines),
         'REVIEWED_RECOVERY_EVIDENCE_MISSING')


def ssh_settings(vm, project):
    project_items = {x['key']: x['value'] for x in project.get('commonInstanceMetadata', {}).get('items', [])}
    instance_items = {x['key']: x['value'] for x in vm.get('metadata', {}).get('items', [])}
    return {**project_items, **instance_items}


def require_latest_clean_failed_boot(vm, final, preservation, stages):
    """Bind the last actual boot without converting its failed test into PASS."""
    need(vm.get('lastStartTimestamp') == preservation.get('lastStartTimestamp') == '2026-11-08T05:42:44.513-08:00' and
         vm.get('lastStopTimestamp') == preservation.get('lastStopTimestamp') == '2026-11-08T05:45:59.320-08:00' and
         vm.get('status') == preservation.get('status') == final.get('state') == 'TERMINATED' and
         final.get('startCount') == 1 and final.get('verifier', {}).get('verificationPassed') is False,
         'LATEST_FAILED_BOOT_CHANGED')
    lines = [entry['data'] for entry in stages if entry.get('kind') == 'guest-stream']
    need(any(x.get('kind') == 'nativeEnvironment' and x['data'].get('originalContainmentPassed') is True for x in lines) and
         any(x.get('kind') == 'nativeAcceptanceFailure' and x['data'].get('phase') == 'NATIVE_QUOTAS' for x in lines) and
         any(x.get('kind') == 'nativeAcceptanceCleanup' and x['data'].get('cleaned') is True and
             x['data'].get('mappingHashesUnchanged') is True and x['data'].get('errors') == [] for x in lines) and
         any(x.get('kind') == 'nativeFilesystemCleanup' and x['data'].get('unmounted') is True and
             x['data'].get('loopDetached') is True and x['data'].get('errors') == [] for x in lines),
         'LATEST_FAILED_BOOT_CLEANUP_UNPROVEN')


def require_clean_containment_only_boot(vm, final, preservation, stages, key_cleanup, storage_cleanup):
    need(vm.get('lastStartTimestamp') == preservation.get('lastStartTimestamp') == '2026-11-08T20:49:44.677-08:00' and
         vm.get('lastStopTimestamp') == preservation.get('lastStopTimestamp') == '2026-11-08T20:51:28.409-08:00' and
         vm.get('status') == preservation.get('status') == final.get('state') == 'TERMINATED' and final.get('startCount') == 1 and
         final.get('verifier', {}).get('verificationPassed') is False,
         'LATEST_CONTAINMENT_ONLY_BOOT_CHANGED')
    completed = [x['data'].get('stage') for x in stages if x.get('kind') == 'transport-operation-complete']
    need(completed == ['initial-containment'] and latest_containment(stages) and
         not any(x.get('kind') == 'guest-stream' for x in stages) and
         any(x.get('kind') == 'transport-cleanup-passed' and x.get('data') is True for x in stages) and
         key_cleanup.get('keyRemoved') is True and storage_cleanup.get('bucketDeleted') is True and
         storage_cleanup.get('objectDeleted') is True and storage_cleanup.get('group') == '50dbcc45b16447c9' and
         preservation.get('scheduling', {}).get('maxRunDuration', {}).get('seconds') == '7200' and
         preservation['scheduling'].get('automaticRestart') is False,
         'LATEST_CONTAINMENT_ONLY_CLEANUP_UNPROVEN')


def assess_ssh_authorization(vm, project, profile, public_key, now):
    """Read-only authorization policy. Never calls importSshPublicKey/setMetadata."""
    settings = ssh_settings(vm, project)
    required = now + datetime.timedelta(minutes=15)
    keys = []
    if settings.get('enable-oslogin', '').lower() == 'true':
        accounts = [a for a in profile.get('posixAccounts', []) if a.get('primary') and a.get('operatingSystemType', 'LINUX') == 'LINUX']
        need(len(accounts) == 1, 'SSH_POSIX_ACCOUNT_UNRESOLVED')
        username = accounts[0]['username']
        for value in profile.get('sshPublicKeys', {}).values():
            if value.get('key', '').split()[:2] == public_key.split()[:2]:
                expiry = int(value.get('expirationTimeUsec', 0))
                keys.append(None if expiry == 0 else datetime.datetime.fromtimestamp(expiry/1000000, datetime.timezone.utc))
        source = 'os-login'
    else:
        # Project-wide keys are intentionally not considered for this harness.
        username = None
        instance_items = {x['key']: x['value'] for x in vm.get('metadata', {}).get('items', [])}
        for line in instance_items.get('ssh-keys', '').splitlines():
            if ':' not in line:
                continue
            user, value = line.split(':', 1)
            if value.split()[:2] != public_key.split()[:2]:
                continue
            username = user
            match = re.search(r'google-ssh (.*)$', value)
            keys.append(datetime.datetime.fromisoformat(json.loads(match.group(1))['expireOn'].replace('Z', '+00:00')) if match else None)
        source = 'instance-metadata'
    need(keys, 'SSH_AUTHORIZATION_REQUIRED')
    need(username and re.fullmatch('[a-z_][a-z0-9_-]{0,63}', username) and username != 'root', 'SSH_IDENTITY_INVALID')
    valid = [expiry for expiry in keys if expiry is None or expiry >= required]
    need(valid, 'SSH_AUTHORIZATION_EXPIRED')
    expiry = None if None in valid else max(valid)
    return {'authorizationSource': source, 'authorizationVerified': True, 'username': username,
            'keyPermanent': expiry is None, 'keyExpiresAt': expiry.isoformat() if expiry else None}


def transport_readiness(require_authorization=True, expected_status='TERMINATED', vm=None, project=None, profile=None):
    """Prepare only local evidence; no cloud write or VM connection."""
    if vm is None: vm = read('compute', 'instances', 'describe', NAME, '--zone='+ZONE)
    need(vm['id'] == '1495688738560510510' and vm['status'] == expected_status, 'VM_NOT_EXPECTED_'+expected_status)
    need(vm.get('metadata', {}).get('fingerprint') == '8ZJ5lh2h230=', 'METADATA_FINGERPRINT_CONFLICT')
    if project is None: project = read('compute', 'project-info', 'describe')
    if profile is None: profile = read('compute', 'os-login', 'describe-profile') if ssh_settings(vm, project).get('enable-oslogin', '').lower() == 'true' else {}
    now = datetime.datetime.now(datetime.timezone.utc)
    key_file = Path.home() / '.ssh/google_compute_engine'
    public_file = key_file.with_suffix('.pub')
    known_hosts = Path.home() / '.ssh/google_compute_known_hosts'
    for file in (key_file, public_file, known_hosts):
        info = file.lstat()
        need(stat.S_ISREG(info.st_mode) and not file.is_symlink() and info.st_nlink == 1 and info.st_uid == os.getuid() and
             not info.st_mode & (0o077 if file == key_file else 0o022), 'SSH_IDENTITY_FILE_UNSAFE')
    public = public_file.read_text()
    need(len(public.split()) >= 2, 'SSH_PUBLIC_KEY_INVALID')
    derived = subprocess.check_output(['ssh-keygen', '-y', '-P', '', '-f', str(key_file)], timeout=3).decode()
    need(derived.split()[:2] == public.split()[:2], 'SSH_IDENTITY_CHANGED')
    try:
        authorized = assess_ssh_authorization(vm, project, profile, public, now)
    except RuntimeError as error:
        if require_authorization or str(error) not in ('SSH_AUTHORIZATION_REQUIRED', 'SSH_AUTHORIZATION_EXPIRED'):
            raise
        need(ssh_settings(vm, project).get('enable-oslogin', '').lower() == 'true', 'OS_LOGIN_REQUIRED')
        accounts = [a for a in profile.get('posixAccounts', []) if a.get('primary') and a.get('operatingSystemType', 'LINUX') == 'LINUX']
        need(len(accounts) == 1 and re.fullmatch('[a-z_][a-z0-9_-]{0,63}', accounts[0]['username']) and accounts[0]['username'] != 'root', 'SSH_IDENTITY_INVALID')
        authorized = {'authorizationSource': 'os-login', 'authorizationVerified': False, 'username': accounts[0]['username']}
    result = subprocess.run(['ssh-keygen', '-F', 'compute.'+vm['id'], '-f', str(known_hosts)], capture_output=True, timeout=5)
    need(result.returncode == 0 and result.stdout, 'PINNED_HOST_KEY_REQUIRED')
    return {**authorized, 'version': 1, 'project': PROJECT, 'zone': ZONE, 'instance': NAME, 'instanceId': vm['id'],
            'checkedAt': now.isoformat(), 'metadataFingerprint': vm['metadata']['fingerprint'],
            'keyFile': str(key_file), 'publicKeyFile': str(public_file), 'knownHostsFile': str(known_hosts),
            'publicKeySha256': digest(public_file), 'knownHostsSha256': digest(known_hosts)}


def require_backend_proof(proof, start, vm, now):
    need(vm.get('id') == '1495688738560510510' and vm.get('status') == 'RUNNING' and
         proof.get('instanceId') == vm['id'] and proof.get('project') == PROJECT and
         proof.get('zone') == ZONE and proof.get('instance') == NAME and
         proof.get('providerLastStart') == vm.get('lastStartTimestamp') and
         proof.get('requestedAt') == start.get('requestedAt') and
         0 <= (now-datetime.datetime.fromisoformat(proof['checkedAt'].replace('Z', '+00:00'))).total_seconds() < 30 and
         re.fullmatch(r'SSH-2\.0-[\x20-\x7e]{1,160}', proof.get('banner', '')),
         'FRESH_IAP_BACKEND_PROOF_REQUIRED')


def authorize_after_backend():
    """One explicitly authorized OS Login write, only after actual IAP TCP22."""
    vm = read('compute', 'instances', 'describe', NAME, '--zone='+ZONE)
    require_backend_proof(json.loads((ROOT/'backend-ready.json').read_text()),
                          json.loads((ROOT/'start-request.json').read_text()), vm, datetime.datetime.now(datetime.timezone.utc))
    preview = json.loads((ROOT/'identity-preview.json').read_text())
    project = read('compute', 'project-info', 'describe')
    current = transport_readiness(False, 'RUNNING', vm=vm, project=project)
    need(current['authorizationSource'] == 'os-login', 'OS_LOGIN_REQUIRED')
    for field in ('username', 'publicKeySha256', 'knownHostsSha256', 'metadataFingerprint'):
        need(current[field] == preview[field], 'SSH_IDENTITY_CHANGED')
    registered = False
    if not current['authorizationVerified']:
        # An ambiguous CLI response must never trigger a second write.
        with (ROOT/'key-registration-claim.json').open('x') as output:
            json.dump({'requestedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'session': SESSION}, output)
        result = subprocess.run(['gcloud', 'compute', 'os-login', 'ssh-keys', 'add',
            '--key-file='+current['publicKeyFile'], '--ttl=20m', '--project='+PROJECT, '--quiet', '--format=json'],
            capture_output=True, timeout=30)
        (ROOT/'key-registration-result.json').write_text(json.dumps({'exitCode': result.returncode,
            'stdoutBytes': len(result.stdout), 'stderrBytes': len(result.stderr)}))
        registered = True
    # Re-read VM and OS Login after the write; the unchanged project policy is
    # one transaction snapshot. SSH still performs real server authentication.
    current = transport_readiness(True, 'RUNNING', project=project)
    current['registeredThisSession'] = registered
    (ROOT/'transport-readiness.json').write_text(json.dumps(current, indent=2))
    print(json.dumps({'authorizationVerified': True, 'registeredThisSession': registered}))


def inspect():
    vm = read('compute', 'instances', 'describe', NAME, '--zone='+ZONE)
    need(vm['id'] == '1495688738560510510' and vm['status'] == 'TERMINATED', 'VM_NOT_EXPECTED_TERMINATED')
    need(vm['machineType'].endswith('/e2-standard-4'), 'MACHINE_SHAPE_CHANGED')
    need(len(vm['disks']) == 1 and vm['disks'][0]['autoDelete'] is False and vm['disks'][0]['boot'] is True and
         vm['disks'][0]['source'].endswith('/zones/'+ZONE+'/disks/'+NAME), 'DISK_ATTACHMENT_CHANGED')
    disk = read('compute', 'disks', 'describe', NAME, '--zone='+ZONE)
    need(disk['id'] == '8575457467158465070' and disk['status'] == 'READY' and disk['sizeGb'] == '100', 'DISK_CHANGED')
    snapshot = read('compute', 'snapshots', 'describe', 'clipforge-r1i-20261031-safety')
    need(snapshot['id'] == '6228353909720123868' and snapshot['status'] == 'READY' and snapshot['sourceDiskId'] == disk['id'], 'SNAPSHOT_CHANGED')
    need(vm['scheduling']['automaticRestart'] is False and vm['scheduling']['instanceTerminationAction'] == 'STOP' and
         not vm.get('resourcePolicies') and not vm['scheduling'].get('terminationTime'), 'SCHEDULING_UNSAFE')
    need(not read('compute', 'resource-policies', 'list'), 'UNEXPECTED_RESOURCE_POLICY')
    iam = command('projects', 'get-iam-policy', PROJECT, '--format=json')
    firewall = command('compute', 'firewall-rules', 'list', '--format=json')
    # Preserve exactly the previous reviewed CLI projections; no permissions or
    # firewall rules are changed by this program.
    canonical = lambda value: json.dumps(json.loads(value), sort_keys=True, separators=(',', ':')).encode()
    iam_hash = hashlib.sha256(canonical(iam)).hexdigest()
    firewall_hash = hashlib.sha256(canonical(firewall)).hexdigest()
    need(iam_hash == 'b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50', 'IAM_CHANGED')
    need(firewall_hash == '1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe', 'FIREWALL_CHANGED')
    rules = [r for r in json.loads(firewall) if r['network'].endswith('/clipforge-staging-net') and not r.get('disabled')]
    need(len(rules) == 1 and rules[0]['sourceRanges'] == ['35.235.240.0/20'] and
         rules[0]['allowed'] == [{'IPProtocol': 'tcp', 'ports': ['22']}], 'NOT_IAP_ONLY')
    return vm, {'diskId': disk['id'], 'snapshotId': snapshot['id'], 'iamSha256': iam_hash, 'firewallSha256': firewall_hash}


def require_prior_ingestion_boot(vm, previous, final, rows, key, storage):
    need(previous['status'] == final['state'] == 'TERMINATED' and final['startCount'] == 1 and
         vm['lastStartTimestamp'] == previous['lastStartTimestamp'] == '2026-11-09T19:35:11.006-08:00' and
         vm['lastStopTimestamp'] == previous['lastStopTimestamp'] == '2026-11-09T19:38:45.624-08:00', 'PRIOR_INGESTION_BOOT_CHANGED')
    values = [x['data'] for x in rows if x.get('kind') == 'guest-stream']
    has = lambda k, predicate: any(x['kind'] == k and predicate(x['data']) for x in values)
    need(has('nativeTargetGate', lambda d: d.get('passed') is True) and
         has('nativeClientFailure', lambda d: d.get('code') == 'ERR_ASSERTION' and d.get('stage') == 'VALID_WORKER_INGESTION_PROBE') and
         has('nativeAcceptanceCleanup', lambda d: d.get('cleaned') is True and d.get('mappingHashesUnchanged') is True and d.get('errors') == []) and
         has('nativeFilesystemCleanup', lambda d: d.get('unmounted') is True and d.get('loopDetached') is True and d.get('errors') == []) and
         key.get('keyRemoved') is True and storage.get('bucketDeleted') is True and storage.get('group') == 'ea268390da2c4977', 'PRIOR_INGESTION_CLEANUP_UNPROVEN')


def verify_transfer_plan(root, plan, expected_sha, require_chunks=False):
    need(plan['bundleSha256'] == expected_sha and plan.get('version') == 2 and plan.get('chunkBytes') == 8*1024**2 and
         1 <= len(plan['parts']) <= 64 and sum(p['bytes'] for p in plan['parts']) == plan['bundleBytes'], 'TRANSFER_PLAN_INVALID')
    whole = hashlib.sha256()
    with (root/'acceptance.tar.gz').open('rb') as source:
        for index, part in enumerate(plan['parts']):
            need(part['name'] == 'bundle.part'+str(index) and 0 < part['bytes'] <= 8*1024**2, 'TRANSFER_PART_INVALID')
            data = source.read(part['bytes']); whole.update(data)
            need(len(data) == part['bytes'] and hashlib.sha256(data).hexdigest() == part['sha256'], 'TRANSFER_PART_INVALID')
            if require_chunks:
                need((root/part['name']).stat().st_size == part['bytes'] and digest(root/part['name']) == part['sha256'], 'TRANSFER_PART_INVALID')
        need(not source.read(1) and whole.hexdigest() == expected_sha, 'TRANSFER_BUNDLE_INVALID')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['inspect', 'arm', 'restore', 'transport', 'identity', 'authorize'])
    args = parser.parse_args()
    if args.mode == 'authorize':
        authorize_after_backend()
        return
    if args.mode in ('transport', 'identity'):
        try:
            value = transport_readiness(args.mode != 'identity')
            if args.mode == 'identity':
                (ROOT/'identity-preview.json').write_text(json.dumps(value, indent=2))
            print(json.dumps(value))
        except RuntimeError as error:
            print(json.dumps({'passed': False, 'cause': str(error)}))
            raise SystemExit(2)
        return
    vm, projection = inspect()
    if args.mode != 'restore':
        group = os.environ.get('NATIVE_ACCEPTANCE_GROUP', '')
        need(re.fullmatch('[a-f0-9]{16}', group), 'AUTHORIZED_GROUP_REQUIRED')
        authority_root = Path.home()/('clipforge-native-recovery-'+group)
        authorization = json.loads((authority_root/'authorization.json').read_text())
        claims = sorted(authority_root.glob('start-*.json'))
        need(authorization.get('maxStarts') == 1 and authorization.get('ceilingUsd') == .50 and
             authorization.get('perStartPlanningUsd') == .30 and
             authorization.get('sourceRequestSha256') == '6cd3a3ea6ad41c64bcd8da108b4fd2868c228ea34970608cc745c4c2c44a0fa0' and
             not (authority_root/'blocked.json').exists() and not (authority_root/'active-start.json').exists() and
             not claims, 'AUTHORIZED_START_BUDGET_EXHAUSTED')
        transport = json.loads((ROOT / 'identity-preview.json').read_text())
        need(transport['metadataFingerprint'] == vm.get('metadata', {}).get('fingerprint'), 'METADATA_FINGERPRINT_CONFLICT')
        need(transport['authorizationSource'] == 'os-login' and
             0 <= (datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(transport['checkedAt'])).total_seconds() < 300,
             'TRANSPORT_READINESS_REQUIRED')
        prior_zip = Path.home() / 'native-acceptance-evidence-c483a7e251b9600d.zip'
        need(digest(prior_zip) == '70683cc30870211cd4035d60f3ac435daa1719954e385ba12b0a799fd759e7ba', 'PRIOR_NATIVE_EVIDENCE_CHANGED')
        with zipfile.ZipFile(prior_zip) as archived:
            previous = json.loads(archived.read('final.json'))
            lines = [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()]
        need(previous['state'] == 'TERMINATED' and previous['startCount'] == 1 and
             any(line['kind'] == 'guest-stream' and line['data']['kind'] == 'nativeAcceptanceCleanup' and
                 line['data']['data']['cleaned'] is True for line in lines), 'PRIOR_NATIVE_CONTAINMENT_UNPROVEN')
        latest = Path.home() / 'native-acceptance-evidence-e839a1d7c6420fb5.zip'
        need(digest(latest) == '0fd90df67c6526f6bc35f55fc63808a85c3f1c2de542957b5174b504338f4571', 'LATEST_SESSION_EVIDENCE_CHANGED')
        with zipfile.ZipFile(latest) as archived:
            recent = json.loads(archived.read('final.json'))
            stages = [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()]
        need(recent['state'] == 'TERMINATED' and recent['startCount'] == 1 and latest_containment(stages), 'LATEST_CONTAINMENT_UNPROVEN')
        # Later ask-mode startup authenticated but never completed a guest command.
        # Preserve the earlier real containment proof and bind this exact later
        # stopped boot. Fresh identity/mask verification is still the first guest
        # gate, before upload, daemon startup or native work.
        transport_only = Path.home() / 'native-acceptance-evidence-7c2d9f0a61e845b3.zip'
        need(digest(transport_only) == '39fb74f44d08b79a188ca284148be21865e8656c08eea44127773c65dfd0aeaa', 'LATEST_STOPPED_EVIDENCE_CHANGED')
        with zipfile.ZipFile(transport_only) as archived:
            require_transport_only_stopped_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')),
                json.loads(archived.read('preservation.json')), json.loads(archived.read('cleanup-summary.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()])
        latest_failed = Path.home()/'native-acceptance-evidence-b94e2a7c135f608d.zip'
        need(digest(latest_failed) == 'b264766c996fb19f20bd48e6e8f59994d5d1fe41712e348203c8c1db78e798c6', 'LATEST_STOPPED_EVIDENCE_CHANGED')
        with zipfile.ZipFile(latest_failed) as archived:
            require_backend_only_stopped_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')),
                json.loads(archived.read('preservation.json')), json.loads(archived.read('cleanup-summary.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()])
        closed_upload = Path.home()/'native-acceptance-evidence-d63a0f9b721e4c85.zip'
        need(digest(closed_upload) == 'f0dd94c8eb969b02cda6cefc75fda787beda01d8bf288507860c67bbb9028e5f', 'LATEST_STOPPED_EVIDENCE_CHANGED')
        with zipfile.ZipFile(closed_upload) as archived:
            require_clean_upload_stopped_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')),
                json.loads(archived.read('preservation.json')), json.loads(archived.read('cleanup-summary.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()])
        reviewed = Path.home()/'native-acceptance-evidence-9fdb5a6cd3876eb7.zip'
        need(digest(reviewed) == '34b3a336b7ff3b21d527859121af7d22f336c6767a1b40d8be8ab1fa99d62f66', 'REVIEWED_RECOVERY_ARCHIVE_CHANGED')
        with zipfile.ZipFile(reviewed) as archived:
            require_reviewed_recovery_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')), json.loads(archived.read('preservation.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()])
        latest_failed = Path.home()/'native-acceptance-evidence-9a8cfd1893924493.zip'
        need(digest(latest_failed) == 'd390895d34951c901162d6b24ea82409a43d85551d0a91907390ec9fe19ceb27', 'LATEST_FAILED_ARCHIVE_CHANGED')
        with zipfile.ZipFile(latest_failed) as archived:
            require_latest_clean_failed_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')), json.loads(archived.read('preservation.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()])
        latest_closed = Path.home()/'native-acceptance-evidence-50dbcc45b16447c9.zip'
        need(digest(latest_closed) == '716957a0ff77637b2513d953d7a187a6f2c3323c4e7a249491ac860f2d16de04', 'LATEST_CONTAINMENT_ARCHIVE_CHANGED')
        with zipfile.ZipFile(latest_closed) as archived:
            require_clean_containment_only_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')), json.loads(archived.read('preservation.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()],
                json.loads(archived.read('key-cleanup.json')), json.loads(archived.read('storage-cleanup.json')))
        quarantined = Path.home()/'native-acceptance-evidence-33e8250f8e4cf643.zip'
        need(digest(quarantined) == '9109baa11b74872ebd358e2cb162855b9c605ef20454d3c566c8006314bfa6d6', 'REVIEWED_QUARANTINE_ARCHIVE_CHANGED')
        with zipfile.ZipFile(quarantined) as archived:
            require_reviewed_quarantined_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')), json.loads(archived.read('preservation.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()],
                json.loads(archived.read('key-cleanup.json')), json.loads(archived.read('storage-cleanup.json')))
        closed = Path.home()/'native-acceptance-evidence-76a160b8da8553f9.zip'
        need(digest(closed) == 'f0224b1f79dd16c29dfaf47683fbff661af543a1a4ccafaa71ea6465a76bce73', 'PRIOR_SIGNAL_EVIDENCE_CHANGED')
        with zipfile.ZipFile(closed) as archived:
            previous = json.loads(archived.read('preservation.json')); final = json.loads(archived.read('final.json'))
            need(previous['lastStartTimestamp'] == '2026-11-09T17:21:31.708-08:00' and
                 previous['lastStopTimestamp'] == '2026-11-09T17:26:25.110-08:00' and
                 final['state'] == 'TERMINATED' and final['startCount'] == 1, 'PRIOR_SIGNAL_BOOT_CHANGED')
            rows = [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()]
            proof = [x['data'] for x in rows if x.get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeAcceptanceCleanup' and x['data']['cleaned'] is True and x['data']['mappingHashesUnchanged'] is True and x['data']['errors'] == [] for x in proof) and
                 any(x['kind'] == 'nativeFilesystemCleanup' and x['data']['unmounted'] and x['data']['loopDetached'] and x['data']['errors'] == [] for x in proof) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_SIGNAL_CLEANUP_UNPROVEN')
        current_prior = Path.home()/'native-acceptance-evidence-ea268390da2c4977.zip'
        need(digest(current_prior) == '78bd38500f60c9cfef24bd6d7ce150af254aac30a851ee123d85213068703150', 'PRIOR_INGESTION_EVIDENCE_CHANGED')
        with zipfile.ZipFile(current_prior) as archived:
            require_prior_ingestion_boot(json.loads(archived.read('preservation.json')), json.loads(archived.read('preservation.json')), json.loads(archived.read('final.json')),
                [json.loads(line) for line in archived.read('native-stages.jsonl').decode().splitlines()],
                json.loads(archived.read('key-cleanup.json')), json.loads(archived.read('storage-cleanup.json')))
        latest = Path.home()/'native-acceptance-evidence-bf566dc058ac493f.zip'
        need(digest(latest) == '90f477e5ece895333987847eda865d1e8a2a5479a10c215723e2d8e203f20d0e', 'PRIOR_INSPECTION_EVIDENCE_CHANGED')
        with zipfile.ZipFile(latest) as archived:
            previous = json.loads(archived.read('preservation.json')); final = json.loads(archived.read('final.json'))
            need(previous['status'] == final['state'] == 'TERMINATED' and final['startCount'] == 1 and
                 previous['lastStartTimestamp'] == '2026-11-10T01:21:14.928-08:00' and
                 previous['lastStopTimestamp'] == '2026-11-10T01:25:43.587-08:00', 'PRIOR_INSPECTION_BOOT_CHANGED')
            values = [json.loads(line)['data'] for line in archived.read('native-stages.jsonl').decode().splitlines() if json.loads(line).get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeAcceptanceCleanup' and x['data']['cleaned'] is True and x['data']['mappingHashesUnchanged'] is True and x['data']['errors'] == [] for x in values) and
                 any(x['kind'] == 'nativeClientFailure' and x['data'].get('reason') == 'WORKER_METADATA_NOT_VALIDATED' and x['data'].get('actual') is None for x in values) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_INSPECTION_CLEANUP_UNPROVEN')
        prior_proxy = Path.home()/'native-acceptance-evidence-7c52327be65043b6.zip'
        need(digest(prior_proxy) == '41f293f91d3e2a40ea1eb4642e244a36e717bf49c473692964fb26a7ee378472', 'PRIOR_PROXY_EVIDENCE_CHANGED')
        with zipfile.ZipFile(prior_proxy) as archived:
            prior = json.loads(archived.read('preservation.json')); outcome = json.loads(archived.read('final.json'))
            need(prior['status'] == outcome['state'] == 'TERMINATED' and outcome['startCount'] == 1 and
                 prior['lastStartTimestamp'] == '2026-11-10T02:40:03.583-08:00' and
                 prior['lastStopTimestamp'] == '2026-11-10T02:44:43.932-08:00', 'PRIOR_PROXY_BOOT_CHANGED')
            events = [json.loads(line)['data'] for line in archived.read('native-stages.jsonl').decode().splitlines() if json.loads(line).get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeWorkerCheckpoint' and x['data']['metadata'] == [{'durationMs': 2000, 'height': 64, 'width': 64}] and
                     any(stage['key'] == 'INSPECT_MEDIA' and stage['status'] == 'SUCCEEDED' for stage in x['data']['stages']) and
                     any(stage['key'] == 'GENERATE_PROXY' and stage['status'] == 'FAILED' for stage in x['data']['stages']) for x in events) and
                 any(x['kind'] == 'nativeAcceptanceCleanup' and x['data']['cleaned'] is True and x['data']['mappingHashesUnchanged'] is True and x['data']['errors'] == [] for x in events) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_PROXY_CLEANUP_UNPROVEN')
        latest = Path.home()/'native-acceptance-evidence-cd48c4d3fbde49e3.zip'
        need(digest(latest) == '670374710f62fcbc5d092e23c4e2977adeef5884d1aec75937ff24fe45cffddc', 'PRIOR_THREAD_EVIDENCE_CHANGED')
        with zipfile.ZipFile(latest) as archived:
            prior = json.loads(archived.read('preservation.json')); outcome = json.loads(archived.read('final.json'))
            need(prior['status'] == outcome['state'] == 'TERMINATED' and outcome['startCount'] == 1 and
                 prior['lastStartTimestamp'] == '2026-11-10T06:37:51.443-08:00' and
                 prior['lastStopTimestamp'] == '2026-11-10T06:42:37.235-08:00', 'PRIOR_THREAD_BOOT_CHANGED')
            events = [json.loads(line)['data'] for line in archived.read('native-stages.jsonl').decode().splitlines() if json.loads(line).get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeServiceDiagnostic' and 'THREAD_CREATE_FAILED' in x['data'].get('cause', '') for x in events) and
                 any(x['kind'] == 'nativeAcceptanceCleanup' and x['data']['cleaned'] is True and x['data']['mappingHashesUnchanged'] is True and x['data']['errors'] == [] for x in events) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_THREAD_CLEANUP_UNPROVEN')
        latest = Path.home()/'native-acceptance-evidence-4a1e79c617054a81.zip'
        need(digest(latest) == '24a6f927c347c6e88143b7bb8e4851948c1fecb7b7a1b905a6958e5c0794c1c1', 'PRIOR_256_READINESS_ARCHIVE_CHANGED')
        with zipfile.ZipFile(latest) as archived:
            prior = json.loads(archived.read('preservation.json')); outcome = json.loads(archived.read('final.json'))
            need(prior['status'] == outcome['state'] == 'TERMINATED' and outcome['startCount'] == 1 and
                 prior['lastStartTimestamp'] == '2026-11-10T20:51:16.898-08:00' and
                 prior['lastStopTimestamp'] == '2026-11-10T20:55:15.015-08:00', 'PRIOR_256_READINESS_BOOT_CHANGED')
            events = [json.loads(line)['data'] for line in archived.read('native-stages.jsonl').decode().splitlines() if json.loads(line).get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeWorkerProbe' and x['data'].get('proxyAndThumbnailValidated') is True for x in events) and
                 any(x['kind'] == 'nativeClientFailure' and x['data'].get('stage') == 'NATIVE_AUDIO_AND_WINDOW' for x in events) and
                 any(x['kind'] == 'nativeAcceptanceCleanup' and x['data'].get('cleaned') is True and x['data'].get('errors') == [] for x in events) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_256_READINESS_CLEANUP_UNPROVEN')
        latest = Path.home()/'native-acceptance-evidence-399fe83a3b02b29f.zip'
        need(digest(latest) == 'ab43357c86d1b6c795b8e49ddcc518fcd5ecf5611ffdee4edf5a92cf0648fdd2', 'PRIOR_COMPOSITION_ARCHIVE_CHANGED')
        with zipfile.ZipFile(latest) as archived:
            prior = json.loads(archived.read('preservation.json')); outcome = json.loads(archived.read('final.json'))
            need(vm['status'] == prior['status'] == outcome['state'] == 'TERMINATED' and outcome['startCount'] == 1 and
                 vm['lastStartTimestamp'] == prior['lastStartTimestamp'] == '2026-11-10T22:01:53.166-08:00' and
                 vm['lastStopTimestamp'] == prior['lastStopTimestamp'] == '2026-11-10T22:07:26.070-08:00', 'PRIOR_COMPOSITION_BOOT_CHANGED')
            events = [json.loads(line)['data'] for line in archived.read('native-stages.jsonl').decode().splitlines() if json.loads(line).get('kind') == 'guest-stream']
            need(any(x['kind'] == 'nativeAcceptanceCleanup' and x['data'].get('cleaned') is True and x['data'].get('errors') == [] for x in events) and
                 json.loads(archived.read('key-cleanup.json'))['keyRemoved'] is True and
                 json.loads(archived.read('storage-cleanup.json'))['bucketDeleted'] is True, 'PRIOR_COMPOSITION_CLEANUP_UNPROVEN')
        portable = json.loads((ROOT / 'portable-gate.json').read_text())
        require_native_binding(json.loads((ROOT/'manifest.json').read_text()), ROOT/'acceptance_guest.py')
        require_thread_compatibility(portable, json.loads((ROOT/'manifest.json').read_text()), ROOT)
        need(portable.get('portablePassed') is True and portable.get('cleanupPassed') is True and
             portable.get('controllerLifecycleSimulationsPassed') is True and
             portable.get('transportRoundtrip', {}).get('controllerLifecycleSimulationsPassed') is True and
             portable['controllerValidation']['testSourceSha256'] == digest(ROOT/'acceptance-controller.test.cjs') and portable['controllerValidation']['passed'] is True and portable['controllerValidation']['controllerSha256'] == digest(ROOT/'native-controller.cjs') and
             portable.get('allImageBlobsVerified') is True and portable.get('bundleSha256') == BUNDLE, 'PORTABLE_GATE_REQUIRED')
        require_local_transport(portable, digest(ROOT / 'acceptance-transport.cjs'), digest(ROOT / 'native-controller.cjs'), digest(ROOT / 'adapter.cjs'), digest(ROOT/'acceptance-readiness.cjs'), ((ROOT/'validated-controller-baseline.cjs').read_bytes(), (ROOT/'native-controller.cjs').read_bytes()))
        require_pin_only_source(ROOT/'validated-storage-baseline.py', ROOT/'acceptance_storage.py',
            portable['transportRoundtrip']['sourceFiles']['tests/native/acceptance_storage.py'],
            [("SHA = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522'", "SHA = '"+BUNDLE+"'"), ('SIZE = 330991877', 'SIZE = 333163702')])
        artifact_transport = 'GCS_CAB' if (ROOT/'storage-staging.json').exists() else 'IAP_CHUNKS'
        need(artifact_transport == 'GCS_CAB', 'PRIVATE_STORAGE_REQUIRED_FOR_RECOVERY')
        if artifact_transport == 'GCS_CAB':
            import importlib.util
            spec = importlib.util.spec_from_file_location('acceptance_storage', ROOT/'acceptance_storage.py')
            storage = importlib.util.module_from_spec(spec); spec.loader.exec_module(storage)
            staged = storage.validate_manifest(json.loads((ROOT/'storage-staging.json').read_text()))
            need(staged['group'] == group and staged.get('planningReservationUsd') == .20 and
                 all(staged.get('negativeTests', {}).get(k) is True for k in ('anonymousDenied', 'listDenied', 'otherObjectDenied', 'writeDenied')) and
                 staged.get('prebootDownload', {}).get('sha256') == BUNDLE and
                 portable.get('transportRoundtrip', {}).get('storageProtocolTestsPassed') is True and
                 portable['storageValidation']['sourceSha256'] == digest(ROOT/'acceptance_storage.py') and portable['storageValidation']['passed'] is True, 'PRIVATE_STORAGE_PREFLIGHT_REQUIRED')
            storage.verify(staged)
            _, control_expiry = storage.source_credential(1020)
            need((len(claims)+1)*.30+.20 <= .50, 'AUTHORIZED_SPENDING_EXHAUSTED')
        require_pin_only_source(ROOT/'validated-residue-baseline.py', ROOT/'acceptance_residue.py',
            portable['transportRoundtrip']['sourceFiles']['tests/native/acceptance_residue.py'],
            [("EXPECTED_CLEAN_SESSION = '9a8cfd1893924493'", "EXPECTED_CLEAN_SESSION = '399fe83a3b02b29f'"),
             ("SESSION = '9fdb5a6cd3876eb7'", "SESSION = '33e8250f8e4cf643'"),
             ("BUNDLE = '58351fbc4a6533cf332c94ea322246da3ea5dc9cd837c554ce25b934adce762f'", "BUNDLE = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522'"),
             ("MANIFEST = 'ad7dd51cdf29412ac4810030631276f9b7ef34fc76fb4c1657175e83b479c0bd'", "MANIFEST = '291d8f1ddd45c71aa1c81d4feeb0ca2100029983a0c8e10ce68e20ea4e55ceb3'"),
             ("'node', 'media', 'images.tar'", "'node', 'media', 'media-derived', 'images.tar'")])
        need(portable.get('transportRoundtrip', {}).get('residueOwnershipTestsPassed') is True and
             portable['residueValidation']['sourceSha256'] == digest(ROOT/'acceptance_residue.py') and portable['residueValidation']['passed'] is True, 'RESIDUE_PREFLIGHT_REQUIRED')
        billing = json.loads((ROOT / 'billing-review.json').read_text())
        need(billing.get('creditUsd', 0) > 1 and billing.get('remainingDays', 0) > 1 and
             0 <= (datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(billing['checkedAt'])).total_seconds() < 1800,
             'CURRENT_BILLING_REVIEW_REQUIRED')
        need(digest(PRIOR / 'sanitized-summary.json') == '6730f8d8370906f7e3b497fd35eab792a866ac6d92cf754cb4d0fdd323360733', 'PRIOR_EVIDENCE_CHANGED')
        need(digest(PRIOR / 'guest.py') == '0a2c81d71a2a655b4392b595fb5444c63375df93bf2b6358867dbe99e02d25e3', 'CONTAINMENT_SOURCE_CHANGED')
        need(digest(ROOT / 'acceptance.tar.gz') == BUNDLE, 'ARTIFACT_HASH_MISMATCH')
        plan = json.loads((ROOT / 'transfer-plan.json').read_text())
        verify_transfer_plan(ROOT, plan, BUNDLE, require_chunks=artifact_transport != 'GCS_CAB')
        need(digest(ROOT / 'containment.py') == digest(PRIOR / 'guest.py'), 'CONTAINMENT_COPY_CHANGED')
        need(not (ROOT / 'start-request.json').exists(), 'START_ALREADY_CLAIMED')
        need(vm['networkInterfaces'][0].get('accessConfigs', [{}])[0].get('type') == 'ONE_TO_ONE_NAT', 'EXISTING_EGRESS_CONFIGURATION_MISSING')
    if args.mode in ('arm', 'restore'):
        seconds = 720 if args.mode == 'arm' else 7200
        command('compute', 'instances', 'set-scheduling', NAME, '--zone='+ZONE,
                '--max-run-duration='+str(seconds)+'s', '--instance-termination-action=STOP', '--no-restart-on-failure')
        vm, projection = inspect()
        need(vm['scheduling']['maxRunDuration']['seconds'] == str(seconds), 'NATIVE_GUARD_READBACK_FAILED')
    evidence = {**projection, 'checkedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                'mode': args.mode, 'status': vm['status'], 'scheduling': vm['scheduling'],
                'lastStartTimestamp': vm['lastStartTimestamp'], 'lastStopTimestamp': vm['lastStopTimestamp']}
    if args.mode == 'arm':
        # Fresh Console evidence is required above; no stale credit assumption.
        evidence.update(passed=True, session=SESSION, bundleSha256=BUNDLE,
                        driverSha256=digest(ROOT / 'acceptance_guest.py'),
                        residueModuleSha256=digest(ROOT/'acceptance_residue.py'),
                        controllerSha256=digest(ROOT / 'native-controller.cjs'),
                        adapterSha256=digest(ROOT / 'adapter.cjs'),
                        transportModuleSha256=digest(ROOT / 'acceptance-transport.cjs'),
                        diagnosticFirst=True, identityPreviewSha256=digest(ROOT / 'identity-preview.json'),
                        readinessModuleSha256=digest(ROOT / 'acceptance-readiness.cjs'),
                        authorizationModuleSha256=digest(ROOT / 'acceptance_preflight.py'),
                        transferPlanSha256=digest(ROOT / 'transfer-plan.json'),
                        planningCeilingUsd=.30, userCeilingUsd=.50, authorityGroup=group,
                        authorizationSha256=digest(authority_root/'authorization.json'),
                        artifactTransport=artifact_transport,
                        storageModuleSha256=digest(ROOT/'acceptance_storage.py') if artifact_transport == 'GCS_CAB' else None,
                        storageManifestSha256=digest(ROOT/'storage-staging.json') if artifact_transport == 'GCS_CAB' else None,
                        controlPlaneCredentialExpiresAt=control_expiry if artifact_transport == 'GCS_CAB' else None,
                        nativeSeconds=720, externalStopSeconds=480, sessionSeconds=900,
                        originalMasksEvidence='prior native containment plus hash-bound intervening transport-only stopped boot; fresh identity/mask first guest gate mandatory')
    name = 'preflight.json' if args.mode == 'arm' else 'preservation.json' if args.mode == 'restore' else 'inspection.json'
    (ROOT / name).write_text(json.dumps(evidence, indent=2))
    print(json.dumps(evidence))


if __name__ == '__main__':
    main()
