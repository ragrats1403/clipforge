"""Trusted local ptrace observer, never part of the production executor image.

Run with the pinned image, UID, cgroup limits and original entrypoint as the child.
No additional capabilities or unconfined security profile are required. Records
only thread syscall arguments/results, resource counters and fixed stderr terms.
"""
import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path
import resource
import signal
import struct
import sys
import time


def counters():
    values = {}
    for name in ('pids.current', 'pids.max', 'pids.events', 'memory.current', 'memory.peak', 'memory.max', 'memory.events'):
        try: values[name] = Path('/sys/fs/cgroup', name).read_text().strip()
        except OSError: values[name] = None
    return values


def main():
    libc = ctypes.CDLL(None, use_errno=True)
    libc.ptrace.argtypes = [ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
    libc.ptrace.restype = ctypes.c_long

    def ptrace(request, pid, address=0, data=0):
        ctypes.set_errno(0)
        result = libc.ptrace(request, pid, address, data)
        if result == -1 and ctypes.get_errno(): raise OSError(ctypes.get_errno(), 'PTRACE_UNAVAILABLE')
        return result

    began = time.monotonic()
    initial = counters()
    child = os.fork()
    if child == 0:
        descriptor = os.open('/scratch/trace-stderr', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        os.dup2(descriptor, 2); os.close(descriptor)
        ptrace(0, 0)
        os.kill(os.getpid(), signal.SIGSTOP)
        os.execve('/usr/bin/python3', ['python3', '-B', '/opt/executor/executor.py', '--media-operation-file'],
                  {'PATH': '/usr/bin:/bin', 'PYTHONDONTWRITEBYTECODE': '1'})
    traces, pending, live, exit_code, maximum_pids = [], {}, {child}, None, 0
    sampled = 0
    try:
        os.waitpid(child, 0)
        ptrace(0x4200, child, 0, 1 | 8 | 16 | 0x100000)  # SYSGOOD, CLONE, EXEC, EXITKILL
        ptrace(24, child)
        while live:
            if time.monotonic()-began > 40: raise TimeoutError('TRACE_DEADLINE')
            pid, status = os.waitpid(-1, os.WNOHANG | 0x40000000)
            if pid == 0: time.sleep(.001); continue
            if os.WIFEXITED(status) or os.WIFSIGNALED(status):
                live.discard(pid)
                if pid == child: exit_code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -os.WTERMSIG(status)
                continue
            stop = os.WSTOPSIG(status)
            if stop == (signal.SIGTRAP | 0x80):
                data = ctypes.create_string_buffer(88)
                ptrace(0x420e, pid, 88, ctypes.byref(data))  # GET_SYSCALL_INFO
                if data.raw[0] == 1:
                    number = struct.unpack_from('<Q', data.raw, 24)[0]
                    if number in (56, 435):
                        snapshot = counters()
                        flags = struct.unpack_from('<Q', data.raw, 32)[0] if number == 56 else None
                        name = Path('/proc', str(pid), 'comm').read_text().strip()
                        ip = struct.unpack_from('<Q', data.raw, 8)[0]
                        caller = 'UNKNOWN'
                        for row in Path('/proc', str(pid), 'maps').read_text().splitlines():
                            bounds = row.split()[0].split('-')
                            if int(bounds[0], 16) <= ip < int(bounds[1], 16):
                                module = Path(row.split()[-1]).name
                                caller = module if module in ('ld-musl-x86_64.so.1', 'libc.musl-x86_64.so.1', 'ffmpeg') else 'LIBRARY'
                                break
                        pending[pid] = {'syscall': number, 'flags': flags, 'before': snapshot,
                                        'process': name if name in ('ffmpeg', 'python3') else 'OTHER', 'caller': caller}
                elif data.raw[0] == 2 and pid in pending:
                    item = pending.pop(pid); result = struct.unpack_from('<q', data.raw, 24)[0]
                    item.update(result=result, errno=-result if -4095 <= result < 0 else 0, after=counters())
                    traces.append(item)
            elif status >> 16 == 3:
                new_pid = ctypes.c_ulong()
                ptrace(0x4201, pid, 0, ctypes.byref(new_pid)); live.add(new_pid.value)
            if time.monotonic()-sampled > .02:
                current = Path('/sys/fs/cgroup/pids.current').read_text().strip()
                if current.isdigit(): maximum_pids = max(maximum_pids, int(current))
                sampled = time.monotonic()
            ptrace(24, pid, 0, 0 if stop in (signal.SIGTRAP, signal.SIGTRAP | 0x80, signal.SIGSTOP) else stop)
        stderr = Path('/scratch/trace-stderr').read_bytes()
        print(json.dumps({'exitCode': exit_code, 'syscalls': traces, 'initial': initial, 'final': counters(),
            'peakPidsObserved': maximum_pids, 'rlimitNproc': resource.getrlimit(resource.RLIMIT_NPROC),
            'rlimitStack': resource.getrlimit(resource.RLIMIT_STACK), 'rlimitAs': resource.getrlimit(resource.RLIMIT_AS),
            'stderrBytes': len(stderr), 'stderrSha256': hashlib.sha256(stderr).hexdigest(),
            'stderrCategories': [term for term in ('pthread_create failed', 'resource temporarily unavailable',
                'permission denied', 'unknown encoder', 'operation not permitted') if term in stderr[:4096].decode(errors='replace').lower()],
            'scope': 'local traced image operation; tracer adds one cgroup task; not native XFS acceptance'}), flush=True)
    finally:
        for pid in live:
            try: os.kill(pid, signal.SIGKILL)
            except ProcessLookupError: pass


if __name__ == '__main__': main()
