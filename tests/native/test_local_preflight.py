import importlib.util
from pathlib import Path
import unittest
import subprocess

spec = importlib.util.spec_from_file_location('local_preflight', Path(__file__).with_name('local_preflight.py'))
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)


class LoopbackFixtureTests(unittest.TestCase):
    def test_cleanup_requires_actual_container_absence_not_a_daemon_error(self):
        self.assertTrue(local.container_missing(subprocess.CompletedProcess([], 1, b'', b'Error: No such container: cf-owned'), 'cf-owned'))
        for code, error in [(0, b''), (1, b'Cannot connect to the Docker daemon'), (1, b'Error: No such container: other')]:
            self.assertFalse(local.container_missing(subprocess.CompletedProcess([], code, b'', error), 'cf-owned'))

    def test_portable_gate_does_not_require_unavailable_native_store(self):
        value = {'imageArchiveLoadLookupPassed': True, 'packagedFixtureClaimPassed': True,
                 'targetedIntegrationPassed': True, 'transportRoundtripPassed': True, 'targetStoreLookupPassed': False,
                 'localDockerLifecyclePassed': True, 'localMediaCommandsPassed': True,'applicationSourceFilesVerified':True,'controllerLifecycleSimulationsPassed':True}
        self.assertTrue(local.portable_gate(value))
        for key in ('imageArchiveLoadLookupPassed', 'packagedFixtureClaimPassed', 'targetedIntegrationPassed', 'transportRoundtripPassed',
                    'localDockerLifecyclePassed', 'localMediaCommandsPassed','applicationSourceFilesVerified','controllerLifecycleSimulationsPassed'):
            self.assertFalse(local.portable_gate({**value, key: False}))
        self.assertFalse(local.portable_gate({k: v for k, v in value.items() if k != 'transportRoundtripPassed'}))

    def value(self, bindings):
        return {'NetworkSettings': {'Ports': {'5432/tcp': bindings}}}

    def test_accepts_actual_loopback_port(self):
        self.assertEqual(local.loopback_port(self.value([{'HostIp': '127.0.0.1', 'HostPort': '25432'}]), 5432), '25432')

    def test_rejects_public_bind(self):
        with self.assertRaisesRegex(RuntimeError, 'LOOPBACK_ONLY'):
            local.loopback_port(self.value([{'HostIp': '0.0.0.0', 'HostPort': '25432'}]), 5432)

    def test_rejects_internal_network_without_host_publication(self):
        with self.assertRaisesRegex(RuntimeError, 'LOOPBACK_ONLY'):
            local.loopback_port(self.value(None), 5432)
