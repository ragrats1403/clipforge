"""Root-only Linux host runtime and independent watchdog. No network listener.

One operation per host. Uses the existing P2 journal and P3 ioctl/report helpers.
No mkfs/mount/install operations: an approved existing XFS mount is mandatory.
"""
import argparse
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import platform
import re
import shutil
import select
import io
import signal
import stat
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
try:
    import fcntl
except ImportError:
    fcntl = None

ROOT = Path(__file__).resolve().parents[2]


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


journal_module = load_module('s2d_operations', 'prototypes/media-isolation/operations.py')
p3 = load_module('s2d_p3', 'prototypes/native-xfs/verify.py')
daemon_module = load_module('s2d_isolated_daemon', 'workers/media-isolation/isolated_daemon.py')
media_operations = load_module('s2d_media_operations', 'workers/media-isolation/media_operations.py')
VERSION = 's2d-native-probe-v1'
FIELDS = {'root', 'image', 'projectStart', 'projectCount', 'maxInputBytes', 'scratchBytes',
          'inodes', 'memoryBytes', 'pids', 'cpu', 'timeoutMs', 'cleanupTimeoutMs', 'nofile', 'daemonSession'}
_control = threading.local()
_cleanup_locks = {}
_cleanup_locks_guard = threading.Lock()


class HostControlError(RuntimeError):
    def __init__(self, code, detail):
        super().__init__(code)
        self.detail = detail


def stop_control(process, grace=.2):
    """Only Popen children created in a new session may enter this helper."""
    if os.name == 'posix':
        for sig in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(process.pid, sig)
            except ProcessLookupError:
                break
            if sig == signal.SIGTERM:
                time.sleep(grace)
    elif process.poll() is None:
        process.kill()
    process.wait(timeout=3)


def require(condition, code):
    if not condition:
        raise RuntimeError(code)


def policy(value):
    require(isinstance(value, dict) and set(value) == FIELDS, 'POLICY_FIELDS')
    require(isinstance(value['root'], str) and re.fullmatch(r'/[a-zA-Z0-9/_-]+', value['root']) and value['root'].startswith('/var/lib/'), 'POLICY_ROOT')
    require(re.fullmatch(r'sha256:[a-f0-9]{64}', value['image'] or ''), 'POLICY_IMAGE')
    daemon_module.layout(value['daemonSession'])
    for key in FIELDS - {'root', 'image', 'cpu', 'daemonSession'}:
        ceiling = 2**53-1 if key in ('maxInputBytes', 'scratchBytes', 'memoryBytes') else 2**31-1
        require(type(value[key]) is int and 0 < value[key] <= ceiling, 'POLICY_NUMBER')
    require(type(value['cpu']) in (int, float) and 0 < value['cpu'] <= 1024, 'POLICY_CPU')
    require(value['projectStart'] + value['projectCount'] < 2**32 and value['projectCount'] <= 100000, 'POLICY_PROJECT_RANGE')
    require(value['inodes'] >= 4 and value['nofile'] >= 16, 'POLICY_CAPACITY')
    require(value['maxInputBytes'] % 1024 == 0 and value['scratchBytes'] % 1024 == 0, 'POLICY_QUOTA_UNITS')
    require(value['timeoutMs'] + value['cleanupTimeoutMs'] <= 2**31-1, 'POLICY_TIMER_RANGE')
    return value


def protected(path, directory=False):
    path = Path(path)
    require(path.is_absolute() and path.resolve() == path, 'UNSAFE_HOST_PATH')
    for entry in (path, *path.parents):
        info = entry.lstat()
        require(not stat.S_ISLNK(info.st_mode) and info.st_uid == 0 and info.st_mode & 0o022 == 0, 'UNSAFE_HOST_OWNER')
    require(path.is_dir() if directory else path.is_file(), 'UNSAFE_HOST_TYPE')
    return path


