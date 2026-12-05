"""Residue ownership negatives; no original disk or native mounts are touched."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('residue', Path(__file__).with_name('acceptance_residue.py'))
residue = importlib.util.module_from_spec(spec); spec.loader.exec_module(residue)


class ExpectedCleanSessionTests(unittest.TestCase):
    def test_cleaned_session_requires_absence_not_permission_to_delete(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'prior'
            with patch.object(residue, 'references', return_value=[]): residue.require_clean_session_absent([path], [])
            path.mkdir()
            with self.assertRaisesRegex(RuntimeError, 'EXPECTED_CLEAN_SESSION_RESIDUE'):
                residue.require_clean_session_absent([path], [])
            self.assertTrue(path.is_dir())

    def test_absent_paths_with_retained_loops_or_deleted_file_references_fail_closed(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/'prior'
            with self.assertRaisesRegex(RuntimeError, 'EXPECTED_CLEAN_SESSION_LOOP'):
                residue.require_clean_session_absent([path], [{'back-file': str(path/'scratch.xfs')}])
            with patch.object(residue, 'references', return_value=[{'pid': 42, 'kind': 'file'}]), self.assertRaisesRegex(RuntimeError, 'EXPECTED_CLEAN_SESSION_REFERENCES'):
                residue.require_clean_session_absent([path], [])


@unittest.skipUnless(os.name == 'posix' and os.geteuid() == 0, 'LOCAL_CAPABILITY_UNAVAILABLE: root POSIX ownership')
class ResidueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        parent = Path(self.temp.name); self.root = parent/'owned'; self.root.mkdir(mode=0o700)
        self.data, self.run = parent/'daemon-data', parent/'daemon-run'
        source = self.root/'host/source.py'; source.parent.mkdir(); source.write_bytes(b'source')
        self.manifest = {'sourceFiles': {'source.py': hashlib.sha256(b'source').hexdigest()}, 'executorImage': 'sha256:'+'a'*64}
        (self.root/'manifest.json').write_text(json.dumps(self.manifest))
        (self.root/'bundle.tgz').write_bytes(b'bundle')
        (self.root/'runtime.json').write_text(json.dumps({'root': str(self.root/'xfs'), 'daemonSession': residue.SESSION,
             'projectStart': 1911000000, 'projectCount': 64, 'image': self.manifest['executorImage']}))
        with (self.root/'scratch.xfs').open('wb') as stream: stream.truncate(512*1024**2)
        self.manifest_hash = hashlib.sha256(json.dumps(self.manifest, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        self.bundle_hash = hashlib.sha256(b'bundle').hexdigest()

    def check(self):
        with patch.object(residue, 'BUNDLE', self.bundle_hash), patch.object(residue, 'MANIFEST', self.manifest_hash):
            return residue.validate_tree(self.root, self.data, self.run)

    def test_exact_source_policy_image_identity_is_required(self):
        self.assertEqual(self.check()['image']['bytes'], 512*1024**2)
        (self.root/'host/source.py').write_bytes(b'changed')
        with self.assertRaisesRegex(RuntimeError, 'SOURCE_MISMATCH'): self.check()

    def test_unknown_files_are_not_deletion_authority(self):
        (self.root/'unrelated').write_bytes(b'protected')
        with self.assertRaisesRegex(RuntimeError, 'UNKNOWN_RESIDUE_ENTRY'): self.check()
        self.assertEqual((self.root/'unrelated').read_bytes(), b'protected')

    def test_foreign_certificate_symlink_is_rejected_without_following(self):
        (self.root/'tls').symlink_to('/etc')
        with self.assertRaisesRegex(RuntimeError, 'CERTIFICATE_TARGET'): self.check()

    def test_replaced_daemon_directory_or_missing_source_proof_fails_closed(self):
        self.data.symlink_to(self.root, target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError, 'OWNER_UNPROVEN'): self.check()

    def test_active_run_directory_is_not_silently_deleted(self):
        self.run.mkdir(mode=0o700)
        with self.assertRaisesRegex(RuntimeError, 'UNEXPECTED_OLD_RUNTIME'): self.check()

    def test_manifest_substitution_cannot_authorize_deletion(self):
        (self.root/'manifest.json').write_text('{}')
        with self.assertRaisesRegex(RuntimeError, 'MANIFEST_MISMATCH'): self.check()


if __name__ == '__main__': unittest.main()
