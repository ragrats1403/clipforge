"""Experimental Linux broker. Docker authority is deliberately confined here.

Only fixed synthetic fixture and test operations are supported. Not a production
RPC protocol. Startup reaps ONLY this prototype session's labelled resources.
"""
import hashlib, json, os, re, socket, stat, struct, subprocess, threading, time, uuid
import operations as journal

IMAGE = os.environ['EXECUTOR_IMAGE']
assert re.fullmatch(r'sha256:[0-9a-f]{64}', IMAGE)
SESSION = os.environ['PROTOTYPE_SESSION']
assert re.fullmatch(r'[0-9a-f]{16}', SESSION)
LABEL = 'clipforge.s2d.session='+SESSION
LOCK = threading.Lock()
ACTIVE = {}
CLIENTS = threading.BoundedSemaphore(8)
ALLOWED = {'probe', 'inspect', 'disk', 'memory', 'pids', 'cpu', 'wait', 'flood'}

def docker(*args, timeout=15, check=True):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError('CONTAINER_CONTROL_FAILED')
    if len(result.stdout) > 131072 or len(result.stderr) > 131072:
        raise RuntimeError('CONTROL_OUTPUT_LIMIT')
    return result.stdout.decode().strip()

POLICY = {'image': IMAGE, 'cpu': .5, 'memoryBytes': 96*1024*1024, 'pids': 16,
          'scratchBytes': 8388608, 'absoluteBudgetSeconds': 8}

def durable_response(record):
    if record.get('response_json'):
        return json.loads(record['response_json'])
    error = {'TIMED_OUT': 'TIMEOUT'}.get(record.get('outcome'), record.get('outcome') or 'IN_PROGRESS')
    return {'error': error, 'operationId': record['id']}

def execute(request):
    nonce = request['nonce']
    if not LOCK.acquire(blocking=False):
        return {'error': 'BUSY'}
    if journal.lookup(nonce):
        LOCK.release()
        return {'error': 'REPLAY'}
    try:
        record = journal.reserve(nonce, 10001, SESSION, request['sha256'], POLICY, BROKER_ID)
    except BaseException:
        LOCK.release()
        raise
    if not record:
        LOCK.release()
        return {'error': 'REPLAY'}
    name = record['container_name']
    operation_label = 'clipforge.s2d.operation='+record['id']
    volume = name+'-input'
    helper = name+'-seal'
    start = time.monotonic()
    ACTIVE[nonce] = {'name': name, 'cancelled': False}
    try:
        # Open the operator-approved fixture without following symlinks.
        fd = os.open('/fixtures/fixture.wav', os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, 'rb') as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 65536:
                return {'error': 'INPUT_IDENTITY'}
            data = source.read(65537)
        digest = hashlib.sha256(data).hexdigest()
        if digest != request['sha256']:
            return {'error': 'INPUT_IDENTITY'}
        sealed = '/tmp/'+name+'.wav'
        with open(sealed, 'xb') as target:
            target.write(data)
        docker('volume', 'create', '--label', LABEL, '--label', operation_label, volume)
        # This trusted, never-started helper populates a fresh per-operation volume.
        docker('create', '--name', helper, '--label', LABEL, '--label', operation_label, '--network', 'none',
               '--mount', 'type=volume,src='+volume+',dst=/input', IMAGE, 'probe')
        docker('cp', sealed, helper+':/input/fixture.wav')
        os.unlink(sealed)
        docker('rm', helper)
        container_id = docker('create', '--name', name, '--label', LABEL, '--label', operation_label, '--user', '10001:10001',
               '--network', 'none', '--read-only', '--cap-drop', 'ALL',
               '--security-opt', 'no-new-privileges:true', '--cpus', '0.5',
               '--memory', '96m', '--memory-swap', '96m', '--pids-limit', '16',
               '--log-driver', 'none', '--restart', 'no',
               '--mount', 'type=volume,src='+volume+',dst=/input,readonly',
               '--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=8388608,mode=1777',
               '--shm-size', '1m', IMAGE, request['operation'])
        if not journal.update(record['id'], container_id=container_id, state='RUNNING', heartbeat=time.time()):
            return durable_response(journal.lookup(nonce))
        setup = time.monotonic()-start
        # Finite output collection: terminate on overflow, not after buffering it.
        process = subprocess.Popen(['docker', 'start', '-a', name], stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE)
        buffers = [bytearray(), bytearray()]
        overflow = threading.Event()
        def collect(pipe, buffer):
            while chunk := pipe.read(4096):
                if len(buffer)+len(chunk) > 65536:
                    overflow.set()
                    # Keep draining/discarding so Docker's attached stream
                    # cannot block daemon termination behind a full pipe.
                else:
                    buffer.extend(chunk)
        readers = [threading.Thread(target=collect, args=(pipe, buf), daemon=True)
                   for pipe, buf in zip((process.stdout, process.stderr), buffers)]
        for reader in readers:
            reader.start()
        deadline = time.monotonic()+4
        reason = None
        last_pulse = 0
        while process.poll() is None:
            if time.monotonic()-last_pulse > .25:
                journal.update(record['id'], heartbeat=time.time())
                last_pulse = time.monotonic()
            if reason:
                pass
            elif ACTIVE[nonce]['cancelled']:
                reason = 'CANCELLED'
            elif overflow.is_set():
                reason = 'OUTPUT_LIMIT'
            elif time.monotonic() >= deadline:
                reason = 'TIMEOUT'
            if reason:
                docker('kill', name, check=False)
                # Cancellation may race start -a before the process exists.
                if time.monotonic() > deadline+3:
                    docker('rm', '-f', name, check=False)
                    process.kill()
                    break
            time.sleep(.02)
        process.wait(timeout=5)
        for reader in readers:
            reader.join(timeout=1)
        state = json.loads(docker('inspect', name))[0]
        response = {'error': reason, 'exitCode': state['State']['ExitCode'],
                    'oomKilled': state['State']['OOMKilled'], 'setupSeconds': setup,
                    'executionSeconds': time.monotonic()-start-setup,
                    'inputSha256': digest, 'containerPolicy': {
                        key: state['HostConfig'][key] for key in
                        ('ReadonlyRootfs', 'NetworkMode', 'CapDrop', 'SecurityOpt',
                         'NanoCpus', 'Memory', 'MemorySwap', 'PidsLimit', 'Tmpfs')}}
        if not reason and state['State']['ExitCode'] == 0:
            response['result'] = json.loads(buffers[0])
        elif not reason:
            response['error'] = 'EXECUTOR_FAILED'
        terminal = ('SUCCEEDED' if response['error'] is None else
                    'CANCELLED' if response['error'] == 'CANCELLED' else
                    'TIMED_OUT' if response['error'] == 'TIMEOUT' else 'FAILED')
        output = None
        if terminal == 'SUCCEEDED':
            encoded = json.dumps(response['result'], sort_keys=True).encode()
            output = {'sha256': hashlib.sha256(encoded).hexdigest(), 'bytes': len(encoded), 'kind': 'probe-or-diagnostic-json'}
        response['operationId'] = record['id']
        journal.finish(record['id'], terminal, response['error'] or 'COMPLETE', response, output)
        return durable_response(journal.lookup(nonce))
    finally:
        journal.finish(record['id'], 'FAILED', 'EXECUTION_INTERRUPTED')
        cleanup = time.monotonic()
        docker('rm', '-f', name, helper, check=False)
        docker('volume', 'rm', volume, check=False)
        ACTIVE.pop(nonce, None)
        LOCK.release()
        # No source content or executable stderr is logged.
        print(json.dumps({'event': 'cleanup', 'seconds': time.monotonic()-cleanup}), flush=True)

