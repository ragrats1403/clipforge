"""Offline production lifecycle tests. Docker/XFS/process control are mocked.

SQLite, transactional races and temporary source-copy files are real.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import threading
import sys
import io
import unittest
from unittest.mock import patch, Mock
import uuid

REPO = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('media_runtime', REPO / 'workers/media-isolation/runtime.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class ExecutorDiagnosticTests(unittest.TestCase):
    def test_closed_stderr_vocabulary_preserves_exit_and_memory_evidence(self):
        raw = b'private-media secret=do-not-log Resource temporarily unavailable pthread_create'
        process = Mock(); process.poll.return_value = 245
        proof = runtime.executor_failure_diagnostic({'ExitCode': 245, 'OOMKilled': False}, process, raw)
        self.assertEqual(proof['containerExitCode'], 245)
        self.assertEqual(proof['cliExitCode'], 245)
        self.assertIsNone(proof['cliSignal'])
        self.assertEqual(proof['stderrCategories'], ['RESOURCE_UNAVAILABLE', 'THREAD_CREATE_FAILED'])
        self.assertNotIn('private-media', json.dumps(proof))
        self.assertNotIn('do-not-log', json.dumps(proof))
        self.assertEqual(proof['stderrSha256'], hashlib.sha256(raw).hexdigest())

    def test_signal_oom_and_unrecognized_stderr_remain_distinct(self):
        process = Mock(); process.poll.return_value = -9
        proof = runtime.executor_failure_diagnostic({'ExitCode': 137, 'OOMKilled': True}, process, b'private contents')
        self.assertEqual((proof['cliSignal'], proof['oomKilled'], proof['stderrCategories']), (9, True, []))
        missing = runtime.executor_failure_diagnostic({}, None, b'')
        self.assertIsNone(missing['cliExitCode'])
        self.assertIsNone(missing['containerExitCode'])


class SealedOperationInputTests(unittest.TestCase):
    def plan(self):
        return {'version': 's2d-media-operations-v2', 'operation': 'composition', 'maxOutputBytes': 1048576,
                'startMs': 0, 'endMs': 1000, 'hasAudio': False, 'crf': 23, 'preset': 'fast', 'audioBitrate': '128k', 'audioSampleRate': 48000,
                'sourceWidth': 640, 'sourceHeight': 360, 'width': 1080, 'height': 1920,
                'keyframes': [{'timestampMs': 0, 'cropX': 0, 'cropY': 0, 'cropWidth': 202, 'cropHeight': 360}],
                'captions': '[Script Info]\n[Events]\n'}

    def test_host_plan_and_caption_files_are_fixed_sealed_and_quota_owned(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); (root/'input').mkdir(); (root/'input/media').write_bytes(b'sealed-media')
            with patch.object(runtime, 'project', return_value=42), patch.object(runtime, 'project_identity', return_value=(42, True)):
                runtime.prepare_operation_input({'maxInputBytes': 4096, 'scratchBytes': 1048576}, {}, root, self.plan())
            self.assertEqual(json.loads((root/'input/operation.json').read_text())['captions'], self.plan()['captions'])
            self.assertEqual((root/'input/captions.ass').read_text(), self.plan()['captions'])
            self.assertEqual(set(p.name for p in (root/'input').iterdir()), {'media', 'operation.json', 'captions.ass'})
            self.assertFalse((root/'input/captions.ass').stat().st_mode & 0o222)

    def test_auxiliary_inputs_must_fit_existing_combined_input_allocation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); (root/'input').mkdir(); (root/'input/media').write_bytes(b'x'*100)
            with self.assertRaisesRegex(RuntimeError, 'INPUT_SIZE'):
                runtime.prepare_operation_input({'maxInputBytes': 100, 'scratchBytes': 1048576}, {}, root, self.plan())
            self.assertEqual([p.name for p in (root/'input').iterdir()], ['media'])


def config():
    # Test values only, deliberately not a deployable/default policy.
    return {'root': '/var/lib/clipforge-test', 'image': 'sha256:'+'a'*64, 'daemonSession': 'a'*16,
            'projectStart': 1900000000, 'projectCount': 128, 'maxInputBytes': 65536,
            'scratchBytes': 8388608, 'inodes': 32, 'memoryBytes': 100663296,
            'pids': 16, 'cpu': .5, 'timeoutMs': 4000, 'cleanupTimeoutMs': 30000, 'nofile': 64}


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='s2d-runtime-unit-')
        self.addCleanup(self.temp.cleanup)
        self.cfg = config()
        self.cfg['root'] = self.temp.name
        self.db = runtime.journal(self.cfg)
        self.id = str(uuid.uuid4())

    def reserve(self, identity=None):
        return self.db.reserve(identity or self.id, {'identity': {'sha256': 'b'*64}}, self.cfg,
                               time.monotonic()+60, 876543, 'test-boot:100', 128)

    def test_policy_requires_all_limits(self):
        self.assertEqual(runtime.policy(config()), config())
        for key in config():
            candidate = config()
            del candidate[key]
            with self.assertRaises(RuntimeError):
                runtime.policy(candidate)

    def test_invalid_policies(self):
        for key, value in [('image', 'latest'), ('root', '/etc'), ('root', '/var/lib/../etc'),
                           ('cpu', float('nan')), ('memoryBytes', 0), ('inodes', 1),
                           ('maxInputBytes', True), ('scratchBytes', 123), ('projectCount', 100001)]:
            with self.subTest(key=key, value=value), self.assertRaises(RuntimeError):
                runtime.policy({**config(), key: value})

    def test_journal_replay_single_slot_and_terminal_cas(self):
        record = self.reserve()
        self.assertEqual(record['sequence'], 1)
        with self.assertRaises(RuntimeError):
            self.reserve(str(uuid.uuid4()))
        self.assertTrue(self.db.finish(self.id, 'CANCELLED'))
        self.assertFalse(self.db.finish(self.id, 'SUCCEEDED', '{}'))
        with self.assertRaises(RuntimeError):
            self.reserve()
        self.db.cleaned(self.id)
        self.assertEqual(self.reserve(str(uuid.uuid4()))['sequence'], 2)

    def test_journal_survives_reopen_and_hashes_output(self):
        self.reserve()
        self.assertTrue(self.db.finish(self.id, 'SUCCEEDED', '{}'))
        reopened = runtime.journal(self.cfg)
        self.assertEqual(reopened.get(self.id)['output_sha256'], hashlib.sha256(b'{}').hexdigest())
        self.assertEqual(reopened.get(self.id)['output_bytes'], 2)
        self.assertFalse(reopened.pulse(self.id))

    def test_expired_success_cannot_commit(self):
        self.reserve()
        with self.db.connection() as db:
            db.execute('UPDATE native_operations SET deadline=0')
        self.assertFalse(self.db.finish(self.id, 'SUCCEEDED', '{}'))

    def test_project_range_not_reused(self):
        self.reserve()
        self.db.finish(self.id, 'FAILED')
        self.db.cleaned(self.id)
        self.assertFalse(self.db.capacity_available(1))
        with self.assertRaisesRegex(RuntimeError, 'PROJECT_RANGE_EXHAUSTED'):
            self.db.reserve(str(uuid.uuid4()), {}, {}, 1, 1, 'birth', 1)

    def test_watchdog_persistent_pulse(self):
        self.assertEqual(self.db.watchdog(), 0)
        self.db.watchdog(True)
        self.assertLess(time.monotonic()-runtime.journal(self.cfg).watchdog(), 1)

    def test_dead_broker_reclaimed_even_before_deadline(self):
        record = self.reserve()
        with patch.object(runtime, 'birth', return_value=None), patch.object(runtime, 'cleanup') as cleanup, patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg)
            cleanup.assert_called_once()
        self.assertEqual(self.db.get(record['id'])['state'], 'ABANDONED')

    def test_stalled_broker_killed_by_independent_watchdog(self):
        record = self.reserve()
        with self.db.connection() as db:
            db.execute('UPDATE native_operations SET heartbeat=0')
        with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime.os, 'getpgid', create=True, return_value=record['pid']), patch.object(runtime.os, 'killpg', create=True) as kill, patch.object(runtime.signal, 'SIGKILL', 9, create=True), patch.object(runtime, 'cleanup') as cleanup, patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg)
            kill.assert_called_once_with(record['pid'], runtime.signal.SIGKILL)
            cleanup.assert_called_once()

    def test_watchdog_refuses_self_and_shared_process_group(self):
        record = self.reserve()
        with self.db.connection() as db: db.execute('UPDATE native_operations SET heartbeat=0')
        for own_pid, owner_group in ((record['pid'], record['pid']), (record['pid']+1, record['pid']+2)):
            with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime.os, 'getpid', return_value=own_pid),                     patch.object(runtime.os, 'getpgid', create=True, return_value=owner_group), patch.object(runtime.os, 'killpg', create=True) as kill:
                with self.assertRaisesRegex(RuntimeError, 'RUNTIME_PROCESS_IDENTITY'):
                    runtime.reconcile(self.cfg)
                kill.assert_not_called()

    def test_pre_admission_failure_is_durable_without_request_or_operation(self):
        runtime.record_invocation_failure(self.cfg, 'execute', 'RUNTIME_PROCESS_GROUP')
        events = self.db.events()
        self.assertEqual(events[0]['kind'], 'INVOCATION_FAILED')
        self.assertIsNone(events[0]['id'])
        self.assertEqual(json.loads(events[0]['detail'])['reason'], 'RUNTIME_PROCESS_GROUP')
        self.assertEqual(self.db.records(), [])
        with self.assertRaisesRegex(RuntimeError, 'INVOCATION_DIAGNOSTIC_FIELDS'):
            runtime.record_invocation_failure(self.cfg, 'execute', 'token=private')

    def test_watchdog_does_not_kill_reused_pid(self):
        self.reserve()
        with patch.object(runtime, 'birth', return_value='different-boot:100'), patch.object(runtime.os, 'killpg', create=True) as kill, patch.object(runtime, 'cleanup'), patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg)
            kill.assert_not_called()

    def test_live_runtime_not_reaped_during_success_cleanup(self):
        record = self.reserve()
        self.db.finish(self.id, 'SUCCEEDED', '{}')
        with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime, 'cleanup') as cleanup, patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg)
            cleanup.assert_not_called()

    def test_watchdog_preserves_bounded_cleanup_owner_and_skips_orphan_removal(self):
        record = self.reserve(); self.db.finish(self.id, 'SUCCEEDED', '{}'); now = time.monotonic()
        with self.db.connection() as db: db.execute('UPDATE native_operations SET deadline=0,heartbeat=0')
        lease = {'ownerPid': record['pid'], 'ownerBirth': record['birth'], 'ownerProcessGroup': record['pid'],
                 'startedAt': now-.1, 'deadline': now+1}
        listed = subprocess.CompletedProcess([], 0, b'container-id', b'')
        item = subprocess.CompletedProcess([], 0, json.dumps([{'Name': '/'+runtime.operation_name(self.id)}]).encode(), b'')
        for phase in ('RECLAIMING', 'WAITING_QUOTA'):
            with self.subTest(phase=phase):
                self.db.quarantine(self.id, phase, lease)
                with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime.os, 'getpgid', create=True, return_value=record['pid']), \
                        patch.object(runtime.os, 'killpg', create=True) as kill, patch.object(runtime, 'cleanup') as cleanup, \
                        patch.object(runtime, 'docker', side_effect=[listed, item]), patch.object(runtime, 'owned', return_value=True):
                    runtime.reconcile(self.cfg, now=now)
                    kill.assert_not_called(); cleanup.assert_not_called()

    def test_expired_cleanup_lease_does_not_extend_owner_lifetime(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED'); now = time.monotonic()
        self.db.quarantine(self.id, 'RECLAIMING', {'ownerPid': record['pid'], 'ownerBirth': record['birth'],
            'ownerProcessGroup': record['pid'], 'startedAt': now-2, 'deadline': now-1})
        with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime.os, 'getpgid', create=True, return_value=record['pid']), \
                patch.object(runtime.os, 'killpg', create=True) as kill, patch.object(runtime, 'cleanup') as cleanup, \
                patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg, now=now)
            kill.assert_called_once_with(record['pid'], runtime.signal.SIGKILL); cleanup.assert_called_once()
        self.assertEqual(self.db.events(self.id)[0]['kind'], 'OWNER_REAP')

    def test_stale_running_inventory_cannot_override_new_terminal_cleanup_lease(self):
        old = self.reserve(); self.db.finish(self.id, 'SUCCEEDED', '{}'); now = time.monotonic()
        self.db.quarantine(self.id, 'RECLAIMING', {'ownerPid': old['pid'], 'ownerBirth': old['birth'],
            'ownerProcessGroup': old['pid'], 'startedAt': now-.1, 'deadline': now+1})
        with patch.object(runtime, 'journal', return_value=self.db), patch.object(self.db, 'records', return_value=[old]), \
                patch.object(runtime, 'birth', return_value=old['birth']), patch.object(runtime.os, 'getpgid', create=True, return_value=old['pid']), \
                patch.object(runtime.os, 'killpg', create=True) as kill, patch.object(runtime, 'cleanup') as cleanup, \
                patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg, now=now)
            kill.assert_not_called(); cleanup.assert_not_called()

    def test_cleanup_lease_rejects_reused_pid_running_state_and_invalid_deadline(self):
        record = self.reserve(); record['state'] = 'FAILED'; now = time.monotonic()
        lease = {'ownerPid': record['pid'], 'ownerBirth': record['birth'], 'ownerProcessGroup': record['pid'], 'startedAt': now-.1, 'deadline': now+1}
        recovery = lambda value: {'phase': 'RECLAIMING', 'detail': json.dumps(value)}
        with patch.object(runtime, 'birth', return_value='reused-pid'):
            self.assertFalse(runtime.cleanup_lease_active(self.cfg, record, recovery(lease), now))
        with patch.object(runtime, 'birth', return_value=record['birth']), patch.object(runtime.os, 'getpgid', create=True, return_value=record['pid']):
            for changed in [{**lease, 'deadline': float('nan')}, {**lease, 'deadline': now+31}, {**lease, 'ownerPid': 1}]:
                self.assertFalse(runtime.cleanup_lease_active(self.cfg, record, recovery(changed), now))
            self.assertFalse(runtime.cleanup_lease_active(self.cfg, {**record, 'state': 'RUNNING'}, recovery(lease), now))

    def test_reap_rechecks_completed_cleanup_under_shared_lock(self):
        from contextlib import contextmanager
        record = self.reserve(); self.db.finish(self.id, 'FAILED'); self.db.quarantine(self.id, 'QUARANTINED', {})
        @contextmanager
        def completed(*_, **__):
            self.db.cleaned(self.id)
            yield time.monotonic()+1
        with patch.object(runtime, 'cleanup_ownership', completed), patch.object(runtime, 'birth', return_value=None), \
                patch.object(runtime, 'cleanup') as cleanup, patch.object(runtime.os, 'killpg', create=True) as kill, \
                patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')):
            runtime.reconcile(self.cfg)
            cleanup.assert_not_called(); kill.assert_not_called()

    def test_cleanup_records_one_bounded_owner_lease(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED'); captured = []
        def inspect(*_): captured.append(json.loads(self.db.recovery(self.id)['detail']))
        with patch.object(runtime, '_cleanup', side_effect=inspect): runtime.cleanup(self.cfg, record, budget_seconds=.5)
        lease = captured[0]
        self.assertEqual(lease['ownerPid'], os.getpid())
        self.assertGreater(lease['deadline'], lease['startedAt'])
        self.assertLessEqual(lease['deadline']-lease['startedAt'], .5)

    def test_ownership_requires_name_image_operation_policy(self):
        record = self.reserve()
        name = runtime.operation_name(self.id)
        item = {'Name': '/'+name, 'Image': self.cfg['image'], 'Config': {'Labels': {
            'clipforge.s2d.runtime': runtime.VERSION, 'clipforge.s2d.operation': name,
            'clipforge.s2d.policy': runtime.policy_hash(self.cfg)}}}
        self.assertTrue(runtime.owned(record, self.cfg, item))
        for key, value in [('Name', '/unrelated'), ('Image', 'sha256:'+'c'*64), ('Config', {'Labels': {}})]:
            self.assertFalse(runtime.owned(record, self.cfg, {**item, key: value}))

    def test_cleanup_refuses_foreign_container_before_files_or_quotas(self):
        record = self.reserve()
        self.db.finish(self.id, 'FAILED')
        item = {'Name': '/unrelated', 'Image': self.cfg['image'], 'Config': {'Labels': {}}}
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps([item]).encode(), b'')), patch.object(runtime, 'quota') as quota:
            with self.assertRaisesRegex(RuntimeError, 'OWNERSHIP_MISMATCH'):
                runtime.cleanup(self.cfg, record)
            quota.assert_not_called()

    def test_cleanup_does_not_reset_quota_on_daemon_failure(self):
        record = self.reserve()
        self.db.finish(self.id, 'FAILED')
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'connection refused')), patch.object(runtime, 'quota') as quota:
            with self.assertRaisesRegex(RuntimeError, 'DOCKER_UNAVAILABLE'):
                runtime.cleanup(self.cfg, record)
            quota.assert_not_called()

    def test_cleanup_requires_zero_bytes_and_inodes_before_clearing_limits(self):
        record = self.reserve()
        self.db.finish(self.id, 'FAILED')
        self.cfg['cleanupTimeoutMs'] = 200
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'No such object')), patch.object(runtime, 'usage', return_value={'used': 1}), patch.object(runtime, 'quota') as quota:
            with self.assertRaisesRegex(RuntimeError, 'QUOTA_NOT_RECLAIMED'):
                runtime.cleanup(self.cfg, record)
            quota.assert_not_called()
            self.assertEqual(self.db.get(self.id)['cleaned'], 0)

    def test_delayed_quota_reclamation_waits_for_both_resources(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED')
        counters = iter([{'used': 4}, {'used': 1}, {'used': 0}, {'used': 1},
                         {'used': 0}, {'used': 0}])
        events = []
        def usage(*_):
            if not events:
                return next(counters)
            return {'used': 0, 'hard': 0}
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'No such object')), \
                patch.object(runtime, 'usage', side_effect=usage), \
                patch.object(runtime, 'quota', side_effect=lambda *_: events.append('released')):
            runtime.cleanup(self.cfg, record)
        self.assertEqual(events, ['released'])
        self.assertEqual(self.db.get(self.id)['cleaned'], 1)
        self.assertIsNone(self.db.recovery(self.id))

    def test_persistent_quota_quarantine_blocks_restart_and_project_reuse(self):
        record = self.reserve(); self.db.finish(self.id, 'CANCELLED')
        self.cfg['cleanupTimeoutMs'] = 160
        self.db.watchdog(True)
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'No such container')), \
                patch.object(runtime, 'usage', return_value={'used': 1}), patch.object(runtime, 'quota') as quota:
            with self.assertRaisesRegex(runtime.HostControlError, 'QUOTA_NOT_RECLAIMED'):
                runtime.cleanup(self.cfg, record)
            quota.assert_not_called()
        reopened = runtime.journal(self.cfg)
        self.assertEqual(reopened.recovery(self.id)['phase'], 'QUARANTINED')
        self.assertEqual(reopened.watchdog(), 0)
        self.assertEqual(json.loads(reopened.recovery(self.id)['detail'])['usage'], {'-b': 1, '-i': 1})
        with self.assertRaisesRegex(RuntimeError, 'BUSY_OR_REPLAY'):
            self.reserve(str(uuid.uuid4()))
        # Recovery after the last reference is released is idempotent.
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'No such object')), \
                patch.object(runtime, 'usage', return_value={'used': 0, 'hard': 0}), patch.object(runtime, 'quota'):
            runtime.cleanup(self.cfg, record); runtime.cleanup(self.cfg, record)
        self.assertEqual(self.reserve(str(uuid.uuid4()))['sequence'], 2)

    def test_cleanup_ownership_serializes_worker_and_watchdog(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED')
        entered = threading.Event(); release = threading.Event(); errors = []; active = []; maximum = []
        def controlled_cleanup(*_):
            active.append(1); maximum.append(len(active)); entered.set()
            release.wait(1); active.pop(); self.db.cleaned(self.id)
        def run():
            try: runtime.cleanup(self.cfg, record)
            except BaseException as error: errors.append(error)
        with patch.object(runtime, '_cleanup', side_effect=controlled_cleanup):
            first = threading.Thread(target=run); second = threading.Thread(target=run)
            first.start(); self.assertTrue(entered.wait(1)); second.start(); time.sleep(.05)
            release.set(); first.join(2); second.join(2)
        self.assertFalse(errors); self.assertEqual(max(maximum), 1)

    def test_watchdog_control_failure_fences_and_invalidates_health(self):
        self.reserve(); self.db.watchdog(True)
        failure = runtime.HostControlError('HOST_CONTROL_FAILED', {'operation': 'rm', 'returnCode': 1})
        with patch.object(runtime, 'reconcile', side_effect=failure), patch.object(runtime, 'emergency_reap') as reap:
            with self.assertRaises(runtime.HostControlError): runtime.watchdog_tick(self.cfg)
            reap.assert_called_once()
        self.assertEqual(self.db.watchdog(), 0)
        self.assertEqual(self.db.get(self.id)['state'], 'FAILED')
        self.assertEqual(self.db.recovery(self.id)['phase'], 'WATCHDOG_FAILED')
        with self.assertRaisesRegex(RuntimeError, 'BUSY_OR_REPLAY'): self.reserve(str(uuid.uuid4()))

    def test_host_command_failure_retains_safe_operation_diagnostics(self):
        with self.assertRaises(runtime.HostControlError) as result:
            runtime.command([sys.executable, '-c', "import sys;sys.stderr.write('token=synthetic-private-value');sys.exit(7)"])
        self.assertEqual(result.exception.detail['returnCode'], 7)
        self.assertEqual(result.exception.detail['stderrBytes'], 29)
        self.assertNotIn('synthetic-private-value', json.dumps(result.exception.detail))
        self.assertIn('[REDACTED]', result.exception.detail['stderr'])
        self.assertGreater(result.exception.detail['pid'], 0)
        self.assertEqual(result.exception.detail['pid'], result.exception.detail['processGroup'])
        self.assertGreater(result.exception.detail['elapsedSeconds'], 0)

    def test_stderr_receipt_is_bounded_and_private_key_is_redacted(self):
        value = b'-----BEGIN PRIVATE KEY-----\nprivate bytes\n-----END PRIVATE KEY-----\n'+b'x'*8000
        text = runtime.diagnostic_stderr(value)
        self.assertNotIn('private bytes', text); self.assertLessEqual(len(text), 2048)

    def test_control_output_is_bounded(self):
        with self.assertRaisesRegex(runtime.HostControlError, 'CONTROL_OUTPUT_LIMIT'):
            runtime.command([sys.executable, '-c', 'import os;os.write(1,bytes(600000))'])

    def test_removal_acknowledgement_waits_for_actual_owned_container_absence(self):
        record = self.reserve(); identity = 'a'*64
        present = subprocess.CompletedProcess([], 0, json.dumps([{'Id': identity, 'State': {'Status': 'removing'}}]).encode(), b'')
        missing = subprocess.CompletedProcess([], 1, b'[]', b'Error: No such container')
        with patch.object(runtime, 'docker', side_effect=[present, missing, missing]) as docker, \
                patch.object(runtime, 'owned', return_value=True):
            runtime.wait_container_absent(self.cfg, record, identity, time.monotonic()+1)
        self.assertEqual(docker.call_count, 3)
        self.assertEqual(self.db.events(self.id)[0]['kind'], 'CONTAINER_REMOVAL_WAIT')

    def test_removal_already_in_progress_requires_verified_absence_without_replay(self):
        record = self.reserve(); identity = 'a'*64
        pending = subprocess.CompletedProcess([], 1, b'', ('Error response from daemon: removal of container '+identity+' is already in progress\n').encode())
        present = subprocess.CompletedProcess([], 0, json.dumps([{'Id': identity, 'State': {'Status': 'removing'}}]).encode(), b'')
        missing = subprocess.CompletedProcess([], 1, b'[]', b'No such container')
        with patch.object(runtime, 'docker', side_effect=[pending, present, missing, missing]) as docker, patch.object(runtime, 'owned', return_value=True):
            runtime.remove_owned_container(self.cfg, record, identity, time.monotonic()+1)
        self.assertEqual(sum(call.args[1] == 'rm' for call in docker.call_args_list), 1)
        self.assertEqual(docker.call_count, 4)

    def test_pending_removal_never_accepts_wrong_identity_or_control_failure(self):
        record = self.reserve(); identity = 'a'*64
        for message in [b'connection refused', ('Error response from daemon: removal of container '+'b'*64+' is already in progress').encode()]:
            with self.subTest(message=message), patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', message)), patch.object(runtime, 'wait_container_absent') as wait:
                with self.assertRaisesRegex(runtime.HostControlError, 'CONTAINER_REMOVAL_FAILED'):
                    runtime.remove_owned_container(self.cfg, record, identity, time.monotonic()+1)
                wait.assert_not_called()

    def test_pending_removal_deadline_does_not_claim_success(self):
        record = self.reserve(); identity = 'a'*64
        pending = subprocess.CompletedProcess([], 1, b'', ('Error response from daemon: removal of container '+identity+' is already in progress').encode())
        present = subprocess.CompletedProcess([], 0, json.dumps([{'Id': identity, 'State': {'Status': 'removing'}}]).encode(), b'')
        with patch.object(runtime, 'docker', side_effect=[pending, present]), patch.object(runtime, 'owned', return_value=True):
            with self.assertRaisesRegex(runtime.HostControlError, 'CONTAINER_REMOVAL_UNCONFIRMED'):
                runtime.remove_owned_container(self.cfg, record, identity, time.monotonic()-1)

    def test_unproven_pending_removal_retains_durable_quarantine_and_limits(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED'); self.db.watchdog(True)
        identity = 'a'*64
        present = subprocess.CompletedProcess([], 0, json.dumps([{'Id': identity}]).encode(), b'')
        pending = subprocess.CompletedProcess([], 1, b'', ('Error response from daemon: removal of container '+identity+' is already in progress').encode())
        failure = runtime.HostControlError('CONTAINER_REMOVAL_UNCONFIRMED', {'expectedContainerId': identity})
        with patch.object(runtime, 'docker', side_effect=[present, pending]), patch.object(runtime, 'owned', return_value=True), \
                patch.object(runtime, 'wait_container_absent', side_effect=failure), patch.object(runtime, 'quota') as quota:
            with self.assertRaisesRegex(runtime.HostControlError, 'CONTAINER_REMOVAL_UNCONFIRMED'):
                runtime.cleanup(self.cfg, record)
            quota.assert_not_called()
        reopened = runtime.journal(self.cfg)
        self.assertEqual(reopened.recovery(self.id)['phase'], 'QUARANTINED')
        self.assertEqual(reopened.watchdog(), 0)
        with self.assertRaisesRegex(RuntimeError, 'BUSY_OR_REPLAY'):
            self.reserve(str(uuid.uuid4()))

    def test_removal_wait_never_accepts_replaced_container_identity(self):
        record = self.reserve()
        result = subprocess.CompletedProcess([], 0, json.dumps([{'Id': 'b'*64}]).encode(), b'')
        with patch.object(runtime, 'docker', return_value=result) as docker, \
                patch.object(runtime, 'owned', return_value=True):
            with self.assertRaisesRegex(runtime.HostControlError, 'EXECUTOR_OWNERSHIP_MISMATCH'):
                runtime.wait_container_absent(self.cfg, record, 'a'*64, time.monotonic()+1)
        self.assertEqual(docker.call_count, 1)

    def test_missing_pinned_id_does_not_accept_reused_name(self):
        record = self.reserve(); missing = subprocess.CompletedProcess([], 1, b'[]', b'No such container')
        replacement = subprocess.CompletedProcess([], 0, b'[{"Id":"replacement"}]', b'')
        with patch.object(runtime, 'docker', side_effect=[missing, replacement]):
            with self.assertRaisesRegex(runtime.HostControlError, 'EXECUTOR_OWNERSHIP_MISMATCH'):
                runtime.wait_container_absent(self.cfg, record, 'a'*64, time.monotonic()+1)

    def test_durable_container_identity_cannot_be_rebound(self):
        record = self.reserve(); self.db.container(record['id'], 'a'*64)
        reopened = runtime.journal(self.cfg)
        self.assertEqual(reopened.container(record['id']), 'a'*64)
        with self.assertRaisesRegex(RuntimeError, 'EXECUTOR_OWNERSHIP_MISMATCH'):
            reopened.container(record['id'], 'b'*64)

    def test_removal_deadline_preserves_inspection_status_and_redacted_diagnostics(self):
        record = self.reserve(); identity = 'a'*64
        result = subprocess.CompletedProcess([], 0, json.dumps([{'Id': identity, 'State': {'Status': 'removing'}}]).encode(), b'token=private-value')
        with patch.object(runtime, 'docker', return_value=result), patch.object(runtime, 'owned', return_value=True):
            with self.assertRaisesRegex(runtime.HostControlError, 'CONTAINER_REMOVAL_UNCONFIRMED') as error:
                runtime.wait_container_absent(self.cfg, record, identity, time.monotonic()-1)
        detail = error.exception.detail
        self.assertEqual(detail['returnCode'], 0)
        self.assertEqual(detail['observedState']['Status'], 'removing')
        self.assertEqual(detail['operation'], 'inspect')
        self.assertNotIn('private-value', json.dumps(detail))

    def test_removal_daemon_failure_is_not_retried_or_treated_as_absence(self):
        record = self.reserve(); result = subprocess.CompletedProcess([], 1, b'', b'Cannot connect to daemon')
        with patch.object(runtime, 'docker', return_value=result) as docker:
            with self.assertRaisesRegex(runtime.HostControlError, 'DOCKER_UNAVAILABLE') as error:
                runtime.wait_container_absent(self.cfg, record, 'a'*64, time.monotonic()+1)
        self.assertEqual(docker.call_count, 1)
        self.assertEqual(error.exception.detail['returnCode'], 1)

    def test_nonchecking_command_retains_process_diagnostics_for_later_assertion(self):
        result = runtime.command([sys.executable, '-c', "import sys;sys.stderr.write('token=private-value');sys.exit(1)"], check=False)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.control_detail['returnCode'], 1)
        self.assertGreater(result.control_detail['pid'], 0)
        self.assertEqual(result.control_detail['pid'], result.control_detail['processGroup'])
        self.assertIn('[REDACTED]', result.control_detail['stderr'])
        self.assertNotIn('private-value', json.dumps(result.control_detail))

    def test_cgroup_fallback_rejects_forged_or_foreign_identity(self):
        record = self.reserve()
        self.db.executor(self.id, {'container': 'a'*64, 'cgroup': '/unrelated', 'pid': 1, 'birth': 'fake'})
        with self.assertRaisesRegex(RuntimeError, 'EXECUTOR_CGROUP_IDENTITY'):
            runtime.emergency_reap(self.cfg, record)

    def test_fast_exit_before_proc_pin_requires_exact_stopped_container(self):
        record = self.reserve(); name = runtime.operation_name(self.id)
        item = {'Id': 'a'*64, 'Name': '/'+name, 'Image': self.cfg['image'], 'Config': {'Labels': {
            'clipforge.s2d.runtime': runtime.VERSION, 'clipforge.s2d.operation': name,
            'clipforge.s2d.policy': runtime.policy_hash(self.cfg)}}, 'State': {'Running': True, 'Pid': 123}}
        exited = {**item, 'State': {'Running': False, 'Pid': 0, 'ExitCode': 0}}
        with patch.object(runtime, 'birth', return_value=None), \
                patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps([exited]).encode(), b'')):
            self.assertFalse(runtime.track_executor(self.cfg, record, item))
        self.assertIsNone(self.db.executor(self.id))
        self.assertEqual(self.db.events(self.id)[0]['kind'], 'EXECUTOR_EXITED_BEFORE_PIN')
        with patch.object(runtime, 'birth', return_value=None), \
                patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps([item]).encode(), b'')):
            with self.assertRaisesRegex(RuntimeError, 'EXECUTOR_PROCESS_IDENTITY'):
                runtime.track_executor(self.cfg, record, item)

    def test_absent_cgroup_is_not_misreported_as_a_kernel_kill(self):
        record = self.reserve(); identity = 'a'*64
        self.db.executor(self.id, {'container': identity, 'cgroup': '/docker/'+identity, 'pid': 1, 'birth': 'old'})
        with patch.object(runtime, 'journal', return_value=self.db), patch.object(runtime.Path, 'exists', return_value=False):
            self.assertTrue(runtime.emergency_reap(self.cfg, record))
        proof = json.loads(self.db.events(self.id)[0]['detail'])
        self.assertFalse(proof['killIssued']); self.assertEqual(proof['state'], 'absent')

    def test_cgroup_fallback_requires_canonical_root_owned_path(self):
        record = self.reserve(); identity = 'a'*64
        self.db.executor(self.id, {'container': identity, 'cgroup': '/docker/'+identity, 'pid': 1, 'birth': 'fake'})
        with patch.object(runtime.Path, 'exists', return_value=True), \
                patch.object(runtime, 'protected', side_effect=RuntimeError('UNSAFE_HOST_OWNER')):
            with self.assertRaisesRegex(RuntimeError, 'UNSAFE_HOST_OWNER'):
                runtime.emergency_reap(self.cfg, record)

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX process groups')
    def test_independent_watchdog_reaps_real_stalled_owner(self):
        owner = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(30)'], start_new_session=True)
        try:
            born = runtime.birth(owner.pid)
            self.assertIsNotNone(born)
            record = self.db.reserve(self.id, {}, self.cfg, time.monotonic()+10, owner.pid, born, 128)
            with self.db.connection() as connection:
                connection.execute('UPDATE native_operations SET heartbeat=0')
            with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')), \
                    patch.object(runtime, '_cleanup', side_effect=lambda *_: self.db.cleaned(self.id)):
                watchdog = os.fork()
                if watchdog == 0:
                    try:
                        runtime.watchdog_tick(self.cfg)
                    except BaseException:
                        os._exit(1)
                    os._exit(0)
                deadline = time.monotonic()+3
                while True:
                    child, status = os.waitpid(watchdog, os.WNOHANG)
                    if child: break
                    if time.monotonic() >= deadline:
                        os.kill(watchdog, 9); os.waitpid(watchdog, 0)
                        self.fail('independent watchdog did not finish')
                    time.sleep(.01)
                self.assertEqual(status, 0)
            owner.wait(timeout=2)
            self.assertLess(owner.returncode, 0)
            self.assertEqual(self.db.get(record['id'])['state'], 'ABANDONED')
            self.assertEqual(self.db.get(record['id'])['cleaned'], 1)
        finally:
            if owner.poll() is None: runtime.stop_control(owner)

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX process groups')
    def test_broker_or_executor_owner_crash_is_detected_without_heartbeat_timeout(self):
        owner = subprocess.Popen([sys.executable, '-c', 'pass'], start_new_session=True)
        born = runtime.birth(owner.pid)
        record = self.db.reserve(self.id, {}, self.cfg, time.monotonic()+30, owner.pid, born, 128)
        owner.wait(timeout=2)
        with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, b'', b'')), \
                patch.object(runtime, '_cleanup', side_effect=lambda *_: self.db.cleaned(self.id)):
            runtime.watchdog_tick(self.cfg)
        self.assertEqual(self.db.get(record['id'])['state'], 'ABANDONED')

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: Linux open file descriptors')
    def test_open_unlinked_file_keeps_quarantine_until_last_descriptor_closes(self):
        record = self.reserve(); self.db.finish(self.id, 'FAILED'); self.cfg['cleanupTimeoutMs'] = 170
        path = Path(self.temp.name)/'charged'; path.write_bytes(b'charged bytes'); fd = os.open(path, os.O_RDONLY); inode = os.fstat(fd).st_ino; path.unlink()
        def usage(*_):
            try:
                charged = os.fstat(fd).st_ino == inode and os.fstat(fd).st_nlink == 0
                return {'used': int(charged), 'hard': int(charged)}
            except OSError: return {'used': 0, 'hard': 0}
        try:
            with patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 1, b'', b'No such object')), \
                    patch.object(runtime, 'usage', side_effect=usage), patch.object(runtime, 'quota') as quota:
                with self.assertRaisesRegex(RuntimeError, 'QUOTA_NOT_RECLAIMED'): runtime.cleanup(self.cfg, record)
                quota.assert_not_called()
                os.close(fd)
                runtime.cleanup(self.cfg, record)
                self.assertEqual(self.db.get(self.id)['cleaned'], 1)
        finally:
            try: os.close(fd)
            except OSError: pass

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX process groups')
    def test_command_timeout_reaps_sigterm_ignoring_descendant(self):
        target = Path(self.temp.name)/'child.pid'
        program = "import os,signal,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);p=os.fork();open("+repr(str(target))+",'w').write(str(p)) if p else None;time.sleep(30)"
        with self.assertRaisesRegex(runtime.HostControlError, 'HOST_CONTROL_TIMEOUT'):
            runtime.command([sys.executable, '-c', program], timeout=.3)
        pid = int(target.read_text())
        status = Path('/proc/'+str(pid)+'/stat')
        self.assertTrue(not status.exists() or status.read_text().rsplit(')', 1)[1].split()[0] == 'Z')

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX process groups')
    def test_exited_control_parent_cannot_leave_inherited_pipe_orphan(self):
        target = Path(self.temp.name)/'orphan.pid'
        program = "import os,time;p=os.fork();open("+repr(str(target))+",'w').write(str(p)) if p else None;os._exit(0) if p else time.sleep(30)"
        with self.assertRaisesRegex(runtime.HostControlError, 'HOST_CONTROL_TIMEOUT'):
            runtime.command([sys.executable, '-c', program], timeout=.3)
        pid = int(target.read_text());status = Path('/proc/'+str(pid)+'/stat')
        self.assertTrue(not status.exists() or status.read_text().rsplit(')', 1)[1].split()[0] == 'Z')

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX process groups')
    def test_host_command_keeps_deadline_when_python_owner_is_killed(self):
        target = Path(self.temp.name)/'detached.pid'
        command = "import os,signal,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);open("+repr(str(target))+",'w').write(str(os.getpid()));time.sleep(30)"
        program = "import importlib.util;s=importlib.util.spec_from_file_location('runtime',"+repr(str(REPO/'workers/media-isolation/runtime.py'))+");r=importlib.util.module_from_spec(s);s.loader.exec_module(r);r.command("+repr([sys.executable, '-c', command])+",timeout=.5)"
        owner = subprocess.Popen([sys.executable, '-c', program], start_new_session=True,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            deadline = time.monotonic()+2
            while not target.exists() and time.monotonic() < deadline: time.sleep(.01)
            self.assertTrue(target.exists()); pid = int(target.read_text())
            os.killpg(owner.pid, 9); owner.wait(timeout=2)
            status = Path('/proc/'+str(pid)+'/stat'); deadline = time.monotonic()+3
            while status.exists() and status.read_text().rsplit(')', 1)[1].split()[0] != 'Z' and time.monotonic() < deadline:
                time.sleep(.02)
            self.assertTrue(not status.exists() or status.read_text().rsplit(')', 1)[1].split()[0] == 'Z')
        finally:
            if owner.poll() is None: runtime.stop_control(owner)

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: Linux executor lifecycle')
    def test_actual_execute_process_crash_timeout_cancel_eof_and_watchdog_loss(self):
        # Real Popen/pipes/signals/journal/fencing. Docker identity/XFS provisioning
        # are injected here, not represented as native container security proof.
        for mode in ('crash', 'timeout', 'cancel', 'broker-eof', 'watchdog-loss'):
            with self.subTest(mode=mode):
                identity = str(uuid.uuid4()); self.db.watchdog(True)
                request = {'id': identity, 'identity': {'workspaceId': 'w', 'assetId': 'a',
                           'attemptId': 't', 'sha256': 'a'*64}, 'timeoutMs': 150, 'workerId': 'worker'}
                control = io.StringIO('cancel\n' if mode == 'cancel' else '') if mode in ('cancel', 'broker-eof') else None
                child = 'import sys;sys.exit(9)' if mode == 'crash' else 'import time;time.sleep(30)'
                children = []; real_popen = subprocess.Popen
                def spawn(*args, **kwargs):
                    process = real_popen(*args, **kwargs); children.append(process); return process
                state = {'State': {'Running': True, 'Pid': 1, 'ExitCode': 9 if mode == 'crash' else 0, 'OOMKilled': False}}
                timer = threading.Timer(.06, self.db.invalidate_watchdog) if mode == 'watchdog-loss' else None
                if timer: timer.start()
                try:
                    with patch.object(runtime, 'check_host'), patch.object(runtime, '_prepare', return_value=Path(self.temp.name)/identity), \
                            patch.object(runtime, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps([state]).encode(), b'')), \
                            patch.object(runtime, 'validate_container'), patch.object(runtime, 'owned', return_value=True), \
                            patch.object(runtime.daemon_module, 'client_argv', return_value=[sys.executable, '-c', child]), \
                            patch.object(runtime.subprocess, 'Popen', side_effect=spawn), \
                            patch.object(runtime, '_cleanup', side_effect=lambda cfg, record, deadline: self.db.cleaned(record['id'])):
                        with self.assertRaises(RuntimeError): runtime.execute(self.cfg, request, -1, control)
                    current = self.db.get(identity)
                    self.assertIn(current['state'], ('FAILED', 'CANCELLED'))
                    self.assertEqual(current['cleaned'], 1)
                    self.assertFalse(self.db.finish(identity, 'SUCCEEDED', '{}'))
                    self.assertTrue(all(process.poll() is not None for process in children))
                finally:
                    if timer: timer.cancel(); timer.join()
                    for process in children:
                        if process.poll() is None: process.kill(); process.wait(timeout=2)

    def test_production_argv_has_no_shell_network_credentials_or_unlimited_scratch(self):
        args = runtime.container_args(config(), 'fixed-name', '/var/lib/clipforge-test/fixed')
        self.assertEqual(args[:2], ['--pull', 'never'])
        self.assertIn('none', args)
        self.assertIn('ALL', args)
        self.assertIn('--read-only', args)
        self.assertIn('--memory-swap', args)
        self.assertNotIn('--privileged', args)
        self.assertNotIn('--tmpfs', args)
        self.assertNotIn('--env-file', args)
        self.assertIn('type=bind,src=/var/lib/clipforge-test/fixed/input,dst=/input,readonly,bind-propagation=rprivate', args)

    def test_prepare_seals_independent_copy_against_source_substitution(self):
        record = self.reserve()
        path = Path(self.temp.name) / 'worker-source'
        path.write_bytes(b'synthetic media')
        fd = os.open(path, os.O_RDONLY)
        def pread(descriptor, size, offset):
            os.lseek(descriptor, offset, os.SEEK_SET)
            return os.read(descriptor, size)
        limits = [{'used': 0}, {'used': 0}, {'hard': 8256}, {'hard': 32}]
        with patch.object(runtime, 'usage', side_effect=limits), patch.object(runtime, 'quota'), patch.object(runtime, 'set_project'), patch.object(runtime, 'project_identity', return_value=(self.cfg['projectStart'], True)), patch.object(runtime.os, 'chown', create=True), patch.object(runtime.os, 'pread', create=True, side_effect=pread):
            run = runtime.prepare(self.cfg, record, {'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}, fd)
        path.write_bytes(b'attacker replaced source')
        self.assertEqual((run / 'input/media').read_bytes(), b'synthetic media')
        (run / 'input/media').chmod(0o600)  # Windows temp cleanup of read-only fixture.

    def test_prepare_rejects_policy_not_applied_before_reading_input(self):
        record = self.reserve()
        with patch.object(runtime, 'usage', return_value={'used': 0, 'hard': 0}), patch.object(runtime, 'quota'):
            with self.assertRaisesRegex(RuntimeError, 'QUOTA_LIMIT_NOT_APPLIED'):
                runtime.prepare(self.cfg, record, {'sha256': 'a'*64}, -1)

    def test_prepare_failure_closes_received_sealed_input_descriptor(self):
        record = self.reserve(); path = Path(self.temp.name)/'source'; path.write_bytes(b'fixture')
        descriptor = os.open(path, os.O_RDONLY)
        with patch.object(runtime, 'usage', return_value={'used': 1}):
            with self.assertRaisesRegex(RuntimeError, 'PROJECT_NOT_EMPTY'):
                runtime.prepare(self.cfg, record, {'sha256': 'a'*64}, descriptor)
        with self.assertRaises(OSError): os.fstat(descriptor)

    def test_runtime_rejects_arbitrary_paths_and_operations(self):
        for request in [{}, {'operation': 'exec', 'path': '/etc/passwd'}]:
            with self.assertRaisesRegex(RuntimeError, 'RUNTIME_REQUEST'):
                runtime.execute(self.cfg, request)

    def test_host_capabilities_fail_closed_off_linux(self):
        with patch.object(runtime.platform, 'system', return_value='Windows'):
            with self.assertRaisesRegex(RuntimeError, 'NATIVE_LINUX_ROOT_REQUIRED'):
                runtime.check_host(config())

    def test_unreclaimed_terminal_operation_blocks_new_admission(self):
        self.reserve()
        self.db.finish(self.id, 'FAILED')
        with self.assertRaisesRegex(RuntimeError, 'BUSY_OR_REPLAY'):
            self.reserve(str(uuid.uuid4()))

    def test_late_daemon_create_is_reaped_after_record_cleanup(self):
        record = self.reserve()
        self.db.finish(self.id, 'FAILED')
        self.db.cleaned(self.id)
        name = runtime.operation_name(self.id)
        item = {'Name': '/'+name, 'Image': self.cfg['image'], 'Config': {'Labels': {
            'clipforge.s2d.runtime': runtime.VERSION, 'clipforge.s2d.operation': name,
            'clipforge.s2d.policy': runtime.policy_hash(self.cfg)}}}
        results = [subprocess.CompletedProcess([], 0, b'container-id', b''),
                   subprocess.CompletedProcess([], 0, json.dumps([item]).encode(), b''),
                   subprocess.CompletedProcess([], 0, b'', b'')]
        with patch.object(runtime, 'docker', side_effect=results) as docker, patch.object(runtime, 'cleanup') as cleanup:
            runtime.reconcile(self.cfg)
            cleanup.assert_called_once_with(self.cfg, self.db.get(self.id))
            self.assertFalse(any(call.args[1] == 'rm' for call in docker.call_args_list))

    def test_orphan_inventory_race_accepts_only_authoritative_container_absence(self):
        listed = subprocess.CompletedProcess([], 0, b'container-id', b'')
        missing = subprocess.CompletedProcess([], 1, b'[]', b'No such container')
        with patch.object(runtime, 'docker', side_effect=[listed, missing]), patch.object(runtime, 'cleanup') as cleanup:
            runtime.reconcile(self.cfg)
            cleanup.assert_not_called()
        unavailable = subprocess.CompletedProcess([], 1, b'', b'connection refused')
        with patch.object(runtime, 'docker', side_effect=[listed, unavailable]):
            with self.assertRaisesRegex(runtime.HostControlError, 'DOCKER_UNAVAILABLE'):
                runtime.reconcile(self.cfg)

    def test_every_docker_control_call_has_explicit_private_socket_and_client_config(self):
        with patch.object(runtime, 'command') as command:
            runtime.docker(self.cfg, 'inspect', 'fixed-name')
            args = command.call_args.args[0]
            self.assertEqual(args[:5], ['/usr/bin/docker', '--config', '/run/clipforge-media-isolated-'+('a'*16)+'/client',
                                       '--host', 'unix:///run/clipforge-media-isolated-'+('a'*16)+'/docker.sock'])

    def test_container_mount_or_privilege_mutation_rejects_execution(self):
        record = self.reserve()
        name = runtime.operation_name(self.id)
        run = Path('/var/lib/clipforge-test') / self.id
        item = {'Id': 'a'*64, 'Name': '/'+name, 'Image': self.cfg['image'], 'Config': {'User': '65534:65534', 'Labels': {
            'clipforge.s2d.runtime': runtime.VERSION, 'clipforge.s2d.operation': name,
            'clipforge.s2d.policy': runtime.policy_hash(self.cfg)}}, 'HostConfig': {
                'NetworkMode': 'none', 'ReadonlyRootfs': True, 'Privileged': False,
                'Memory': self.cfg['memoryBytes'], 'MemorySwap': self.cfg['memoryBytes'],
                'PidsLimit': self.cfg['pids'], 'NanoCpus': 500000000, 'CapDrop': ['ALL'],
                'SecurityOpt': ['no-new-privileges:true'], 'IpcMode': 'none'},
                'Mounts': [{'Source': str(run / 'input'), 'Destination': '/input', 'RW': False},
                           {'Source': str(run / 'scratch'), 'Destination': '/scratch', 'RW': True}]}
        runtime.validate_container(record, self.cfg, item, run)
        for field, value in [('NetworkMode', 'host'), ('Privileged', True), ('Memory', 0), ('CapDrop', [])]:
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, 'POLICY_MISMATCH'):
                runtime.validate_container(record, self.cfg, {**item, 'HostConfig': {**item['HostConfig'], field: value}}, run)
        with self.assertRaisesRegex(RuntimeError, 'MOUNT_MISMATCH'):
            runtime.validate_container(record, self.cfg, {**item, 'Mounts': []}, run)

    def test_failed_project_inheritance_prevents_input_access(self):
        record = self.reserve()
        limits = [{'used': 0}, {'used': 0}, {'hard': 8256}, {'hard': 32}]
        with patch.object(runtime, 'usage', side_effect=limits), patch.object(runtime, 'quota'), patch.object(runtime, 'set_project'), patch.object(runtime, 'project_identity', return_value=(0, False)):
            with self.assertRaisesRegex(RuntimeError, 'PROJECT_INHERITANCE_FAILED'):
                runtime.prepare(self.cfg, record, {'sha256': 'a'*64}, -1)


if __name__ == '__main__':
    unittest.main()
