"""One approved native acceptance session; no VM API or original Docker access.

Invoked by the existing independent controlled-startup parent over IAP. Fails
closed before provisioning if original containment, artifact or tool gates fail.
Only a new regular-file loopback XFS filesystem is formatted.
"""
import argparse
import base64
import ctypes
import datetime
import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import signal
import stat
import struct
import subprocess
import sys
import tarfile
import threading
import time
import uuid
import traceback
from urllib.parse import urlparse


def redact(text, environment=None):
    text = re.sub(r'-----BEGIN[^-]*(?:PRIVATE KEY|CERTIFICATE)-----.*?(?:-----END[^-]*-----|$)', '[REDACTED PEM]', text, flags=re.S)
    text = re.sub(r'(?i)(password|credential|token|secret|api[_-]?key)(\s*[=:]\s*)([^\s,;]+)', r'\1\2[REDACTED]', text)
    text = re.sub(r'(://[^:\s/]+:)[^@\s]+(@)', r'\1[REDACTED]\2', text)
    for key, value in (environment or {}).items():
        if value and re.search('KEY|TOKEN|PASSWORD|DATABASE_URL', key):
            text = text.replace(value, '[REDACTED]')
            if key == 'DATABASE_URL' and urlparse(value).password:
                text = text.replace(urlparse(value).password, '[REDACTED]')
    return text


def emit(kind, data):
    print(json.dumps({'kind': kind, 'data': data}, sort_keys=True), flush=True)


def need(condition, code):
    if not condition:
        raise RuntimeError(code)


def runtime_failure_reason(args, output):
    # Runtime errors use stdout JSON. Keep only its fixed public code, never
    # arbitrary subprocess stdout (which may contain generated credentials).
    if len(args) < 4 or Path(args[2]).name != 'runtime.py' or args[3] not in ('check', 'check-media', 'ready'):
        return None
    try:
        value = json.loads(output)
        reason = value.get('reason')
        if value.get('error') == 'MEDIA_ISOLATION_UNAVAILABLE' and isinstance(reason, str) and re.fullmatch('[A-Z0-9_]{1,64}', reason):
            return reason
    except (ValueError, TypeError, AttributeError):
        pass
    return None


def owned_daemon_mounts(paths, mountinfo=None):
    """Read-only diagnosis; a remaining mount never authorizes forced teardown."""
    try:
        text = Path('/proc/self/mountinfo').read_text() if mountinfo is None else mountinfo
    except OSError as error:
        return {'inspectionAvailable': False, 'errorType': type(error).__name__}
    roots = [paths['run'], paths['data']]
    mounts = []
    for line in text.splitlines():
        fields = line.split()
        if len(fields) < 10 or '-' not in fields:
            continue
        target = fields[4]
        if any(target == root or target.startswith(root+'/') for root in roots):
            mounts.append({'mountId': fields[0], 'target': target, 'filesystem': fields[fields.index('-')+1]})
    return {'inspectionAvailable': True, 'mounts': mounts}


def quiesce_controllers(processes, stop):
    # Keep the disposable daemon alive to remove containers, but stop new broker
    # work and watchdog removal before the teardown owner takes control.
    failed = False
    for process, log in reversed(processes):
        if Path(log.name).name in ('broker.log', 'watchdog.log'):
            try: stop(process)
            except Exception: failed = True
    return not failed


def release_owned_daemon_mounts(paths, session, processes_stopped):
    """Normal unmount only, in the driver's private namespace after daemon exit."""
    need(processes_stopped and re.fullmatch('[a-f0-9]{16}', session), 'DAEMON_MOUNT_OWNERSHIP_UNPROVEN')
    roots = [Path('/run/clipforge-media-isolated-'+session), Path('/var/tmp/clipforge-media-isolated-'+session)]
    need([paths['run'], paths['data']] == [p.as_posix() for p in roots], 'DAEMON_MOUNT_OWNERSHIP_UNPROVEN')
    for root in roots:
        if root.exists():
            info = root.lstat()
            need(root.resolve() == root and not root.is_symlink() and stat.S_ISDIR(info.st_mode) and
                 info.st_uid == 0 and info.st_mode & 0o077 == 0, 'DAEMON_MOUNT_OWNERSHIP_UNPROVEN')
    proof = owned_daemon_mounts(paths)
    need(proof.get('inspectionAvailable') is True and len(proof['mounts']) <= 16, 'DAEMON_MOUNT_INSPECTION_UNAVAILABLE')
    until = time.monotonic()+8
    for item in sorted(proof['mounts'], key=lambda m: m['target'].count('/'), reverse=True):
        target = Path(item['target'])
        need(any(target.as_posix().startswith(root.as_posix()+'/') for root in roots) and target.resolve() == target and
             not target.is_symlink(), 'DAEMON_MOUNT_OWNERSHIP_UNPROVEN')
        current = owned_daemon_mounts(paths)
        need(current.get('inspectionAvailable') is True and item in current['mounts'], 'DAEMON_MOUNT_IDENTITY_CHANGED')
        need(time.monotonic() < until, 'DAEMON_MOUNT_CLEANUP_DEADLINE')
        call(['umount', '--', str(target)], timeout=max(.1, until-time.monotonic()))
    final = owned_daemon_mounts(paths)
    need(final.get('inspectionAvailable') is True and final['mounts'] == [], 'DAEMON_MOUNTS_REMAIN')
    emit('nativeDaemonMountCleanup', {'normalUnmountOnly': True, 'released': len(proof['mounts']), 'mountsRemaining': 0})


_signal_trace = None

def signal_snapshot(pid=None):
    """Read-only bounded signal/OOM evidence; no argv, environment or credentials."""
    result = {'atMonotonic': time.monotonic(), 'supervisorPid': os.getpid(),
              'supervisorGroup': os.getpgrp() if hasattr(os, 'getpgrp') else None, 'targetPid': pid, 'memoryEvents': {}}
    for target in dict.fromkeys([os.getpid(), pid] if pid else [os.getpid()]):
        try:
            text = Path(f'/proc/{target}/stat').read_text().rsplit(')', 1)[1].split()
            result[str(target)] = {'state': text[0], 'parent': int(text[1]), 'group': int(text[2]), 'session': int(text[3])}
            rows = Path(f'/proc/{target}/cgroup').read_text().splitlines()
            for row in rows:
                if row.startswith('0::/'):
                    group = row[3:]
                    need('..' not in group.split('/'), 'SIGNAL_CGROUP_PATH')
                    path = Path('/sys/fs/cgroup'+group)
                    while path == Path('/sys/fs/cgroup') or Path('/sys/fs/cgroup') in path.parents:
                        try:
                            result['memoryEvents'][str(path)] = {line.split()[0]: int(line.split()[1]) for line in (path/'memory.events').read_text().splitlines()}
                        except OSError: pass
                        if path == Path('/sys/fs/cgroup'): break
                        path = path.parent
        except (OSError, ValueError, IndexError): result[str(target)] = {'exitedOrUnavailable': True}
    return result


def start_signal_trace(session):
    global _signal_trace
    need(re.fullmatch('[a-f0-9]{16}', session), 'SIGNAL_TRACE_SESSION')
    path = Path('/sys/kernel/tracing/instances/clipforge-'+session)
    try:
        path.mkdir()  # Exclusive owned instance only; never change the global tracer.
        _signal_trace = path
        (path/'buffer_size_kb').write_text('64')
        (path/'events/signal/signal_generate/filter').write_text('sig == 9 || sig == 6')
        (path/'events/signal/signal_generate/enable').write_text('1')
        (path/'tracing_on').write_text('1')
        emit('nativeSignalTrace', {'available': True, 'signal': 9, 'additionalSignal': 6, 'ownedInstance': True})
        return True
    except OSError as error:
        emit('nativeSignalTrace', {'available': False, 'errno': error.errno})
        return False


