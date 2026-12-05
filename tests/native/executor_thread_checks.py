"""Real local kernel checks in the candidate image; no XFS acceptance claim."""
import ctypes
import errno
import json
import os
from pathlib import Path
import socket
import sys
import threading

sys.path.insert(0, '/opt/executor')
import executor


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'checks'
    handles = {name: open('/sys/fs/cgroup/'+name) for name in ('pids.current', 'pids.max', 'pids.events', 'memory.events')}
    def read(name):
        handles[name].seek(0); return handles[name].read().strip()
    before = read('pids.events')
    libc = ctypes.CDLL(None, use_errno=True)
    executor.boundary('/usr/bin/ffprobe' if mode == 'probe-negative' else '/usr/bin/ffmpeg')
    if mode == 'probe-negative':
        try:
            thread = threading.Thread(target=lambda: None); thread.start(); thread.join()
        except RuntimeError:
            print(json.dumps({'ffprobeThreadCreationDenied': True}), flush=True); return
        raise AssertionError('FFPROBE_POLICY_CHANGED')
    thread = threading.Thread(target=lambda: None); thread.start(); thread.join(1)
    assert not thread.is_alive()
    denied = []
    for flags in [17, 0x7d0f00 | 17, 0x7d0f00 | 0x2000, *[0x7d0f00 | flag for flag in
                  (0x80, 0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000)]]:
        ctypes.set_errno(0)
        result = libc.syscall(56, ctypes.c_ulong(flags), 0, 0, 0, 0)
        if result == 0: os._exit(77)
        if result > 0: os.waitpid(result, 0); raise AssertionError('PROCESS_OR_NAMESPACE_ALLOWED')
        assert ctypes.get_errno() == errno.EPERM
        denied.append(flags)
    ctypes.set_errno(0)
    assert libc.syscall(435, 0, 88) == -1 and ctypes.get_errno() == errno.EPERM
    try: socket.socket(); raise AssertionError('NETWORK_ALLOWED')
    except OSError as error: assert error.errno == errno.EPERM
    for path in ('/etc/passwd', '/proc/self/status'):
        try: os.open(path, os.O_RDONLY); raise AssertionError('OUTSIDE_FILESYSTEM_ALLOWED')
        except OSError as error: assert error.errno == errno.EACCES
    try: os.open('/input/media', os.O_WRONLY); raise AssertionError('INPUT_WRITE_ALLOWED')
    except OSError as error: assert error.errno in (errno.EACCES, errno.EROFS)
    stopped = threading.Event(); threads = []; exhausted = False
    try:
        for _ in range(24):
            try:
                thread = threading.Thread(target=stopped.wait); thread.start(); threads.append(thread)
            except RuntimeError:
                exhausted = True; break
        current, maximum = int(read('pids.current')), int(read('pids.max'))
        assert exhausted and maximum == 16 and current == maximum and len(threads) == 15
        after = read('pids.events'); assert int(after.split()[1]) > int(before.split()[1])
    finally:
        stopped.set()
        for thread in threads: thread.join(2); assert not thread.is_alive()
    # The kernel can finish removing a just-joined task after Python's join wakes.
    import time
    until = time.monotonic()+2
    while int(read('pids.current')) != 1:
        assert time.monotonic() < until; time.sleep(.01)
    print(json.dumps({'pthreadCreation': True, 'namespaceAndProcessClonesDenied': len(denied),
        'clone3Errno': errno.EPERM, 'networkDenied': True, 'outsideFilesystemDenied': True,
        'sealedInputWriteDenied': True, 'pidExhaustionVerified': exhausted,
        'peakPids': current, 'pidsMax': maximum, 'pidsEventsBefore': before, 'pidsEventsAfter': after,
        'threadsReaped': len(threads), 'finalPids': int(read('pids.current')),
        'memoryEvents': read('memory.events'), 'nativeXfsAcceptance': False}), flush=True)


if __name__ == '__main__': main()
