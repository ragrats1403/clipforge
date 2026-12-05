"""Real local Docker lifecycle gate; no XFS/cgroup/host-FD acceptance claim.

The adapter selects the existing engine instead of the production private Unix
socket. Ownership, typed name/ID inspection and bounded convergence are the same
runtime functions. All containers are pull-never, isolated and task labelled.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]


def run_lifecycle(receipt_path, cycles=12):
    if type(cycles) is not int or not 2 <= cycles <= 100:
        raise RuntimeError('LIFECYCLE_CYCLES_INVALID')
    spec = importlib.util.spec_from_file_location('lifecycle_runtime', REPO/'workers/media-isolation/runtime.py')
    runtime = importlib.util.module_from_spec(spec); spec.loader.exec_module(runtime)
    session = secrets.token_hex(8); label = 'clipforge.test.lifecycle='+session
    owned_ids, tags = [], []
    receipt = {'session': session, 'passed': False, 'cleanupPassed': False,
               'proofScope': 'REAL_LOCAL_DOCKER_LIFECYCLE_ONLY', 'cycles': [], 'commands': [],
               'nativeQuotaReclamation': 'PENDING_NATIVE_VALIDATION',
               'hostProcessAndFdReaping': 'PENDING_NATIVE_VALIDATION',
               'mountAndLoopRelease': 'PENDING_NATIVE_VALIDATION', 'cloudOperations': 0,
               'sourceFiles': {f: hashlib.sha256((REPO/f).read_bytes()).hexdigest() for f in (
                   'workers/media-isolation/runtime.py', 'prototypes/media-isolation/operations.py',
                   'tests/native/docker_lifecycle.py')}}
    until = time.monotonic()+240

    def cli(*args, check=True):
        remaining = until-time.monotonic()
        if remaining <= 0: raise RuntimeError('LIFECYCLE_DEADLINE')
        began = time.monotonic()
        result = subprocess.run(['docker', *args], capture_output=True, timeout=min(15, remaining))
        detail = {'operation': list(args[:3]), 'returnCode': result.returncode,
                  'elapsedSeconds': time.monotonic()-began,
                  'stderr': runtime.diagnostic_stderr(result.stderr), 'stderrBytes': len(result.stderr),
                  'stderrSha256': hashlib.sha256(result.stderr).hexdigest()}
        result.control_detail = detail; receipt['commands'].append(detail)
        if check and result.returncode: raise runtime.HostControlError('LOCAL_DOCKER_COMMAND_FAILED', detail)
        return result

    def inspect(identity):
        return json.loads(cli('container', 'inspect', identity).stdout)[0]

    def create(record, config, *, name=None, policy=None, held=False):
        operation = runtime.operation_name(record['id'])
        script = ("import os,subprocess,time; f=open('/scratch/held','wb'); f.write(b'held'); f.flush(); "
                  "subprocess.Popen(['/usr/bin/python3','-B','-c','import time;time.sleep(120)']); time.sleep(120)"
                  if held else "print('completed')")
        result = cli('create', '--pull', 'never', '--name', name or operation, '--network', 'none',
                     '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
                     '--user', '65534:65534', '--memory', '67108864', '--memory-swap', '67108864',
                     '--pids-limit', '32', '--cpus', '.25', '--restart', 'no',
                     '--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=1048576,mode=1777',
                     '--label', label, '--label', 'clipforge.s2d.runtime='+runtime.VERSION,
                     '--label', 'clipforge.s2d.operation='+operation,
                     '--label', 'clipforge.s2d.policy='+(policy or runtime.policy_hash(config)),
                     '--entrypoint', '/usr/bin/python3', config['image'], '-B', '-c', script)
        identity = result.stdout.decode().strip()
        if not __import__('re').fullmatch('[a-f0-9]{64}', identity): raise RuntimeError('INVALID_CREATED_ID')
        owned_ids.append(identity)
        return identity

    try:
        image = json.loads(cli('image', 'inspect', 'clipforge-s2d-executor:local').stdout)[0]
        if image['Os']+'/'+image['Architecture'] != 'linux/amd64': raise RuntimeError('LOCAL_CAPABILITY_UNAVAILABLE')
        receipt['imageId'] = image['Id']
        receipt['engineVersion'] = cli('version', '--format', '{{.Server.Version}}').stdout.decode().strip()
        with tempfile.TemporaryDirectory(prefix='cf-docker-lifecycle-') as root:
            config = {'root': root, 'image': image['Id'], 'daemonSession': session}
            with patch.object(runtime, 'docker', side_effect=lambda _config, *args, **kwargs: cli(*args, **kwargs)):
                for number in range(cycles):
                    began = time.monotonic(); record = {'id': str(uuid.uuid4())}
                    identity = create(record, config, held=number % 2 == 1)
                    runtime.journal(config).container(record['id'], identity)
                    cli('start', identity)
                    state = inspect(identity)
                    if number % 2 == 0: cli('wait', identity)
                    with ThreadPoolExecutor(max_workers=1) as pool:
                        other = pool.submit(cli, 'rm', '-f', identity, check=False) if number % 2 else None
                        runtime.remove_owned_container(config, record, identity, min(until, time.monotonic()+8))
                        concurrent_result = other.result(timeout=15).returncode if other else None
                    # Separate actual ID and name checks are required, never a
                    # successful rm exit alone or an image/object lookup.
                    assert runtime.container_absent(cli('container', 'inspect', identity, check=False))
                    assert runtime.container_absent(cli('container', 'inspect', runtime.operation_name(record['id']), check=False))
                    receipt['cycles'].append({'number': number+1, 'containerId': identity,
                        'concurrentRemovalExitCode': concurrent_result,
                        'case': 'held-fd-and-child-forced-removal' if number % 2 else 'normal-exit',
                        'observedPid': state['State']['Pid'], 'nameAndIdAbsent': True,
                        'elapsedSeconds': time.monotonic()-began})
                # Real name reuse cannot turn an absent old ID into success.
                record = {'id': str(uuid.uuid4())}; identity = create(record, config)
                cli('rm', '-f', identity); replacement = create(record, config, policy='b'*64)
                try:
                    runtime.wait_container_absent(config, record, identity, time.monotonic()+3)
                    raise RuntimeError('NAME_REUSE_ACCEPTED')
                except runtime.HostControlError as error:
                    assert str(error) == 'EXECUTOR_OWNERSHIP_MISMATCH'
                cli('rm', '-f', replacement); receipt['realNameReuseDenied'] = True
                # A rename must not conceal the still-existing pinned full ID.
                record = {'id': str(uuid.uuid4())}; identity = create(record, config)
                cli('rename', identity, runtime.operation_name(record['id'])+'-renamed')
                try:
                    runtime.wait_container_absent(config, record, identity, time.monotonic()+3)
                    raise RuntimeError('RENAMED_CONTAINER_ACCEPTED')
                except runtime.HostControlError as error:
                    assert str(error) == 'EXECUTOR_OWNERSHIP_MISMATCH'
                cli('rm', '-f', identity); receipt['realRenameDenied'] = True
                # Demonstrate generic inspect's image fallback with a task-owned
                # temporary tag. Typed container inspection must ignore it.
                record = {'id': str(uuid.uuid4())}; name = runtime.operation_name(record['id'])
                cli('tag', image['Id'], name); tags.append(name)
                assert cli('inspect', name).returncode == 0
                runtime.wait_container_absent(config, record, 'f'*64, time.monotonic()+3)
                receipt['realImageShadowHandled'] = True
                cli('image', 'rm', name); tags.remove(name)
        receipt['passed'] = True
    except Exception as error:
        receipt['failure'] = {'type': type(error).__name__, 'code': str(error)[:160],
                              'control': getattr(error, 'detail', {})}
        raise
    finally:
        cleanup = []
        # Cleanup has its own short reserve even if the stress deadline expired.
        until = time.monotonic()+45
        for identity in owned_ids:
            result = cli('container', 'inspect', identity, check=False)
            if runtime.container_absent(result): continue
            try:
                item = json.loads(result.stdout)[0]
                if item['Config']['Labels'].get('clipforge.test.lifecycle') != session:
                    raise RuntimeError('CLEANUP_OWNERSHIP_MISMATCH')
                cli('rm', '-f', identity)
            except Exception as error: cleanup.append(type(error).__name__)
        for tag in tags:
            try: cli('image', 'rm', tag)
            except Exception as error: cleanup.append(type(error).__name__)
        remaining = cli('ps', '-aq', '--filter', 'label='+label).stdout.strip()
        receipt['cleanupPassed'] = not cleanup and not remaining
        receipt['cleanupErrors'] = cleanup
        Path(receipt_path).write_text(json.dumps(receipt, indent=2))
        if not receipt['cleanupPassed']: raise RuntimeError('LOCAL_LIFECYCLE_CLEANUP_FAILED')
    return receipt


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(); parser.add_argument('--receipt', required=True); parser.add_argument('--cycles', type=int, default=12)
    args = parser.parse_args(); result = run_lifecycle(args.receipt, args.cycles)
    print(json.dumps({'passed': result['passed'], 'cleanupPassed': result['cleanupPassed'], 'cycles': len(result['cycles'])}))
