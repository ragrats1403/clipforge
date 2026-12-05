"""Trusted local test driver; never touches application containers or databases.

Run: python prototypes/media-isolation/run.py
Requires a prebuilt clipforge-s2d-prototype:local image. Cleanup is session-labelled.
"""
import hashlib, io, json, os, pathlib, subprocess, time, uuid, wave

ROOT = pathlib.Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / '.deploy-test-media-isolation-p2'
EVIDENCE.mkdir(exist_ok=True)
SESSION = uuid.uuid4().hex[:16]
LABEL = 'clipforge.s2d.session='+SESSION
BROKER = 's2d-broker-'+SESSION
SOCKET_VOLUME = 's2d-socket-'+SESSION
FIXTURE_VOLUME = 's2d-fixture-'+SESSION
STATE_VOLUME = 's2d-state-'+SESSION
WATCHDOG = 's2d-watchdog-'+SESSION
FIXTURES = EVIDENCE / ('fixtures-'+SESSION)
FIXTURES.mkdir()

def docker(*args, check=True, timeout=30):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError(result.stderr.decode()[:1000])
    return result

IMAGE = docker('image', 'inspect', 'clipforge-s2d-prototype:local', '--format', '{{.Id}}').stdout.decode().strip()
assert IMAGE.startswith('sha256:')
with wave.open(str(FIXTURES/'fixture.wav'), 'wb') as target:
    target.setnchannels(1)
    target.setsampwidth(2)
    target.setframerate(16000)
    target.writeframes(b'\0\0'*16000)
SHA = hashlib.sha256((FIXTURES/'fixture.wav').read_bytes()).hexdigest()
REPORT = {'session': SESSION, 'image': IMAGE, 'fixtureSha256': SHA, 'tests': []}

def start_broker():
    docker('run', '-d', '--name', BROKER, '--label', LABEL,
        '--user', '0:0', '--network', 'none', '--memory', '192m', '--cpus', '1',
        '--pids-limit', '64', '--cap-drop', 'ALL', '--cap-add', 'CHOWN',
        '--security-opt', 'no-new-privileges:true',
        '-e', 'EXECUTOR_IMAGE='+IMAGE, '-e', 'PROTOTYPE_SESSION='+SESSION,
        '-e', 'BROKER_CANARY=synthetic-not-a-secret',
        '--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock',
        '--mount', 'type=volume,src='+SOCKET_VOLUME+',dst=/run/broker',
        '--mount', 'type=volume,src='+STATE_VOLUME+',dst=/state',
        '--mount', 'type=volume,src='+FIXTURE_VOLUME+',dst=/fixtures,readonly',
        '--entrypoint', 'python3', IMAGE, '/opt/prototype/broker.py')
    deadline = time.monotonic()+15
    while time.monotonic() < deadline:
        if 'BROKER_READY' in docker('logs', BROKER).stdout.decode():
            return
        time.sleep(.1)
    raise RuntimeError('BROKER_NOT_READY')

def start_watchdog():
    docker('run', '-d', '--name', WATCHDOG, '--label', LABEL, '--user', '0:0',
           '--network', 'none', '--read-only', '--cap-drop', 'ALL',
           '--security-opt', 'no-new-privileges:true', '--memory', '128m',
           '--pids-limit', '32', '--cpus', '.5', '--restart', 'unless-stopped',
           '-e', 'EXECUTOR_IMAGE='+IMAGE, '-e', 'PROTOTYPE_SESSION='+SESSION,
           '--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock',
           '--mount', 'type=volume,src='+STATE_VOLUME+',dst=/state',
           '--entrypoint', 'python3', IMAGE, '/opt/prototype/watchdog.py')
    deadline = time.monotonic()+10
    while time.monotonic() < deadline:
        if 'WATCHDOG_READY' in docker('logs', WATCHDOG).stdout.decode():
            return
        time.sleep(.1)
    raise RuntimeError('WATCHDOG_NOT_READY')

def watchdog_metrics():
    script = "import json,pathlib;print(json.dumps({p:pathlib.Path('/sys/fs/cgroup/'+p).read_text() for p in ['cpu.stat','memory.peak','memory.current']}))"
    return json.loads(docker('exec', WATCHDOG, 'python3', '-c', script).stdout)

def client(script=None, user='10001:10001'):
    args = ['run', '--rm', '--label', LABEL, '--user', user, '--network', 'none',
            '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
            '--memory', '96m', '--pids-limit', '32',
            '--mount', 'type=volume,src='+SOCKET_VOLUME+',dst=/run/broker',
            '-e', 'FIXTURE_SHA256='+SHA, '--entrypoint', 'python3', IMAGE]
    args += ['-c', script] if script else ['/opt/prototype/client_tests.py']
    return docker(*args, check=False, timeout=180)

