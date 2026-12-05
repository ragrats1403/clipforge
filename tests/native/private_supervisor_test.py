import importlib.util
from pathlib import Path
import subprocess
import sys
import time
import unittest

path = Path(__file__).resolve().parents[2] / 'scripts/private-gce-control.py'
spec = importlib.util.spec_from_file_location('gce_control', path)
control = importlib.util.module_from_spec(spec)
spec.loader.exec_module(control)

class SupervisorTest(unittest.TestCase):
    def test_real_controller_process_death_requests_stop(self):
        for forced in (False, True):
            with self.subTest(forced=forced):
                child = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(30)' if forced else 'pass'])
                if forced:
                    child.kill()
                child.wait(timeout=5)
                stops = []
                result = control.supervise_controller(time.monotonic(), child, True,
                    lambda: stops.append('stop'), lambda: 'TERMINATED')
                self.assertEqual(result, (True, True))
                self.assertEqual(stops, ['stop'])

    def test_stalled_controller_and_delayed_shutdown_repeat_stop(self):
        class Running:
            def poll(self): return None
        elapsed = [4395]
        stops = []
        result = control.supervise_controller(0, Running(), True,
            lambda: stops.append(elapsed[0]),
            lambda: 'TERMINATED' if len(stops) == 3 else 'STOPPING',
            lambda: elapsed[0], lambda seconds: elapsed.__setitem__(0, elapsed[0] + seconds))
        self.assertEqual(result, (True, True))
        self.assertEqual(stops, [4400, 4405, 4410])

    def test_late_provider_readback_is_not_accepted(self):
        class Running:
            def poll(self): return None
        elapsed = [5999]
        def delayed():
            elapsed[0] = 6001
            return 'TERMINATED'
        self.assertEqual(control.supervise_controller(0, Running(), True, lambda: None,
            delayed, lambda: elapsed[0], lambda _: None), (False, True))

    def test_fence_rejects_wrong_instance_and_replaced_boot(self):
        boot = {'id': control.ID, 'status': 'RUNNING', 'lastStartTimestamp': '2026-11-22T00:00:01Z'}
        args = ('2026-11-21T00:00:00Z', '2026-11-22T00:00:00Z')
        self.assertEqual(control.stop_fence(boot, *args, None), boot['lastStartTimestamp'])
        for vm, observed in [({**boot, 'id': 'foreign'}, None),
                             ({**boot, 'lastStartTimestamp': '2026-11-22T00:00:02Z'}, boot['lastStartTimestamp'])]:
            with self.assertRaises(RuntimeError): control.stop_fence(vm, *args, observed)
        self.assertIsNone(control.stop_fence({**boot, 'status': 'TERMINATED'}, *args, None))

    def test_transient_stop_failure_retries(self):
        child = subprocess.Popen([sys.executable, '-c', 'pass'])
        child.wait(timeout=5)
        elapsed = [0]
        attempts = []
        def stop():
            attempts.append(elapsed[0])
            if len(attempts) == 1: raise RuntimeError('GCLOUD_COMMAND_FAILED')
        result = control.supervise_controller(0, child, True, stop, lambda: 'TERMINATED',
            lambda: elapsed[0], lambda seconds: elapsed.__setitem__(0, elapsed[0] + seconds))
        self.assertEqual(result, (True, True))
        self.assertEqual(attempts, [0, 5])

if __name__ == '__main__':
    unittest.main()