def finish_signal_trace():
    global _signal_trace
    if _signal_trace is None: return
    path = _signal_trace
    try:
        (path/'tracing_on').write_text('0')
        emit('nativeSignalOrigins', {'trace': (path/'trace').read_text()[-32768:]})
        (path/'events/signal/signal_generate/enable').write_text('0')
    finally:
        path.rmdir(); _signal_trace = None


def safe_child_stderr(args, raw, environment=None):
    if Path(args[0]).name not in ('node', 'python3', 'python'):
        return redact(raw.decode(errors='replace')[-8192:], environment)
    text = raw[:8192].decode(errors='replace')
    known = [name for name in ('_enter_buffered_busy', 'Traceback (most recent call last):',
             'ERR_MODULE_NOT_FOUND', 'ERR_ASSERTION', 'MemoryError') if name in text]
    return '; '.join(known)+' [details redacted]' if known else ('[child stderr redacted]' if raw else '')


def call(args, timeout=20, data=None, env=None, check=True):
    began = time.monotonic()
    process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               start_new_session=True, env=env or {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'})
    before_signal = signal_snapshot(process.pid)
    timed_out = False
    try: out, err = process.communicate(input=data, timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        emit('nativeDeliberateSignal', {'issuer': os.getpid(), 'targetGroup': process.pid, 'signal': 9, 'reason': 'COMMAND_TIMEOUT'})
        os.killpg(process.pid, signal.SIGKILL)
        out, err = process.communicate(timeout=3)
    result = subprocess.CompletedProcess(args, process.returncode, out, err)
    if check or timed_out or result.returncode != 0:
        if result.returncode or timed_out:
            # Fixed categories only: argv, environment and raw stderr can carry
            # generated DB/storage credentials and must never enter evidence.
            indicators = ('unauthorized', 'toomanyrequests', 'tls handshake timeout',
                          'i/o timeout', 'no such host', 'connection refused', 'x509',
                          'no space left', 'manifest unknown', 'permission denied', 'out of memory')
            diagnostic = result.stderr.decode(errors='replace').lower()
            emit('nativeSignalContext', {'before': before_signal, 'after': signal_snapshot(), 'timedOut': timed_out})
            emit('nativeCommandFailure', {'tool': Path(args[0]).name, 'exitCode': result.returncode,
                                         'signal': -result.returncode if result.returncode < 0 else None,
                                         'pid': process.pid, 'processGroup': process.pid,
                                         'stage': 'NATIVE_GUEST_COMMAND', 'timedOut': timed_out,
                                         'elapsedSeconds': time.monotonic()-began,
                                         'caller': {'file': Path(traceback.extract_stack(limit=2)[0].filename).name,
                                                    'line': traceback.extract_stack(limit=2)[0].lineno},
                                         'indicators': [item for item in indicators if item in diagnostic],
                                         'runtimeReason': runtime_failure_reason(args, result.stdout),
                                         'cause': safe_child_stderr(args, result.stderr, env)})
        if check or timed_out or result.returncode < 0:
            need(not timed_out and result.returncode == 0, 'COMMAND_FAILED_'+Path(args[0]).name.upper().replace('-', '_'))
    return result


def containment(allow_private=False):
    metadata = {str(p.relative_to('/')): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in sorted(Path('/var/lib/docker/containers').glob('*/*.json'))
                if p.is_file() and not p.is_symlink()}
    aggregate = hashlib.sha256(json.dumps(metadata, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    need(aggregate == 'd63792b86a292f25bb3045984b51ff2c0d00a6ef208d7c32ddfa9482e41adfe1', 'LEGACY_METADATA_CHANGED')
    for name in ('docker.service', 'docker.socket', 'containerd.service'):
        need(Path('/etc/systemd/system', name).is_symlink() and os.readlink('/etc/systemd/system/'+name) == '/dev/null', 'ORIGINAL_SERVICE_NOT_PERSISTENTLY_MASKED')
        value = call(['systemctl', 'show', name, '-p', 'LoadState', '-p', 'ActiveState', '-p', 'ExecMainPID']).stdout.decode()
        properties = dict(line.split('=', 1) for line in value.splitlines() if '=' in line)
        need(properties.get('LoadState') == 'masked' and properties.get('ActiveState') == 'inactive' and
             properties.get('ExecMainPID', '0') == '0', 'ORIGINAL_SERVICE_ACTIVE')
    for path in Path('/proc').glob('[0-9]*/comm'):
        try:
            comm = path.read_text().strip()
            need(comm != 'ollama', 'UNEXPECTED_OLLAMA')
            if not allow_private:
                need(comm not in ('dockerd', 'postgres') and not comm.startswith(('containerd', 'runc')), 'UNEXPECTED_LEGACY_WORKLOAD')
        except (FileNotFoundError, PermissionError):
            pass


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def native_executor_policy(root, image, session):
    return {'root': str(root), 'image': image, 'daemonSession': session,
            'projectStart': 1911000000, 'projectCount': 64, 'maxInputBytes': 4194304,
            'scratchBytes': 2097152, 'inodes': 16, 'memoryBytes': 268435456,
            'pids': 16, 'cpu': .5, 'timeoutMs': 15000, 'cleanupTimeoutMs': 30000, 'nofile': 64}


def resource_sample(runtime, cfg):
    """Read only journal-authenticated executor cgroups; never infer ownership."""
    result = {}
    db = runtime.journal(cfg)
    for record in db.records():
        saved = db.executor(record['id'])
        if not saved: continue
        identity, group = saved['container'], saved['cgroup']
        need(re.fullmatch('[a-f0-9]{64}', identity) and group.startswith('/') and
             '..' not in group.split('/') and any(part in (identity, 'docker-'+identity+'.scope') for part in group.split('/')),
             'RESOURCE_SAMPLE_IDENTITY_INVALID')
        root = Path('/sys/fs/cgroup'+group)
        try:
            result[record['id']] = {name: int((root/name).read_text()) for name in
                ('memory.current', 'memory.peak', 'memory.max', 'pids.current', 'pids.max')}
            result[record['id']]['memory.events'] = dict(zip(*(iter((root/'memory.events').read_text().split()),)*2))
        except OSError as error:
            # A cgroup can disappear between reads. Do not hide live permission/I/O failures.
            if error.errno not in (errno.ENOENT, errno.ENODEV, errno.ESRCH) and root.exists(): raise
    return result


def native_thread_security(runtime, cfg, root, manifest, docker, wait_for):
    """Existing image-level negative fixture, under the target's real controls."""
    helper = root/'harness/executor_thread_checks.py'
    expected = manifest.get('acceptanceHarnessSourceFiles', {}).get('harness/executor_thread_checks.py')
    need(expected is not None and hashlib.sha256(helper.read_bytes()).hexdigest() == expected, 'THREAD_CHECK_SOURCE_UNBOUND')
    inputs = root/'thread-input'; inputs.mkdir(mode=0o755); inputs.chmod(0o755)
    media = inputs/'media'; media.write_bytes((root/'media').read_bytes()); media.chmod(0o444)
    name = 'cf-native-threads-'+cfg['daemonSession']
    original = runtime.container_args(cfg, name, None, self_test=True)
    flags, index = [], 0
    while index < len(original):
        if original[index] == '--tmpfs' and original[index+1].startswith('/input:'):
            index += 2; continue
        value = original[index]
        if value.startswith('clipforge.s2d.runtime='): value = 'clipforge.s2d.thread-check='+cfg['daemonSession']
        flags.append(value); index += 1
    flags += ['--mount', 'type=bind,src='+str(inputs)+',dst=/input,readonly,bind-propagation=rprivate',
              '--mount', 'type=bind,src='+str(helper)+',dst=/diagnostics/check.py,readonly,bind-propagation=rprivate',
              '--entrypoint', 'python3']
    docker('create', *flags, cfg['image'], '-B', '/diagnostics/check.py')
    result = docker('start', '-a', name, timeout=15)
    proof = json.loads(result.stdout)
    need(all(proof.get(key) is True for key in ('pthreadCreation', 'networkDenied', 'outsideFilesystemDenied',
                                              'sealedInputWriteDenied', 'pidExhaustionVerified')) and
         proof.get('namespaceAndProcessClonesDenied') == 11 and proof.get('clone3Errno') == 1 and
         proof.get('peakPids') == proof.get('pidsMax') == cfg['pids'] == 16 and proof.get('finalPids') == 1,
         'THREAD_SECURITY_BOUNDARY_FAILED')
    docker('rm', '-f', name)
    wait_for(lambda: runtime.container_absent(docker('container', 'inspect', name, check=False)), timeout=8)
    emit('nativeThreadSecurity', {**proof, 'passed': True, 'sourceSha256': expected})


def run(args):
    need(platform.system() == 'Linux' and platform.machine() == 'x86_64' and os.geteuid() == 0, 'NATIVE_ROOT_REQUIRED')
    need(re.fullmatch('[a-f0-9]{16}', args.session) and re.fullmatch('[a-f0-9]{64}', args.sha256) and
         re.fullmatch('[a-f0-9]{32}', args.evidence_token), 'INVALID_SESSION')
    containment()
    need(shutil.disk_usage('/var/lib').free > 4*1024**3, 'INSUFFICIENT_FREE_DISK')
    for tool in ('/usr/bin/dockerd', '/usr/bin/containerd', '/usr/bin/docker', '/usr/sbin/mkfs.xfs',
                 '/usr/sbin/xfs_quota', '/usr/sbin/losetup', '/usr/bin/openssl'):
        need(Path(tool).is_file(), 'REQUIRED_TOOL_MISSING')
    need(call(['findmnt', '-T', '/run', '-n', '-o', 'FSTYPE']).stdout.strip() == b'tmpfs', 'PRIVATE_KEYS_REQUIRE_TMPFS')
    root = Path('/var/lib/clipforge-native-'+args.session)
    need(not root.exists() and root.parent == Path('/var/lib'), 'OWNED_ROOT_ALREADY_EXISTS')
    root.mkdir(mode=0o700)
    started = time.monotonic()
    need(265 <= args.budget_seconds <= 300, 'INVALID_GUEST_BUDGET')
    processes = []
    loop = None
    mount = root / 'xfs'
    mounted = False
    paths = None
    runtime = None
    cfg = None
    success = False
    sampler_stop, samples, sample_errors = threading.Event(), {}, []
    sampler = None

    def sample_resources():
        while not sampler_stop.wait(.05):
            try:
                for identity, value in resource_sample(runtime, cfg).items():
                    old = samples.get(identity, {})
                    value['memory.peak'] = max(value['memory.peak'], old.get('memory.peak', 0))
                    value['observations'] = old.get('observations', 0)+1
                    samples[identity] = value
            except Exception as error:
                if len(sample_errors) < 4:
                    sample_errors.append({'type': type(error).__name__, 'errno': getattr(error, 'errno', None)})
    environment = None
    phase = 'ARTIFACT'
    mappings = {p: hashlib.sha256(Path(p).read_bytes()).hexdigest() if Path(p).exists() else None for p in ('/etc/projects', '/etc/projid')}

    def remaining(minimum=30):
        need(time.monotonic()-started < args.budget_seconds-minimum, 'INSUFFICIENT_REMAINING_GUEST_BUDGET')

    def launch(argv, log_name, env=None):
        log = open(Path(paths['run']) / log_name, 'wb')
        process = subprocess.Popen(argv, env=env or {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'},
                                   stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        processes.append((process, log))
        return process

    def docker(*values, timeout=20, data=None, check=True):
        return call(daemon.client_argv(args.session, *values), timeout, data, check=check)

    def wait_for(action, timeout=15):
        until = time.monotonic()+timeout
        last_error = None
        while time.monotonic() < until:
            remaining()
            try:
                if action():
                    return
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                last_error = {'type': type(error).__name__, 'control': getattr(error, 'detail', {})}
            time.sleep(.1)
        emit('nativeWaitFailure', {'phase': phase, 'timeoutSeconds': timeout, 'lastError': last_error,
                                   'elapsedSeconds': time.monotonic()-started})
        raise RuntimeError('NATIVE_SERVICE_READINESS_TIMEOUT')

    def stop_process(process):
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=6)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=3)

    try:
        bundle = root / 'bundle.tgz'
        fd = os.open(args.bundle, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as source, open(bundle, 'xb') as target:
            need(stat.S_ISREG(os.fstat(source.fileno()).st_mode) and os.fstat(source.fileno()).st_size < 512*1024**2, 'ARTIFACT_SIZE')
            digest = hashlib.sha256()
            while chunk := source.read(1024*1024):
                target.write(chunk); digest.update(chunk)
            os.fsync(target.fileno())
        need(digest.hexdigest() == args.sha256, 'ARTIFACT_HASH_MISMATCH')
        with tarfile.open(bundle) as archive:
            need(sum(member.size for member in archive) < 2*1024**3, 'ARTIFACT_EXPANSION_LIMIT')
            archive.extractall(root, filter='data')
        manifest = json.loads((root / 'manifest.json').read_text())
        for relative, expected in manifest['sourceFiles'].items():
            need(hashlib.sha256((root / 'host' / relative).read_bytes()).hexdigest() == expected, 'SOURCE_HASH_MISMATCH')
        for relative, expected in manifest.get('acceptanceHarnessSourceFiles', {}).items():
            need(hashlib.sha256((root/relative).read_bytes()).hexdigest() == expected, 'HARNESS_SOURCE_HASH_MISMATCH')
        binding = manifest.get('nativeAcceptancePolicy', {})
        need(binding.get('memoryBytes') == 268435456 and binding.get('pids') == 16 and
             binding.get('driverSha256') == hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
             'NATIVE_RESOURCE_POLICY_UNBOUND')
        for relative, expected in manifest.get('applicationCompiledFiles', {}).items():
            need(hashlib.sha256((root/relative).read_bytes()).hexdigest() == expected, 'COMPILED_SOURCE_HASH_MISMATCH')
        need(hashlib.sha256((root / 'media').read_bytes()).hexdigest() == manifest['fixtureSha256'], 'FIXTURE_HASH_MISMATCH')
        need(hashlib.sha256((root / 'media-derived').read_bytes()).hexdigest() == manifest.get('derivedFixtureSha256'), 'DERIVED_FIXTURE_HASH_MISMATCH')
        node = str(root / 'node'); os.chmod(node, 0o555)
        need(call([node, '--version']).stdout.strip().startswith(b'v24.'), 'NODE_VERSION')
        emit('nativeEnvironment', {'kernel': platform.release(), 'architecture': platform.machine(), 'node': call([node, '--version']).stdout.decode().strip(),
                                  'docker': call(['/usr/bin/dockerd', '--version']).stdout.decode().strip(), 'originalContainmentPassed': True})
        remaining(90)
        emit('nativeExistingResidue', {'loopDevices': json.loads(call(['losetup', '--json']).stdout).get('loopdevices', []),
                                      'xfsMounts': call(['findmnt', '-rn', '-t', 'xfs', '-o', 'TARGET,SOURCE,OPTIONS'], check=False).stdout.decode().splitlines()})
        phase = 'PRIVATE_DAEMON'
        libc = ctypes.CDLL(None, use_errno=True)
        need(libc.unshare(0x00020000) == 0, 'PRIVATE_MOUNT_NAMESPACE_FAILED')
        call(['mount', '--make-rprivate', '/'])
        daemon = module('isolated_daemon', root / 'host/workers/media-isolation/isolated_daemon.py')
        paths, containerd, daemon_config = daemon.configurations(args.session)
        for key in ('run', 'data', 'client'):
            need(not Path(paths[key]).exists(), 'PRIVATE_DAEMON_RESIDUE')
            Path(paths[key]).mkdir(mode=0o700)
        Path(paths['containerdConfig']).write_text(containerd)
        Path(paths['dockerConfig']).write_text(json.dumps(daemon_config))
        launch(['/usr/bin/containerd', '--config', paths['containerdConfig']], 'containerd.log')
        wait_for(lambda: Path(paths['containerdSocket']).is_socket())
        launch(['/usr/bin/dockerd', '--config-file', paths['dockerConfig']], 'dockerd.log')
        wait_for(lambda: docker('info', check=False).returncode == 0)
        info = json.loads(docker('info', '--format', '{{json .}}').stdout)
        need(info['DockerRootDir'] == daemon_config['data-root'] and info['Containers'] == 0 and info['Driver'] == 'vfs', 'PRIVATE_DAEMON_NOT_EMPTY')
        need(not docker('ps', '-aq').stdout.strip(), 'LEGACY_METADATA_VISIBLE')
        emit('nativePrivateDaemon', {'emptyInventory': True, 'separateDataRoot': True, 'privateUnixSocket': True, 'originalMasksPreserved': True})
        phase = 'FIXTURE_IMAGES'
        need(manifest.get('version') == 2 and manifest.get('fixtureImagesTransferred') is True, 'OFFLINE_FIXTURE_IMAGES_REQUIRED')
        need(hashlib.sha256((root / 'images.tar').read_bytes()).hexdigest() == manifest['imageArchive']['sha256'], 'IMAGE_ARCHIVE_HASH_MISMATCH')
        docker('load', '-i', str(root / 'images.tar'), timeout=60)
        verify_fixture_images(manifest, docker)
        emit('nativeOfflineFixtureImages', {'verified': True, 'registryAccessRequired': False})
        remaining(100)
        phase = 'XFS_PROVISION'
        mount.mkdir(mode=0o700)
        image = root / 'scratch.xfs'
        image_fd = os.open(image, os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        os.posix_fallocate(image_fd, 0, 512*1024**2); os.fsync(image_fd); os.close(image_fd)
        loop = call(['/usr/sbin/losetup', '--find', '--show', str(image)]).stdout.decode().strip()
        need(re.fullmatch('/dev/loop[0-9]+', loop) and os.major(os.stat(loop).st_rdev) == 7, 'UNSAFE_LOOP_DEVICE')
        need(call(['/usr/sbin/losetup', '-n', '-O', 'BACK-FILE', loop]).stdout.decode().strip() == str(image), 'LOOP_BACKING_IDENTITY')
        call(['/usr/sbin/mkfs.xfs', '-f', loop])
        call(['mount', '-t', 'xfs', '-o', 'prjquota,nodev,nosuid,noexec', loop, str(mount)])
        mounted = True; os.chmod(mount, 0o700)
        cfg = native_executor_policy(mount, manifest['executorImage'], args.session)
        policy_path = root / 'runtime.json'; policy_path.write_text(json.dumps(cfg)); policy_path.chmod(0o600)
        runtime_script = root / 'host/workers/media-isolation/runtime.py'
        runtime = module('native_runtime_acceptance', runtime_script)
        runtime.policy(cfg)
        phase = 'NATIVE_QUOTAS'
        native_quotas(runtime, cfg, root / 'media')
        phase = 'DATABASE_STORAGE'
        private = Path(paths['run']) / 'private'; private.mkdir(mode=0o700)
        pg_password, storage_password = secrets.token_hex(24), secrets.token_hex(24)
        (private / 'pg.env').write_text('POSTGRES_USER=native\nPOSTGRES_DB=clip_native_acceptance\nPOSTGRES_PASSWORD='+pg_password+'\n')
        (private / 'minio.env').write_text('MINIO_ROOT_USER=native_fixture\nMINIO_ROOT_PASSWORD='+storage_password+'\n')
        for path in private.iterdir(): path.chmod(0o600)
        pg_name, minio_name = 'cf-native-pg-'+args.session, 'cf-native-minio-'+args.session
        # No restart policy is inherited and no application volume is mounted.
        # Bridge-none daemon fixtures use host network, but their listeners are
        # explicitly loopback-only inside these command-line controlled services.
        docker('run', '--pull', 'never', '-d', '--name', pg_name, '--restart', 'no', '--network', 'host', '--memory', '256m',
               '--env-file', str(private / 'pg.env'), '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=134217728',
               manifest['fixtureImages']['postgres:17-alpine'], '-c', 'listen_addresses=127.0.0.1', '-p', '15432')
        docker('run', '--pull', 'never', '-d', '--name', minio_name, '--restart', 'no', '--network', 'host', '--memory', '384m',
               '--env-file', str(private / 'minio.env'), '--tmpfs', '/data:rw,noexec,nosuid,size=67108864',
               manifest['fixtureImages']['quay.io/minio/minio:latest'], 'server', '/data', '--address', '127.0.0.1:19000', '--console-address', '127.0.0.1:19001')
        wait_for(lambda: docker('exec', pg_name, 'pg_isready', '-U', 'native', '-d', 'clip_native_acceptance', '-p', '15432', check=False).returncode == 0)
        for migration in sorted((root / 'migrations').glob('*/migration.sql')):
            docker('exec', '-i', pg_name, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'native', '-d', 'clip_native_acceptance', '-p', '15432', data=migration.read_bytes())
        environment = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'NODE_ENV': 'production',
            'DATABASE_URL': 'postgresql://native:'+pg_password+'@127.0.0.1:15432/clip_native_acceptance',
            'REDIS_URL': 'redis://127.0.0.1:16379', 'S3_ENDPOINT': 'http://127.0.0.1:19000', 'S3_REGION': 'us-east-1',
            'S3_BUCKET': 'native-fixtures', 'S3_ACCESS_KEY_ID': 'native_fixture', 'S3_SECRET_ACCESS_KEY': storage_password,
            'S3_FORCE_PATH_STYLE': 'true', 'WORKER_ID': 'native-worker-'+args.session,
            'MAX_UPLOAD_BYTES': '65536', 'MEDIA_PROCESS_TIMEOUT_MS': '15000',
            'RENDER_MAX_OUTPUT_BYTES': '2097152', 'RENDER_PROCESS_TIMEOUT_MS': '15000',
            'FINAL_COMPOSITION_MAX_OUTPUT_BYTES': '2097152', 'FINAL_COMPOSITION_PROCESS_TIMEOUT_MS': '15000',
            'REFRAME_PROCESS_TIMEOUT_MS': '15000', 'REFRAME_SAMPLE_INTERVAL_MS': '1500', 'REFRAME_MAX_FRAMES': '2',
            'AUTH_MODE': 'session', 'SESSION_COOKIE_SECURE': 'true', 'EMAIL_PROVIDER': 'smtp', 'SMTP_HOST': 'smtp.native.invalid',
            'ACTION_TOKEN_SIGNING_KEY': secrets.token_hex(32), 'MFA_ENCRYPTION_KEY': base64.b64encode(secrets.token_bytes(32)).decode(),
            'METRICS_TOKEN': secrets.token_hex(32), 'WEB_ORIGIN': 'https://native.invalid', 'APP_PUBLIC_URL': 'https://native.invalid',
            'TRANSCRIPTION_PROVIDER': 'whisper-http', 'SEMANTIC_PROVIDER': 'openai-compatible',
            'NATIVE_ACCEPTANCE_ROOT': str(root)}
        call([node, str(root / 'app/acceptance-client.mjs'), '--provision'], env=environment)
        phase = 'TLS_AND_BROKER'
        tls = root / 'tls'; tls.symlink_to(private / 'tls', target_is_directory=True)
        # Broker protected-file validation uses canonical paths; only the client
        # convenience path is a symlink and the actual key files live on tmpfs.
        tls_real = private / 'tls'; tls_real.mkdir(mode=0o700)
        certificates(tls_real)
        fingerprint = call(['openssl', 'x509', '-in', str(tls_real / 'client.crt'), '-noout', '-fingerprint', '-sha256']).stdout.decode().strip().split('=')[-1]
        environment.update({'MEDIA_BROKER_URL': 'https://127.0.0.1:19443', 'MEDIA_BROKER_CA_FILE': str(tls_real / 'ca.crt'),
                            'MEDIA_BROKER_CERT_FILE': str(tls_real / 'client.crt'), 'MEDIA_BROKER_KEY_FILE': str(tls_real / 'client.key')})
        staging = root / 'broker-staging'; staging.mkdir(mode=0o700)
        broker_config = {'host': '127.0.0.1', 'port': 19443, 'ca': str(tls_real / 'ca.crt'), 'cert': str(tls_real / 'server.crt'),
                         'key': str(tls_real / 'server.key'), 'policy': str(policy_path), 'runtimeScript': str(runtime_script),
                         'stagingRoot': str(staging), 'peers': [{'fingerprint': fingerprint, 'workerId': environment['WORKER_ID']}]}
        config_path = root / 'broker.json'; config_path.write_text(json.dumps(broker_config)); config_path.chmod(0o600)
        environment['MEDIA_BROKER_CONFIG'] = str(config_path)
        need(start_signal_trace(args.session), 'SIGNAL_ORIGIN_TRACE_REQUIRED')
        emit('nativeSignalBaseline', signal_snapshot())
        watchdog = launch(['/usr/bin/python3', '-B', str(runtime_script), 'watchdog', '--config', str(policy_path)], 'watchdog.log')
        wait_for(lambda: time.monotonic()-runtime.journal(cfg).watchdog() < 1)
        proof = json.loads(call(['/usr/bin/python3', '-B', str(runtime_script), 'check', '--config', str(policy_path)]).stdout)
        need(proof.get('ready') is True and proof.get('version') == runtime.VERSION, 'NATIVE_TARGET_GATE_FAILED')
        emit('nativeTargetGate', {'passed': True, 'store': 'classic-vfs', 'offlineImages': 3,
                                 'xfsLandlockSeccompCgroupsVerified': True, 'limits': cfg})
        phase = 'NATIVE_THREAD_SECURITY'
        native_thread_security(runtime, cfg, root, manifest, docker, wait_for)
        sampler = threading.Thread(target=sample_resources, daemon=True)
        sampler.start()
        phase = 'TLS_AND_BROKER'
        broker = launch([node, str(root / 'app/dist/media-broker-main.js')], 'broker.log', environment)
        wait_for(lambda: b'MEDIA_BROKER_READY' in (Path(paths['run']) / 'broker.log').read_bytes(), timeout=25)
        remaining(165)
        phase = 'INTEGRATED_CLIENT'
        result = call([node, str(root / 'app/acceptance-client.mjs')], timeout=115, env=environment, check=False)
        for line in result.stdout.decode().splitlines():
            value = json.loads(line); emit(value['kind'], value['data'])
        need(result.returncode == 0, 'NATIVE_CLIENT_FAILED')
        wait_for(lambda: not runtime.journal(cfg).records(), timeout=20)
        need(not docker('ps', '-aq', '--filter', 'label=clipforge.s2d.runtime='+runtime.VERSION).stdout.strip(), 'EXECUTOR_RESIDUE')
        need(watchdog.poll() is None and broker.poll() is None, 'SUPERVISOR_FAILED')
        phase = 'NATIVE_PROCESS_RECOVERY'
        native_process_recovery(runtime, cfg, root / 'media', wait_for)
        native_reclamation_recovery(runtime, cfg, root/'media', wait_for)
        emit('nativeRecoveryVerificationPassed', True)
        success = True
        emit('nativeRecoveryDiagnostic', runtime.recovery_snapshot(cfg))
        emit('nativeIntegratedChecksPassed', True)
    except BaseException as error:
        reason = str(error) if re.fullmatch('[A-Z0-9_]{1,80}', str(error)) else type(error).__name__
        emit('nativeServiceLifecycle', [{'service': Path(log.name).name, 'pid': process.pid, 'exitCode': process.poll(), 'running': process.poll() is None} for process, log in processes])
        emit('nativeAcceptanceFailure', {'phase': phase, 'code': reason,
             'frames': [{'file': Path(frame.filename).name, 'line': frame.lineno, 'function': frame.name}
                        for frame in traceback.extract_tb(error.__traceback__)[-5:]]})
        if runtime is not None and cfg is not None:
            try: emit('nativeRecoveryDiagnostic', runtime.recovery_snapshot(cfg))
            except Exception as diagnostic_error:
                emit('nativeRecoveryDiagnosticFailure', {'type': type(diagnostic_error).__name__})
        for unit in ('kernel', 'systemd-oomd.service'):
            try:
                args_log = ['journalctl', '-b', '--no-pager', '-n', '80']+(['-k'] if unit == 'kernel' else ['-u', unit])
                status = call(args_log, timeout=3, check=False)
                lines = [line for line in status.stdout.decode(errors='replace').splitlines() if any(term in line.lower() for term in ('oom', 'killed process', 'memory pressure'))]
                emit('nativeOomEvidence', {'source': unit, 'available': status.returncode == 0, 'lines': lines[-20:]})
            except Exception as evidence_error: emit('nativeOomEvidence', {'source': unit, 'available': False})
        if paths:
            for filename in ('dockerd.log', 'containerd.log', 'broker.log', 'watchdog.log'):
                diagnostic = Path(paths['run']) / filename
                if diagnostic.is_file():
                    emit('nativeServiceDiagnostic', {'service': filename,
                         'cause': redact(diagnostic.read_text(errors='replace')[-8192:], environment)})
    finally:
        sampler_stop.set()
        if sampler is not None:
            sampler.join(5)
            emit('nativeResourceSamples', {'executors': samples, 'errors': sample_errors,
                 'stopped': not sampler.is_alive(), 'sampleIntervalMs': 50, 'source': 'authenticated-journal-cgroups'})
        trace_cleaned = sampler is None or not sampler.is_alive()
        try:
            finish_signal_trace()
        except Exception as trace_error:
            trace_cleaned = False
            emit('nativeSignalTraceCleanupFailure', {'type': type(trace_error).__name__})
        # The reviewed parent persists all lines BEFORE acknowledging cleanup.
        emit('quotaEvidenceReady', {'token': args.evidence_token})
        import select
        acknowledged = False
        if select.select([sys.stdin], [], [], 5)[0]:
            acknowledged = sys.stdin.readline(128).strip() == 'ACK:'+args.evidence_token
        emit('evidenceAcknowledged', acknowledged)
        cleaned, cleanup_errors = trace_cleaned, ([] if trace_cleaned else ['SIGNAL_TRACE_CLEANUP'])
        if not quiesce_controllers(processes, stop_process):
            cleaned = False; cleanup_errors.append('CONTROLLER_QUIESCE')
        if paths:
            try:
                # Only this freshly proven daemon/socket can be addressed.
                ids = docker('ps', '-aq', check=False).stdout.decode().split()
                if ids: docker('rm', '-f', *ids)
            except Exception:
                cleaned = False; cleanup_errors.append('PRIVATE_CONTAINER_CLEANUP')
        for process, log in reversed(processes):
            try: stop_process(process)
            except Exception: cleaned = False; cleanup_errors.append('PROCESS_CLEANUP')
            log.close()
        mounted, loop, filesystem_errors = release_filesystem(mount, mounted, loop)
        emit('nativeFilesystemCleanup', {'unmounted': not mounted, 'loopDetached': loop is None,
                                        'errors': filesystem_errors})
        if filesystem_errors:
            cleaned = False; cleanup_errors.extend(filesystem_errors)
        if paths:
            emit('nativeDaemonMountsAfterStop', {**owned_daemon_mounts(paths),
                 'supervisedProcessesStopped': all(process.poll() is not None for process, _ in processes)})
            try:
                release_owned_daemon_mounts(paths, args.session, all(process.poll() is not None for process, _ in processes))
            except Exception as error:
                cleaned = False; cleanup_errors.append('DAEMON_MOUNT_CLEANUP')
                emit('nativeDaemonMountCleanupFailure', {'errorType': type(error).__name__,
                     'code': str(error) if re.fullmatch('[A-Z0-9_]{1,64}', str(error)) else 'OWNED_MOUNT_CLEANUP_FAILED'})
            for key in ('run', 'data'):
                try:
                    path = Path(paths[key])
                    need(path.name == 'clipforge-media-isolated-'+args.session and not path.is_symlink(), 'UNSAFE_OWNED_CLEANUP')
                    if path.exists(): shutil.rmtree(path)
                except Exception as error:
                    cleaned = False; cleanup_errors.append('DAEMON_DIRECTORY_CLEANUP')
                    emit('nativeCleanupFailure', {'resource': key, 'errorType': type(error).__name__,
                                                  'errno': getattr(error, 'errno', None)})
        after = {p: hashlib.sha256(Path(p).read_bytes()).hexdigest() if Path(p).exists() else None for p in mappings}
        cleaned = cleaned and mappings == after and not mounted and loop is None
        try: containment()
        except Exception: cleaned = False; cleanup_errors.append('FINAL_CONTAINMENT')
        if cleaned:
            need(root.name == 'clipforge-native-'+args.session and root.parent == Path('/var/lib') and not root.is_symlink(), 'UNSAFE_SOURCE_CLEANUP')
            shutil.rmtree(root)
        emit('nativeAcceptanceCleanup', {'cleaned': cleaned, 'errors': cleanup_errors, 'mappingHashesUnchanged': mappings == after, 'elapsedSeconds': time.monotonic()-started})
        emit('nativeAcceptancePassed', success and cleaned and acknowledged)
        if not (success and cleaned and acknowledged):
            raise RuntimeError('NATIVE_ACCEPTANCE_INCOMPLETE')


def release_filesystem(mount, mounted, loop):
    """Only the caller's previously validated mount/backing loop enters here.

    A failed unmount must retain the loop; no lazy/forced unmount or detach.
    Preserve incomplete state so retry never mistakes it for a clean teardown.
    """
    errors = []
    if mounted:
        try: call(['umount', str(mount)]); mounted = False
        except Exception: errors.append('XFS_UNMOUNT')
    if loop and not mounted:
        try:
            call(['/usr/sbin/losetup', '-d', loop])
            devices = json.loads(call(['/usr/sbin/losetup', '--json']).stdout).get('loopdevices', [])
            need(not any(device.get('name') == loop for device in devices), 'LOOP_DETACH_UNCONFIRMED')
            loop = None
        except Exception: errors.append('LOOP_DETACH')
    return mounted, loop, errors


def certificates(root):
    def openssl(*argv):
        call(['openssl', *argv])
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(root / 'ca.key'), '-out', str(root / 'ca.crt'), '-days', '1', '-subj', '/CN=ClipForge native acceptance CA')
    for name in ('server', 'client', 'outsider'):
        openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(root / (name+'.key')), '-out', str(root / (name+'.csr')), '-subj', '/CN='+name)
        extensions = root / 'extensions'
        extensions.write_text('subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' if name == 'server' else 'extendedKeyUsage=clientAuth\n')
        openssl('x509', '-req', '-in', str(root / (name+'.csr')), '-CA', str(root / 'ca.crt'), '-CAkey', str(root / 'ca.key'), '-CAcreateserial', '-out', str(root / (name+'.crt')), '-days', '1', '-extfile', str(extensions))
    for path in root.iterdir(): path.chmod(0o600)
    openssl('verify', '-CAfile', str(root / 'ca.crt'), str(root / 'server.crt'), str(root / 'client.crt'))


def verify_fixture_images(manifest, docker):
    references = [manifest['executorImage'], *manifest['fixtureImages'].values()]
    need(len(references) == 3 and len(set(references)) == 3 and
         all(re.fullmatch(r'sha256:[a-f0-9]{64}', ref) for ref in references), 'FIXTURE_IMAGE_ID_INVALID')
    for reference in references:
        actual = docker('image', 'inspect', reference, '--format', '{{.Id}}').stdout.decode().strip()
        need(actual == reference, 'OFFLINE_FIXTURE_IMAGE_MISSING_OR_CHANGED')


DIAGNOSTIC_PREFIX = """
import os, sys, errno, json, time, socket, ctypes, fcntl
sys.path.insert(0, '/opt/executor')
import executor
os.chdir('/scratch')
executor.boundary()
"""
BOUNDARY_CHECKS = """
checks = {}
def denied(name, operation, allowed):
    try:
        operation()
    except OSError as error:
        if error.errno in allowed:
            checks[name] = error.errno
            return
        raise
    raise RuntimeError('NATIVE_RESTRICTION_BYPASS')
denied('network', lambda: socket.socket(), (errno.EPERM,))
denied('outsideRead', lambda: os.open('/etc/passwd', os.O_RDONLY), (errno.EACCES,))
denied('inputWrite', lambda: os.open('/input/media', os.O_WRONLY), (errno.EROFS, errno.EACCES))
denied('symlinkEscape', lambda: os.open('/scratch/outside', os.O_RDONLY), (errno.EACCES,))
denied('symlinkCreation', lambda: os.symlink('/etc/passwd', '/scratch/new-link'), (errno.EPERM,))
libc = ctypes.CDLL(None, use_errno=True)
for name, operation in [('mount', lambda: libc.mount(b'none', b'/scratch', b'tmpfs', 0, 0)),
                        ('unshare', lambda: libc.unshare(0x10000000))]:
    if operation() != -1 or ctypes.get_errno() != errno.EPERM:
        raise RuntimeError('NATIVE_CONTROL_BYPASS')
    checks[name] = errno.EPERM
fd = os.open('/scratch/mutation', os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
denied('projectMutation', lambda: fcntl.ioctl(fd, 0x401c5820, bytes(28)), (errno.EPERM,))
os.close(fd)
denied('shellExecution', lambda: os.execve('/bin/sh', ['sh', '-c', 'exit 0'], {}), (errno.EACCES,))
print(json.dumps({'allDenied': True, 'checks': checks, 'productionBoundary': True}), flush=True)
"""

QUOTA_WRITER = """
accepted = 0
error_number = None
sync_error = None
if test == 'bytes':
    fd = os.open('/scratch/full', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        while accepted < byte_ceiling:
            accepted += os.write(fd, bytes(4096))
    except OSError as error:
        error_number = error.errno
    try:
        os.fsync(fd)
    except OSError as error:
        sync_error = error.errno
    os.close(fd)
else:
    try:
        for number in range(128):
            fd = os.open('/scratch/f'+str(number), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
            accepted += 1
    except OSError as error:
        error_number = error.errno
print(json.dumps({'accepted': accepted, 'errno': error_number, 'fsyncErrno': sync_error}), flush=True)
"""


def verified_reclaimed(runtime, config, record, test):
    project = runtime.project(config, record)
    counters = {flag: runtime.usage(config, project, flag) for flag in ('-b', '-i')}
    need(all(value['used'] == 0 and value['hard'] == 0 for value in counters.values()), 'POST_CLEANUP_QUOTA_NOT_ZERO')
    need(runtime.journal(config).get(record['id'])['cleaned'] == 1, 'POST_CLEANUP_JOURNAL_NOT_CLEAN')
    emit('nativeQuotaReclaimed', {'test': test, 'operationId': record['id'], 'projectId': project,
                                 'kernelCounters': counters, 'verifiedAfterCleanup': True})


def native_reclamation_recovery(runtime, config, source, wait_for):
    runtime._control.stage = 'NATIVE_HOST_CONTROL_DIAGNOSTIC'
    runtime._control.operation = 'host-control-diagnostic'
    try:
        runtime.command([sys.executable, '-B', '-c', "import sys;sys.stderr.write('CONTROL_FAILURE_FIXTURE\\n');sys.exit(7)"])
        raise RuntimeError('HOST_CONTROL_FAILURE_NOT_DETECTED')
    except runtime.HostControlError as error:
        need(error.detail['returnCode'] == 7 and error.detail['stderr'].strip() == 'CONTROL_FAILURE_FIXTURE' and
             error.detail['pid'] == error.detail['processGroup'], 'HOST_CONTROL_DIAGNOSTIC_MISSING')
        emit('nativeHostControlFailurePreserved', {'expectedInjection': True, 'code': str(error), **error.detail})
    db = runtime.journal(config)
    owner = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(60)'], start_new_session=True)
    held = None
    try:
        identity = str(uuid.uuid4()); digest = hashlib.sha256(source.read_bytes()).hexdigest()
        record = db.reserve(identity, {'identity': {'sha256': digest}}, config, time.monotonic()+45,
                            owner.pid, runtime.birth(owner.pid), config['projectCount'])
        runtime._control.operation = identity; runtime._control.stage = 'NATIVE_RECLAMATION_DIAGNOSTIC'
        path = runtime.prepare(config, record, {'sha256': digest}, os.open(source, os.O_RDONLY))
        held = os.open(path/'scratch/held', os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
        os.write(held, bytes(16384)); os.fsync(held)
        db.finish(identity, 'FAILED')
        try:
            runtime.cleanup(config, record, budget_seconds=2)
            raise RuntimeError('OPEN_DESCRIPTOR_QUARANTINE_BYPASS')
        except runtime.HostControlError as error:
            need(str(error) == 'QUOTA_NOT_RECLAIMED', 'UNEXPECTED_HOST_CONTROL_FAILURE')
            emit('nativeExpectedReclamationFailure', {'expectedInjection': True, 'code': str(error), **error.detail})
        counters = {flag: runtime.usage(config, runtime.project(config, record), flag) for flag in ('-b', '-i')}
        need(all(value['used'] > 0 and value['hard'] > 0 for value in counters.values()) and
             db.get(identity)['cleaned'] == 0 and db.recovery(identity) is not None, 'QUARANTINE_NOT_ENFORCING')
        try:
            db.reserve(str(uuid.uuid4()), {}, config, time.monotonic()+10, owner.pid, runtime.birth(owner.pid), config['projectCount'])
            raise RuntimeError('PROJECT_REUSE_BYPASS')
        except RuntimeError as error:
            need(str(error) == 'BUSY_OR_REPLAY', 'QUARANTINE_ADMISSION_FAILURE')
        emit('nativeOpenDescriptorQuarantine', {'operationId': identity, 'projectId': runtime.project(config, record),
             'kernelCounters': counters, 'unlinkedDescriptorStillOpen': True, 'newAdmissionDenied': True,
             'quarantine': db.recovery(identity)})
        os.close(held); held = None
        runtime.cleanup(config, record); runtime.cleanup(config, record)
        verified_reclaimed(runtime, config, record, 'open-descriptor-retry-idempotency')
        wait_for(lambda: 0 <= time.monotonic()-db.watchdog() < 1, timeout=5)
    finally:
        if held is not None: os.close(held)
        if owner.poll() is None: os.killpg(owner.pid, signal.SIGKILL)
        owner.wait(timeout=3)


def native_process_recovery(runtime, config, source, wait_for):
    db = runtime.journal(config)
    for test in ('timeout', 'owner-interruption', 'cancellation', 'cgroup-fallback'):
        # Trusted dummy owner is a separate process group. The independently
        # running production watchdog must reap both it and the real confined
        # diagnostic container; no synthetic process/control API is substituted.
        owner = subprocess.Popen(['/usr/bin/python3', '-c', 'import time;time.sleep(60)'], start_new_session=True)
        identity = str(uuid.uuid4())
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        record = db.reserve(identity, {'identity': {'sha256': digest}}, config,
                            time.monotonic()+8, owner.pid, runtime.birth(owner.pid), config['projectCount'])
        runtime._control.operation = identity; runtime._control.stage = 'NATIVE_PROCESS_RECOVERY'
        path = runtime.prepare(config, record, {'sha256': digest}, os.open(source, os.O_RDONLY))
        name = runtime.operation_name(identity)
        try:
            runtime.docker(config, 'create', *runtime.container_args(config, name, path),
                           '--entrypoint', 'python3', config['image'], '-B', '-c',
                           DIAGNOSTIC_PREFIX+"\nprint('CONFINED_READY',flush=True)\nwhile True: time.sleep(.1)")
            runtime.docker(config, 'start', name)
            state = json.loads(runtime.docker(config, 'inspect', name).stdout)[0]
            runtime.validate_container(record, config, state, path)
            need(state['State']['Running'], 'HELD_EXECUTOR_NOT_RUNNING')
            pid = state['State']['Pid']; born = runtime.birth(pid)
            need(born is not None, 'EXECUTOR_PID_NOT_OBSERVED')
            # Ensure the child has reached its actual inner seccomp boundary.
            def inner_boundary():
                status = Path('/proc/'+str(pid)+'/status').read_text()
                filters = re.search(r'^Seccomp_filters:\s*(\d+)$', status, re.M)
                return 'Seccomp:\t2' in status and filters is not None and int(filters[1]) >= 2
            wait_for(inner_boundary, timeout=2)
            if test == 'cgroup-fallback':
                # Exercise real cgroup.kill with Docker RPC forbidden in this
                # caller only. The daemon remains available for verified cleanup;
                # do not claim a real daemon outage from this controlled boundary.
                original = runtime.docker
                def forbidden(*_args, **_options): raise RuntimeError('DOCKER_RPC_DURING_CGROUP_FALLBACK')
                runtime.docker = forbidden
                try: need(runtime.emergency_reap(config, record), 'CGROUP_FALLBACK_NOT_EXECUTED')
                finally: runtime.docker = original
                cgroup_receipts = [json.loads(entry['detail']) for entry in db.events(identity) if entry['kind'] == 'CGROUP_REAPED']
                need(cgroup_receipts and cgroup_receipts[0]['killIssued'] is True, 'CGROUP_KILL_NOT_ISSUED')
                need(db.finish(identity, 'CANCELLED'), 'CANCEL_FENCE')
                runtime.cleanup(config, record)
                emit('nativeCgroupRecovery', {'operationId': identity, 'executor': db.executor(identity),
                     'actualKernelKill': True, 'kernelEmptyOrAbsentVerified': True, 'kernelReceipt': cgroup_receipts[0],
                     'dockerRpcForbiddenDuringKill': True, 'realDaemonOutageClaimed': False})
            elif test == 'cancellation':
                need(db.finish(identity, 'CANCELLED'), 'CANCEL_FENCE')
                runtime.cleanup(config, record)
                os.killpg(owner.pid, signal.SIGKILL)
            elif test == 'owner-interruption':
                os.killpg(owner.pid, signal.SIGKILL); owner.wait(timeout=2)
            else:
                # Keep the trusted owner heartbeat alive until the real deadline.
                while time.monotonic() < record['deadline']:
                    db.pulse(identity); time.sleep(.1)
            wait_for(lambda: db.get(identity)['cleaned'] == 1, timeout=config['cleanupTimeoutMs']/1000+2)
            need(runtime.birth(pid) != born and not path.exists(), 'HELD_EXECUTOR_NOT_REAPED')
            need(runtime.docker(config, 'inspect', name, check=False).returncode != 0, 'HELD_CONTAINER_RESIDUE')
            actual = db.get(identity)['state']
            expected = {'timeout': 'TIMED_OUT', 'owner-interruption': 'ABANDONED', 'cancellation': 'CANCELLED', 'cgroup-fallback': 'CANCELLED'}[test]
            need(actual == expected, 'RECOVERY_STATE_MISMATCH')
            need(not db.finish(identity, 'SUCCEEDED', '{}'), 'STALE_NATIVE_RESULT_ALLOWED')
            emit('nativeProcessRecovery', {'test': test, 'realConfinedDiagnostic': True,
                                          'ffprobeHangClaimed': False, 'state': actual,
                                          'pidReaped': True, 'containerRemoved': True, 'scratchRemoved': True})
            verified_reclaimed(runtime, config, record, test)
        finally:
            if owner.poll() is None: os.killpg(owner.pid, signal.SIGKILL)
            owner.wait(timeout=3)


def concurrent_native_cleanup(runtime, config, record):
    barrier = threading.Barrier(2)
    errors = []
    def clean():
        try:
            barrier.wait(timeout=2)
            runtime.cleanup(config, record)
        except BaseException as error:
            errors.append(type(error).__name__)
    workers = [threading.Thread(target=clean, daemon=True) for _ in range(2)]
    for worker in workers: worker.start()
    until = time.monotonic()+config['cleanupTimeoutMs']/1000+2
    for worker in workers: worker.join(timeout=max(0, until-time.monotonic()))
    need(not errors and all(not worker.is_alive() for worker in workers), 'NATIVE_CONCURRENT_REMOVAL_FAILED')
    identity = runtime.journal(config).container(record['id'])
    need(isinstance(identity, str) and re.fullmatch('[a-f0-9]{64}', identity), 'NATIVE_CONTAINER_IDENTITY_MISSING')
    for target in (identity, runtime.operation_name(record['id'])):
        need(runtime.container_absent(runtime.docker(config, 'container', 'inspect', target, check=False)), 'CONTAINER_REMOVAL_UNCONFIRMED')
    emit('nativeConcurrentRemoval', {'workers': 2, 'sharedCleanupPassed': True, 'authoritativeAbsence': True})


def native_quotas(runtime, config, source):
    db = runtime.journal(config)
    for test in ('bytes', 'inodes', 'boundary'):
        identity = str(uuid.uuid4())
        record = db.reserve(identity, {'identity': {'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}}, config,
                            time.monotonic()+30, os.getpid(), runtime.birth(os.getpid()), config['projectCount'])
        runtime._control.operation = identity; runtime._control.stage = 'NATIVE_QUOTA_DIAGNOSTIC'
        path = runtime.prepare(config, record, {'sha256': hashlib.sha256(source.read_bytes()).hexdigest()}, os.open(source, os.O_RDONLY))
        if test == 'boundary':
            (path / 'scratch' / 'outside').symlink_to('/etc/passwd')
        # A diagnostic writer uses the exact production container flags and
        # executor.boundary(), with a reviewed fixed Python command replacing
        # FFprobe. This proves native enforcement, not a broker FFprobe result.
        byte_ceiling = config['maxInputBytes']+config['scratchBytes']+65536
        need(0 < byte_ceiling <= 8*1024**2, 'QUOTA_DIAGNOSTIC_BOUND')
        program = DIAGNOSTIC_PREFIX + (BOUNDARY_CHECKS if test == 'boundary' else "\ntest="+repr(test)+"\nbyte_ceiling="+str(byte_ceiling)+"\n" + QUOTA_WRITER)
        name = runtime.operation_name(identity)
        runtime.docker(config, 'create', *runtime.container_args(config, name, path),
                       '--entrypoint', 'python3', config['image'], '-B', '-c', program)
        state = json.loads(runtime.docker(config, 'inspect', name).stdout)[0]
        runtime.validate_container(record, config, state, path)
        output = runtime.docker(config, 'start', '-a', name).stdout
        state = json.loads(runtime.docker(config, 'inspect', name).stdout)[0]
        need(state['State']['ExitCode'] == 0, 'NATIVE_QUOTA_WRITER_FAILED')
        result = json.loads(output)
        if test == 'boundary':
            need(result.get('allDenied') is True, 'NATIVE_RESTRICTION_BYPASS')
            need(runtime.project_identity(path / 'scratch')[0] == runtime.project(config, record), 'PROJECT_MUTATED')
            emit('nativeBoundaryDenied', result)
            db.finish(identity, 'FAILED'); runtime.cleanup(config, record)
            verified_reclaimed(runtime, config, record, test)
            continue
        need(result.get('errno') in (errno.ENOSPC, errno.EDQUOT), 'NO_NATIVE_QUOTA_REJECTION')
        accounting = runtime.usage(config, runtime.project(config, record), '-b' if test == 'bytes' else '-i')
        hard = (config['maxInputBytes']+config['scratchBytes'])//1024 if test == 'bytes' else config['inodes']
        need(accounting['hard'] == hard and 0 < accounting['used'] <= hard, 'NATIVE_QUOTA_ACCOUNTING')
        if test == 'inodes': need(accounting['used'] == hard, 'INODE_HARD_BOUNDARY_NOT_REACHED')
        capacity = os.statvfs(config['root'])
        need(capacity.f_bavail*capacity.f_frsize > 128*1024**2 and capacity.f_favail > 1024, 'GLOBAL_FILESYSTEM_CAPACITY')
        control = Path(config['root']) / 'outside-project-control'
        with open(control, 'xb', buffering=0) as target:
            target.write(bytes(4096)); os.fsync(target.fileno())
        need(runtime.project_identity(control)[0] == 0, 'CONTROL_PROJECT_NOT_ZERO'); control.unlink()
        emit('nativeQuotaBoundary', {'test': test, 'result': result, 'accounting': accounting, 'outsideProjectWriteSucceeded': True})
        db.finish(identity, 'FAILED')
        if test == 'inodes': concurrent_native_cleanup(runtime, config, record)
        else: runtime.cleanup(config, record)
        verified_reclaimed(runtime, config, record, test)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bundle', required=True); parser.add_argument('--sha256', required=True)
    parser.add_argument('--session', required=True); parser.add_argument('--evidence-token', required=True)
    parser.add_argument('--budget-seconds', type=int, default=300)
    options = parser.parse_args()
    try: run(options)
    except BaseException: sys.exit(1)

