import hashlib
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    'firewall_diff', Path(__file__).resolve().parents[2] / 'scripts/private-gce-firewall-diff.py')
firewall = importlib.util.module_from_spec(spec)
spec.loader.exec_module(firewall)


class FirewallDiffTests(unittest.TestCase):
    def setUp(self):
        self.rule = {'network': 'private', 'name': 'iap', 'disabled': False,
                     'sourceRanges': ['35.235.240.0/20', '192.0.2.0/24'],
                     'allowed': [{'IPProtocol': 'tcp', 'ports': ['22', '2222']}]}
        self.baseline = [self.rule]
        self.pin = hashlib.sha256(firewall.canonical(self.baseline).encode()).hexdigest()

    def test_diagnostic_uses_the_exact_controller_pin(self):
        controller = Path(__file__).resolve().parents[2] / 'scripts/private-gce-control.py'
        self.assertEqual(len(firewall.PINNED_SHA256), 64)
        self.assertIn(f"=='{firewall.PINNED_SHA256}','FIREWALL_CHANGED'", controller.read_text(encoding='utf-8'))

    def test_ordering_is_semantically_irrelevant(self):
        live = [{**self.rule, 'sourceRanges': list(reversed(self.rule['sourceRanges']))}]
        self.assertEqual(firewall.compare(self.baseline, live, self.pin), [])

    def test_distinguishes_metadata_from_policy_fields(self):
        live = [{**self.rule, 'description': 'updated', 'disabled': True,
                 'targetServiceAccounts': ['different']}]
        result = firewall.compare(self.baseline, live, self.pin)
        self.assertEqual({r['field']: r['policyReview'] for r in result},
                         {'description': False, 'disabled': True, 'targetServiceAccounts': True})

    def test_refuses_unverified_baseline_and_duplicate_identity(self):
        with self.assertRaisesRegex(ValueError, 'UNVERIFIED_FIREWALL_BASELINE'):
            firewall.compare(self.baseline, self.baseline)
        with self.assertRaisesRegex(ValueError, 'DUPLICATE_FIREWALL_IDENTITY'):
            firewall.compare(self.baseline, [self.rule, self.rule], self.pin)
        self.assertTrue(firewall.compare(self.baseline, [], self.pin)[0]['policyReview'])
