"""Real offline archive/fixture checks using existing Docker Desktop, no cloud.

Clean nested loading is separately attempted by prove_isolated_daemon.py. This
fallback records its non-clean store explicitly. Own containers have no volumes,
no public listeners, no restart, and no network path to existing app containers.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tarfile
import time
import sys
import tempfile
import datetime

REPO = Path(__file__).resolve().parents[2]


def loopback_port(container, port):
    bindings = container['NetworkSettings']['Ports'].get(str(port)+'/tcp')
    if not bindings or any(b.get('HostIp') != '127.0.0.1' for b in bindings):
        raise RuntimeError('LOCAL_FIXTURE_REQUIRES_LOOPBACK_ONLY_PUBLISH')
    value = bindings[0]['HostPort']
    if not value.isdigit() or not 0 < int(value) < 65536:
        raise RuntimeError('LOCAL_FIXTURE_PORT_INVALID')
    return value


def portable_gate(receipt):
    return all(receipt.get(key) is True for key in ('imageArchiveLoadLookupPassed', 'packagedFixtureClaimPassed', 'targetedIntegrationPassed', 'transportRoundtripPassed', 'localDockerLifecyclePassed', 'localMediaCommandsPassed', 'localThreadCompatibilityPassed', 'applicationSourceFilesVerified', 'controllerLifecycleSimulationsPassed'))


def postgres_ready(docker, container):
    # The image's initialization server accepts Unix sockets but no TCP.
    return docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U',
                  'clip_dev', '-d', 'clip_native_acceptance', check=False).returncode == 0


def container_missing(result, name):
    return result.returncode != 0 and name.encode() in result.stderr and b'No such container:' in result.stderr


def transport_gate(receipt_path):
    """Existing portable gate's real SSH fixture; never contacts cloud services."""
    sources = [
        'prototypes/controlled-startup/adapter.ts', 'prototypes/controlled-startup/controller.ts',
        'prototypes/controlled-startup/stages.ts', 'tests/native/acceptance-controller.cjs',
        'tests/native/acceptance-transport.cjs', 'tests/native/acceptance-transport.roundtrip.cjs',
        'tests/native/acceptance-readiness.cjs',
        'tests/native/acceptance-controller.test.cjs',
        'tests/native/acceptance_storage.py', 'tests/native/test_acceptance_storage.py',
        'tests/native/ssh-proxy-fixture.py', 'tests/native/ssh-roundtrip.Dockerfile',
        'workers/media-isolation/runtime.py', 'workers/media-isolation/isolated_daemon.py',
        'prototypes/media-isolation/operations.py', 'prototypes/native-xfs/verify.py',
        'tests/native/test_media_runtime.py',
        'workers/media-isolation/media_operations.py', 'workers/media-isolation/executor.py',
        'tests/native/media_operation_gate.py', 'tests/native/docker_lifecycle.py',
        'tests/native/acceptance_guest.py', 'tests/native/test_acceptance_artifact.py',
        'tests/native/acceptance-client.mjs', 'tests/native/acceptance-media.mjs',
        'workers/media-isolation/fonts.conf',
        'tests/native/acceptance_residue.py', 'tests/native/test_acceptance_residue.py',
    ]
    digest = lambda file: hashlib.sha256(file.read_bytes()).hexdigest()
    hashes = {file: digest(REPO / file) for file in sources}
    name = 'cf-ssh-preflight-'+secrets.token_hex(8)
    proof = {'passed': False, 'cleanupPassed': False, 'cloudOperations': 0, 'sourceFiles': hashes}
    log = receipt_path.with_suffix('.log')
    def command(argv, timeout=30, env=None):
        result = subprocess.run(argv, cwd=REPO, capture_output=True, timeout=timeout, env=env)
        if result.returncode:
            log.write_bytes(result.stdout+result.stderr)
            raise RuntimeError('LOCAL_SSH_COMMAND_FAILED_'+Path(argv[0]).stem)
        return result.stdout
    image = json.loads(command(['docker', 'image', 'inspect', 'clipforge-ssh-roundtrip:local']))[0]
    labels = image['Config'].get('Labels', {})
    if (labels.get('clipforge.s2d.ssh-fixture') != '1' or image['Os']+'/'+image['Architecture'] != 'linux/amd64' or
            labels.get('clipforge.s2d.ssh-fixture-revision') != hashes['tests/native/ssh-roundtrip.Dockerfile']):
        raise RuntimeError('LOCAL_CAPABILITY_UNAVAILABLE: SSH_FIXTURE_IMAGE_REQUIRED')
    proof['fixtureImageId'] = image['Id']
    try:
        with tempfile.TemporaryDirectory(prefix='cf-ssh-build-') as temporary:
            build = Path(temporary)
            # Reuse the existing pinned esbuild dependency through tsx. No install.
            script = "require(require.resolve('esbuild',{paths:[require.resolve('tsx')]})).buildSync("+json.dumps({
                'entryPoints': [str(REPO / 'prototypes/controlled-startup/adapter.ts')], 'bundle': True,
                'platform': 'node', 'format': 'cjs', 'outfile': str(build / 'adapter.cjs')})+")"
            command(['node', '-e', script])
            core_script = "require(require.resolve('esbuild',{paths:[require.resolve('tsx')]})).buildSync("+json.dumps({
                'entryPoints': [str(REPO / 'prototypes/controlled-startup/controller.ts')], 'bundle': True,
                'platform': 'node', 'format': 'cjs', 'outfile': str(build / 'controller-core.cjs')})+")"
            command(['node', '-e', core_script])
            shutil.copyfile(REPO / 'tests/native/acceptance-controller.cjs', build / 'native-controller.cjs')
            shutil.copyfile(REPO / 'tests/native/acceptance-transport.cjs', build / 'acceptance-transport.cjs')
            shutil.copyfile(REPO / 'tests/native/acceptance-readiness.cjs', build / 'acceptance-readiness.cjs')
            simulation_output = command(['node', '--test', 'tests/native/acceptance-controller.test.cjs',
                'tests/native/acceptance-transport.test.cjs', 'tests/native/acceptance-readiness.test.cjs'], timeout=90,
                env={**os.environ, 'NATIVE_CONTROLLER_PATH': str(build / 'native-controller.cjs'),
                     'NATIVE_CORE_PATH': str(build / 'controller-core.cjs')})
            receipt_path.with_suffix('.controller.log').write_bytes(simulation_output)
            proof['controllerLifecycleSimulationsPassed'] = True
            proof['controllerTestOutputSha256'] = hashlib.sha256(simulation_output).hexdigest()
            proof['compiledAdapterSha256'] = digest(build / 'adapter.cjs')
            output = command(['docker', 'run', '--rm', '--pull', 'never', '--name', name, '--network', 'none', '--read-only',
                '--memory', '512m', '--pids-limit', '128', '--cpus', '2',
                '--tmpfs', '/tmp:rw,exec,nosuid,size=67108864', '--tmpfs', '/run:rw,nosuid,noexec,size=16777216',
                '--tmpfs', '/home/fixture:rw,nosuid,noexec,size=1048576,mode=0755',
                '--env', 'CF_DISPOSABLE_SSH_FIXTURE=1',
                '--mount', 'type=bind,src='+str(REPO / 'tests/native')+',dst=/tests,readonly',
                '--mount', 'type=bind,src='+str(REPO / 'tests/native')+',dst=/repo/tests/native,readonly',
                '--mount', 'type=bind,src='+str(REPO / 'workers/media-isolation')+',dst=/repo/workers/media-isolation,readonly',
                '--mount', 'type=bind,src='+str(REPO / 'prototypes/media-isolation')+',dst=/repo/prototypes/media-isolation,readonly',
                '--mount', 'type=bind,src='+str(REPO / 'prototypes/native-xfs')+',dst=/repo/prototypes/native-xfs,readonly',
                '--mount', 'type=bind,src='+str(build)+',dst=/build,readonly',
                image['Id'], '/tests/acceptance-transport.roundtrip.cjs', '/build'], timeout=150)
            result = json.loads(output)
            if not result.get('passed') or result.get('cloudOperations') != 0:
                raise RuntimeError('LOCAL_SSH_ROUNDTRIP_INCOMPLETE')
            for file, expected in hashes.items():
                if digest(REPO / file) != expected: raise RuntimeError('LOCAL_SSH_SOURCE_CHANGED')
            proof.update(result)
    finally:
        # Exact randomly named test container only, including timeout/failure.
        found = subprocess.run(['docker', 'container', 'inspect', name], capture_output=True, timeout=10)
        if found.returncode == 0:
            subprocess.run(['docker', 'rm', '-f', name], capture_output=True, timeout=15, check=True)
        after = subprocess.run(['docker', 'container', 'inspect', name], capture_output=True, timeout=10)
        proof['cleanupPassed'] = container_missing(after, name)
        proof['checkedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        receipt_path.write_text(json.dumps(proof, indent=2))
        if not proof['cleanupPassed']: raise RuntimeError('LOCAL_SSH_CLEANUP_FAILED')
    return proof


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='backslashreplace')
    parser = argparse.ArgumentParser()
    parser.add_argument('--artifact')
    parser.add_argument('--receipt', required=True)
    parser.add_argument('--transport-only', action='store_true')
    parser.add_argument('--lifecycle-only', action='store_true')
    parser.add_argument('--media-operations-only', action='store_true')
    parser.add_argument('--thread-compatibility-only', action='store_true')
    parser.add_argument('--executor-image', default='clipforge-s2d-executor:sprint-20261109')
    parser.add_argument('--lifecycle-cycles', type=int, default=2)
    args = parser.parse_args()
    receipt_path = Path(args.receipt).resolve()
    from docker_lifecycle import run_lifecycle
    from media_operation_gate import run_media_operations
    from media_operation_gate import run_thread_compatibility
    if args.thread_compatibility_only:
        if not args.artifact: parser.error('--artifact is required for thread compatibility')
        proof = run_thread_compatibility(receipt_path, args.artifact, args.executor_image)
        print(json.dumps({'passed': proof['passed'], 'cleanupPassed': proof['cleanupPassed'], 'executorImage': proof['executorImage']})); return
    if args.media_operations_only:
        print(json.dumps(run_media_operations(receipt_path, args.executor_image))); return
    if args.lifecycle_only:
        print(json.dumps(run_lifecycle(receipt_path, args.lifecycle_cycles))); return
    transport = transport_gate(receipt_path.with_suffix('.transport.json'))
    if args.transport_only:
        receipt_path.write_text(json.dumps(transport, indent=2))
        print(json.dumps(transport)); return
    if not args.artifact: parser.error('--artifact is required unless --transport-only')
    artifact = Path(args.artifact).resolve()
    manifest = json.loads((artifact / 'manifest.json').read_text())
    session = secrets.token_hex(8)
    network = 'cf-offline-'+session
    names = []
    network_created = False
    lifecycle = run_lifecycle(receipt_path.with_suffix('.lifecycle.json'), args.lifecycle_cycles)
    receipt = {'session': session, 'bundleSha256': manifest['bundleSha256'], 'cleanStoreSupported': False, 'cloudOperations': 0,
               'localDockerLifecyclePassed': lifecycle['passed'] and lifecycle['cleanupPassed'],
               'passed': False, 'transportRoundtripPassed': transport['passed'] and transport['cleanupPassed'], 'transportRoundtrip': transport,
               'controllerLifecycleSimulationsPassed': transport['controllerLifecycleSimulationsPassed']}
    # These published development-only values are the existing integration test
    # contract. Only a new local cluster and empty tmpfs object store receive them.
    env_path = receipt_path.with_suffix('.fixture.env')
    env_path.write_text('POSTGRES_USER=clip_dev\nPOSTGRES_PASSWORD=clip_dev_password\nPOSTGRES_DB=clip_native_acceptance\nMINIO_ROOT_USER=clip_dev_access\nMINIO_ROOT_PASSWORD=clip_dev_secret_key\n')
    env_path.chmod(0o600)
    log_path = receipt_path.with_suffix('.log')
    def run(argv, data=None, timeout=90, env=None, check=True):
        result = subprocess.run(argv, input=data, capture_output=True, timeout=timeout, env=env)
        output = (result.stdout+result.stderr).decode(errors='replace')
        for secret in ('clip_dev_password', 'clip_dev_secret_key'):
            output = output.replace(secret, '[REDACTED]')
        with log_path.open('a', encoding='utf-8') as log:
            log.write(output+'\n')
        if check and result.returncode:
            print(output[-3000:], flush=True)
            raise RuntimeError('LOCAL_COMMAND_FAILED_'+Path(argv[0]).stem)
        return result
    def docker(*values, **options):
        return run(['docker', *values], **options)
    def wait_for(action):
        until = time.monotonic()+30
        while time.monotonic() < until:
            if action(): return
            time.sleep(.2)
        raise RuntimeError('LOCAL_FIXTURE_READINESS_TIMEOUT')
    try:
        for relative, expected in manifest['sourceFiles'].items():
            assert hashlib.sha256((REPO / relative).read_bytes()).hexdigest() == expected, 'LOCAL_SOURCE_HASH_MISMATCH'
        receipt['localSourceFilesVerified'] = True
        if not manifest.get('applicationSourceFiles') or not manifest.get('executorSourceFiles'):
            raise RuntimeError('CURRENT_SOURCE_BOUND_ARTIFACT_REQUIRED')
        for group in ('applicationSourceFiles','executorSourceFiles'):
            for relative, expected in manifest[group].items():
                path=Path(relative)
                assert not path.is_absolute() and '..' not in path.parts, 'UNSAFE_SOURCE_PATH'
                assert hashlib.sha256((REPO/path).read_bytes()).hexdigest()==expected, 'LOCAL_APPLICATION_SOURCE_HASH_MISMATCH'
        receipt['applicationSourceFilesVerified'] = True
        assert hashlib.sha256((artifact / 'acceptance.tar.gz').read_bytes()).hexdigest() == manifest['bundleSha256']
        assert hashlib.sha256((artifact / 'images.tar').read_bytes()).hexdigest() == manifest['imageArchive']['sha256']
        with tarfile.open(artifact / 'images.tar') as images:
            for member in images:
                if member.isfile() and member.name.startswith('blobs/sha256/'):
                    digest = hashlib.sha256()
                    with images.extractfile(member) as content:
                        while chunk := content.read(1024*1024): digest.update(chunk)
                    assert digest.hexdigest() == member.name.rsplit('/', 1)[1], 'IMAGE_BLOB_HASH_MISMATCH'
        receipt['allImageBlobsVerified'] = True
        with tarfile.open(artifact / 'acceptance.tar.gz') as archive:
            embedded = json.load(archive.extractfile('manifest.json'))
            assert embedded['imageArchive'] == manifest['imageArchive']
            assert archive.getmember('media').size > 0
            for file in ('node', 'app/acceptance-client.mjs', 'app/dist/media-broker-main.js', 'app/dist/media-services.js'):
                assert archive.getmember(file).isfile()
            assert hashlib.sha256(archive.extractfile('media-derived').read()).hexdigest() == manifest['derivedFixtureSha256']
            assert archive.getmember('app/acceptance-media.mjs').isfile()
        docker('load', '-i', str(artifact / 'images.tar'), timeout=180)
        local_images = {image['role']: image.get('sourceStoreId', image['id']) for image in manifest['images']}
        media = run_media_operations(receipt_path.with_suffix('.media.json'), local_images['executor'])
        receipt['localMediaCommandsPassed'] = media['passed'] and media['cleanupPassed']
        threads = run_thread_compatibility(receipt_path.with_suffix('.threads.json'), artifact, local_images['executor'])
        receipt['threadCompatibility'] = threads
        receipt['localThreadCompatibilityPassed'] = threads['passed'] and threads['cleanupPassed']
        target_lookup = True
        for image in manifest['images']:
            local_id = local_images[image['role']]
            actual = json.loads(docker('image', 'inspect', local_id).stdout)[0]
            assert actual['Id'] == local_id and actual['Os']+'/'+actual['Architecture'] == image['platform'] == 'linux/amd64'
            assert actual['Config'].get('Entrypoint') == image['entrypoint']
            target_lookup = target_lookup and docker('image', 'inspect', image['id'], check=False).returncode == 0
        receipt['targetStoreLookupPassed'] = target_lookup
        for tag, identity in manifest['fixtureImages'].items():
            assert json.loads(docker('image', 'inspect', tag).stdout)[0]['Id'] == local_images[tag]
            docker('run', '--rm', '--pull', 'never', '--network', 'none', '--memory', '384m', '--pids-limit', '32', local_images[tag], '--version')
        receipt['imageArchiveLoadLookupPassed'] = True
        for port in (9000, 6379):
            with socket.socket() as probe: probe.bind(('127.0.0.1', port))
        # Docker Desktop suppresses host publication for internal-only bridges.
        # This dedicated bridge uses explicit loopback binds only; image loads
        # are already verified and every container has --pull never.
        docker('network', 'create', network); network_created = True
        pg, minio = network+'-pg', network+'-minio'
        names.append(pg)
        docker('run', '--pull', 'never', '-d', '--name', pg, '--restart', 'no', '--network', network,
               '--memory', '256m', '--env-file', str(env_path), '--publish', '127.0.0.1::5432',
               '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=134217728', local_images['postgres:17-alpine'])
        names.append(minio)
        docker('run', '--pull', 'never', '-d', '--name', minio, '--restart', 'no', '--network', network,
               '--memory', '384m', '--env-file', str(env_path), '--publish', '127.0.0.1:9000:9000',
               '--tmpfs', '/data:rw,noexec,nosuid,size=67108864', local_images['quay.io/minio/minio:latest'], 'server', '/data')
        redis = network+'-redis'; names.append(redis)
        redis_id = json.loads(docker('image', 'inspect', 'redis:7-alpine').stdout)[0]['Id']
        receipt['localIntegrationOnlyRedisImage'] = redis_id
        docker('run', '--pull', 'never', '-d', '--name', redis, '--restart', 'no', '--network', network,
               '--memory', '128m', '--publish', '127.0.0.1:6379:6379', '--tmpfs', '/data:rw,noexec,nosuid,size=16777216', redis_id,
               'redis-server', '--save', '', '--appendonly', 'no')
        wait_for(lambda: postgres_ready(docker, pg))
        for migration in sorted((REPO / 'packages/database/prisma/migrations').glob('*/migration.sql')):
            docker('exec', '-i', pg, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'clip_dev', '-d', 'clip_native_acceptance', data=migration.read_bytes())
        client_env = receipt_path.with_suffix('.client.env')
        client_env.write_text('NODE_ENV=production\nNATIVE_ACCEPTANCE_ROOT=/var/lib/clipforge-native-'+session+
            '\nDATABASE_URL=postgresql://clip_dev:clip_dev_password@'+pg+':5432/clip_native_acceptance\nS3_ENDPOINT=http://'+minio+
            ':9000\nS3_REGION=us-east-1\nS3_ACCESS_KEY_ID=clip_dev_access\nS3_SECRET_ACCESS_KEY=clip_dev_secret_key\nWORKER_ID=native-preflight\n')
        client_env.chmod(0o600)
        try:
            command = 'mkdir -m 700 /var/lib/clipforge-native-'+session+'; tar -xzf /bundle.tgz -C /var/lib/clipforge-native-'+session+'; cd /var/lib/clipforge-native-'+session+'; ./node app/acceptance-client.mjs --provision --fixture-smoke'
            docker('run', '--rm', '--pull', 'never', '--user', '0:0', '--network', network,
                   '--memory', '768m', '--pids-limit', '128', '--env-file', str(client_env),
                   '--mount', 'type=bind,src='+str(artifact / 'acceptance.tar.gz')+',dst=/bundle.tgz,readonly',
                   '--entrypoint', '/bin/sh', manifest['workerDependencyImage'], '-c', command, timeout=90)
        finally: client_env.unlink(missing_ok=True)
        receipt['packagedFixtureClaimPassed'] = True
        pg_port = loopback_port(json.loads(docker('inspect', pg).stdout)[0], 5432)
        loopback_port(json.loads(docker('inspect', minio).stdout)[0], 9000)
        environment = {**os.environ, 'INTEGRATION_DATABASE_URL': 'postgresql://clip_dev:clip_dev_password@127.0.0.1:'+pg_port+'/clip_integration_'+session}
        run(['pnpm.cmd' if os.name == 'nt' else 'pnpm', 'test:integration',
             'tests/integration/isolated-probe-authorization.test.ts', 'tests/integration/media-ingestion.test.ts',
             'tests/integration/media-process-security.test.ts'], env=environment, timeout=240)
        receipt['targetedIntegrationPassed'] = True
        receipt['targetNativeGate'] = 'PENDING_NATIVE_VALIDATION'
        receipt['localClassicStoreCapability'] = 'LOCAL_CAPABILITY_UNAVAILABLE'
        receipt['portablePassed'] = portable_gate(receipt)
        receipt['passed'] = receipt['portablePassed']
    finally:
        cleaned = True
        for name in reversed(names):
            if docker('rm', '-f', '-v', name, check=False).returncode: cleaned = False
        if network_created and docker('network', 'rm', network, check=False).returncode: cleaned = False
        env_path.unlink(missing_ok=True)
        receipt['cleanupPassed'] = cleaned
        receipt_path.write_text(json.dumps(receipt, indent=2))
        print(json.dumps(receipt), flush=True)
        if not cleaned: raise RuntimeError('LOCAL_FIXTURE_CLEANUP_FAILED')


if __name__ == '__main__':
    main()
