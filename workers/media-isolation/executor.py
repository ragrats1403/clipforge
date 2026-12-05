"""Image entrypoint. Fixed FFprobe only; no media supplied by argv or environment."""
import ctypes
import errno
import fcntl
import json
import os
from pathlib import Path
import platform
import resource
import socket
import sys
import p3
import media_operations


def thread_seccomp_program():
    """x86_64 musl pthread clone only; no process/namespace or clone3 access.

    The pinned executor was traced using exactly 0x7d0f00. This requires shared
    VM, signal handlers and thread group, zero exit signal, and only the measured
    TLS/TID/shared-resource flags. Check both halves of the 64-bit argument.
    New threads inherit Landlock, seccomp, no-new-privileges and cgroup limits.
    """
    original = p3.seccomp_program()
    guard = [(0x15, 0, 6, 56),             # Non-clone retains the original policy.
             (0x20, 0, 0, 20),            # args[0] high word must be zero.
             (0x15, 0, 3, 0),
             (0x20, 0, 0, 16),            # args[0] low word: exact measured flags.
             (0x15, 0, 1, 0x7d0f00),
             (0x06, 0, 0, 0x7fff0000),
             (0x06, 0, 0, 0x00050000 | errno.EPERM)]
    return original[:4] + guard + original[4:]


def boundary(binary='/usr/bin/ffprobe'):
    p3.require(binary in ('/usr/bin/ffprobe', '/usr/bin/ffmpeg'), 'INVALID_EXECUTOR_BINARY')
    p3.require(platform.machine() == 'x86_64' and platform.system() == 'Linux', 'UNSUPPORTED_ARCH')
    p3.require(os.getuid() == 65534 and os.getgid() == 65534, 'EXECUTOR_IDENTITY')
    libc = ctypes.CDLL(None, use_errno=True)
    p3.require(not any(p3.capabilities(libc).values()), 'EXECUTOR_CAPABILITIES')
    p3.require(libc.prctl(38, 1, 0, 0, 0) == 0, 'NO_NEW_PRIVILEGES')
    abi = libc.syscall(444, 0, 0, 1)
    handled, writable = p3.landlock_rights(abi)

    class Ruleset(ctypes.Structure):
        _fields_ = [('handled_access_fs', ctypes.c_uint64)]

    class Rule(ctypes.Structure):
        _pack_ = 1
        _fields_ = [('allowed_access', ctypes.c_uint64), ('parent_fd', ctypes.c_int32)]

    attr = Ruleset(handled)
    ruleset = libc.syscall(444, ctypes.byref(attr), ctypes.sizeof(attr), 0)
    p3.require(ruleset >= 0, 'LANDLOCK_CREATE')
    # Execute access exists for this binary only; no shell or Python execution.
    paths = [(binary, (1 << 0) | (1 << 2)),
             (str(Path('/lib/ld-musl-x86_64.so.1').resolve()), (1 << 0) | (1 << 2)),
             ('/input', (1 << 2) | (1 << 3)), ('/scratch', writable)]
    for path in ('/lib', '/usr/lib'):
        paths.append((str(Path(path).resolve()), (1 << 2) | (1 << 3)))
    if binary == '/usr/bin/ffmpeg':
        paths.append(('/opt/executor/fonts', (1 << 2) | (1 << 3)))
    for path, access in paths:
        fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        try:
            rule = Rule(access, fd)
            p3.require(libc.syscall(445, ruleset, 1, ctypes.byref(rule), 0) == 0, 'LANDLOCK_RULE')
        finally:
            os.close(fd)
    p3.require(libc.syscall(446, ruleset, 0) == 0, 'LANDLOCK_RESTRICT')
    os.close(ruleset)
    # Extend the verified P3 closed list only for ELF loading/fixed FFprobe.
    # ioctl(16), networking, mount, namespaces and handle-based opens stay denied.
    p3.ALLOWED_SYSCALLS = tuple(sorted(set(p3.ALLOWED_SYSCALLS) | {21, 59, 89, 99, 158, 204, 267}))
    class Filter(ctypes.Structure):
        _fields_ = [('code', ctypes.c_ushort), ('jt', ctypes.c_ubyte), ('jf', ctypes.c_ubyte), ('k', ctypes.c_uint32)]
    class Program(ctypes.Structure):
        _fields_ = [('len', ctypes.c_ushort), ('filter', ctypes.POINTER(Filter))]
    instructions = thread_seccomp_program() if binary == '/usr/bin/ffmpeg' else p3.seccomp_program()
    filters = (Filter * len(instructions))(*(Filter(*entry) for entry in instructions))
    program = Program(len(filters), filters)
    p3.require(libc.prctl(22, 2, ctypes.byref(program), 0, 0) == 0, 'SECCOMP_INSTALL')
    p3.require(libc.prctl(21, 0, 0, 0, 0) == 2, 'SECCOMP_STATE')
    return abi


