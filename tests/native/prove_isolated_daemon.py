"""Real unprivileged-container daemon startup proof. No host/socket mounts.

If nested daemon startup requires greater privilege, this test fails closed.
It never retries with --privileged or changes the parent Docker configuration.
"""
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import isolated_daemon


def main():
    session = 'd0cce00000000001'
    paths, containerd, config = isolated_daemon.configurations(session)
    for name in ('run', 'data', 'client'):
        Path(paths[name]).mkdir(mode=0o700)
    # A local fixture sentinel only, not the Windows host or staging metadata.
    legacy = Path('/var/lib/docker')
    legacy.mkdir()
    sentinel = legacy / 'legacy-do-not-resume'
    sentinel.write_bytes(b'isolated-test-sentinel')
    original_hash = hashlib.sha256(sentinel.read_bytes()).hexdigest()
    Path(paths['containerdConfig']).write_text(containerd)
    Path(paths['dockerConfig']).write_text(json.dumps(config))
    processes = []
    clean = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'}
    try:
        for binary, option in (('/usr/bin/containerd', 'containerdConfig'), ('/usr/bin/dockerd', 'dockerConfig')):
            log = open(Path(paths['run']) / (Path(binary).name+'.log'), 'wb')
            process = subprocess.Popen([binary, '--config' if option == 'containerdConfig' else '--config-file', paths[option]],
                                       env=clean, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            processes.append((process, log))
            if option == 'containerdConfig':
                until = time.monotonic()+10
                while not Path(paths['containerdSocket']).exists() and process.poll() is None and time.monotonic() < until:
                    time.sleep(.1)
                if not Path(paths['containerdSocket']).exists():
                    raise RuntimeError('PRIVATE_CONTAINERD_NOT_READY')
        until = time.monotonic()+20
        result = None
        while time.monotonic() < until and processes[-1][0].poll() is None:
            result = subprocess.run(isolated_daemon.client_argv(session, 'info', '--format', '{{json .}}'),
                                    capture_output=True, env=clean, timeout=3)
            if result.returncode == 0:
                break
            time.sleep(.1)
        if not result or result.returncode:
            # Only known test-only daemon logs; no external metadata/credentials.
            text = (Path(paths['run']) / 'dockerd.log').read_text()
            print(json.dumps({'daemonStarted': False, 'diagnostic': text[-3000:]}), flush=True)
            raise RuntimeError('PRIVATE_DOCKER_NOT_READY')
        info = json.loads(result.stdout)
        assert info['DockerRootDir'] == config['data-root'] and info['Containers'] == 0
        result = subprocess.run(isolated_daemon.client_argv(session, 'ps', '-aq'), capture_output=True, env=clean, check=True)
        assert not result.stdout.strip()
        assert hashlib.sha256(sentinel.read_bytes()).hexdigest() == original_hash
        archive = os.environ.get('OFFLINE_IMAGE_ARCHIVE')
        if archive:
            result = subprocess.run(isolated_daemon.client_argv(session, 'load', '-i', archive),
                                    capture_output=True, env=clean, timeout=90)
            print(json.dumps({'cleanStoreLoadExit': result.returncode,
                              'cleanStoreLoadDiagnostic': result.stderr.decode(errors='replace')[-4000:]}), flush=True)
            if result.returncode:
                raise RuntimeError('CLEAN_STORE_IMAGE_LOAD_FAILED')
            print(subprocess.check_output(isolated_daemon.client_argv(session, 'image', 'ls', '--no-trunc'), env=clean).decode(), flush=True)
        print(json.dumps({'daemonStarted': True, 'emptyInventory': True, 'legacySentinelUnchanged': True,
                          'privateSocket': True, 'separateContainerd': True, 'privilegedContainer': False}), flush=True)
    finally:
        for process, log in reversed(processes):
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=3)
            log.close()


if __name__ == '__main__':
    main()
