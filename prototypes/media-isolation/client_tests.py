"""Runs as the unprivileged Worker-side fixture: NO Docker socket or credentials."""
import concurrent.futures, hashlib, json, os, socket, time, uuid

SHA = os.environ['FIXTURE_SHA256']
RESULTS = []
def call(request):
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(30)
        connection.connect('/run/broker/control.sock')
        connection.sendall(json.dumps(request).encode()+b'\n')
        data = bytearray()
        while b'\n' not in data:
            chunk = connection.recv(65536)
            if not chunk:
                break
            data.extend(chunk)
        return json.loads(data)

def request(operation, **extra):
    return {'operation': operation, 'sha256': SHA, 'nonce': uuid.uuid4().hex, **extra}

def check(name, action):
    start = time.monotonic()
    try:
        evidence = action()
        RESULTS.append({'name': name, 'status': 'PASS', 'seconds': time.monotonic()-start,
                        'evidence': evidence})
    except Exception as error:
        RESULTS.append({'name': name, 'status': 'FAIL', 'error': str(error)[:200]})

def require(value):
    assert value

check('worker_has_no_socket_or_secret', lambda: require(not os.path.exists('/var/run/docker.sock') and 'BROKER_CANARY' not in os.environ))

def rejects():
    cases = [request('sh'), request('probe', command='id'), request('probe', image='evil'),
             request('probe', mount='/'), request('probe', network='host'),
             request('probe', path='../fixture.wav'), request('probe', path='/symlink'),
             request('probe', sha256='0'*64), request('probe', payload='x'*5000)]
    for case in cases:
        response = call(case)
        assert response.get('error') in ('INVALID_OR_FAILED_REQUEST', 'INPUT_IDENTITY'), response
    return {'rejected': len(cases)}
check('closed_protocol_and_identity', rejects)

def probes():
    samples = []
    for _ in range(5):
        req = request('probe')
        start = time.monotonic()
        response = call(req)
        assert response.get('error') is None, response
        assert response['result']['sha256'] == SHA
        assert response['inputSha256'] == SHA
        assert response['result']['probe']['streams'][0]['codec_name'] == 'pcm_s16le'
        assert float(response['result']['probe']['format']['duration']) == 1
        samples.append({'roundTripSeconds': time.monotonic()-start,
                        'setupSeconds': response['setupSeconds'],
                        'executionSeconds': response['executionSeconds'],
                        'memoryPeakBytes': response['result']['memoryPeakBytes'],
                        'cpuStat': response['result']['cpuStat'],
                        'scratchUsedBytes': response['result']['scratchUsedBytes'],
                        'probeSeconds': response['result']['probeSeconds']})
        assert call(req)['error'] == 'REPLAY'
    return samples
check('authorized_probe_repeated_identity_and_replay', probes)

def inspect():
    response = call(request('inspect'))
    assert response.get('error') is None, response
    result = response['result']
    assert result['uid'] == result['gid'] == 10001
    assert not result['dockerSocket'] and not result['connected']
    assert result['interfaces'] == ['lo'] and not any(result['writes'].values())
    assert 'BROKER_CANARY' not in result['environment']
    assert result['cpu'] == '50000 100000'
    assert result['memory'] == str(96*1024*1024) and result['pids'] == '16'
    assert 'NoNewPrivs:\t1' in result['status']
    assert 'CapEff:\t0000000000000000' in result['status']
    assert 'Seccomp:\t2' in result['status']
    policy = response['containerPolicy']
    assert policy['ReadonlyRootfs'] and policy['NetworkMode'] == 'none'
    return response
check('effective_executor_identity_network_secrets_cgroup_seccomp', inspect)

def bounded(operation, key):
    response = call(request(operation))
    assert response.get('error') is None, response
    assert response['result'][key], response
    return response
check('hard_tmpfs_disk_exhaustion', lambda: bounded('disk', 'bounded'))
check('pid_limit_enforced', lambda: bounded('pids', 'bounded'))

def memory():
    response = call(request('memory'))
    assert response['error'] == 'EXECUTOR_FAILED' and response['oomKilled'], response
    return response
check('memory_limit_enforced', memory)

def cpu():
    response = call(request('cpu'))
    assert response.get('error') is None, response
    assert response['result']['cpuSeconds'] < 1.5, response
    return response
check('cpu_quota_enforced', cpu)

def timeout():
    response = call(request('wait'))
    assert response['error'] == 'TIMEOUT', response
    assert response['executionSeconds'] < 7
    return response
check('hard_deadline_and_process_tree', timeout)

def output_limit():
    response = call(request('flood'))
    assert response['error'] == 'OUTPUT_LIMIT', response
    assert len(json.dumps(response)) < 4096
    return response
check('stdout_overflow_terminated_and_response_bounded', output_limit)

def cancel():
    req = request('wait')
    with concurrent.futures.ThreadPoolExecutor(1) as pool:
        future = pool.submit(call, req)
        end = time.monotonic()+5
        observed = False
        while time.monotonic() < end:
            status = call({'action': 'status', 'nonce': req['nonce']})
            if status.get('active'):
                observed = True
                break
        assert observed, 'concurrent request did not observe active operation'
        assert call(request('probe')).get('error') == 'BUSY'
        assert call({'action': 'cancel', 'nonce': uuid.uuid4().hex}) == {'cancelled': False}
        cancelled = call({'action': 'cancel', 'nonce': req['nonce']})
        assert cancelled == {'cancelled': True}, cancelled
        response = future.result(timeout=15)
        assert response['error'] == 'CANCELLED', response
    return {'concurrency': 'BUSY', 'cancel': response}
check('bounded_concurrency_and_authorized_cancellation', cancel)
print(json.dumps(RESULTS, indent=2), flush=True)
raise SystemExit(1 if any(row['status'] != 'PASS' for row in RESULTS) else 0)