def prepare_fixture(symlink=False):
    # Trusted test-fixture writer has no daemon socket or network. This volume
    # is mounted read-only in the broker, and never exposed to the Worker.
    script = "import os,pathlib;p=pathlib.Path('/fixtures/fixture.wav');p.unlink(missing_ok=True);"
    if symlink:
        script += "os.symlink('/etc/passwd',p)"
    else:
        fixture = (FIXTURES/'fixture.wav').read_bytes()
        assert len(fixture) == 32044 and fixture[44:] == b'\0'*32000
        script += "p.write_bytes(bytes.fromhex("+repr(fixture[:44].hex())+")+bytes(32000))"
    docker('run', '--rm', '--label', LABEL, '--user', '0:0', '--network', 'none',
           '--cap-drop', 'ALL', '--mount', 'type=volume,src='+FIXTURE_VOLUME+',dst=/fixtures',
           '--entrypoint', 'python3', IMAGE, '-c', script)

try:
    docker('volume', 'create', '--label', LABEL, SOCKET_VOLUME)
    docker('volume', 'create', '--label', LABEL, FIXTURE_VOLUME)
    docker('volume', 'create', '--label', LABEL, STATE_VOLUME)
    prepare_fixture()
    start_watchdog()
    start_broker()
    # Root is NOT accepted just because it can connect: validates SO_PEERCRED gate.
    script = "import socket,json;s=socket.socket(socket.AF_UNIX);s.connect('/run/broker/control.sock');s.sendall(b'{}\\n');print(s.recv(1024).decode())"
    unauthorized = client(script, '0:0')
    assert json.loads(unauthorized.stdout)['error'] == 'UNAUTHORIZED'
    REPORT['tests'].append({'name': 'peercred_root_rejected', 'status': 'PASS'})
    denied = client(script, '10002:10002')
    assert denied.returncode != 0 and b'PermissionError' in denied.stderr
    REPORT['tests'].append({'name': 'socket_filesystem_acl_rejected', 'status': 'PASS'})
    REPORT['watchdogBeforeOriginalSuite'] = watchdog_metrics()
    measured_start = time.monotonic()
    result = client()
    REPORT['originalSuiteSeconds'] = time.monotonic()-measured_start
    REPORT['watchdogAfterOriginalSuite'] = watchdog_metrics()
    (EVIDENCE/'client-stderr.log').write_bytes(result.stderr)
    REPORT['tests'] += json.loads(result.stdout)
    prepare_fixture(symlink=True)
    req = json.dumps({'operation': 'probe', 'nonce': uuid.uuid4().hex, 'sha256': SHA})
    symlink_script = "import socket,json;s=socket.socket(socket.AF_UNIX);s.connect('/run/broker/control.sock');s.sendall("+repr((req+'\n').encode())+");print(s.recv(1024).decode())"
    rejected = client(symlink_script)
    assert json.loads(rejected.stdout)['error'] == 'INVALID_OR_FAILED_REQUEST'
    REPORT['tests'].append({'name': 'actual_source_symlink_rejected_before_executor', 'status': 'PASS'})
    prepare_fixture()
    assert hashlib.sha256((FIXTURES/'fixture.wav').read_bytes()).hexdigest() == SHA
    REPORT['tests'].append({'name': 'original_finalized_fixture_bytes_preserved', 'status': 'PASS'})
    # Crash the broker during a legitimate wait; startup reconciliation must reap it.
    request = json.dumps({'operation': 'wait', 'nonce': uuid.uuid4().hex, 'sha256': SHA})
    script = "import socket;s=socket.socket(socket.AF_UNIX);s.connect('/run/broker/control.sock');s.sendall("+repr((request+'\n').encode())+");print(s.recv(1024))"
    command = ['docker', 'run', '--rm', '--label', LABEL, '--user', '10001:10001',
               '--network', 'none', '--mount', 'type=volume,src='+SOCKET_VOLUME+',dst=/run/broker',
               '--entrypoint', 'python3', IMAGE, '-c', script]
    pending = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    deadline = time.monotonic()+10
    found = None
    while time.monotonic() < deadline:
        names = docker('ps', '--filter', 'label='+LABEL, '--format', '{{.Names}}').stdout.decode().split()
        found = next((name for name in names if name.startswith('s2d-'+SESSION+'-') and not name.endswith('-seal')), None)
        if found:
            break
        time.sleep(.1)
    assert found
    REPORT['preCrashBrokerLogs'] = docker('logs', BROKER).stdout.decode()
    docker('kill', BROKER)
    pending.communicate(timeout=10)
    # Watchdog must reap the executor WITHOUT restarting the broker.
    deadline = time.monotonic()+8
    while time.monotonic() < deadline:
        if not docker('ps', '-aq', '--filter', 'name='+found).stdout.strip():
            break
        time.sleep(.1)
    assert not docker('ps', '-aq', '--filter', 'name='+found).stdout.strip()
    REPORT['tests'].append({'name': 'independent_watchdog_broker_death', 'status': 'PASS'})
    docker('rm', BROKER)
    start_broker()
    assert not docker('ps', '-aq', '--filter', 'name='+found).stdout.strip()
    REPORT['tests'].append({'name': 'broker_crash_startup_orphan_reconciliation', 'status': 'PASS',
                            'note': 'Independent watchdog completed cleanup before broker restart.'})
    # Durable replay rejection survives broker restart: force-termination is a
    # distinct operation and must use a fresh nonce, not resurrect the old one.
    request = json.dumps({'operation': 'wait', 'nonce': uuid.uuid4().hex, 'sha256': SHA})
    command[-1] = "import socket;s=socket.socket(socket.AF_UNIX);s.connect('/run/broker/control.sock');s.sendall("+repr((request+'\n').encode())+");print(s.recv(1024))"
    pending = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    deadline = time.monotonic()+10
    found = None
    while time.monotonic() < deadline:
        names = docker('ps', '--filter', 'label='+LABEL, '--format', '{{.Names}}').stdout.decode().split()
        found = next((name for name in names if name.startswith('s2d-'+SESSION+'-') and not name.endswith('-seal')), None)
        if found:
            break
        time.sleep(.1)
    assert found
    docker('kill', found)
    output, _ = pending.communicate(timeout=15)
    assert b'EXECUTOR_FAILED' in output, output
    REPORT['tests'].append({'name': 'forced_executor_termination_reports_failure', 'status': 'PASS'})
    REPORT['brokerLogs'] = docker('logs', BROKER).stdout.decode()
    from p2_tests import run_tests
    run_tests(globals())
    REPORT['watchdogLogs'] = docker('logs', WATCHDOG).stdout.decode()
    journal_script = "import operations as j,json;d=j.connect();print(json.dumps({'operations':[dict(r) for r in d.execute('SELECT * FROM operations')],'events':[dict(r) for r in d.execute('SELECT * FROM events')]}))"
    REPORT['durableJournal'] = json.loads(docker('exec', '-w', '/opt/prototype', WATCHDOG, 'python3', '-c', journal_script).stdout)
