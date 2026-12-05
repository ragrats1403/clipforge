"""Authorized P3 only: one disposable 512 MiB image; never a disk/device mkfs.

Imported by offline unit tests without side effects. main() requires Linux root
and prior containment proof supplied by the combined controlled guest script.
"""
import ctypes
import errno
import struct
try:
    import fcntl
    import resource
except ImportError:  # Windows offline parser/policy tests only.
    fcntl = None
    resource = None
import hashlib
import json
import mmap
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import signal
import stat
import subprocess
import tempfile
import time
import sys

MIB = 1024 * 1024
IMAGE_BYTES = 512 * MIB
BYTE_LIMIT = 8 * MIB
INODE_LIMIT = 32


def emit(kind, data):
    print(json.dumps({'kind': kind, 'data': data}), flush=True)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def command(args, timeout=20):
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    detail = 'APT_FAILED' if args[0] == 'apt-get' else result.stderr[:1200]
    require(result.returncode == 0, f'COMMAND_FAILED:{args[0]}:{result.returncode}:{detail}')
    return result.stdout


def image_guard(image, scratch, allow_partial=False):
    require(scratch.is_absolute() and scratch.parent == Path('/var/tmp') and scratch.name.startswith('clipforge-p3-'), 'UNSAFE_SCRATCH')
    require(scratch.resolve() == scratch and not scratch.is_symlink(), 'SCRATCH_SYMLINK')
    require(image == scratch / 'quota.img' and not image.is_symlink(), 'UNSAFE_IMAGE_PATH')
    info = image.stat()
    size_ok = 0 <= info.st_size <= IMAGE_BYTES if allow_partial else info.st_size == IMAGE_BYTES
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == 0 and size_ok, 'UNSAFE_IMAGE_IDENTITY')


def parse_report(text, project):
    rows = [line.split() for line in text.splitlines() if line.strip() and line.split()[0].lstrip('#') == str(project)]
    require(len(rows) == 1 and len(rows[0]) >= 4, 'QUOTA_REPORT_ROW_MISSING')
    fields = rows[0]
    require(all(re.fullmatch(r'\d+', value) for value in fields[1:4]), 'QUOTA_REPORT_NOT_NUMERIC')
    return dict(zip(('used', 'soft', 'hard'), map(int, fields[1:4])))


def project_stat(text):
    project = re.search(r'fsxattr\.projid\s*=\s*(\d+)', text)
    flags = re.search(r'fsxattr\.xflags\s*=\s*(0x[0-9a-fA-F]+)', text)
    require(project and flags, 'PROJECT_STAT_MISSING')
    return {'projectId': int(project.group(1)), 'inherit': bool(int(flags.group(1), 16) & 0x200)}


def validate_exhaustion(result, blocks, free_bytes, outside_control=False):
    errors = (result.get('errno'), result.get('fsyncErrno'))
    require(any(x in (errno.EDQUOT, errno.ENOSPC) for x in errors), 'NO_KERNEL_QUOTA_REJECTION')
    require(blocks['hard'] == 8192 and 0 <= blocks['used'] <= 8192, 'BYTE_ACCOUNTING_INVALID')
    require(free_bytes > 128 * MIB, 'GLOBAL_FILESYSTEM_EXHAUSTED')
    require(type(result.get('allocatedBytes')) is int and 0 <= result['allocatedBytes'] <= BYTE_LIMIT, 'ALLOCATED_BYTES_INVALID')
    require(type(result.get('attemptedBytes')) is int and result['attemptedBytes'] > 0 and type(result.get('acceptedBytes')) is int and 0 <= result['acceptedBytes'] <= result['attemptedBytes'], 'WRITE_COUNTS_INVALID')
    require(result.get('acceptedBytes', -1) < result.get('attemptedBytes', -1) or result.get('fsyncErrno') in (errno.EDQUOT, errno.ENOSPC), 'WRITE_NOT_REJECTED')
    if errno.ENOSPC in errors and errno.EDQUOT not in errors:
        # XFS intentionally returns ENOSPC for project quotas. Distinguish it
        # from a full filesystem using independent quota counters + control I/O.
        require(outside_control and blocks['used'] >= 7 * 1024, 'ENOSPC_NOT_PROVEN_PROJECT_QUOTA')


