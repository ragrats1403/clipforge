import importlib.util
import json
import pathlib
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('stage', pathlib.Path(__file__).parents[2] / 'scripts/private-gce-cloud-stage.py')
stage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage)
control_spec = importlib.util.spec_from_file_location('control', pathlib.Path(__file__).parents[2] / 'scripts/private-gce-control.py')
control = importlib.util.module_from_spec(control_spec)
control_spec.loader.exec_module(control)


class CloudStageTests(unittest.TestCase):
    def test_complete_readback_uses_pinned_artifact_and_whisper_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root/'deployment.json').write_text(json.dumps({'mediaRootPolicy':'fresh-per-attempt-v1','bucket':'private','whisperRevision':'approved'}))
            (root/'expected-browser-objects-final.json').write_text(json.dumps({'video.mp4':{'size':'12','sha256':'video'}}))
            contract = root/'infrastructure/private-gce-deployment.contract.json'
            contract.parent.mkdir()
            contract.write_text(json.dumps({'modelCache':{'whisper':{'revision':'approved','files':[{'file':'model.bin','bytes':8,'sha256':'model'}]}}}))
            with patch.object(stage,'verify_generation') as verify:
                stage.verify_readback(root,None,complete=True)
                self.assertEqual([(c.args[2],c.args[3]['sha256']) for c in verify.call_args_list],[('video.mp4','video'),('whisper/model.bin','model')])
                verify.reset_mock()
                contract.write_text(json.dumps({'modelCache':{'whisper':{'revision':'foreign','files':[]}}}))
                with self.assertRaisesRegex(RuntimeError,'WHISPER_REVISION_MISMATCH'):
                    stage.verify_readback(root,None,complete=True)
                verify.assert_not_called()
    def test_composite_transport_requires_pinned_source_and_matching_crc(self):
        wanted = {'size': '64', 'sha256': 'expected', 'md5Hash': 'md5'}
        got = {'name': 'sha256-expected', 'size': '64', 'generation': '7', 'componentCount': 2, 'crc32c': 'crc'}
        source = {**wanted, 'name': got['name'], 'crc32c': 'crc', 'sourceVerified': True}
        self.assertTrue(control.staged_object_matches(got, wanted, source_proof=source))
        for key in source:
            self.assertFalse(control.staged_object_matches(got, wanted, source_proof={**source, key: 'changed'}))
        self.assertFalse(control.staged_object_matches({**got, 'md5Hash': 'wrong'}, wanted, source_proof=source))
        self.assertFalse(control.staged_object_matches({**got, 'crc32c': 'wrong'}, wanted, source_proof=source))

    def test_trickling_body_cannot_outlive_range_deadline(self):
        class Slow:
            elapsed = 0
            def read(self, size):
                self.elapsed += 1
                return b'a'
        response = Slow()
        with self.assertRaisesRegex(RuntimeError, 'MODEL_READBACK_RANGE_DEADLINE'):
            stage.bounded_range_body(response, 100, 3, lambda: response.elapsed)
        self.assertEqual(response.elapsed, 3)

    def test_readback_ranges_are_exact(self):
        self.assertEqual(stage.validate_range(206, 'bytes 2-3/5', b'ab', 2, 3, 5), b'ab')
        for status, header, data in [(200, 'bytes 2-3/5', b'ab'), (206, 'bytes 0-1/5', b'ab'), (206, 'bytes 2-3/5', b'a'), (206, 'bytes 2-3/5', b'abc')]:
            with self.assertRaises(RuntimeError):
                stage.validate_range(status, header, data, 2, 3, 5)

    def test_composite_requires_exact_full_hash_readback(self):
        wanted = {'size': '64', 'sha256': 'expected', 'md5Hash': 'md5'}
        got = {'size': '64', 'generation': '7', 'componentCount': 2, 'crc32c': 'crc'}
        receipt = {**wanted, 'generation': '7', 'crc32c': 'crc'}
        self.assertTrue(control.staged_object_matches(got, wanted, receipt))
        self.assertFalse(control.staged_object_matches(got, wanted))
        for key in receipt:
            self.assertFalse(control.staged_object_matches(got, wanted, {**receipt, key: 'changed'}))
        self.assertTrue(control.staged_object_matches({**got, 'md5Hash': 'md5'}, wanted))

    def test_acknowledged_offset(self):
        self.assertEqual(stage.offset({'Range': 'bytes=0-31'}, 64), 32)
        self.assertEqual(stage.offset({}, 64), 0)
        for value in ['bytes=2-3', 'bytes=0-64', 'garbage']:
            with self.assertRaises(RuntimeError):
                stage.offset({'Range': value}, 64)

    def test_session_origin(self):
        good = 'https://storage.googleapis.com/upload/storage/v1/b/x/o?upload_id=x'
        self.assertEqual(stage.session_url(good), good)
        for value in ['http://storage.googleapis.com/upload/x', 'https://evil.example/upload/x', 'https://storage.googleapis.com/not-upload', 'https://user@storage.googleapis.com/upload/x']:
            with self.assertRaises(RuntimeError):
                stage.session_url(value)


if __name__ == '__main__':
    unittest.main()