def serve(connection):
    with connection:
        uid = None
        try:
            _, uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if uid != 10001:
                response = {'error': 'UNAUTHORIZED'}
            else:
                connection.settimeout(2)
                payload = bytearray()
                while b'\n' not in payload and len(payload) <= 4096:
                    chunk = connection.recv(min(1024, 4097-len(payload)))
                    if not chunk:
                        break
                    payload.extend(chunk)
                if len(payload) > 4096:
                    raise ValueError()
                request = json.loads(payload)
                if not isinstance(request, dict) or not re.fullmatch('[0-9a-f]{32}', request.get('nonce', '')):
                    raise ValueError()
                if request.get('action') in ('cancel', 'status') and set(request) == {'action', 'nonce'}:
                    active = ACTIVE.get(request['nonce'])
                    if request['action'] == 'status':
                        response = {'active': bool(active)}
                    else:
                        cancelled = journal.cancel(request['nonce'], uid)
                        if active and cancelled:
                            active['cancelled'] = True
                        response = {'cancelled': cancelled}
                elif set(request) == {'operation', 'nonce', 'sha256'} and request['operation'] in ALLOWED and re.fullmatch('[0-9a-f]{64}', request['sha256']):
                    response = execute(request)
                else:
                    raise ValueError()
        except (ValueError, TypeError, OSError, RuntimeError, subprocess.SubprocessError):
            response = {'error': 'INVALID_OR_FAILED_REQUEST'}
            if uid == 10001 and isinstance(locals().get('request'), dict):
                record = journal.lookup(request.get('nonce', ''))
                if record and record['state'] in journal.TERMINAL and record['outcome'] in ('CANCELLED', 'TIMED_OUT', 'ABANDONED'):
                    response = durable_response(record)
        try:
            connection.sendall(json.dumps(response).encode()+b'\n')
        except OSError:
            pass

def bounded_serve(connection):
    try:
        serve(connection)
    finally:
        CLIENTS.release()

journal.initialize()
BROKER_ID = json.loads(docker('inspect', os.environ['HOSTNAME']))[0]['Id']
path = '/run/broker/control.sock'
if os.path.lexists(path):
    os.unlink(path)
listener = socket.socket(socket.AF_UNIX)
listener.bind(path)
os.chown(path, 0, 10001)
os.chmod(path, 0o660)
listener.listen(4)
print('BROKER_READY', flush=True)
while True:
    connection, _ = listener.accept()
    if CLIENTS.acquire(blocking=False):
        threading.Thread(target=bounded_serve, args=(connection,), daemon=True).start()
    else:
        connection.close()