# x86_64 only, audited against Linux UAPI. Unknown architectures fail closed.
FS_IOC_FSGETXATTR = 0x801c581f
FS_IOC_FSSETXATTR = 0x401c5820
ALLOWED_SYSCALLS = (0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15,
                    17, 18, 19, 20, 24, 28, 35, 39, 60, 63, 72, 74, 75,
                    78, 79, 80, 82, 83, 84, 85, 86, 87,
                    96, 97, 98, 102, 104, 107, 108, 110, 125, 131, 137, 138,
                    157, 186, 201, 202, 217, 218, 219, 228, 229, 230, 231,
                    257, 258, 262, 263, 264, 265, 273, 292, 302,
                    316, 318, 332, 334, 436, 437)


def seccomp_program():
    # seccomp_data.arch; reject any ABI other than native x86_64. x32 numbers
    # cannot match the closed allowlist and therefore return EPERM.
    instructions = [(0x20, 0, 0, 4), (0x15, 1, 0, 0xc000003e), (0x06, 0, 0, 0x80000000), (0x20, 0, 0, 0)]
    for number in ALLOWED_SYSCALLS:
        instructions += [(0x15, 0, 1, number), (0x06, 0, 0, 0x7fff0000)]
    return instructions + [(0x06, 0, 0, 0x00050000 | errno.EPERM)]


def capabilities(libc):
    class Header(ctypes.Structure):
        _fields_ = [('version', ctypes.c_uint32), ('pid', ctypes.c_int)]
    class Data(ctypes.Structure):
        _fields_ = [('effective', ctypes.c_uint32), ('permitted', ctypes.c_uint32), ('inheritable', ctypes.c_uint32)]
    header = Header(0x20080522, 0)
    data = (Data * 2)()
    require(libc.capget(ctypes.byref(header), data) == 0, 'CAPGET_UNSUPPORTED')
    return {'effective': sum(x.effective << (32 * i) for i, x in enumerate(data)),
            'permitted': sum(x.permitted << (32 * i) for i, x in enumerate(data)),
            'inheritable': sum(x.inheritable << (32 * i) for i, x in enumerate(data))}


def landlock_rights(abi):
    require(type(abi) is int and abi >= 3, f'LANDLOCK_UNSUPPORTED:{abi}')
    return (1 << 15) - 1, sum(1 << x for x in (1, 2, 3, 4, 5, 7, 8, 13, 14))


def install_boundary(root):
    require(platform.machine() == 'x86_64' and platform.system() == 'Linux', 'UNSUPPORTED_SANDBOX_ARCH')
    require(root.is_absolute() and root.is_dir() and not root.is_symlink(), 'INVALID_EXECUTOR_ROOT')
    libc = ctypes.CDLL(None, use_errno=True)
    userns = os.readlink('/proc/self/ns/user')
    initialns = os.readlink('/proc/1/ns/user')
    root_info = root.stat()
    parent_info = root.parent.stat()
    os.chdir(root)
    os.environ.clear()
    os.setgroups([])
    os.setgid(65534)
    os.setuid(65534)
    require(capabilities(libc) == {'effective': 0, 'permitted': 0, 'inheritable': 0}, 'CAPABILITIES_NOT_ZERO')
    require(libc.prctl(38, 1, 0, 0, 0) == 0, 'NO_NEW_PRIVILEGES_FAILED')
    # Landlock ABI>=3 covers truncate and cross-directory refer operations.
    abi = libc.syscall(444, 0, 0, 1)
    handled, allowed = landlock_rights(abi)
    class Ruleset(ctypes.Structure):
        _fields_ = [('handled_access_fs', ctypes.c_uint64)]
    class PathRule(ctypes.Structure):
        _pack_ = 1
        _fields_ = [('allowed_access', ctypes.c_uint64), ('parent_fd', ctypes.c_int32)]
    attr = Ruleset(handled)
    ruleset = libc.syscall(444, ctypes.byref(attr), ctypes.sizeof(attr), 0)
    require(ruleset >= 0, f'LANDLOCK_CREATE_FAILED:{ctypes.get_errno()}')
    root_fd = os.open(root, os.O_PATH | os.O_CLOEXEC)
    try:
        rule = PathRule(allowed, root_fd)
        require(libc.syscall(445, ruleset, 1, ctypes.byref(rule), 0) == 0, f'LANDLOCK_RULE_FAILED:{ctypes.get_errno()}')
        require(libc.syscall(446, ruleset, 0) == 0, f'LANDLOCK_RESTRICT_FAILED:{ctypes.get_errno()}')
    finally:
        os.close(root_fd)
        os.close(ruleset)
    class Filter(ctypes.Structure):
        _fields_ = [('code', ctypes.c_ushort), ('jt', ctypes.c_ubyte), ('jf', ctypes.c_ubyte), ('k', ctypes.c_uint32)]
    class Program(ctypes.Structure):
        _fields_ = [('len', ctypes.c_ushort), ('filter', ctypes.POINTER(Filter))]
    filters = (Filter * len(seccomp_program()))(*(Filter(*x) for x in seccomp_program()))
    program = Program(len(filters), filters)
    require(libc.prctl(22, 2, ctypes.byref(program), 0, 0) == 0, f'SECCOMP_INSTALL_FAILED:{ctypes.get_errno()}')
    require(libc.prctl(21, 0, 0, 0, 0) == 2 and libc.prctl(39, 0, 0, 0, 0) == 1, 'SANDBOX_STATE_INVALID')
    return {'uid': os.getuid(), 'euid': os.geteuid(), 'gid': os.getgid(), 'egid': os.getegid(),
            'capabilities': capabilities(libc), 'userNamespace': userns, 'initialUserNamespace': userns == initialns,
            'landlockAbi': abi, 'seccompMode': 2, 'noNewPrivileges': 1,
            'rootOwner': root_info.st_uid, 'parentOwner': parent_info.st_uid, 'policy': 'p3-landlock-seccomp-v1'}


