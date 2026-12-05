import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('isolated_daemon', ROOT / 'workers/media-isolation/isolated_daemon.py')
daemon = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daemon)


class IsolatedDaemonConfigurationTests(unittest.TestCase):
    def test_separate_all_metadata_and_execution_state(self):
        paths, containerd, config = daemon.configurations('a'*16)
        self.assertEqual(config['data-root'], paths['data']+'/docker-data')
        self.assertEqual(config['containerd'], paths['containerdSocket'])
        self.assertIn(paths['data']+'/containerd-data', containerd)
        self.assertIn(paths['run']+'/containerd-state', containerd)
        self.assertEqual(config['hosts'], ['unix://'+paths['socket']])
        self.assertFalse(config['live-restore'])
        self.assertFalse(config['iptables'])
        self.assertEqual(config['bridge'], 'none')

    def test_no_original_daemon_or_tcp_paths(self):
        paths, containerd, config = daemon.configurations('b'*16)
        serialized = json.dumps(config)+containerd+json.dumps(daemon.client_argv('b'*16, 'info'))
        for forbidden in ('/var/lib/docker', '/var/lib/containerd', '/run/docker.sock', '/var/run/docker.sock', '/run/containerd/', 'tcp://'):
            self.assertNotIn(forbidden, serialized)
        self.assertEqual(paths['client'], paths['run']+'/client')

    def test_distinct_sessions_cannot_share_storage_or_socket(self):
        first = daemon.layout('a'*16)
        second = daemon.layout('b'*16)
        self.assertFalse(set(first.values()) & set(second.values()))

    def test_rejects_arbitrary_session_paths(self):
        for value in ('../docker', '/run/docker.sock', 'x'*16, 'a'*15, ''):
            with self.assertRaises(RuntimeError):
                daemon.configurations(value)


if __name__ == '__main__':
    unittest.main()
