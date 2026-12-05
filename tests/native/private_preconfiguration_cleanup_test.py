import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('guest', Path(__file__).with_name('private_gce_guest.py'))
guest = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guest)


class PreconfigurationCleanupTest(unittest.TestCase):
    def test_interrupted_configuration_preserves_quarantine(self):
        for value in [None, {}, {'services': {}}, {'services': None}]:
            with self.subTest(value=value), self.assertRaisesRegex(
                    RuntimeError, '^PRECONFIGURATION_CACHE_QUARANTINED$'):
                guest.cleanup_container_images(value)

    def test_only_canonical_images_can_reach_existing_ownership_cleanup(self):
        image = 'sha256:' + 'a' * 64
        self.assertEqual(guest.cleanup_container_images({'services': {'api': {'image': image}}}),
                         {'api': image})

    def test_unpinned_or_missing_image_denied(self):
        for value in [None, 'redis:latest', 'sha256:short']:
            with self.subTest(value=value), self.assertRaisesRegex(
                    RuntimeError, '^UNPROVEN_CLEANUP_IMAGES$'):
                guest.cleanup_container_images({'services': {'redis': {'image': value}}})


if __name__ == '__main__':
    unittest.main()