def validate_mutation(result, before, after):
    require(isinstance(result, dict) and set(('errno', 'operation', 'context')) <= result.keys(), 'MUTATION_OUTPUT_MALFORMED')
    require(before == after, 'PROJECT_ID_OR_INHERITANCE_CHANGED')
    require(type(result['errno']) is int and result['errno'] == errno.EPERM, 'MUTATION_NOT_REJECTED_BY_POLICY')
    require(result.get('fileUid') == 65534, 'MUTATION_FILE_OWNER_NOT_EXERCISED')
    context = result['context']
    require(isinstance(context, dict), 'MUTATION_CONTEXT_MALFORMED')
    require(context.get('uid') == 65534 and context.get('euid') == 65534 and context.get('gid') == 65534 and context.get('egid') == 65534, 'MUTATION_IDENTITY_INVALID')
    require(context.get('capabilities') == {'effective': 0, 'permitted': 0, 'inheritable': 0}, 'MUTATION_CAPABILITIES_INVALID')
    require(context.get('seccompMode') == 2 and context.get('landlockAbi', 0) >= 3 and context.get('noNewPrivileges') == 1, 'MUTATION_BOUNDARY_UNVERIFIED')


def dropped(operation, root):
    """Broker forks a closed, capability-free Landlock/seccomp execution context."""
    read_fd, write_fd = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(read_fd)
        try:
            # No inherited file, directory or Docker descriptors into the sandbox.
            null_fd = os.open('/dev/null', os.O_RDWR)
            for number in (0, 1, 2):
                os.dup2(null_fd, number)
            os.closerange(3, write_fd)
            os.closerange(write_fd + 1, resource.getrlimit(resource.RLIMIT_NOFILE)[0])
            context = install_boundary(root)
            result = operation()
            result['context'] = context
        except Exception as error:
            result = {'unexpected': type(error).__name__, 'errno': getattr(error, 'errno', None), 'detail': str(error)[:256]}
        os.write(write_fd, json.dumps(result).encode())
        os.close(write_fd)
        os._exit(0)
    os.close(write_fd)
    try:
        data = bytearray()
        while True:
            part = os.read(read_fd, 4096)
            if not part:
                break
            data.extend(part)
            require(len(data) <= 16_384, 'EXECUTOR_OUTPUT_TOO_LARGE')
    except BaseException:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
        raise
    finally:
        os.close(read_fd)
    _, status_code = os.waitpid(pid, 0)
    require(os.waitstatus_to_exitcode(status_code) == 0, f'WRITER_PROCESS_FAILED:{status_code}')
    result = json.loads(data)
    require('unexpected' not in result, f'WRITER_SETUP_FAILED:{result}')
    return result


def mutation_attempt(path, flags, project):
    def operation():
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            payload = struct.pack('=IIIII8s', flags, 0, 0, project, 0, bytes(8))
            try:
                fcntl.ioctl(fd, FS_IOC_FSSETXATTR, payload)
                number = None
            except OSError as error:
                number = error.errno
            return {'operation': 'FS_IOC_FSSETXATTR', 'ioctl': FS_IOC_FSSETXATTR, 'errno': number,
                    'fileUid': os.fstat(fd).st_uid, 'fileGid': os.fstat(fd).st_gid, 'fileMode': oct(os.fstat(fd).st_mode & 0o777), 'returnCode': 0 if number is None else -1, 'signal': None,
                    'stdout': '', 'stderr': '', 'executable': 'in-process-python', 'targetProject': project}
        finally:
            os.close(fd)
    return dropped(operation, path if path.is_dir() else path.parent)

