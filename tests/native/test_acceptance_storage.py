"""Portable protocol tests; real GCS verification is a separate preboot receipt."""
import datetime
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
import urllib.error
import time
import signal
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('acceptance_storage', Path(__file__).with_name('acceptance_storage.py'))
storage = importlib.util.module_from_spec(spec); spec.loader.exec_module(storage)
GROUP = '0adabc94f52ad54b'


class UploadProcessTests(unittest.TestCase):
    @unittest.skipUnless(os.name == 'posix', 'POSIX owned process-group cleanup')
    def test_timeout_kills_owned_descendant_and_preserves_other_processes(self):
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as directory:
            marker=Path(directory)/'child'
            script="import subprocess,sys,time;from pathlib import Path;p=subprocess.Popen([sys.executable,'-c','import time;time.sleep(60)']);Path(sys.argv[1]).write_text(str(p.pid));time.sleep(60)"
            with self.assertRaises(subprocess.TimeoutExpired):
                storage.upload_process([sys.executable,'-c',script,str(marker)],timeout=1)
            pid=int(marker.read_text())
            until=time.monotonic()+3
            while time.monotonic()<until:
                status=Path('/proc')/str(pid)/'stat'
                if not status.exists() or status.read_text().split()[2]=='Z':break
                time.sleep(.02)
            else:self.fail('owned upload descendant survived timeout')
            self.assertTrue(Path('/proc')/str(os.getpid()))

    @unittest.skipUnless(os.name == 'posix', 'POSIX upload session')
    def test_success_uses_single_process_upload_without_widening_deadline(self):
        import sys
        result=storage.upload_process([sys.executable,'-c',"import os;print(os.environ['CLOUDSDK_STORAGE_PROCESS_COUNT'],os.environ['CLOUDSDK_STORAGE_THREAD_COUNT'])"],timeout=3)
        self.assertEqual(result.returncode,0)
        self.assertEqual(result.stdout.strip(),b'1 1')


def manifest():
    return {'group': GROUP, 'project': storage.PROJECT, 'bucket': 'clipforge-native-'+GROUP,
            'object': 'acceptance.tar.gz', 'generation': '123456789', 'bytes': storage.SIZE, 'sha256': storage.SHA}


class Response(io.BytesIO):
    status = 206
    def __init__(self, data, offset, total, fail=False):
        super().__init__(data); self.headers = {'Content-Range': f'bytes {offset}-{total-1}/{total}'}; self.fail = fail; self.reads = 0
    def read(self, count=-1):
        self.reads += 1
        if self.fail and self.reads > 1: raise TimeoutError()
        return super().read(count)