def main():
    media_test = sys.argv == [sys.argv[0], '--self-test-ffmpeg']
    test = media_test or sys.argv == [sys.argv[0], '--self-test']
    transform = len(sys.argv) == 3 and sys.argv[1] == '--media-operation'
    file_transform = sys.argv == [sys.argv[0], '--media-operation-file']
    derived = sys.argv == [sys.argv[0], '--probe-derived']
    if not test and not transform and not file_transform and not derived and len(sys.argv) != 1:
        raise RuntimeError('INVALID_OPERATION')
    if file_transform:
        with open('/input/operation.json', 'rb') as source:
            data = source.read(1048577)
        p3.require(len(data) <= 1048576, 'MEDIA_PLAN_SIZE')
        plan = media_operations.validate(json.loads(data))
    else: plan = media_operations.validate(json.loads(sys.argv[2])) if transform else None
    os.chdir('/scratch')
    os.environ.clear()
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    cgroup = None
    if test:
        cpu = Path('/sys/fs/cgroup/cpu.max').read_text().split()
        cgroup = {'memoryBytes': int(Path('/sys/fs/cgroup/memory.max').read_text()),
                  'swapBytes': int(Path('/sys/fs/cgroup/memory.swap.max').read_text()),
                  'pids': int(Path('/sys/fs/cgroup/pids.max').read_text()),
                  'cpu': int(cpu[0])/int(cpu[1])}
    mutation_fd = os.open('/scratch/mutation-check', os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600) if test else None
    if plan: resource.setrlimit(resource.RLIMIT_FSIZE, (plan['maxOutputBytes'], plan['maxOutputBytes']))
    abi = boundary('/usr/bin/ffmpeg' if plan or media_test else '/usr/bin/ffprobe')
    if test:
        try:
            socket.socket()
            raise RuntimeError('NETWORK_BOUNDARY_FAILED')
        except OSError as error:
            p3.require(error.errno == errno.EPERM, 'NETWORK_BOUNDARY_UNKNOWN')
        try:
            fcntl.ioctl(mutation_fd, p3.FS_IOC_FSSETXATTR, bytes(28))
            raise RuntimeError('PROJECT_MUTATION_ALLOWED')
        except OSError as error:
            p3.require(error.errno == errno.EPERM, 'PROJECT_MUTATION_BOUNDARY_UNKNOWN')
        os.close(mutation_fd)
        try:
            os.open('/etc/passwd', os.O_RDONLY)
            raise RuntimeError('OUTSIDE_FILESYSTEM_ALLOWED')
        except OSError as error:
            p3.require(error.errno == errno.EACCES, 'OUTSIDE_FILESYSTEM_BOUNDARY_UNKNOWN')
        print(json.dumps({'version': 's2d-native-probe-v1', 'operationsVersion': media_operations.VERSION, 'landlockAbi': abi, 'seccomp': True, 'uid': 65534, 'projectMutationDenied': True, 'cgroup': cgroup}), flush=True)
        return
    if plan:
        os.execve('/usr/bin/ffmpeg', media_operations.compile_command(plan), {'FONTCONFIG_FILE': '/opt/executor/fonts/fonts.conf'})
    os.execve('/usr/bin/ffprobe', ['/usr/bin/ffprobe', '-v', 'error', '-threads', '1',
              '-protocol_whitelist', 'file', '-format_whitelist', 'mov,flac,jpeg_pipe,ppm_pipe' if derived else 'mov,matroska,webm,flac',
              '-show_format', '-show_streams', '-of', 'json', '/input/media'], {})


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        os.write(2, b'MEDIA_EXECUTOR_FAILED\n')
        sys.exit(1)