def write_bytes(path, amount, mode='sync', append=False):
    def operation():
        flags = os.O_WRONLY | os.O_CREAT | (os.O_APPEND if append else os.O_TRUNC) | os.O_NOFOLLOW
        if mode == 'sync':
            flags |= os.O_SYNC
        if mode == 'direct':
            flags |= os.O_DIRECT
        fd = os.open(path, flags, 0o600)
        accepted = 0
        error = None
        fsync_error = None
        buffer = mmap.mmap(-1, 65536)
        try:
            while accepted < amount:
                try:
                    remaining = min(65536, amount - accepted)
                    # An aligned mmap is mandatory for O_DIRECT; never bytes-copy it.
                    data = memoryview(buffer)[:remaining]
                    try:
                        count = os.write(fd, data)
                    finally:
                        data.release()
                    require(count > 0, 'ZERO_WRITE')
                    accepted += count
                except OSError as failure:
                    error = failure.errno
                    break
            try:
                os.fsync(fd)
            except OSError as failure:
                fsync_error = failure.errno
            info = os.fstat(fd)
            return {'mode': mode, 'attemptedBytes': amount, 'acceptedBytes': accepted,
                    'errno': error, 'fsyncErrno': fsync_error,
                    'writeSyscall': 'write', 'fsyncSyscall': 'fsync',
                    'failedSyscall': 'write' if error is not None else 'fsync' if fsync_error is not None else None,
                    'logicalBytes': info.st_size, 'allocatedBytes': info.st_blocks * 512}
        finally:
            buffer.close()
            os.close(fd)
    result = dropped(operation, path.parent)
    emit('boundedWrite', {'name': path.name, 'append': append, 'write': result})
    return result


def mapping_hashes():
    return {name: hashlib.sha256(Path(name).read_bytes()).hexdigest() if Path(name).exists() else None
            for name in ('/etc/projects', '/etc/projid')}


