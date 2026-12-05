"""Real independent process-group termination; Docker/XFS controls simulated."""
import importlib.util
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('native_process_runtime', ROOT / 'workers/media-isolation/runtime.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


@unittest.skipUnless(platform.system() == 'Linux', 'Linux process-group test; run in existing Docker')
class ProcessWatchdogTests(unittest.TestCase):
    def test_raw_control_channel_closes_before_interpreter_exit_with_stdin_open(self):
        script = ("import importlib.util,sys,threading,time; "
                  "s=importlib.util.spec_from_file_location('runtime',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m); "
                  "c=m.ControlChannel(sys.stdin.buffer.raw,lambda:None);time.sleep(.05);c.close();print('CONTROL_CLOSED',flush=True)")
        for _ in range(3):
            process = subprocess.Popen([sys.executable, '-B', '-c', script, str(ROOT/'workers/media-isolation/runtime.py')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                process.wait(timeout=5)
                self.assertEqual(process.returncode, 0, process.stderr.read().decode())
                self.assertEqual(process.stdout.read().strip(), b'CONTROL_CLOSED')
            finally:
                if process.poll() is None: process.kill(); process.wait(timeout=2)
                process.stdin.close(); process.stdout.close(); process.stderr.close()

    def test_raw_control_channel_preserves_coalesced_cancel_and_eof(self):
        import os, threading
        for data in (b'{"request":true}\n{"cancel":true}\n', b'{"request":true}\n'):
            read_fd, write_fd = os.pipe(); source = os.fdopen(read_fd, 'rb', buffering=0); cancelled = threading.Event()
            try:
                os.write(write_fd, data); os.close(write_fd)
                self.assertEqual(source.readline(1024), b'{"request":true}\n')
                channel = runtime.ControlChannel(source, cancelled.set)
                self.assertTrue(cancelled.wait(1)); channel.close()
            finally: source.close()

    def test_raw_control_channel_close_does_not_cancel_healthy_owner(self):
        import os, threading
        read_fd, write_fd = os.pipe(); source = os.fdopen(read_fd, 'rb', buffering=0); cancelled = threading.Event()
        try:
            channel = runtime.ControlChannel(source, cancelled.set); channel.close()
            self.assertFalse(cancelled.is_set())
        finally: source.close(); os.close(write_fd)

    def test_watchdog_kills_a_real_stalled_process_group_without_worker_cooperation(self):
        with tempfile.TemporaryDirectory() as directory:
            cfg = {'root': directory, 'cleanupTimeoutMs': 30000}
            db = runtime.journal(cfg)
            process = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(60)'], start_new_session=True)
            try:
                identity = str(uuid.uuid4())
                db.reserve(identity, {}, cfg, time.monotonic()+60, process.pid, runtime.birth(process.pid), 128)
                with db.connection() as connection:
                    connection.execute('UPDATE native_operations SET heartbeat=0')
                with patch.object(runtime, 'cleanup'), patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
                    runtime.reconcile(cfg)
                self.assertEqual(process.wait(timeout=5), -9)
                self.assertEqual(db.get(identity)['state'], 'ABANDONED')
            finally:
                if process.poll() is None:
                    process.kill()
                process.wait(timeout=5)


if __name__ == '__main__':
    unittest.main()