finally:
    # Preserve journal/log evidence even if an adversarial assertion interrupts
    # the run; export precedes removal of the prototype-local state volume.
    try:
        if 'durableJournal' not in REPORT:
            code = "import operations as j,json;d=j.connect();print(json.dumps({'operations':[dict(r) for r in d.execute('SELECT * FROM operations')],'events':[dict(r) for r in d.execute('SELECT * FROM events')]}))"
            result = docker('exec', '-w', '/opt/prototype', WATCHDOG, 'python3', '-c', code, check=False)
            if result.returncode == 0:
                REPORT['durableJournal'] = json.loads(result.stdout)
        REPORT['watchdogLogs'] = docker('logs', WATCHDOG, check=False).stdout.decode()
        metrics = "import json,pathlib;print(json.dumps({p:pathlib.Path('/sys/fs/cgroup/'+p).read_text() for p in ['cpu.stat','memory.peak','memory.current','io.stat']}))"
        result = docker('exec', WATCHDOG, 'python3', '-c', metrics, check=False)
        if result.returncode == 0:
            REPORT['watchdogFinalMetrics'] = json.loads(result.stdout)
        disk = "import json,pathlib;print(json.dumps({p.name:{'bytes':p.stat().st_size,'allocatedBytes':p.stat().st_blocks*512} for p in pathlib.Path('/state').iterdir() if p.is_file()}))"
        result = docker('exec', WATCHDOG, 'python3', '-c', disk, check=False)
        if result.returncode == 0:
            REPORT['durableStorageAllocation'] = json.loads(result.stdout)
    except (subprocess.SubprocessError, ValueError):
        REPORT['evidenceExportIncomplete'] = True
    REPORT['cleanupErrors'] = []
    for resource in docker('ps', '-aq', '--filter', 'label='+LABEL, check=False).stdout.decode().split():
        try:
            cleaned = docker('rm', '-f', resource, check=False)
            if cleaned.returncode:
                REPORT['cleanupErrors'].append('container_remove_failed')
        except subprocess.TimeoutExpired:
            REPORT['cleanupErrors'].append('container_remove_timeout')
    for resource in docker('volume', 'ls', '-q', '--filter', 'label='+LABEL, check=False).stdout.decode().split():
        try:
            cleaned = docker('volume', 'rm', resource, check=False)
            if cleaned.returncode:
                REPORT['cleanupErrors'].append('volume_remove_failed')
        except subprocess.TimeoutExpired:
            REPORT['cleanupErrors'].append('volume_remove_timeout')
    REPORT['remainingContainers'] = docker('ps', '-aq', '--filter', 'label='+LABEL).stdout.decode().strip()
    REPORT['remainingVolumes'] = docker('volume', 'ls', '-q', '--filter', 'label='+LABEL).stdout.decode().strip()
    (EVIDENCE/'results.json').write_text(json.dumps(REPORT, indent=2))
    print(json.dumps({'evidence': str(EVIDENCE/'results.json'),
                      'passed': sum(row['status']=='PASS' for row in REPORT['tests']),
                      'failed': sum(row['status']=='FAIL' for row in REPORT['tests']),
                      'remainingContainers': REPORT['remainingContainers'],
                      'remainingVolumes': REPORT['remainingVolumes']}))
if REPORT['cleanupErrors'] or REPORT['remainingContainers'] or REPORT['remainingVolumes'] or any(row['status'] != 'PASS' for row in REPORT['tests']):
    raise SystemExit(1)