class QuotaTest:
    def __init__(self):
        self.scratch = None
        self.image = None
        self.mount = None
        self.loop = None
        self.project = 1900000000 + secrets.randbelow(1000000)
        self.original_mappings = mapping_hashes()

    def quota(self, cmd):
        return command(['xfs_quota', '-x', '-D', '/dev/null', '-P', '/dev/null', '-c', cmd, str(self.mount)])

    def accounting(self):
        command(['sync', '-f', str(self.mount)])
        capacity = os.statvfs(self.mount)
        return {'blocksKiB': parse_report(self.quota('report -p -b -n -N'), self.project),
                'inodes': parse_report(self.quota('report -p -i -n -N'), self.project),
                'globalCapacity': {'fragmentBytes': capacity.f_frsize, 'freeBlocks': capacity.f_bfree, 'availableBlocks': capacity.f_bavail, 'freeInodes': capacity.f_ffree, 'availableInodes': capacity.f_favail},
                'filesystemFreeBytes': shutil.disk_usage(self.mount).free}

    def identity(self, path):
        return project_stat(command(['xfs_io', '-r', '-c', 'stat', str(path)]))

    def control_capacity(self):
        path = self.mount / 'quota-control'
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        try:
            require(os.write(fd, bytes(4096)) == 4096, 'OUTSIDE_CONTROL_SHORT_WRITE')
            os.fsync(fd)
            require(self.identity(path)['projectId'] == 0, 'OUTSIDE_CONTROL_PROJECT_INVALID')
            result = {'created': True, 'syncedBytes': 4096, 'projectId': 0, 'inode': os.fstat(fd).st_ino}
            emit('outsideQuotaControl', result)
        finally:
            os.close(fd)
            path.unlink()
        return True

    def remount(self):
        command(['umount', str(self.mount)])
        command(['mount', '-t', 'xfs', '-o', 'prjquota,nodev,nosuid,noexec', self.loop, str(self.mount)])
        self.check_state()

    def check_state(self):
        state = self.quota('state -p')
        require(re.search(r'Accounting:\s+ON', state) and re.search(r'Enforcement:\s+ON', state), 'PROJECT_QUOTA_NOT_ENFORCED')
        options = command(['findmnt', '--target', str(self.mount), '-n', '-o', 'FSTYPE,OPTIONS']).strip()
        require(options.startswith('xfs ') and ('prjquota' in options or 'pquota' in options), 'MOUNT_NOT_PROJECT_QUOTA')
        require(all(x in options for x in ['nodev', 'nosuid', 'noexec']), 'MOUNT_FLAGS_MISSING')
        emit('quotaState', {'state': state, 'mount': options})

    def prepare(self):
        require(os.geteuid() == 0 and platform.system() == 'Linux', 'NATIVE_ROOT_REQUIRED')
        require(shutil.disk_usage('/var/tmp').free > 2 * 1024 ** 3, 'INSUFFICIENT_HOST_SPACE')
        self.scratch = Path(tempfile.mkdtemp(prefix='clipforge-p3-', dir='/var/tmp'))
        self.scratch.chmod(0o755)
        emit('scratchIdentity', {'directory': str(self.scratch), 'imageBytes': IMAGE_BYTES, 'project': self.project})
        for tool in ('mkfs.xfs', 'xfs_quota', 'xfs_io'):
            if not shutil.which(tool):
                policy = command(['apt-cache', 'policy', 'xfsprogs'])
                simulation = command(['apt-get', '-s', '--no-install-recommends', 'install', 'xfsprogs'], 45)
                require('0 upgraded,' in simulation and 'Candidate: (none)' not in policy, 'UNSAFE_PACKAGE_PLAN')
                additions = re.findall(r'^Inst\s+(\S+)', simulation, re.M)
                require(set(additions) <= {'xfsprogs', 'libinih1', 'liburcu8t64', 'liburcu8'}, 'UNEXPECTED_PACKAGE_DEPENDENCIES')
                candidate = re.search(r'Candidate:\s*(\S+)', policy)
                emit('packagePlan', {'candidate': candidate.group(1) if candidate else None, 'additions': additions})
                command(['apt-get', '-y', '-o', 'DPkg::Lock::Timeout=15', '--no-install-recommends', 'install', 'xfsprogs'], 90)
                break
        emit('nativeEnvironment', {'kernel': platform.release(), 'architecture': platform.machine(),
                                  'xfsVersion': command(['xfs_quota', '-V']).strip(),
                                  'mkfsVersion': command(['mkfs.xfs', '-V']).strip()})
        # Private mount namespace only: no host fstab/root quota changes.
        previous_namespace = os.readlink('/proc/self/ns/mnt')
        libc = ctypes.CDLL(None, use_errno=True)
        require(libc.unshare(0x00020000) == 0, 'PRIVATE_MOUNT_NAMESPACE_FAILED')
        command(['mount', '--make-rprivate', '/'])
        emit('privateNamespace', {'before': previous_namespace, 'after': os.readlink('/proc/self/ns/mnt')})
        require(previous_namespace != os.readlink('/proc/self/ns/mnt'), 'NAMESPACE_NOT_CHANGED')
        self.image = self.scratch / 'quota.img'
        fd = os.open(self.image, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        try:
            os.posix_fallocate(fd, 0, IMAGE_BYTES)
            os.fsync(fd)
        finally:
            os.close(fd)
        image_guard(self.image, self.scratch)
        self.loop = command(['losetup', '--find', '--show', '--nooverlap', str(self.image)]).strip()
        require(re.fullmatch(r'/dev/loop\d+', self.loop), 'INVALID_LOOP_DEVICE')
        backing = json.loads(command(['losetup', '--list', '--json', '--output', 'NAME,BACK-FILE,OFFSET,SIZELIMIT', self.loop]))['loopdevices']
        require(len(backing) == 1 and backing[0]['back-file'] == str(self.image) and int(backing[0]['offset']) == 0, 'LOOP_BACKING_MISMATCH')
        require(int(command(['blockdev', '--getsize64', self.loop])) == IMAGE_BYTES, 'LOOP_CAPACITY_MISMATCH')
        image_guard(self.image, self.scratch)
        # mkfs is deliberately passed a verified new regular FILE, never a device.
        formatted = command(['mkfs.xfs', '-f', '-m', 'reflink=0', str(self.image)])
        emit('formattedDisposableImage', {'backing': backing, 'mkfs': formatted})
        self.mount = self.scratch / 'mount'
        self.mount.mkdir()
        command(['mount', '-t', 'xfs', '-o', 'prjquota,nodev,nosuid,noexec', self.loop, str(self.mount)])
        self.check_state()
        tree = self.mount / 'project'
        tree.mkdir()
        os.chown(tree, 65534, 65534)
        tree.chmod(0o700)
        self.quota(f'project -s -p {tree} {self.project}')
        self.quota(f'limit -p bsoft=0 bhard=8m isoft=0 ihard=32 {self.project}')
        require(self.identity(tree) == {'projectId': self.project, 'inherit': True}, 'PROJECT_INHERIT_NOT_SET')
        initial = self.accounting()
        require(initial['blocksKiB']['hard'] == 8192 and initial['inodes']['hard'] == 32, 'LIMIT_READBACK_FAILED')
        require(initial['inodes']['used'] == 1 and initial['blocksKiB']['used'] == 0, 'NEW_PROJECT_ACCOUNTING_INVALID')
        emit('projectConfiguration', {'project': self.project, 'initial': initial, 'identity': self.identity(tree)})

    def tests(self):
        tree = self.mount / 'project'
        target = tree / 'sync.bin'
        below = write_bytes(target, 6 * MIB)
        require(below['acceptedBytes'] == 6 * MIB and below['errno'] is None and below['fsyncErrno'] is None, 'BELOW_LIMIT_WRITE_FAILED')
        require(self.identity(target)['projectId'] == self.project, 'FILE_PROJECT_INHERIT_FAILED')
        emit('byteBelow', {'write': below, 'quota': self.accounting(), 'identity': self.identity(target)})
        for path, new_flags, new_project in ((target, 0, 0), (tree, 0, self.project)):
            before = self.identity(path)
            change = mutation_attempt(path, new_flags, new_project)
            after_change = self.identity(path)
            emit('unprivilegedProjectChange', {'attempt': change, 'before': before, 'after': after_change})
            validate_mutation(change, before, after_change)
        def denied_surfaces():
            libc = ctypes.CDLL(None, use_errno=True)
            outputs = {}
            for label, number in [('mount', 165), ('unshare', 272), ('setns', 308), ('socket', 41), ('mknod', 133), ('open_by_handle', 304)]:
                ctypes.set_errno(0)
                value = libc.syscall(number, 0, 0, 0, 0, 0, 0)
                outputs[label] = {'return': value, 'errno': ctypes.get_errno()}
            for path in ('/etc/passwd', '/dev/loop0', '/var/run/docker.sock', str(tree.parent / 'broker-only')):
                try:
                    fd = os.open(path, os.O_RDONLY)
                    os.close(fd)
                    outputs[path] = {'errno': None}
                except OSError as error:
                    outputs[path] = {'errno': error.errno}
            return {'checks': outputs}
        outside = self.mount / 'broker-only'
        outside.write_text('synthetic-not-a-secret')
        surfaces = dropped(denied_surfaces, tree)
        emit('restrictedSurfaces', surfaces)
        require(all(x['errno'] == errno.EPERM for name, x in surfaces['checks'].items() if not name.startswith('/')), 'DANGEROUS_SYSCALL_ALLOWED')
        require(all(x['errno'] in (errno.EACCES, errno.ENOENT) for name, x in surfaces['checks'].items() if name.startswith('/')), 'OUTSIDE_FILESYSTEM_ACCESS')
        near = write_bytes(target, 2 * MIB, append=True)
        emit('byteNear', near)
        require(near['allocatedBytes'] >= 7 * MIB and near['allocatedBytes'] <= BYTE_LIMIT, 'NEAR_LIMIT_NOT_REACHED')
        over = write_bytes(target, 2 * MIB, append=True)
        current = self.accounting()
        emit('byteBoundary', {'near': near, 'over': over, 'quota': current})
        validate_exhaustion(over, current['blocksKiB'], current['filesystemFreeBytes'], self.control_capacity())
        self.remount()
        persistent = write_bytes(tree / 'sync.bin', 2 * MIB, append=True)
        current = self.accounting()
        emit('bytePersistence', {'write': persistent, 'quota': current})
        validate_exhaustion(persistent, current['blocksKiB'], current['filesystemFreeBytes'], self.control_capacity())
        (tree / 'sync.bin').unlink()
        for mode in ('buffered', 'direct'):
            path = tree / (mode + '.bin')
            result = write_bytes(path, 12 * MIB, mode=mode)
            current = self.accounting()
            emit('byte_' + mode, {'write': result, 'quota': current})
            validate_exhaustion(result, current['blocksKiB'], current['filesystemFreeBytes'], self.control_capacity())
            require(result['allocatedBytes'] <= BYTE_LIMIT, 'PERSISTED_OVER_LIMIT')
            path.unlink()
        before = self.accounting()
        foreign = self.mount / 'foreign.bin'
        foreign.write_bytes(b'F' * (256 * 1024))
        os.chown(foreign, 65534, 65534)
        after = self.accounting()
        require(before['blocksKiB']['used'] == after['blocksKiB']['used'], 'OUTSIDE_BYTES_MISATTRIBUTED')
        def cross_link():
            try:
                os.link(foreign, tree / 'foreign-link')
            except OSError as failure:
                return {'errno': failure.errno}
            return {'errno': None}
        link = cross_link()  # Trusted broker-side kernel cross-project check.
        require(link['errno'] == errno.EXDEV, 'CROSS_PROJECT_LINK_ACCEPTED_OR_WRONG_ERROR')
        try:
            os.rename(foreign, tree / 'foreign-rename')
            rename_error = None
        except OSError as failure:
            rename_error = failure.errno
        require(rename_error == errno.EXDEV, 'CROSS_PROJECT_RENAME_ACCEPTED_OR_WRONG_ERROR')
        require(foreign.exists() and not (tree / 'foreign-link').exists(), 'CROSS_PROJECT_IDENTITY_CHANGED')
        emit('projectBoundary', {'link': link, 'renameErrno': rename_error, 'before': before, 'afterOutsideWrite': after})
        inode_before = self.accounting()
        require(inode_before['inodes']['used'] == 1, 'INODE_BASELINE_INVALID')
        emit('inodeBaseline', inode_before)
        def fill_inodes():
            nested = tree / 'nested'
            nested.mkdir()
            count = 0
            error = None
            for number in range(128):
                try:
                    fd = os.open(nested / f'f{number:03}', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                    os.close(fd)
                    count += 1
                except OSError as failure:
                    error = failure.errno
                    break
            return {'regularFilesCreated': count, 'errno': error, 'failedSyscall': 'open(O_CREAT|O_EXCL)', 'failedName': f'f{count:03}'}
        inode = dropped(fill_inodes, tree)
        current = self.accounting()
        emit('inodeAttempt', {'write': inode, 'quota': current})
        require(inode['errno'] in (errno.EDQUOT, errno.ENOSPC) and self.control_capacity() and current['inodes']['used'] == 32 and current['inodes']['hard'] == 32, 'INODE_QUOTA_NOT_ENFORCED')
        require(self.identity(tree / 'nested') == {'projectId': self.project, 'inherit': True}, 'NESTED_INHERIT_FAILED')
        entries = 1 + sum(len(dirs) + len(files) for _, dirs, files in os.walk(tree))
        require(entries == 32 and inode['regularFilesCreated'] == 30, 'INODE_DIRECTORY_ACCOUNTING_FAILED')
        emit('inodeBoundary', {'write': inode, 'quota': current, 'treeEntries': entries, 'nested': self.identity(tree / 'nested')})
        self.remount()
        def after_reopen():
            try:
                (tree / 'one-too-many').touch(exist_ok=False)
            except OSError as failure:
                return {'errno': failure.errno}
            return {'errno': None}
        inode_again = dropped(after_reopen, tree)
        emit('inodeReopenAttempt', {'write': inode_again, 'quota': self.accounting()})
        require(inode_again['errno'] in (errno.EDQUOT, errno.ENOSPC) and self.control_capacity(), 'PERSISTED_INODE_QUOTA_FAILED')
        current = self.accounting()
        require(current['inodes']['hard'] == 32 and current['inodes']['used'] == 32, 'PERSISTED_INODE_ACCOUNTING_FAILED')
        emit('inodePersistence', {'write': inode_again, 'quota': current, 'nested': self.identity(tree / 'nested')})
        require(mapping_hashes() == self.original_mappings, 'GLOBAL_PROJECT_MAPPINGS_CHANGED')

    def cleanup(self):
        started = time.monotonic()
        errors = []
        if self.mount and os.path.ismount(self.mount):
            try:
                command(['umount', str(self.mount)], 15)
            except Exception as error:
                errors.append(str(error))
        if self.loop and not (self.mount and os.path.ismount(self.mount)):
            try:
                command(['losetup', '-d', self.loop], 15)
            except Exception as error:
                errors.append(str(error))
        attached = command(['losetup', '-j', str(self.image)]).strip() if self.image else ''
        mounted = bool(self.mount and os.path.ismount(self.mount))
        if not errors and not attached and not mounted and self.scratch:
            # Known filenames only. Never recurse through a failed mount.
            for item in (self.image, self.mount):
                if item and item.exists():
                    if item.is_dir():
                        item.rmdir()
                    else:
                        image_guard(item, self.scratch, allow_partial=True)
                        item.unlink()
            self.scratch.rmdir()
        cleaned = not errors and not attached and not mounted and (not self.scratch or not self.scratch.exists())
        require(mapping_hashes() == self.original_mappings, 'MAPPINGS_NOT_PRESERVED')
        result = {'cleaned': cleaned, 'mountPresent': mounted, 'loopAttached': bool(attached),
                  'scratchPresent': bool(self.scratch and self.scratch.exists()), 'errors': errors,
                  'seconds': time.monotonic() - started, 'globalMappingsUnchanged': True}
        emit('quotaCleanup', result)
        return cleaned


def inspect_residue():
    """Read-only inventory: unknown earlier output is never deleted by prefix."""
    require(platform.system() == 'Linux' and os.geteuid() == 0, 'LINUX_ROOT_REQUIRED')
    paths = list(Path('/var/tmp').glob('clipforge-p3-*'))
    loops = json.loads(command(['losetup', '--json', '--list', '--output', 'NAME,BACK-FILE']))
    relevant = [x for x in loops.get('loopdevices', []) if 'clipforge-p3-' in str(x.get('back-file', ''))]
    mounts = [line for line in Path('/proc/self/mountinfo').read_text().splitlines() if 'clipforge-p3-' in line]
    emit('previousResidue', {'paths': [{'name': x.name, 'uid': x.lstat().st_uid,
        'symlink': x.is_symlink()} for x in paths], 'loopCount': len(relevant), 'mountCount': len(mounts),
        'globalMappings': mapping_hashes()})
    safe = not paths and not relevant and not mounts
    emit('residueSafe', safe)
    require(safe, 'UNKNOWN_PREVIOUS_RESIDUE_STOP')


def policy_selftest():
    """Tiny disposable ordinary-filesystem check; never a quota/mount test."""
    require(platform.system() == 'Linux' and os.geteuid() == 0, 'LINUX_ROOT_REQUIRED')
    root = Path(tempfile.mkdtemp(prefix='clipforge-policy-', dir='/var/tmp'))
    os.chown(root, 65534, 65534)
    root.chmod(0o700)
    try:
        result = write_bytes(root / 'sample', 65536)
        require(result['acceptedBytes'] == 65536, 'POLICY_WRITE_FAILED')
        attempt = mutation_attempt(root / 'sample', 0, 0)
        validate_mutation(attempt, {'synthetic': True}, {'synthetic': True})
        emit('policySelftest', {'write': result, 'mutation': attempt, 'passed': True})
    finally:
        sample = root / 'sample'
        if sample.exists():
            sample.unlink()
        root.rmdir()
        emit('policySelftestCleanup', not root.exists())


def evidence_checkpoint(token):
    require(re.fullmatch('[a-f0-9]{32}', token) is not None, 'INVALID_EVIDENCE_TOKEN')
    emit('quotaEvidenceReady', {'token': token})
    require(sys.stdin.readline().strip() == 'ACK:' + token, 'EVIDENCE_NOT_ACKNOWLEDGED')
    emit('evidenceAcknowledged', True)


def main(evidence_token=None):
    test = QuotaTest()
    passed = False
    cleaned = False
    def deadline(_signal, _frame):
        raise TimeoutError('GUEST_QUOTA_DEADLINE')
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(240)
    try:
        test.prepare()
        test.tests()
        passed = True
    except Exception as error:
        emit('quotaFailure', {'type': type(error).__name__, 'detail': str(error)[:1600]})
    finally:
        if evidence_token is not None:
            signal.alarm(8)
            try:
                evidence_checkpoint(evidence_token)
            except Exception as error:
                passed = False
                emit('evidenceAcknowledged', False)
                emit('evidenceFailure', {'type': type(error).__name__, 'detail': str(error)[:256]})
        signal.alarm(35)
        try:
            cleaned = test.cleanup()
        except Exception as error:
            emit('quotaCleanupFailure', {'type': type(error).__name__, 'detail': str(error)[:1600]})
        signal.alarm(0)
    emit('quotaChecksPassed', passed and cleaned)
    if not (passed and cleaned):
        raise SystemExit(44)


if __name__ == '__main__':
    quota_token = sys.argv[2].split('=', 1)[1] if len(sys.argv) == 3 and sys.argv[1] == '--quota-test' and sys.argv[2].startswith('--evidence-token=') else None
    require(sys.argv[1:] in (['--residue-only'], ['--policy-selftest']) or quota_token is not None and re.fullmatch('[a-f0-9]{32}', quota_token), 'EXPLICIT_STAGE_REQUIRED')
    if sys.argv[1] == '--policy-selftest':
        policy_selftest()
    else:
        inspect_residue()
        if sys.argv[1] == '--quota-test':
            main(quota_token)
