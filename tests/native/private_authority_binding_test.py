import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    'authority', Path(__file__).resolve().parents[2] / 'scripts/private-gce-authority.py')
authority = importlib.util.module_from_spec(spec)
spec.loader.exec_module(authority)


class RetainedAuthorityTest(unittest.TestCase):
    def setUp(self):
        self.prior = {'session': 'b1d18195201e90e3',
                      'authorityGroup': 'a3e68d967ec156cd',
                      'bucket': 'clipforge-e2e-a3e68d967ec156cd',
                      'applicationImages': {'migrate': 'pinned'},
                      'runtimePolicy': {'memoryBytes': 268435456},
                      'supportImages': {k: {'configId': k} for k in
                                        ['postgres', 'minio', 'redis', 'proxy', 'ollama',
                                         'staging-whisper', 'private-staging-mailpit']},
                      'rehydratedMediaCache': True,
                      'rejectedSupportImageIds': ['redis', 'proxy', 'ollama',
                                                 'staging-whisper', 'private-staging-mailpit'],
                      'nativeRuntimeObject': 'pinned.tar.gz',
                      'whisperRevision': 'pinned'}
        self.candidate = copy.deepcopy(self.prior)
        self.candidate.update(authorityGroup='c445a70d6c07a12f',
                              bucket='clipforge-e2e-c445a70d6c07a12f')
        self.native = {'session': self.prior['session'],
                       'authorityGroup': self.prior['authorityGroup'],
                       'quiescent': True}

    def test_proven_prior_owner_corrects_only_continuation_metadata(self):
        before = copy.deepcopy(self.candidate)
        result = authority.bind_retained_authority(self.candidate, self.prior, self.native)
        self.assertEqual(result, {k: self.prior[k] for k in
                                  ['authorityGroup', 'bucket', 'rehydratedMediaCache',
                                   'rejectedSupportImageIds']})
        self.assertEqual(self.candidate, before)

    def test_foreign_or_missing_owner_denied(self):
        for group in [None, 'c445a70d6c07a12f']:
            with self.subTest(group=group), self.assertRaises(RuntimeError):
                authority.bind_retained_authority(self.candidate, self.prior,
                                                  {**self.native, 'authorityGroup': group})

    def test_session_mismatch_denied(self):
        with self.assertRaises(RuntimeError):
            authority.bind_retained_authority(self.candidate, self.prior,
                                              {**self.native, 'session': '0' * 16})

    def test_incomplete_or_interrupted_proof_denied(self):
        for proof in [{}, {**self.native, 'quiescent': False}]:
            with self.subTest(proof=proof), self.assertRaises(RuntimeError):
                authority.bind_retained_authority(self.candidate, self.prior, proof)

    def test_artifact_and_security_drift_denied(self):
        for field in ['applicationImages', 'runtimePolicy', 'supportImages',
                      'nativeRuntimeObject', 'whisperRevision']:
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                authority.bind_retained_authority({**self.candidate, field: None},
                                                  self.prior, self.native)

    def test_foreign_staging_binding_denied(self):
        with self.assertRaises(RuntimeError):
            authority.bind_retained_authority(self.candidate,
                                              {**self.prior, 'bucket': 'foreign'}, self.native)

    def test_missing_or_interrupted_restoration_metadata_denied(self):
        for patch in [{'rehydratedMediaCache': None}, {'rejectedSupportImageIds': None},
                      {'rejectedSupportImageIds': ['redis']},
                      {'rejectedSupportImageIds': self.prior['rejectedSupportImageIds'] * 2}]:
            with self.subTest(patch=patch), self.assertRaises(RuntimeError):
                authority.bind_retained_authority(self.candidate,
                                                  {**self.prior, **patch}, self.native)

    def test_foreign_rejected_image_denied(self):
        with self.assertRaises(RuntimeError):
            authority.bind_retained_authority(
                self.candidate, {**self.prior, 'rejectedSupportImageIds': ['foreign']}, self.native)

    def test_complete_prestart_binding_and_stale_candidate_rejection(self):
        contracts = [{'daemonKind': k, 'session': self.prior['session'],
                      'authorityGroup': self.prior['authorityGroup']}
                     for k in ['application', 'media']]
        with self.assertRaises(RuntimeError):
            authority.validate_retained_continuation(self.candidate, self.prior,
                                                     self.native, contracts)
        self.assertEqual(authority.validate_retained_continuation(
            self.prior, self.prior, self.native, contracts)['authorityGroup'],
            self.prior['authorityGroup'])

    def test_incomplete_or_foreign_inventory_contracts_denied(self):
        for contracts in [[], [{'daemonKind': 'application'}],
                          [{'daemonKind': k, 'session': self.prior['session'],
                            'authorityGroup': 'foreign'} for k in ['application', 'media']]]:
            with self.subTest(contracts=contracts), self.assertRaises(RuntimeError):
                authority.validate_retained_continuation(self.prior, self.prior,
                                                         self.native, contracts)


if __name__ == '__main__':
    unittest.main()
