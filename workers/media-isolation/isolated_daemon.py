"""Disposable native-acceptance daemon configuration, never the system daemon.

No import side effects. Every state/socket/config path is inside two private,
session-specific trees. No systemd edit, registry credential or TCP Docker API.
"""
import json
from pathlib import PurePosixPath as Path
import re


def layout(session):
    if not isinstance(session, str) or not re.fullmatch(r'[a-f0-9]{16}', session):
        raise RuntimeError('INVALID_DAEMON_SESSION')
    run = Path('/run') / ('clipforge-media-isolated-'+session)
    data = Path('/var/tmp') / ('clipforge-media-isolated-'+session)
    return {'run': str(run), 'data': str(data), 'socket': str(run / 'docker.sock'),
            'client': str(run / 'client'), 'containerdSocket': str(run / 'containerd.sock'),
            'containerdConfig': str(run / 'containerd.toml'), 'dockerConfig': str(run / 'docker.json')}


def configurations(session):
    paths = layout(session)
    run, data = Path(paths['run']), Path(paths['data'])
    containerd = '\n'.join([
        'version = 2', 'root = '+json.dumps(str(data / 'containerd-data')),
        'state = '+json.dumps(str(run / 'containerd-state')),
        'disabled_plugins = ["io.containerd.grpc.v1.cri"]', '[grpc]',
        '  address = '+json.dumps(paths['containerdSocket']), '  uid = 0', '  gid = 0', '',
    ])
    daemon = {'data-root': str(data / 'docker-data'), 'exec-root': str(run / 'docker-exec'),
              'pidfile': str(run / 'docker.pid'), 'hosts': ['unix://'+paths['socket']],
              'containerd': paths['containerdSocket'], 'containerd-namespace': 'cf-native-'+session,
              'containerd-plugins-namespace': 'cf-native-plugins-'+session,
              'group': 'root', 'storage-driver': 'vfs', 'features': {'containerd-snapshotter': False},
              'bridge': 'none', 'iptables': False, 'ip6tables': False, 'ip-forward': False,
              'ip-masq': False, 'userland-proxy': False, 'live-restore': False,
              'shutdown-timeout': 3}
    return paths, containerd, daemon


def client_argv(session, *args):
    paths = layout(session)
    return ['/usr/bin/docker', '--config', paths['client'], '--host', 'unix://'+paths['socket'], *args]