def command(args, timeout=10, check=True):
    # Fixed operator binaries and argument arrays only. Environment contains no
    # broker/database/storage credentials, including DOCKER_HOST/context overrides.
    began = time.monotonic()
    deadline = min(began+timeout, getattr(_control, 'deadline', float('inf')))
    require(deadline > time.monotonic(), 'HOST_CONTROL_DEADLINE')
    # The command retains its own deadline even if its Python owner is SIGKILLed.
    # Existing Linux timeout tool (coreutils/BusyBox), no shell. Parent-side bounds
    # additionally cover pipe-holding descendants and output overflow.
    invocation = (['/usr/bin/timeout', '-s', 'TERM', '-k', '1',
                   str(max(1, math.ceil(deadline-time.monotonic()))), *args] if os.name == 'posix' else args)
    process = subprocess.Popen(invocation, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               start_new_session=True,
                               env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'})
    buffers = [bytearray(), bytearray()]
    overflow = threading.Event()
    def read(pipe, output):
        try:
            while chunk := pipe.read(4096):
                if len(output)+len(chunk) > 524288:
                    overflow.set()
                    break
                output.extend(chunk)
        finally:
            pipe.close()
    readers = [threading.Thread(target=read, args=pair, daemon=True)
               for pair in zip((process.stdout, process.stderr), buffers)]
    for reader in readers:
        reader.start()
    reason = None
    try:
        while process.poll() is None or any(reader.is_alive() for reader in readers):
            if overflow.is_set() or time.monotonic() >= deadline:
                reason = 'CONTROL_OUTPUT_LIMIT' if overflow.is_set() else 'HOST_CONTROL_TIMEOUT'
                break
            time.sleep(.01)
        if overflow.is_set():
            reason = 'CONTROL_OUTPUT_LIMIT'
        elif os.name == 'posix' and process.returncode in (124, 137):
            reason = 'HOST_CONTROL_TIMEOUT'
    finally:
        # Includes a parent that exited but left descendants holding its pipes.
        stop_control(process, grace=0 if reason else .02)
        for reader in readers:
            reader.join(timeout=1)
    result = subprocess.CompletedProcess(args, process.returncode, bytes(buffers[0]), bytes(buffers[1]))
    executable = Path(args[0]).name
    operation = next((v for v in args[1:] if v in ('inspect', 'rm', 'ps', 'create', 'start', 'info')), 'control')
    if executable == 'xfs_quota':
        operation = 'quota-report' if any(v.startswith('report ') for v in args) else 'quota-limit'
    result.control_detail = {
            'executable': executable, 'operation': operation, 'returnCode': result.returncode,
            'signal': -result.returncode if result.returncode < 0 else None,
            'pid': process.pid, 'processGroup': process.pid, 'ownerPid': os.getpid(),
            'ownerProcessGroup': os.getpgrp() if os.name == 'posix' else None,
            'stage': getattr(_control, 'stage', None) or 'HOST_CONTROL',
            'operationId': getattr(_control, 'operation', None), 'elapsedSeconds': time.monotonic()-began,
            'stderr': diagnostic_stderr(result.stderr),
            'stderrBytes': len(result.stderr), 'stderrSha256': hashlib.sha256(result.stderr).hexdigest(),
            'stdoutBytes': len(result.stdout), 'stdoutSha256': hashlib.sha256(result.stdout).hexdigest()}
    if reason or (check and result.returncode != 0):
        raise HostControlError(reason or 'HOST_CONTROL_FAILED', result.control_detail)
    return result


def diagnostic_stderr(value):
    text = value.decode('utf8', errors='replace')[:4096]
    text = re.sub(r'-----BEGIN[^-]*PRIVATE KEY-----.*?(?:-----END[^-]*PRIVATE KEY-----|$)', '[REDACTED KEY]', text, flags=re.S)
    text = re.sub(r'(?i)((?:password|credential|token|secret|api[_-]?key)\s*[=:]\s*)[^\s,;]+', r'\1[REDACTED]', text)
    text = re.sub(r'(://[^:\s/]+:)[^@\s]+(@)', r'\1[REDACTED]\2', text)
    return ''.join(c for c in text if c in '\n\t' or ord(c) >= 32)[:2048]


def executor_failure_diagnostic(status, process, stderr):
    """Untrusted parser stderr becomes a closed diagnostic vocabulary, never text."""
    stderr = bytes(stderr)
    text = stderr[:4096].decode('utf8', errors='replace').lower()
    signatures = {'RESOURCE_UNAVAILABLE': 'resource temporarily unavailable',
                  'THREAD_CREATE_FAILED': 'pthread_create', 'ENCODER_OPEN_FAILED': 'error while opening encoder',
                  'UNKNOWN_ENCODER': 'unknown encoder', 'PERMISSION_DENIED': 'permission denied',
                  'OPERATION_NOT_PERMITTED': 'operation not permitted', 'INVALID_ARGUMENT': 'invalid argument',
                  'MISSING_FILE': 'no such file or directory', 'HEADER_WRITE_FAILED': 'could not write header',
                  'FILTER_INIT_FAILED': 'error reinitializing filters', 'NOT_IMPLEMENTED': 'function not implemented',
                  'NO_SPACE': 'no space left on device', 'EXECUTOR_ENTRY_FAILED': 'media_executor_failed',
                  'OUT_OF_MEMORY': 'out of memory'}
    exit_code = status.get('ExitCode')
    cli_code = process.poll() if process is not None else None
    return {'containerExitCode': exit_code if type(exit_code) is int else None,
            'cliExitCode': cli_code if type(cli_code) is int else None,
            'cliSignal': -cli_code if type(cli_code) is int and cli_code < 0 else None,
            'oomKilled': status.get('OOMKilled') is True, 'stderrBytes': len(stderr),
            'stderrSha256': hashlib.sha256(stderr).hexdigest(),
            'stderrCategories': [key for key, value in signatures.items() if value in text]}


def docker(config, *args, check=True):
    return command(daemon_module.client_argv(config['daemonSession'], *args), check=check)


def quota(config, text):
    return command(['/usr/sbin/xfs_quota', '-x', '-D', '/dev/null', '-P', '/dev/null', '-c', text, config['root']]).stdout.decode()


def usage(config, identity, flag):
    report = quota(config, f'report -p {flag} -n -N')
    matching = [line for line in report.splitlines() if line.split() and line.split()[0].lstrip('#') == str(identity)]
    return p3.parse_report(report, identity) if matching else {'used': 0, 'soft': 0, 'hard': 0}


def birth(pid):
    try:
        # comm can contain spaces/parentheses; field 22 is relative to final ')'.
        ticks = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
        return Path('/proc/sys/kernel/random/boot_id').read_text().strip() + ':' + ticks
    except (OSError, IndexError):
        return None


def journal(config):
    return journal_module.NativeJournal(Path(config['root']) / 'operations.sqlite3')


def recovery_snapshot(config, record=None):
    """Bounded diagnostic receipt; requests, private files and credentials omitted."""
    db = journal(config); began = time.monotonic()
    result = {'atMonotonic': began, 'root': config['root'], 'watchdogPulse': db.watchdog(),
              'watchdogAgeSeconds': began-db.watchdog(), 'operations': [], 'events': db.events(record['id'] if record else None)}
    previous = getattr(_control, 'deadline', None)
    _control.deadline = min(began+5, previous if previous is not None else float('inf'))
    try:
        records = [db.get(record['id'])] if record else db.records()
        for current in records:
            if current is None: continue
            item = {key: current[key] for key in ('id', 'sequence', 'pid', 'birth', 'state', 'cleaned', 'deadline', 'heartbeat')}
            item.update(projectId=project(config, current), quarantine=db.recovery(current['id']),
                        executor=db.executor(current['id']), ownerAlive=birth(current['pid']) == current['birth'])
            item['usage'] = {}
            for flag in ('-b', '-i'):
                try: item['usage'][flag] = usage(config, item['projectId'], flag)
                except Exception as error: item['usage'][flag] = {'error': type(error).__name__, 'control': getattr(error, 'detail', {})}
            result['operations'].append(item)
        try:
            result['mount'] = json.loads(command(['/usr/bin/findmnt', '-J', '-T', config['root'], '-o', 'SOURCE,TARGET,FSTYPE,OPTIONS,MAJ:MIN']).stdout)
            loops = json.loads(command(['/usr/sbin/losetup', '--json']).stdout).get('loopdevices', [])
            result['loops'] = [entry for entry in loops if entry.get('back-file') == str(Path(config['root']).parent/'scratch.xfs')]
        except Exception as error: result['inventoryError'] = {'type': type(error).__name__, 'control': getattr(error, 'detail', {})}
    finally:
        if previous is None: del _control.deadline
        else: _control.deadline = previous
    result['elapsedSeconds'] = time.monotonic()-began
    return result


def check_host(config, image_test=False, media_test=False):
    require(platform.system() == 'Linux' and platform.machine() == 'x86_64' and os.geteuid() == 0, 'NATIVE_LINUX_ROOT_REQUIRED')
    protected(config['root'], True)
    require(shutil.rmtree.avoids_symlink_attacks, 'SAFE_RECURSIVE_CLEANUP_REQUIRED')
    require(os.stat(config['root']).st_mode & 0o077 == 0, 'PRIVATE_HOST_ROOT_REQUIRED')
    mount = command(['/usr/bin/findmnt', '-T', config['root'], '-n', '-o', 'FSTYPE,OPTIONS']).stdout.decode()
    require(mount.startswith('xfs ') and any(flag in mount for flag in ('prjquota', 'pquota')) and all(flag in mount for flag in ('nodev', 'nosuid', 'noexec')), 'XFS_MOUNT_POLICY')
    state = quota(config, 'state -p')
    require(re.search(r'Accounting:\s+ON', state) and re.search(r'Enforcement:\s+ON', state), 'XFS_NOT_ENFORCING')
    paths, expected_containerd, expected_docker = daemon_module.configurations(config['daemonSession'])
    protected(paths['run'], True)
    protected(paths['client'], True)
    require(Path(paths['run']).stat().st_mode & 0o077 == 0, 'DAEMON_CONTROL_DIRECTORY_NOT_PRIVATE')
    socket_info = Path(paths['socket']).lstat()
    require(stat.S_ISSOCK(socket_info.st_mode) and socket_info.st_uid == 0 and not Path(paths['socket']).is_symlink(), 'PRIVATE_DAEMON_SOCKET_REQUIRED')
    require(json.loads(protected(paths['dockerConfig']).read_text()) == expected_docker and
            protected(paths['containerdConfig']).read_text() == expected_containerd, 'PRIVATE_DAEMON_CONFIGURATION_MISMATCH')
    info = json.loads(docker(config, 'info', '--format', '{{json .}}').stdout)
    require(info.get('DockerRootDir') == expected_docker['data-root'], 'PRIVATE_DAEMON_DATA_ROOT_MISMATCH')
    require(info.get('CgroupVersion') == '2' and all(option not in str(info.get('SecurityOptions')) for option in ('rootless', 'userns')), 'CGROUP_RUNTIME_UNSUPPORTED')
    pulse = journal(config).watchdog()
    require(pulse > 0 and 0 <= time.monotonic() - pulse < 3, 'WATCHDOG_NOT_READY')
    if image_test:
        # Probe the actual image's boundary, not host ABI claims. Test scratch is
        # a bounded read-only-empty tmpfs, never a production quota substitute.
        import uuid
        db = journal(config)
        record = db.reserve(str(uuid.uuid4()), {'selfTest': True}, config,
                            time.monotonic()+config['cleanupTimeoutMs']/1000, os.getpid(), birth(os.getpid()), config['projectCount'])
        _control.operation = record['id']; _control.stage = 'HOST_PREFLIGHT'
        name = operation_name(record['id'])
        stop = threading.Event()
        def pulse():
            while not stop.wait(.25):
                if not db.pulse(record['id']):
                    return
        threading.Thread(target=pulse, daemon=True).start()
        try:
            args = container_args(config, name, None, self_test=True)
            docker(config, 'create', *args, config['image'], '--self-test-ffmpeg' if media_test else '--self-test')
            result = json.loads(docker(config, 'start', '-a', name).stdout)
            require(result.get('version') == VERSION and result.get('landlockAbi', 0) >= 3 and result.get('seccomp') is True and result.get('uid') == 65534, 'IMAGE_BOUNDARY_FAILED')
            if media_test:
                require(result.get('operationsVersion') == media_operations.VERSION, 'IMAGE_MEDIA_OPERATIONS_UNAVAILABLE')
            controls = result.get('cgroup', {})
            require(result.get('projectMutationDenied') is True and controls.get('memoryBytes') == config['memoryBytes'] and
                    controls.get('pids') == config['pids'] and controls.get('swapBytes') == 0 and
                    abs(controls.get('cpu', 0)-config['cpu']) < .000001, 'CGROUP_LIMIT_NOT_ENFORCED')
            require(db.finish(record['id'], 'SUCCEEDED', json.dumps(result, sort_keys=True)), 'STALE_PREFLIGHT')
        finally:
            try:
                db.finish(record['id'], 'FAILED')
                cleanup(config, record)
            finally:
                stop.set()
    require(journal(config).capacity_available(config['projectCount']), 'PROJECT_RANGE_EXHAUSTED')


def container_args(config, identity, run, self_test=False):
    args = ['--pull', 'never', '--name', identity, '--label', 'clipforge.s2d.runtime='+VERSION,
            '--label', 'clipforge.s2d.operation='+identity, '--label', 'clipforge.s2d.policy='+policy_hash(config),
            '--user', '65534:65534', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
            '--security-opt', 'no-new-privileges:true', '--cpus', str(config['cpu']),
            '--memory', str(config['memoryBytes']), '--memory-swap', str(config['memoryBytes']),
            '--pids-limit', str(config['pids']), '--ulimit', f"nofile={config['nofile']}:{config['nofile']}",
            '--ulimit', 'core=0:0', '--log-driver', 'none', '--restart', 'no', '--ipc', 'none']
    if self_test:
        args += ['--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=4096,mode=1777', '--tmpfs', '/input:ro,noexec,nosuid,nodev,size=4096']
    else:
        args += ['--mount', f'type=bind,src={run}/input,dst=/input,readonly,bind-propagation=rprivate',
                 '--mount', f'type=bind,src={run}/scratch,dst=/scratch,bind-propagation=rprivate']
    return args


def policy_hash(config):
    return hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()


def operation_name(identity):
    require(re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', identity or ''), 'OPERATION_ID')
    return 'clipforge-probe-'+identity


def owned(record, config, container):
    name = operation_name(record['id'])
    labels = container['Config'].get('Labels') or {}
    return (container['Name'] == '/'+name and container['Image'] == config['image'] and
            labels.get('clipforge.s2d.runtime') == VERSION and
            labels.get('clipforge.s2d.operation') == name and
            labels.get('clipforge.s2d.policy') == policy_hash(config))


def validate_container(record, config, container, run):
    require(owned(record, config, container), 'EXECUTOR_OWNERSHIP_MISMATCH')
    require(isinstance(container.get('Id'), str) and re.fullmatch('[a-f0-9]{64}', container['Id']), 'EXECUTOR_OWNERSHIP_MISMATCH')
    journal(config).container(record['id'], container['Id'])
    host = container['HostConfig']
    require(host['NetworkMode'] == 'none' and host['ReadonlyRootfs'] is True and host['Privileged'] is False and
            host['Memory'] == config['memoryBytes'] and host['MemorySwap'] == config['memoryBytes'] and
            host['PidsLimit'] == config['pids'] and host['NanoCpus'] == int(config['cpu']*1000000000) and
            host['CapDrop'] == ['ALL'] and 'no-new-privileges:true' in host['SecurityOpt'] and
            host['IpcMode'] == 'none' and container['Config']['User'] == '65534:65534', 'EXECUTOR_POLICY_MISMATCH')
    mounts = container['Mounts']
    require(len(mounts) == 2 and any(m['Source'] == str(run / 'input') and m['Destination'] == '/input' and m['RW'] is False for m in mounts) and
            any(m['Source'] == str(run / 'scratch') and m['Destination'] == '/scratch' and m['RW'] is True for m in mounts), 'EXECUTOR_MOUNT_MISMATCH')
    if container.get('State', {}).get('Running'):
        track_executor(config, record, container)


def track_executor(config, record, container):
    require(owned(record, config, container), 'EXECUTOR_OWNERSHIP_MISMATCH')
    pid, identity = container['State']['Pid'], container['Id']
    require(type(pid) is int and pid > 1 and re.fullmatch('[a-f0-9]{64}', identity), 'EXECUTOR_PROCESS_IDENTITY')
    def confirmed_exit():
        actual = json.loads(docker(config, 'inspect', operation_name(record['id'])).stdout)[0]
        require(owned(record, config, actual) and actual.get('Id') == identity and
                actual['State']['Running'] is False and actual['State']['Pid'] == 0, 'EXECUTOR_PROCESS_IDENTITY')
        journal(config).event(record['id'], 'EXECUTOR_EXITED_BEFORE_PIN', {'container': identity, 'exitCode': actual['State']['ExitCode']})
        return False
    born = birth(pid)
    if born is None: return confirmed_exit()
    try: rows = Path('/proc/'+str(pid)+'/cgroup').read_text().splitlines()
    except (FileNotFoundError, ProcessLookupError): return confirmed_exit()
    require(len(rows) == 1 and rows[0].startswith('0::/'), 'EXECUTOR_CGROUP_IDENTITY')
    group = rows[0][3:]
    require('..' not in group.split('/') and any(part in (identity, 'docker-'+identity+'.scope') for part in group.split('/')), 'EXECUTOR_CGROUP_IDENTITY')
    if birth(pid) != born: return confirmed_exit()
    target = Path('/sys/fs/cgroup'+group)
    try:
        protected(target, True)
        descriptor = os.open(target/'cgroup.kill', os.O_WRONLY | os.O_NOFOLLOW)
        os.close(descriptor)
    except FileNotFoundError: return confirmed_exit()
    except RuntimeError:
        if not target.exists(): return confirmed_exit()
        raise
    journal(config).executor(record['id'], {'pid': pid, 'birth': born, 'container': identity, 'cgroup': group})
    return True


def emergency_reap(config, record):
    """Daemon-independent kill of a previously authenticated cgroup only.

    Retain quota quarantine even after kill: absence/reclamation still requires
    normal Docker and XFS confirmation. Never infer a cgroup from an arbitrary PID.
    """
    saved = journal(config).executor(record['id'])
    if not saved:
        return False
    identity, group = saved['container'], saved['cgroup']
    require(re.fullmatch('[a-f0-9]{64}', identity) and group.startswith('/') and
            '..' not in group.split('/') and any(part in (identity, 'docker-'+identity+'.scope') for part in group.split('/')),
            'EXECUTOR_CGROUP_IDENTITY')
    target = Path('/sys/fs/cgroup'+group)
    def reaped(state, issued):
        journal(config).event(record['id'], 'CGROUP_REAPED', {'cgroup': group, 'state': state, 'killIssued': issued})
        return True
    if not target.exists(): return reaped('absent', False)
    # Exact 256-bit container ID + root-owned canonical cgroup prevents PID reuse
    # from directing a kill to an unrelated process. cgroup.kill includes children.
    try:
        protected(target, True)
        descriptor = os.open(target/'cgroup.kill', os.O_WRONLY | os.O_NOFOLLOW)
        try:
            require(stat.S_ISREG(os.fstat(descriptor).st_mode) and os.fstat(descriptor).st_uid == 0, 'EXECUTOR_CGROUP_KILL_UNAVAILABLE')
            os.write(descriptor, b'1')
        finally: os.close(descriptor)
    except FileNotFoundError:
        require(not target.exists(), 'EXECUTOR_CGROUP_KILL_UNAVAILABLE')
        return reaped('absent', False)
    deadline = time.monotonic()+1
    while target.exists():
        try: events = (target / 'cgroup.events').read_text()
        except FileNotFoundError:
            require(not target.exists(), 'EXECUTOR_CGROUP_KILL_UNAVAILABLE')
            return reaped('absent', True)
        if re.search(r'^populated\s+0$', events, re.M):
            return reaped('populated-zero', True)
        require(time.monotonic() < deadline, 'EXECUTOR_CGROUP_REAP_TIMEOUT')
        time.sleep(.02)
    return reaped('absent', True)


def project(config, record):
    require(0 < record['sequence'] <= config['projectCount'], 'PROJECT_SEQUENCE')
    return config['projectStart'] + record['sequence'] - 1


def set_project(path, identity):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        import struct
        attr = bytearray(28)
        fcntl.ioctl(fd, p3.FS_IOC_FSGETXATTR, attr, True)
        flags, extsize, nextents, previous, cow = struct.unpack_from('5I', attr)
        require(previous == 0, 'PROJECT_ALREADY_ASSIGNED')
        struct.pack_into('5I', attr, 0, flags | 0x200, extsize, nextents, identity, cow)
        fcntl.ioctl(fd, p3.FS_IOC_FSSETXATTR, attr)
        fcntl.ioctl(fd, p3.FS_IOC_FSGETXATTR, attr, True)
        actual_flags, _, _, actual_project, _ = struct.unpack_from('5I', attr)
        require(actual_project == identity and actual_flags & 0x200, 'PROJECT_ASSIGNMENT_NOT_APPLIED')
    finally:
        os.close(fd)


def project_identity(path):
    import struct
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        attr = bytearray(28)
        fcntl.ioctl(fd, p3.FS_IOC_FSGETXATTR, attr, True)
        flags, _, _, identity, _ = struct.unpack_from('5I', attr)
        return identity, bool(flags & 0x200)
    finally:
        os.close(fd)


def prepare(config, record, request, input_fd):
    try:
        return _prepare(config, record, request, input_fd)
    finally:
        if input_fd >= 0:
            os.close(input_fd)


def prepare_operation_input(config, record, run, plan):
    """Host-generated plan/ASS become quota-owned immutable readonly inputs.

    Never expose large plans/caption text in Docker argv or receive worker paths.
    Combined media/plan/caption bytes must fit the existing input allocation.
    """
    media_operations.validate(plan, config['scratchBytes'])
    encoded = json.dumps(plan, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    require(len(encoded) <= 1048576, 'MEDIA_PLAN_SIZE')
    captions = (plan.get('captions') or '').encode('utf-8')
    require((run/'input/media').stat().st_size+len(encoded)+len(captions) <= config['maxInputBytes'], 'INPUT_SIZE')
    files = {'operation.json': encoded}
    if plan.get('captions') is not None: files['captions.ass'] = captions
    for name, data in files.items():
        with open(run/'input'/name, 'xb', buffering=0) as target:
            target.write(data); os.fsync(target.fileno())
        require(project_identity(run/'input'/name)[0] == project(config, record), 'INPUT_PROJECT_INHERITANCE_FAILED')
        (run/'input'/name).chmod(0o444)


def _prepare(config, record, request, input_fd):
    identity = project(config, record)
    # Dedicated operator-reserved project range; zero prior usage is mandatory.
    for flag in ('-b', '-i'):
        require(usage(config, identity, flag)['used'] == 0, 'PROJECT_NOT_EMPTY')
    limit = (config['maxInputBytes'] + config['scratchBytes']) // 1024
    quota(config, f'limit -p bsoft=0 bhard={limit}k isoft=0 ihard={config["inodes"]} {identity}')
    require(usage(config, identity, '-b')['hard'] == limit and usage(config, identity, '-i')['hard'] == config['inodes'], 'QUOTA_LIMIT_NOT_APPLIED')
    run = Path(config['root']) / record['id']
    run.mkdir(mode=0o700)
    set_project(run, identity)
    (run / 'input').mkdir(mode=0o755)
    (run / 'scratch').mkdir(mode=0o700)
    for directory in (run / 'input', run / 'scratch'):
        require(project_identity(directory) == (identity, True), 'PROJECT_INHERITANCE_FAILED')
    os.chown(run / 'scratch', 65534, 65534)
    info = os.fstat(input_fd)
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= config['maxInputBytes'], 'INPUT_SIZE')
    digest = hashlib.sha256()
    with open(run / 'input' / 'media', 'xb', buffering=0) as target:
        offset = 0
        while offset < info.st_size:
            require(journal(config).get(record['id'])['state'] == 'RUNNING', 'OPERATION_TERMINAL')
            chunk = os.pread(input_fd, min(65536, info.st_size-offset), offset)
            require(bool(chunk), 'INPUT_TRUNCATED')
            target.write(chunk)
            digest.update(chunk)
            offset += len(chunk)
        os.fsync(target.fileno())
    require(os.fstat(input_fd).st_size == info.st_size and digest.hexdigest() == request['sha256'], 'INPUT_IDENTITY')
    require(project_identity(run / 'input' / 'media')[0] == identity, 'INPUT_PROJECT_INHERITANCE_FAILED')
    (run / 'input' / 'media').chmod(0o444)
    # Root-only parent plus readonly bind mount seals bytes against both caller
    # and unprivileged executor. No hard links to worker files or shared volumes.
    return run


@contextmanager
def cleanup_ownership(config, record, budget_seconds=None):
    """Cross-process ownership survives worker death; no stale lease stealing."""
    key = str(Path(config['root']) / ('.cleanup-'+record['id']+'.lock'))
    with _cleanup_locks_guard:
        local = _cleanup_locks.setdefault(key, threading.Lock())
    budget = config['cleanupTimeoutMs']/1000
    if budget_seconds is not None:
        require(type(budget_seconds) in (float, int) and 0 < budget_seconds <= budget, 'CLEANUP_BUDGET')
        budget = budget_seconds
    deadline = time.monotonic()+budget
    require(local.acquire(timeout=max(0, deadline-time.monotonic())), 'CLEANUP_LOCK_TIMEOUT')
    fd = None
    previous = getattr(_control, 'deadline', None)
    previous_operation = getattr(_control, 'operation', None)
    previous_stage = getattr(_control, 'stage', None)
    try:
        _control.deadline = deadline
        _control.operation = record['id']; _control.stage = 'CLEANUP'
        if fcntl is not None:
            fd = os.open(key, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
            info = os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and
                    info.st_nlink == 1 and info.st_mode & 0o077 == 0, 'CLEANUP_LOCK_OWNER')
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    require(time.monotonic() < deadline, 'CLEANUP_LOCK_TIMEOUT')
                    time.sleep(.02)
        yield deadline
    finally:
        if fd is not None:
            os.close(fd)
        if previous is None:
            del _control.deadline
        else:
            _control.deadline = previous
        _control.operation = previous_operation; _control.stage = previous_stage
        local.release()


def cleanup(config, record, budget_seconds=None):
    db = journal(config)
    try:
        with cleanup_ownership(config, record, budget_seconds) as deadline:
            current = db.get(record['id'])
            require(current is not None and current['state'] != 'RUNNING', 'CLEANUP_REQUIRES_TERMINAL_FENCE')
            # Inspect even previously cleaned records: late daemon creates are
            # still owned and must be removed before another zero-usage check.
            db.quarantine(record['id'], 'RECLAIMING', {
                'ownerPid': os.getpid(), 'ownerBirth': birth(os.getpid()),
                'ownerProcessGroup': os.getpgid(os.getpid()),
                'startedAt': time.monotonic(), 'deadline': deadline})
            db.event(record['id'], 'CLEANUP_ATTEMPT', {'deadline': deadline, 'projectId': project(config, record)})
            _cleanup(config, record, deadline)
    except BaseException as error:
        detail = getattr(error, 'detail', {})
        code = str(error) if re.fullmatch('[A-Z0-9_]{1,80}', str(error)) else type(error).__name__
        db.quarantine(record['id'], 'QUARANTINED', {'code': code, **detail})
        db.event(record['id'], 'CLEANUP_FAILED', {'code': code, **detail})
        db.invalidate_watchdog()
        try:
            emergency_reap(config, record)
        except Exception as reap_error:
            db.quarantine(record['id'], 'QUARANTINED', {'code': code, **detail,
                          'emergencyReap': type(reap_error).__name__})
        raise


def absence_failure(code, result, **extra):
    detail = getattr(result, 'control_detail', {
        'executable': 'docker', 'operation': 'inspect', 'returnCode': result.returncode,
        'signal': -result.returncode if result.returncode < 0 else None,
        'stage': getattr(_control, 'stage', None), 'operationId': getattr(_control, 'operation', None),
        'stderr': diagnostic_stderr(result.stderr), 'stderrBytes': len(result.stderr),
        'stderrSha256': hashlib.sha256(result.stderr).hexdigest()})
    raise HostControlError(code, {**detail, **extra})


def container_absent(result):
    return result.returncode != 0 and (b'No such object' in result.stderr or b'No such container' in result.stderr)


def wait_container_absent(config, record, identity, deadline):
    # rm acknowledgement is not absence. Keep files/quotas quarantined until an
    # authenticated inspection confirms it; never replay removal or accept a
    # different container occupying the same name.
    waited = False
    while True:
        result = docker(config, 'container', 'inspect', identity, check=False)
        if container_absent(result):
            named = docker(config, 'container', 'inspect', operation_name(record['id']), check=False)
            if container_absent(named):
                return
            if named.returncode == 0:
                absence_failure('EXECUTOR_OWNERSHIP_MISMATCH', named, expectedContainerId=identity, nameReused=True)
            absence_failure('DOCKER_UNAVAILABLE', named, expectedContainerId=identity)
        if result.returncode != 0:
            absence_failure('DOCKER_UNAVAILABLE', result, expectedContainerId=identity)
        try:
            values = json.loads(result.stdout)
            if not isinstance(values, list) or len(values) != 1 or not isinstance(values[0], dict):
                absence_failure('CONTAINER_REMOVAL_UNCONFIRMED', result, invalidInspection=True)
            current = values[0]
            if not owned(record, config, current) or current.get('Id') != identity:
                absence_failure('EXECUTOR_OWNERSHIP_MISMATCH', result, expectedContainerId=identity,
                                identityMismatch=True)
        except (ValueError, TypeError, KeyError):
            absence_failure('CONTAINER_REMOVAL_UNCONFIRMED', result, expectedContainerId=identity,
                            invalidInspection=True)
        state = {key: current.get('State', {}).get(key) for key in ('Status', 'Running', 'Pid', 'Dead', 'RemovalInProgress')}
        if not waited:
            journal(config).event(record['id'], 'CONTAINER_REMOVAL_WAIT', {'containerId': identity, 'state': state})
            waited = True
        if time.monotonic() >= deadline:
            absence_failure('CONTAINER_REMOVAL_UNCONFIRMED', result, expectedContainerId=identity, observedState=state)
        time.sleep(min(.05, max(0, deadline-time.monotonic())))


def remove_owned_container(config, record, identity, deadline):
    # Docker can already be deleting this exact pinned ID. This is a pending
    # operation, never proof of removal; do not replay rm or release resources.
    result = docker(config, 'rm', '-f', identity, check=False)
    pending = (result.returncode == 1 and result.stderr.strip() ==
               ('Error response from daemon: removal of container '+identity+' is already in progress').encode())
    if result.returncode != 0 and not pending and not container_absent(result):
        absence_failure('CONTAINER_REMOVAL_FAILED', result, expectedContainerId=identity)
    wait_container_absent(config, record, identity, deadline)


def _cleanup(config, record, deadline):
    name = operation_name(record['id'])
    result = docker(config, 'container', 'inspect', name, check=False)
    if result.returncode == 0:
        container = json.loads(result.stdout)[0]
        require(owned(record, config, container), 'EXECUTOR_OWNERSHIP_MISMATCH')
        if not isinstance(container.get('Id'), str) or not re.fullmatch('[a-f0-9]{64}', container['Id']):
            absence_failure('EXECUTOR_OWNERSHIP_MISMATCH', result, invalidContainerIdentity=True)
        journal(config).container(record['id'], container['Id'])
        remove_owned_container(config, record, container['Id'], deadline)
    else:
        # Missing object only: daemon/control failure must not clear quota/files.
        if not container_absent(result):
            absence_failure('DOCKER_UNAVAILABLE', result)
        remembered = journal(config).container(record['id'])
        if remembered:
            wait_container_absent(config, record, remembered, deadline)
    journal(config).event(record['id'], 'CONTAINER_ABSENCE_CONFIRMED', {'name': name})
    run = Path(config['root']) / record['id']
    require(run.parent == Path(config['root']) and not run.is_symlink(), 'CLEANUP_PATH')
    if run.exists():
        require(run.resolve() == run and run.stat().st_uid == 0, 'CLEANUP_OWNER')
        actual_project = project_identity(run)[0]
        require(actual_project == project(config, record) or (actual_project == 0 and not any(run.iterdir())), 'CLEANUP_PROJECT_MISMATCH')
        command([sys.executable, '-B', '-c', 'import shutil,sys;shutil.rmtree(sys.argv[1])', str(run)])
    journal(config).event(record['id'], 'OPERATION_FILES_REMOVED', {'path': str(run)})
    if json.loads(record['request']).get('selfTest') is True:
        journal(config).cleaned(record['id'])
        return
    identity = project(config, record)
    # Unlink is not proof that the last inode/reference has been released. XFS
    # accounting can settle after container removal; an open deleted file can
    # keep it charged indefinitely. Never clear limits or mark clean in either
    # case until BOTH counters are observed zero within one bounded deadline.
    while True:
        counters = {flag: usage(config, identity, flag)['used'] for flag in ('-b', '-i')}
        if all(value == 0 for value in counters.values()):
            break
        recovery = journal(config).recovery(record['id'])
        lease = json.loads(recovery['detail']) if recovery else {}
        journal(config).quarantine(record['id'], 'WAITING_QUOTA', {**lease, 'project': identity, 'usage': counters})
        if time.monotonic()+.15 >= deadline:
            raise HostControlError('QUOTA_NOT_RECLAIMED', {'project': identity, 'usage': counters})
        time.sleep(.1)
    journal(config).event(record['id'], 'QUOTA_ZERO_OBSERVED', {'projectId': identity, 'usage': counters})
    quota(config, f'limit -p bsoft=0 bhard=0 isoft=0 ihard=0 {identity}')
    released = {flag: usage(config, identity, flag) for flag in ('-b', '-i')}
    require(all(value['used'] == 0 and value['hard'] == 0 for value in released.values()), 'QUOTA_RELEASE_UNCONFIRMED')
    journal(config).event(record['id'], 'QUOTA_RELEASED', {'projectId': identity, 'counters': released})
    journal(config).cleaned(record['id'])


def copy_media_output(config, record, plan, run, output_fd, cancelled):
    target = os.fstat(output_fd)
    require(stat.S_ISREG(target.st_mode) and target.st_nlink == 1 and target.st_size == 0 and
            target.st_uid == 0 and not target.st_mode & 0o077, 'OUTPUT_DESCRIPTOR_UNSAFE')
    path = run/'scratch'/media_operations.OUTPUTS[plan['operation']][0]
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == 65534 and
                0 < before.st_size <= plan['maxOutputBytes'] and before.st_dev == os.stat(config['root']).st_dev and
                project_identity(path)[0] == project(config, record), 'OUTPUT_ARTIFACT_UNSAFE')
        digest = hashlib.sha256(); count = 0
        while data := os.read(fd, 1024*1024):
            require(not cancelled.is_set() and time.monotonic() < record['deadline'], 'CANCELLED')
            count += len(data); require(count <= before.st_size, 'OUTPUT_ARTIFACT_CHANGED'); digest.update(data)
            view = memoryview(data)
            while view:
                written = os.write(output_fd, view); require(written > 0, 'OUTPUT_WRITE_FAILED'); view = view[written:]
        after = os.fstat(fd)
        require(count == before.st_size and (before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_size, after.st_mtime_ns, after.st_ctime_ns), 'OUTPUT_ARTIFACT_CHANGED')
        os.fsync(output_fd)
        return {'sha256': digest.hexdigest(), 'bytes': count, 'version': media_operations.VERSION, 'image': config['image']}
    finally: os.close(fd)


class ControlChannel:
    """Interruptible raw-fd observer; never strand a Python buffered-I/O lock."""
    def __init__(self, source, cancel):
        self.stop = threading.Event()
        self.thread = None
        if source is None:
            return
        try:
            descriptor = source.fileno()
        except (AttributeError, OSError, io.UnsupportedOperation):
            require(isinstance(source, (io.BytesIO, io.StringIO)), 'CONTROL_CHANNEL_UNAVAILABLE')
            descriptor = None
        def observe():
            if descriptor is None:
                source.readline(128)
                if not self.stop.is_set(): cancel()
                return
            try:
                while not self.stop.is_set():
                    if select.select([descriptor], [], [], .05)[0]:
                        os.read(descriptor, 128)  # Data or EOF both revoke execution.
                        if not self.stop.is_set(): cancel()
                        return
            except OSError:
                if not self.stop.is_set(): cancel()
        self.thread = threading.Thread(target=observe, daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread:
            self.thread.join(timeout=1)
            require(not self.thread.is_alive(), 'RUNTIME_CONTROL_NOT_REAPED')


def execute(config, request, input_fd=3, controls=None, output_fd=4):
    expected = {'id', 'identity', 'timeoutMs', 'workerId'}
    if 'mediaOperation' in request: expected.add('mediaOperation')
    if 'derivedProbe' in request:
        expected.add('derivedProbe')
        require(request['derivedProbe'] is True and 'mediaOperation' not in request, 'RUNTIME_REQUEST')
    require(set(request) == expected and
            isinstance(request['workerId'], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}', request['workerId']), 'RUNTIME_REQUEST')
    identity = request['identity']
    require(set(identity) == {'workspaceId', 'assetId', 'attemptId', 'sha256'} and
            all(isinstance(identity[k], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}', identity[k]) for k in ('workspaceId', 'assetId', 'attemptId')) and
            re.fullmatch(r'[a-f0-9]{64}', identity['sha256']), 'RUNTIME_IDENTITY')
    require(type(request['timeoutMs']) is int and 0 < request['timeoutMs'] <= config['timeoutMs'], 'RUNTIME_TIMEOUT')
    plan = media_operations.validate(request['mediaOperation'], config['scratchBytes']) if 'mediaOperation' in request else None
    name = operation_name(request['id'])
    check_host(config)
    db = journal(config)
    record = db.reserve(request['id'], request, config, time.monotonic()+request['timeoutMs']/1000,
                        os.getpid(), birth(os.getpid()), config['projectCount'])
    _control.operation = record['id']; _control.stage = 'EXECUTE'
    cancelled = threading.Event()
    def cancel():
        cancelled.set()
        db.finish(record['id'], 'CANCELLED')
    channel = ControlChannel(controls, cancel)
    stop_pulse = threading.Event()
    def pulse():
        while not stop_pulse.wait(.25):
            if not db.pulse(record['id']):
                cancelled.set()
    threading.Thread(target=pulse, daemon=True).start()
    process = None
    readers = []
    state = None
    buffers = [bytearray(), bytearray()]
    try:
        run = prepare(config, record, identity, input_fd)
        if plan: prepare_operation_input(config, record, run, plan)
        require(not cancelled.is_set() and db.get(record['id'])['state'] == 'RUNNING', 'CANCELLED')
        docker(config, 'create', *container_args(config, name, run), config['image'],
               *(['--media-operation-file'] if plan else ['--probe-derived'] if request.get('derivedProbe') else []))
        validate_container(record, config, json.loads(docker(config, 'inspect', name).stdout)[0], run)
        require(not cancelled.is_set() and db.get(record['id'])['state'] == 'RUNNING', 'CANCELLED')
        process = subprocess.Popen(daemon_module.client_argv(config['daemonSession'], 'start', '-a', name), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'})
        buffers = [bytearray(), bytearray()]
        overflow = threading.Event()
        def collect(pipe, output):
            try:
                while chunk := pipe.read(4096):
                    if len(output)+len(chunk) > 262144:
                        overflow.set()
                    else:
                        output.extend(chunk)
            finally:
                pipe.close()
        readers = [threading.Thread(target=collect, args=pair, daemon=True) for pair in zip((process.stdout, process.stderr), buffers)]
        for reader in readers:
            reader.start()
        # Pin the actual executor cgroup as soon as it runs. This makes a later
        # daemon outage recoverable without trusting an unverified PID.
        startup_deadline = min(record['deadline'], time.monotonic()+3)
        while process.poll() is None:
            state = json.loads(docker(config, 'inspect', name).stdout)[0]
            validate_container(record, config, state, run)
            if state['State']['Running']:
                break
            require(time.monotonic() < startup_deadline, 'EXECUTOR_START_TIMEOUT')
            time.sleep(.02)
        while process.poll() is None:
            require(not cancelled.is_set() and db.get(record['id'])['state'] == 'RUNNING', 'CANCELLED')
            require(time.monotonic() < record['deadline'], 'TIMED_OUT')
            require(not overflow.is_set(), 'OUTPUT_LIMIT')
            require(0 <= time.monotonic()-db.watchdog() < 3, 'WATCHDOG_UNAVAILABLE')
            time.sleep(.02)
        for reader in readers:
            reader.join(timeout=1)
        require(not any(reader.is_alive() for reader in readers) and not overflow.is_set(), 'OUTPUT_LIMIT')
        state = json.loads(docker(config, 'inspect', name).stdout)[0]
        validate_container(record, config, state, run)
        require(owned(record, config, state) and not cancelled.is_set() and time.monotonic() < record['deadline'] and
                state['State']['Running'] is False and state['State']['Pid'] == 0 and
                state['State']['ExitCode'] == 0 and not state['State']['OOMKilled'], 'EXECUTOR_FAILED')
        artifact = copy_media_output(config, record, plan, run, output_fd, cancelled) if plan else None
        output = json.dumps(artifact) if plan else buffers[0].decode('utf8')
        require(isinstance(json.loads(output), dict), 'PROBE_JSON_INVALID')
        require(db.finish(record['id'], 'SUCCEEDED', output), 'STALE_EXECUTOR')
        cleanup(config, record)
        return {'artifact': artifact} if plan else {'output': output}
    except BaseException as error:
        code = str(error) if re.fullmatch('[A-Z0-9_]{1,80}', str(error)) else 'HOST_RUNTIME_FAILED'
        status = state.get('State', {}) if isinstance(state, dict) else {}
        diagnostic = executor_failure_diagnostic(status, process, buffers[1])
        # Preserve before cleanup removes the container and its pipe evidence.
        # Logging must never replace the original failure or skip reclamation.
        try:
            print(json.dumps({'kind': 'executorFailure', 'data': diagnostic}), file=sys.stderr, flush=True)
        except Exception:
            pass
        db.event(record['id'], 'EXECUTION_FAILED', {'type': type(error).__name__, 'code': code,
                 'errno': getattr(error, 'errno', None), 'control': getattr(error, 'detail', {}),
                 'executorDiagnostic': diagnostic,
                 'executorState': {key: status.get(key) for key in ('Running', 'Pid', 'ExitCode', 'OOMKilled', 'StartedAt', 'FinishedAt')}})
        db.finish(record['id'], 'FAILED')
        cleanup(config, record)
        raise
    finally:
        stop_pulse.set()
        try: channel.close()
        except RuntimeError:
            db.quarantine(record['id'], 'QUARANTINED', {'code': 'RUNTIME_CONTROL_NOT_REAPED'})
            db.invalidate_watchdog()
            raise
        if process and process.poll() is None:
            process.kill()
            process.wait(timeout=3)
        for reader in readers:
            reader.join(timeout=1)
        if any(reader.is_alive() for reader in readers):
            db.quarantine(record['id'], 'QUARANTINED', {'code': 'RUNTIME_PIPE_NOT_REAPED'})
            db.invalidate_watchdog()
            raise RuntimeError('RUNTIME_PIPE_NOT_REAPED')


def cleanup_lease_active(config, record, recovery, now):
    if record['state'] == 'RUNNING' or not recovery or recovery['phase'] not in ('RECLAIMING', 'WAITING_QUOTA'):
        return False
    try:
        lease = json.loads(recovery['detail'])
        began, deadline = lease['startedAt'], lease['deadline']
        if (type(began) not in (int, float) or type(deadline) not in (int, float) or
                not math.isfinite(began) or not math.isfinite(deadline) or
                not began <= now < deadline or not 0 < deadline-began <= config['cleanupTimeoutMs']/1000):
            return False
        pid, born, group = lease['ownerPid'], lease['ownerBirth'], lease['ownerProcessGroup']
        return (type(pid) is int and pid > 1 and type(group) is int and group > 0 and
                isinstance(born, str) and bool(born) and birth(pid) == born and
                os.getpgid(pid) == group and birth(pid) == born)
    except (KeyError, ValueError, TypeError, OSError):
        return False


def reconcile(config, now=None):
    db = journal(config)
    def defer(record):
        record, recovery = db.recovery_record(record['id'])
        if record is None:
            return True
        observed = time.monotonic() if now is None else now
        return (record['cleaned'] == 1 or cleanup_lease_active(config, record, recovery, observed) or
                (recovery is None and birth(record['pid']) == record['birth'] and
                 0 <= observed-record['heartbeat'] < 3 and
                 (record['state'] != 'RUNNING' or observed < record['deadline'])))
    for record in db.records():
        require(json.loads(record['policy']) == config, 'POLICY_CHANGED_WITH_PENDING_OPERATIONS')
        if defer(record):
            continue
        # Serialize the reap decision too: cleanup can complete or acquire its
        # bounded lease after the watchdog's inventory snapshot.
        with cleanup_ownership(config, record, budget_seconds=min(1, config['cleanupTimeoutMs']/1000)):
            current = db.get(record['id'])
            if current is None or defer(current):
                continue
            observed = time.monotonic() if now is None else now
            db.finish(record['id'], 'TIMED_OUT' if observed >= current['deadline'] else 'ABANDONED')
            if birth(current['pid']) == current['birth']:
                require(current['pid'] != os.getpid() and os.getpgid(current['pid']) == current['pid'], 'RUNTIME_PROCESS_IDENTITY')
                db.event(record['id'], 'OWNER_REAP', {'pid': current['pid'], 'state': current['state'],
                         'heartbeatAgeSeconds': observed-current['heartbeat'], 'deadline': current['deadline'],
                         'recovery': db.recovery(record['id'])})
                os.killpg(current['pid'], signal.SIGKILL)
        cleanup(config, record)
    # Reap late daemon creates even after the original process was killed and
    # cleanup marked complete. Only exact journal+image+labels authorize removal.
    result = docker(config, 'ps', '-aq', '--filter', 'label=clipforge.s2d.runtime='+VERSION)
    for container_id in result.stdout.decode().split():
        inspection = docker(config, 'container', 'inspect', container_id, check=False)
        if container_absent(inspection):
            continue  # Normal cleanup can finish after the inventory snapshot.
        if inspection.returncode:
            absence_failure('DOCKER_UNAVAILABLE', inspection)
        container = json.loads(inspection.stdout)[0]
        name = container['Name'].lstrip('/')
        if not name.startswith('clipforge-probe-'):
            continue
        record = db.get(name.removeprefix('clipforge-probe-'))
        if record and record['state'] != 'RUNNING':
            require(owned(record, config, container), 'ORPHAN_OWNERSHIP_MISMATCH')
            record, recovery = db.recovery_record(record['id'])
            require(record is not None, 'ORPHAN_OWNERSHIP_MISMATCH')
            if cleanup_lease_active(config, record, recovery, time.monotonic() if now is None else now):
                continue
            # Share worker/watchdog ownership and recheck the pinned identity.
            # Direct rm here races the owner's cleanup and skips absence proof.
            cleanup(config, record)


def watchdog_tick(config):
    db = journal(config)
    try:
        reconcile(config)
        db.watchdog(True)
    except Exception as error:
        db.invalidate_watchdog()
        for record in db.records():
            db.event(record['id'], 'WATCHDOG_FAILED', {'type': type(error).__name__, 'control': getattr(error, 'detail', {}),
                     'watchdogPulse': db.watchdog(), 'atMonotonic': time.monotonic()})
            db.finish(record['id'], 'FAILED')
            db.quarantine(record['id'], 'WATCHDOG_FAILED', {'code': str(error) if isinstance(error, RuntimeError) else type(error).__name__,
                          **getattr(error, 'detail', {})})
            emergency_reap(config, record)
        raise


def record_invocation_failure(config, mode, reason):
    require(mode in ('check', 'check-media', 'ready', 'execute') and
            isinstance(reason, str) and re.fullmatch('[A-Z0-9_]{1,64}', reason), 'INVOCATION_DIAGNOSTIC_FIELDS')
    journal(config).event(None, 'INVOCATION_FAILED', {'mode': mode, 'reason': reason, 'pid': os.getpid()})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['check', 'check-media', 'ready', 'execute', 'watchdog'])
    parser.add_argument('--config', required=True)
    args = parser.parse_args()
    require(platform.system() == 'Linux' and os.geteuid() == 0, 'NATIVE_LINUX_ROOT_REQUIRED')
    config = policy(json.loads(protected(args.config).read_text()))
    protected(config['root'], True)
    _control.invocation = (config, args.mode)
    protected(Path(__file__).resolve())
    protected(ROOT / 'prototypes/media-isolation/operations.py')
    protected(ROOT / 'prototypes/native-xfs/verify.py')
    protected(ROOT / 'workers/media-isolation/isolated_daemon.py')
    protected(ROOT / 'workers/media-isolation/media_operations.py')
    if args.mode == 'watchdog':
        # Exclusive watchdog ownership; systemd supervises this independently.
        with open(Path(config['root']) / 'watchdog.lock', 'a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            while True:
                try:
                    watchdog_tick(config)
                except Exception as error:
                    reason = str(error) if re.fullmatch(r'[A-Z0-9_]{1,64}', str(error)) else 'HOST_CONTROL_FAILED'
                    print(json.dumps({'kind': 'watchdogFailure', 'boundary': 'WATCHDOG_RECONCILIATION_FAILED', 'code': reason,
                                      'control': getattr(error, 'detail', {})}), file=sys.stderr, flush=True)
                time.sleep(.25)
    elif args.mode in ('check', 'check-media', 'ready'):
        check_host(config, image_test=args.mode != 'ready', media_test=args.mode == 'check-media')
        print(json.dumps({'ready': True, 'version': VERSION, 'operationsVersion': media_operations.VERSION}), flush=True)
    else:
        # Detached process group identity is mandatory for independent recovery.
        require(os.getpgid(os.getpid()) == os.getpid(), 'RUNTIME_PROCESS_GROUP')
        control_input = sys.stdin.buffer.raw
        line = control_input.readline(1048577)
        require(len(line) <= 1048576 and line.endswith(b'\n'), 'RUNTIME_REQUEST_SIZE')
        with open(Path(config['root']) / 'execution.lock', 'a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            print(json.dumps(execute(config, json.loads(line), controls=control_input)), flush=True)


if __name__ == '__main__':
    try:
        main()
    except BaseException as error:
        reason = str(error) if re.fullmatch(r'[A-Z0-9_]{1,64}', str(error)) else 'HOST_RUNTIME_FAILED'
        if hasattr(_control, 'invocation'):
            try: record_invocation_failure(*_control.invocation, reason)
            except Exception: print('INVOCATION_DIAGNOSTIC_UNAVAILABLE', file=sys.stderr, flush=True)
        print(json.dumps({'error': 'MEDIA_ISOLATION_UNAVAILABLE', 'reason': reason}), flush=True)
        sys.exit(1)
