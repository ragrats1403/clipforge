import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('deployment', ROOT / 'scripts/private-deployment.py')
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)
C = shared.contract(ROOT)
RELEASE = json.loads((ROOT / 'infrastructure/releases/private-gce-e2e.lock.json').read_text())
CONTROL = {'applicationImages': {k: v['image'] for k, v in RELEASE['images'].items()},
           'sourceRevisions': {k: v['sourceRevision'] for k, v in RELEASE['images'].items()},
           'supportImages': C['supportImages']}


def fixture():
    services = {}
    volumes = {}
    for name, rule in C['services'].items():
        mounts = copy.deepcopy(rule['mounts'])
        for mount in mounts:
            if mount['type'] == 'volume': volumes[mount['source']] = {}
            else: mount.update(source='/prepared/file', bind={'create_host_path': False})
        services[name] = {'volumes': mounts, 'environment': {'QUEUE_NAMESPACE': 'fixture'}}
    return {'compose': {'name': 'clip-google-staging', 'services': services, 'volumes': volumes,
                        'networks': {k: {'internal': True} for k in C['networks']}},
            'environment': {'QUEUE_NAMESPACE': 'fixture'}}


class DeploymentParityTest(unittest.TestCase):
    def setUp(self):
        self.payload = fixture()
        self.project = 'clip-parity-0123456789ab'
        self.config = shared.normalize_runtime(self.payload, CONTROL, '/private/tls', '/source/Caddyfile', self.project)
        self.images = {k: v['image'] for k, v in self.config['services'].items()}
        self.rows = []
        for i, (name, service) in enumerate(self.config['services'].items()):
            self.rows.append({'Id': format(i + 1, '064x'), 'Image': self.images[name],
                              'Config': {'Labels': {'com.docker.compose.project': self.project,
                                         'com.docker.compose.service': name, 'clipforge.parity.run': 'run'}},
                              'Mounts': [{'Type': m['type'], 'Destination': m['target'],
                                          'Name': self.project + '_' + m['source'] if m['type'] == 'volume' else None,
                                          'Source': m['source'], 'RW': not m.get('read_only', False)}
                                         for m in service['volumes']]})
        self.volumes = [{'Name': self.project + '_' + n, 'Driver': 'local', 'Options': None,
                         'Labels': {'com.docker.compose.project': self.project,
                                    'com.docker.compose.volume': n, 'clipforge.parity.run': 'run'}}
                        for n in self.config['volumes']]

    def check(self, complete=True):
        return shared.verify_inventory(self.config, self.rows, self.volumes, 'run', self.images, complete)

    def test_whole_contract_and_startup_sequence(self):
        self.assertEqual((len(self.config['services']), len(self.config['volumes'])), (12, 10))
        order = sum([shared.services_for(ROOT, k) for k in ['foundation', 'initializers', 'application', 'worker']], [])
        self.assertEqual(len(order), len(set(order)))
        self.assertEqual(set(order), set(self.config['services']))

    def test_model_layout_matches_the_actual_ollama_volume_root(self):
        self.assertEqual(shared.cache_relative('qwen', 'sha256-' + 'a' * 64), 'models/blobs/sha256-' + 'a' * 64)
        self.assertEqual(shared.cache_relative('qwen', '8b'), 'models/manifests/registry.ollama.ai/library/qwen3/8b')
        self.assertIn('/snapshots/' + 'b' * 40 + '/', shared.cache_relative('whisper', 'model.bin', 'b' * 40))
        with self.assertRaises(RuntimeError): shared.cache_relative('qwen', '../foreign')

    def test_missing_repository_alias_uses_only_pinned_cached_content(self):
        seen = []
        def read(value):
            seen.append(value)
            return None if value == 'repo@pinned' else {'Id': 'pinned', 'Os': 'linux', 'Architecture': 'amd64'}
        self.assertEqual(shared.resolve_pinned_image({'source': 'repo@pinned', 'allowed': ['pinned']}, read)['Id'], 'pinned')
        self.assertEqual(seen, ['repo@pinned', 'pinned'])

    def test_unverified_cached_image_never_substitutes_for_a_pin(self):
        with self.assertRaises(RuntimeError):
            shared.resolve_pinned_image({'source': 'repo@pinned', 'allowed': ['pinned']},
                lambda _: {'Id': 'foreign', 'Os': 'linux', 'Architecture': 'amd64'})

    def test_engine_authorization_or_transport_error_is_not_a_cache_miss(self):
        def denied(_): raise RuntimeError('ENGINE_DENIED')
        with self.assertRaisesRegex(RuntimeError, 'ENGINE_DENIED'):
            shared.resolve_pinned_image({'source': 'repo@pinned', 'allowed': ['pinned']}, denied)

    def test_cloud_preflight_requires_matching_complete_executed_parity_proof(self):
        control = {**CONTROL, 'privateInputSha256': 'private-sha'}
        images = {**CONTROL['applicationImages'], **{k: v['configId'] for k, v in CONTROL['supportImages'].items()}}
        receipt = {'applicationComponentsAccepted': True, 'services': 12, 'volumes': 10,
                   'canonicalSha256': 'canonical', 'boundPrivateInputSha256': 'private-sha',
                   'images': images, 'cleanup': True, 'existingResourcesUnchanged': True,
                   'fullStackAccepted': False, 'worker': {'readiness': 'BLOCKED_NATIVE_BROKER',
                       'toolsAndModelReadable': True, 'bootFailureCode': 'MEDIA_ISOLATION_UNAVAILABLE',
                       'brokerConnectCode': 'ECONNREFUSED'}}
        self.assertTrue(shared.validate_parity_receipt(receipt, control, 'canonical')['nativeAcceptanceRequired'])
        for patch in [{'canonicalSha256': 'stale'}, {'services': 11}, {'cleanup': False},
                      {'existingResourcesUnchanged': False}, {'boundPrivateInputSha256': 'other'}]:
            with self.subTest(patch=patch), self.assertRaises(RuntimeError):
                shared.validate_parity_receipt({**receipt, **patch}, control, 'canonical')

    def test_ordinary_or_security_worker_failure_is_not_native_capability_acceptance(self):
        control = {**CONTROL, 'privateInputSha256': 'private-sha'}
        images = {**CONTROL['applicationImages'], **{k: v['configId'] for k, v in CONTROL['supportImages'].items()}}
        receipt = {'applicationComponentsAccepted': True, 'services': 12, 'volumes': 10,
                   'canonicalSha256': 'canonical', 'boundPrivateInputSha256': 'private-sha',
                   'images': images, 'cleanup': True, 'existingResourcesUnchanged': True,
                   'fullStackAccepted': False, 'worker': {'readiness': 'BLOCKED_NATIVE_BROKER',
                       'toolsAndModelReadable': True, 'bootFailureCode': 'MEDIA_ISOLATION_UNAVAILABLE',
                       'brokerConnectCode': 'ERR_TLS_CERT_ALTNAME_INVALID'}}
        with self.assertRaises(RuntimeError): shared.validate_parity_receipt(receipt, control, 'canonical')

    def test_private_mail_names_follow_immutable_application_policy_without_mutating_input(self):
        env = {'DEPLOYMENT_PROFILE': 'private-staging-acceptance', 'POSTGRES_DB': 'clip_private_fixture',
               'DATABASE_URL': 'postgresql://fixture:fixture@postgres:5432/clip_private_fixture',
               'QUEUE_NAMESPACE': 'old-fixture'}
        normalized = shared.normalize_environment(env)
        self.assertEqual(normalized['POSTGRES_DB'], 'clip_google_staging')
        self.assertEqual(normalized['QUEUE_NAMESPACE'], 'clip-google-staging')
        self.assertEqual(env['POSTGRES_DB'], 'clip_private_fixture')

    def test_private_mail_normalization_never_redirects_a_production_or_remote_database(self):
        for url, db in [('postgresql://u:p@production:5432/clip_private_test', 'clip_private_test'),
                        ('postgresql://u:p@postgres:5432/production', 'production')]:
            with self.subTest(url=url), self.assertRaises(RuntimeError):
                shared.normalize_environment({'DEPLOYMENT_PROFILE': 'private-staging-acceptance',
                    'POSTGRES_DB': db, 'DATABASE_URL': url})

    def test_storage_binding_reaches_caddy_and_all_initializers(self):
        self.payload['environment'].update(S3_BUCKET='isolated-bucket', S3_ACCESS_KEY_ID='fixture-key',
                                           S3_SECRET_ACCESS_KEY='fixture-secret')
        config = shared.normalize_runtime(self.payload, CONTROL, '/tls', '/Caddyfile')
        self.assertEqual(config['services']['proxy']['environment']['S3_BUCKET'], 'isolated-bucket')
        self.assertEqual(config['services']['minio-init']['environment']['S3_BUCKET'], 'isolated-bucket')
        self.assertEqual(config['services']['minio']['environment']['MINIO_ROOT_USER'], 'fixture-key')

    def test_cloud_and_local_use_identical_normalization(self):
        cloud = shared.normalize_runtime(self.payload, CONTROL, '/run/tls', '/packet/Caddyfile')
        self.assertEqual(shared.parity_projection(cloud, self.images, {}, cloud['name'], ''),
                         shared.parity_projection(self.config, self.images, {}, self.project, 'run'))

    def test_quota_drift_not_projected_away(self):
        other = copy.deepcopy(self.config)
        other['services']['worker']['mem_limit'] = '1'
        a = shared.parity_projection(self.config, self.images, {}, self.project, 'run')
        b = shared.parity_projection(other, self.images, {}, self.project, 'run')
        self.assertEqual(shared.parity_differences(a, b), ['/services/worker/mem_limit'])

    def test_complete_owned_inventory(self):
        self.assertEqual(self.check(), {'containers': 12, 'volumes': 10, 'ownershipProven': True})

    def test_incomplete_inventory_denied_but_proven_interrupted_subset_can_clean(self):
        self.rows.pop()
        self.volumes.pop()
        with self.assertRaises(RuntimeError): self.check()
        self.assertTrue(self.check(False)['ownershipProven'])

    def test_duplicate_container_denied(self):
        self.rows.append(copy.deepcopy(self.rows[0]))
        with self.assertRaises(RuntimeError): self.check()

    def test_interrupted_listing_cannot_hide_attached_volume(self):
        self.volumes = [v for v in self.volumes if not v['Name'].endswith('_minio-data')]
        with self.assertRaises(RuntimeError): self.check(False)

    def test_foreign_volume_denied_before_cleanup_even_if_incomplete(self):
        self.volumes[0]['Labels']['clipforge.parity.run'] = 'someone-else'
        for complete in [True, False]:
            with self.subTest(complete=complete), self.assertRaises(RuntimeError): self.check(complete)

    def test_extra_unidentified_volume_denied(self):
        self.volumes.append({'Name': self.project + '_unknown'})
        with self.assertRaises(RuntimeError): self.check(False)

    def test_wrong_image_denied(self):
        self.rows[0]['Image'] = 'foreign'
        with self.assertRaises(RuntimeError): self.check()

    def test_missing_caddy_data_or_config_mount_denied(self):
        proxy = next(x for x in self.rows if x['Config']['Labels']['com.docker.compose.service'] == 'proxy')
        proxy['Mounts'] = [m for m in proxy['Mounts'] if m['Destination'] != '/config']
        with self.assertRaises(RuntimeError): self.check()

    def test_anonymous_initializer_mount_denied(self):
        item = next(x for x in self.rows if x['Config']['Labels']['com.docker.compose.service'] == 'minio-init')
        item['Mounts'][0]['Name'] = 'anonymous'
        with self.assertRaises(RuntimeError): self.check()

    def test_bind_write_or_source_drift_denied(self):
        item = next(x for x in self.rows if x['Config']['Labels']['com.docker.compose.service'] == 'proxy')
        mount = next(x for x in item['Mounts'] if x['Type'] == 'bind')
        mount['RW'] = True
        with self.assertRaises(RuntimeError): self.check()
        mount['RW'] = False
        mount['Source'] = '/foreign/file'
        with self.assertRaises(RuntimeError): self.check()

    def test_public_transport_never_erased(self):
        self.config['services']['proxy']['ports'] = [{'host_ip': '0.0.0.0', 'target': 443, 'published': '18443'}]
        with self.assertRaises(RuntimeError):
            shared.parity_projection(self.config, self.images, {}, self.project, 'run')

    def test_unknown_bind_and_external_volume_never_resolved(self):
        self.payload['compose']['volumes']['postgres-data']['external'] = True
        with self.assertRaises(RuntimeError): shared.normalize_runtime(self.payload, CONTROL, '/tls', '/Caddyfile')

    def test_database_checksum_uses_actual_image_bytes_not_normalized_checkout(self):
        raw = hashlib.sha256(b'SELECT 1;\r\n').hexdigest()
        lf = hashlib.sha256(b'SELECT 1;\n').hexdigest()
        bundled = {str(i): {'raw': raw, 'lf': lf} for i in range(24)}
        source = {str(i): lf for i in range(24)}
        rows = [str(i) + '|' + raw + '|t' for i in range(24)]
        self.assertEqual(shared.verify_migration_bytes(bundled, source, rows), 24)
        with self.assertRaises(RuntimeError):
            shared.verify_migration_bytes(bundled, source, [str(i) + '|' + lf + '|t' for i in range(24)])

    def test_incomplete_or_rolled_back_migrations_denied(self):
        bundled = {str(i): {'raw': 'raw', 'lf': 'lf'} for i in range(24)}
        source = {str(i): 'lf' for i in range(24)}
        for rows in [[str(i) + '|raw|t' for i in range(23)],
                     [str(i) + '|raw|' + ('f' if i == 0 else 't') for i in range(24)]]:
            with self.subTest(rows=rows), self.assertRaises(RuntimeError):
                shared.verify_migration_bytes(bundled, source, rows)
        self.payload = fixture()
        self.payload['compose']['services']['proxy']['volumes'][0]['target'] = '/etc/shadow'
        with self.assertRaises(RuntimeError): shared.normalize_runtime(self.payload, CONTROL, '/tls', '/Caddyfile')


if __name__ == '__main__':
    unittest.main()
