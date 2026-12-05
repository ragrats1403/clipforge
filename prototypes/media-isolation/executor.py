"""Fixed test operations; never accepts executable paths or shell expressions."""
import hashlib, json, os, socket, subprocess, sys, time

def emit(value):
    print(json.dumps(value), flush=True)

operation = sys.argv[1]
if operation == 'probe':
    data = open('/input/fixture.wav', 'rb').read()
    start = time.monotonic()
    result = subprocess.run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
        '-show_format', '-show_streams', '-of', 'json', '/input/fixture.wav'],
        capture_output=True, timeout=3, check=True)
    assert len(result.stdout) <= 65536 and len(result.stderr) <= 65536
    emit({'sha256': hashlib.sha256(data).hexdigest(), 'probe': json.loads(result.stdout),
          'memoryPeakBytes': int(open('/sys/fs/cgroup/memory.peak').read()),
          'cpuStat': open('/sys/fs/cgroup/cpu.stat').read(),
          'scratchUsedBytes': (os.statvfs('/scratch').f_blocks-os.statvfs('/scratch').f_bfree)*os.statvfs('/scratch').f_frsize,
          'probeSeconds': time.monotonic()-start})
elif operation == 'inspect':
    def read(path):
        return open(path).read().strip()
    try:
        socket.create_connection(('192.0.2.1', 443), .2)
        connected = True
    except OSError:
        connected = False
    writes = {}
    for path in ('/input/fixture.wav', '/escape', '/etc/canary'):
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT, 0o600)
            os.close(fd)
            writes[path] = True
        except OSError:
            writes[path] = False
    emit({'uid': os.getuid(), 'gid': os.getgid(), 'environment': dict(os.environ),
          'dockerSocket': os.path.exists('/var/run/docker.sock'), 'connected': connected,
          'writes': writes, 'interfaces': os.listdir('/sys/class/net'),
          'memoryPeak': read('/sys/fs/cgroup/memory.peak'),
          'cpu': read('/sys/fs/cgroup/cpu.max'), 'memory': read('/sys/fs/cgroup/memory.max'),
          'pids': read('/sys/fs/cgroup/pids.max'), 'status': read('/proc/self/status')})
elif operation == 'disk':
    count = 0
    try:
        with open('/scratch/full', 'wb', buffering=0) as target:
            while count < 16*1024*1024:
                count += target.write(b'x'*65536)
        emit({'bounded': False, 'bytes': count})
    except OSError as error:
        emit({'bounded': error.errno == 28, 'bytes': count, 'errno': error.errno})
elif operation == 'memory':
    data = []
    while True:
        data.append(bytearray(4*1024*1024))
elif operation == 'pids':
    children = []
    try:
        for _ in range(40):
            children.append(subprocess.Popen(['sleep', '10']))
        emit({'bounded': False})
    except OSError as error:
        emit({'bounded': error.errno == 11, 'children': len(children)})
    finally:
        for child in children:
            child.kill()
        for child in children:
            child.wait()
elif operation == 'cpu':
    start = time.process_time()
    end = time.monotonic()+2
    while time.monotonic() < end:
        pass
    emit({'cpuSeconds': time.process_time()-start, 'wallSeconds': 2})
elif operation == 'wait':
    subprocess.Popen(['sleep', '60'])
    time.sleep(60)
elif operation == 'flood':
    while True:
        os.write(1, b'x'*4096)
else:
    raise SystemExit(2)