class StorageTests(unittest.TestCase):
    @unittest.skipUnless(hasattr(signal, 'setitimer'), 'LOCAL_CAPABILITY_UNAVAILABLE: POSIX absolute I/O deadline')
    def test_absolute_download_deadline_interrupts_even_a_blocked_reader_and_releases_the_lock(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); root.chmod(0o700); target=root/'bundle'; began=time.monotonic()
            with patch.object(storage, '_download', side_effect=lambda *_args: time.sleep(3)), self.assertRaisesRegex(RuntimeError, 'STORAGE_DOWNLOAD_DEADLINE'):
                storage.download({}, {}, target, 1)
            self.assertLess(time.monotonic()-began, 2)
            with patch.object(storage, '_download', return_value={'reused':True}):
                self.assertTrue(storage.download({}, {}, target, 1)['reused'])
            self.assertEqual(signal.getitimer(signal.ITIMER_REAL)[0],0)
    def test_control_plane_session_lifetime_is_distinct_from_a_single_download_and_refreshes_fail_closed(self):
        def credential(seconds):
            return SimpleNamespace(returncode=0, stdout=json.dumps({'credential': {
                'access_token': 'synthetic-source', 'token_expiry': (storage.now()+datetime.timedelta(seconds=seconds)).isoformat()}}).encode())
        with patch.object(storage.subprocess, 'run', side_effect=[credential(400), credential(3600)]) as run:
            self.assertEqual(storage.source_credential(1020)[0], 'synthetic-source')
            self.assertIn('--force-auth-refresh', run.call_args.args[0])
        with patch.object(storage.subprocess, 'run', return_value=credential(400)):
            with self.assertRaisesRegex(RuntimeError, 'SOURCE_CREDENTIAL_LIFETIME_UNSUITABLE'): storage.source_credential(1020)
            self.assertEqual(storage.source_credential(180)[0], 'synthetic-source')

    def test_exact_object_read_boundary_has_no_write_or_prefix_access(self):
        rule = storage.boundary(GROUP)['accessBoundary']['accessBoundaryRules'][0]
        self.assertEqual(rule['availablePermissions'], ['inRole:roles/storage.objectViewer'])
        self.assertEqual(rule['availabilityCondition']['expression'], "resource.name == 'projects/_/buckets/clipforge-native-"+GROUP+"/objects/acceptance.tar.gz'")
        self.assertNotIn('token', json.dumps(rule))

    def test_generation_manifest_rejects_foreign_resources_and_substitution(self):
        self.assertIn('generation=123456789', storage.object_url(manifest(), True))
        self.assertIn('ifGenerationMatch=123456789', storage.object_url(manifest(), True))
        for field, value in [('bucket', 'unrelated'), ('object', 'another'), ('generation', '../escape'), ('sha256', '0'*64), ('bytes', 4)]:
            with self.assertRaises(RuntimeError): storage.validate_manifest({**manifest(), field: value})

    def test_broad_public_or_retained_bucket_is_rejected(self):
        value = {'name': 'clipforge-native-'+GROUP, 'location': 'US-CENTRAL1', 'storageClass': 'STANDARD',
                 'labels': {'clipforge-acceptance': GROUP}, 'iamConfiguration': {'publicAccessPrevention': 'enforced', 'uniformBucketLevelAccess': {'enabled': True}},
                 'lifecycle': {'rule': [{'action': {'type': 'Delete'}, 'condition': {'age': 1}}]}}
        storage.validate_bucket(value, GROUP)
        for changed in [{'iamConfiguration': {}}, {'location': 'US'}, {'labels': {}}, {'retentionPolicy': {'retentionPeriod': '300'}}, {'lifecycle': {}}]:
            with self.assertRaisesRegex(RuntimeError, 'PRIVATE_BUCKET_POLICY_INVALID'): storage.validate_bucket({**value, **changed}, GROUP)

    def test_http_redirect_cannot_forward_authorization(self):
        def build(handler):
            self.assertIsNone(handler().redirect_request(None, None, 302, '', {}, 'https://unrelated.invalid'))
            class Opener:
                def open(inner, req, timeout): raise urllib.error.HTTPError(req.full_url, 302, '', {}, None)
            return Opener()
        with patch.object(storage.urllib.request, 'build_opener', side_effect=build):
            with self.assertRaises(urllib.error.HTTPError) as caught: storage.request('https://storage.googleapis.com', 'synthetic')
            caught.exception.close()

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: exact POSIX file safety runs in the existing Linux fixture')
    def test_resumable_download_verifies_generation_sha_and_atomic_publication(self):
        payload = b'a'*(2*1024*1024); digest = hashlib.sha256(payload).hexdigest(); offsets = []
        credential = {'token': 'synthetic-scoped-secret', 'expiresAt': (storage.now()+datetime.timedelta(hours=1)).isoformat()}
        def request(url, token, **options):
            offset = int(options['headers']['Range'].split('=')[1].split('-')[0]); offsets.append(offset)
            return Response(payload[offset:], offset, len(payload), fail=len(offsets)==1)
        with tempfile.TemporaryDirectory() as root, patch.object(storage, 'SIZE', len(payload)), patch.object(storage, 'SHA', digest), patch.object(storage, 'request', side_effect=request), patch.object(storage.time, 'sleep'):
            path = Path(root)/'bundle'
            result = storage.download(manifest(), credential, path)
            self.assertEqual(offsets, [0, 1024*1024]); self.assertEqual(result['attempts'], 2)
            self.assertEqual(path.read_bytes(), payload); self.assertFalse(Path(str(path)+'.partial').exists())
            result = storage.download(manifest(), credential, path)
            self.assertTrue(result['reused']); self.assertEqual(len(offsets), 2)

    @unittest.skipUnless(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE: exact POSIX file safety runs in the existing Linux fixture')
    def test_authorization_integrity_and_symlink_failures_never_publish_or_retry_auth(self):
        payload = b'approved'; digest = hashlib.sha256(payload).hexdigest()
        credential = {'token': 'synthetic-scoped-secret', 'expiresAt': (storage.now()+datetime.timedelta(hours=1)).isoformat()}
        with tempfile.TemporaryDirectory() as root, patch.object(storage, 'SIZE', len(payload)), patch.object(storage, 'SHA', digest):
            path = Path(root)/'bundle'
            with patch.object(storage, 'request', side_effect=urllib.error.HTTPError('https://storage.googleapis.com', 403, '', {}, None)) as req:
                with self.assertRaisesRegex(RuntimeError, 'STORAGE_HTTP_403'): storage.download(manifest(), credential, path)
                self.assertEqual(req.call_count, 1)
            with patch.object(storage, 'request', return_value=Response(b'corrupt!', 0, len(payload))):
                with self.assertRaisesRegex(RuntimeError, 'ARTIFACT_INTEGRITY_FAILURE'): storage.download(manifest(), credential, path)
                self.assertFalse(path.exists())
            Path(str(path)+'.partial').unlink(); outside = Path(root)/'outside'; outside.write_bytes(b'preserve')
            Path(str(path)+'.partial').symlink_to(outside)
            with self.assertRaisesRegex(RuntimeError, 'UNSAFE_DOWNLOAD_FILE'): storage.download(manifest(), credential, path)
            self.assertEqual(outside.read_bytes(), b'preserve')


if __name__ == '__main__': unittest.main()
