"""Shared, side-effect-free resolution and inventory for local/native deployment."""
import copy
import hashlib
import json
import re
import urllib.parse
from pathlib import Path


def need(value, code):
    if not value:
        raise RuntimeError(code)


def contract(root):
    return json.loads((Path(root) / 'infrastructure/private-gce-deployment.contract.json').read_text())


def services_for(root, stage):
    return contract(root)['startup'][stage]


def resolve_pinned_image(entry, read):
    for reference in dict.fromkeys([entry['source'], *entry['allowed']]):
        item = read(reference)
        if item is None: continue
        need(item['Id'] in entry['allowed'] and item['Os'] == 'linux' and
             item['Architecture'] == 'amd64', 'IMMUTABLE_IMAGE_IDENTITY_MISMATCH')
        return item
    raise RuntimeError('PINNED_LOCAL_IMAGE_MISSING')


def cache_relative(kind, name, revision=None):
    if kind == 'qwen':
        if name == '8b': return 'models/manifests/registry.ollama.ai/library/qwen3/8b'
        need(re.fullmatch(r'sha256-[a-f0-9]{64}', name), 'UNREVIEWED_MODEL_CACHE_OBJECT')
        return 'models/blobs/' + name
    if kind == 'whisper':
        need(name in ['config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt'] and
             isinstance(revision, str) and re.fullmatch('[a-f0-9]{40}', revision),
             'UNREVIEWED_MODEL_CACHE_OBJECT')
        return 'hub/models--Systran--faster-whisper-base.en/snapshots/' + revision + '/' + name
    raise RuntimeError('UNREVIEWED_MODEL_CACHE_KIND')


def normalize_environment(environment):
    value = copy.deepcopy(environment)
    rule = contract(Path(__file__).resolve().parents[1])['environment']
    if value.get('DEPLOYMENT_PROFILE') == rule['privateMailProfile']:
        url = urllib.parse.urlsplit(value['DATABASE_URL'])
        need(url.hostname == 'postgres' and url.port == 5432 and
             url.path == '/' + value['POSTGRES_DB'] and
             (value['POSTGRES_DB'] == rule['databaseName'] or
              re.fullmatch(r'clip_(?:prisma|private|e2e|staging)[a-zA-Z0-9_]*', value['POSTGRES_DB'])),
             'ISOLATED_DATABASE_BINDING_REQUIRED')
        value['POSTGRES_DB'] = rule['databaseName']
        value['DATABASE_URL'] = urllib.parse.urlunsplit(url._replace(path='/' + rule['databaseName']))
        value['QUEUE_NAMESPACE'] = rule['queueNamespace']
    return value


def normalize_runtime(payload, control, tls_root, caddyfile, project='clip-google-staging', image_refs=None):
    need(project == 'clip-google-staging' or re.fullmatch(r'clip-parity-[a-f0-9]{12}', project),
         'UNPROVEN_DEPLOYMENT_PROJECT')
    config = copy.deepcopy(payload['compose'])
    env = normalize_environment(payload['environment'])
    canonical = {**control['applicationImages'],
                 **{k: v['configId'] for k, v in control['supportImages'].items()},
                 'minio-init': control['supportImages']['minio']['configId']}
    need(set(config['services']) == set(canonical), 'COMPLETE_DEPLOYMENT_REQUIRED')
    references = image_refs or canonical
    need(set(references) == set(canonical), 'COMPLETE_IMAGE_BINDINGS_REQUIRED')
    config['name'] = project
    for logical, value in config['volumes'].items():
        need(not (value or {}).get('external') and
             (value or {}).get('name', 'clip-google-staging_' + logical) ==
             'clip-google-staging_' + logical, 'FOREIGN_VOLUME_DENIED')
        value = config['volumes'][logical] = value or {}
        value['name'] = project + '_' + logical
    for logical, value in config['networks'].items():
        need(value.get('internal') is True and not value.get('external'), 'PUBLIC_NETWORK_DENIED')
        value['name'] = project + '_' + logical
    for name, service in config['services'].items():
        need(not service.get('profiles'), 'INACTIVE_SERVICE_IN_DEPLOYMENT')
        service.pop('build', None)
        service.pop('env_file', None)
        service['image'] = references[name]
        for mount in service.get('volumes', []):
            if mount['type'] != 'bind':
                continue
            target = mount['target']
            if target == '/etc/caddy/Caddyfile':
                mount['source'] = str(caddyfile)
            elif target.startswith(('/run/private-e2e-tls/', '/run/clipforge-media/')):
                basename = target.rsplit('/', 1)[1]
                need(basename in ['ca.crt', 'worker.crt', 'worker.key', 'frontend.crt', 'frontend.key'],
                     'UNREVIEWED_BIND_MOUNT')
                mount['source'] = str(Path(tls_root) / basename)
            else:
                raise RuntimeError('UNREVIEWED_BIND_MOUNT')
            need(mount.get('read_only') is True and
                 mount.get('bind', {}).get('create_host_path') is False, 'UNSAFE_BIND_MOUNT')
    for name in ['api', 'worker', 'migrate']:
        service = config['services'][name]
        service['environment'] = {k: env.get(k, v) for k, v in service.get('environment', {}).items()}
        service['environment']['BUILD_COMMIT'] = control['sourceRevisions'][name]
    for key in ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB']:
        if key in env: config['services']['postgres'].setdefault('environment', {})[key] = env[key]
    for target, key in [('MINIO_ROOT_USER', 'S3_ACCESS_KEY_ID'), ('MINIO_ROOT_PASSWORD', 'S3_SECRET_ACCESS_KEY')]:
        if key in env: config['services']['minio'].setdefault('environment', {})[target] = env[key]
    for key in ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']:
        if key in env: config['services']['minio-init'].setdefault('environment', {})[key] = env[key]
    if 'S3_BUCKET' in env:
        config['services']['proxy'].setdefault('environment', {})['S3_BUCKET'] = env['S3_BUCKET']
    config['services']['migrate']['environment']['PRISMA_SCHEMA_ENGINE_BINARY'] = '/opt/clipforge/schema-engine'
    config['services']['staging-whisper']['environment']['HF_HUB_OFFLINE'] = '1'
    return config


def verify_inventory(config, containers, volumes, run, expected_images, complete=True):
    """Validate the whole scoped graph before a caller can clean anything."""
    project = config['name']
    expected = {project + '_' + logical: logical for logical in config['volumes']}
    need(len(volumes) == len({x.get('Name') for x in volumes}), 'INCOMPLETE_VOLUME_INVENTORY')
    need(set(x.get('Name') for x in volumes).issubset(expected), 'FOREIGN_VOLUME_DENIED')
    if complete:
        need(set(x.get('Name') for x in volumes) == set(expected), 'INCOMPLETE_VOLUME_INVENTORY')
    for volume in volumes:
        labels = volume.get('Labels') or {}
        need(labels.get('com.docker.compose.project') == project and
             labels.get('com.docker.compose.volume') == expected[volume['Name']] and
             labels.get('clipforge.parity.run') == run and volume.get('Driver') == 'local' and
             not volume.get('Options'), 'FOREIGN_VOLUME_DENIED')
    seen = set()
    identities = set()
    for item in containers:
        labels = item.get('Config', {}).get('Labels') or {}
        name = labels.get('com.docker.compose.service')
        cid = item.get('Id')
        need(isinstance(cid, str) and re.fullmatch('[a-f0-9]{64}', cid) and
             cid not in identities and name not in seen, 'INCOMPLETE_CONTAINER_INVENTORY')
        need(name in config['services'] and labels.get('com.docker.compose.project') == project and
             labels.get('clipforge.parity.run') == run and item.get('Image') == expected_images[name],
             'FOREIGN_CONTAINER_DENIED')
        seen.add(name)
        identities.add(cid)
        actual = {(m['Destination'], m.get('Name')) for m in item.get('Mounts', []) if m['Type'] == 'volume'}
        need(all(m.get('Name') in {v['Name'] for v in volumes}
                 for m in item.get('Mounts', []) if m['Type'] == 'volume'),
             'INCOMPLETE_CONTAINER_VOLUME_GRAPH')
        wanted = {(m['target'], project + '_' + m['source'])
                  for m in config['services'][name].get('volumes', []) if m['type'] == 'volume'}
        need(actual == wanted, 'INCOMPLETE_CONTAINER_VOLUME_GRAPH')
        mounts = item.get('Mounts', [])
        requested = config['services'][name].get('volumes', [])
        need(len(mounts) == len(requested), 'INCOMPLETE_CONTAINER_MOUNT_INVENTORY')
        for mount in requested:
            matches = [v for v in mounts if v.get('Destination') == mount['target']]
            need(len(matches) == 1 and matches[0]['Type'] == mount['type'] and
                 matches[0].get('RW') == (not mount.get('read_only', False)),
                 'CONTAINER_MOUNT_CONTRACT_MISMATCH')
            if mount['type'] == 'bind':
                need(bind_identity(matches[0]['Source']) == bind_identity(mount['source']),
                     'CONTAINER_BIND_SOURCE_MISMATCH')
    if complete:
        need(seen == set(config['services']), 'INCOMPLETE_CONTAINER_INVENTORY')
    return {'containers': len(containers), 'volumes': len(volumes), 'ownershipProven': True}


def bind_identity(value):
    value = value.replace('\\', '/')
    if re.match(r'^[a-zA-Z]:/', value):
        return '/run/desktop/mnt/host/' + value[0].lower() + value[2:]
    return value


def parity_projection(config, image_bindings, environment, project, run):
    """Erase only reviewed target addresses/identities, never deployment behavior."""
    value = copy.deepcopy(config)
    value['name'] = 'clip-google-staging'
    variable = {'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'DATABASE_URL',
                'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'QUEUE_NAMESPACE', 'WORKER_ID',
                'MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD'}
    for logical, volume in value['volumes'].items():
        volume['name'] = 'clip-google-staging_' + logical
        volume.get('labels', {}).pop('clipforge.parity.run', None)
        if not volume.get('labels'): volume.pop('labels', None)
    for logical, network in value['networks'].items():
        network['name'] = 'clip-google-staging_' + logical
        network.get('labels', {}).pop('clipforge.parity.run', None)
        if not network.get('labels'): network.pop('labels', None)
    for name, service in value['services'].items():
        service['image'] = image_bindings[name]
        service.get('labels', {}).pop('clipforge.parity.run', None)
        if not service.get('labels'): service.pop('labels', None)
        ports = service.pop('ports', [])
        for port in ports:
            need(name in ['proxy', 'private-staging-mailpit'] and isinstance(port, dict) and
                 port.get('host_ip') == '127.0.0.1' and port.get('target') == (443 if name == 'proxy' else 8025) and
                 str(port.get('published')) in ['0', '18443' if name == 'proxy' else '18025'], 'UNREVIEWED_LOCAL_PORT')
        if name == 'worker': service['extra_hosts'] = ['media-broker.internal:<owned-private-gateway>']
        for key in ['APP_ENV_FILE', 'PRIVATE_E2E_TLS_ROOT', 'MEDIA_CLIENT_CA_PATH', 'MEDIA_CLIENT_CERT_PATH', 'MEDIA_CLIENT_KEY_PATH']:
            if key in service.get('environment', {}): service['environment'][key] = '<protected:' + key + '>'
        for key in variable:
            if key in service.get('environment', {}): service['environment'][key] = '<isolated-' + key + '>'
        for mount in service.get('volumes', []):
            if mount['type'] == 'bind': mount['source'] = '<protected-bind:' + mount['target'] + '>'
    return value


def parity_differences(left, right, path=''):
    """Return field paths only; never emit credentials or private values."""
    if isinstance(left, dict) and isinstance(right, dict):
        return [p for key in sorted(set(left) | set(right))
                for p in (parity_differences(left[key], right[key], path + '/' + key)
                          if key in left and key in right else [path + '/' + key])]
    if isinstance(left, list) and isinstance(right, list) and len(left) == len(right):
        return [p for i, (a, b) in enumerate(zip(left, right))
                for p in parity_differences(a, b, path + '/' + str(i))]
    return [] if left == right else [path]


def verify_migration_bytes(bundled, source_lf, rows):
    # Prisma stores checksums of actual image bytes, including CRLF. Normalized
    # hashes establish checkout parity only; they are not database checksums.
    need(len(bundled) == len(source_lf) == len(rows) == 24 and
         {k: v['lf'] for k, v in bundled.items()} == source_lf,
         'MIGRATION_SOURCE_PARITY_MISMATCH')
    actual = {v.split('|')[0]: v.split('|')[1] for v in rows if v.endswith('|t')}
    need(actual == {k: v['raw'] for k, v in bundled.items()}, 'MIGRATION_CHECKSUM_MISMATCH')
    return 24


def validate_parity_receipt(receipt, control, canonical_sha):
    images = {**control['applicationImages'],
              **{k: v['configId'] for k, v in control['supportImages'].items()}}
    need(receipt.get('applicationComponentsAccepted') is True and
         receipt.get('services') == 12 and receipt.get('volumes') == 10 and
         receipt.get('canonicalSha256') == canonical_sha and
         receipt.get('boundPrivateInputSha256') == control['privateInputSha256'] and
         receipt.get('images') == images and receipt.get('cleanup') is True and
         receipt.get('existingResourcesUnchanged') is True, 'LOCAL_PARITY_PROOF_REQUIRED')
    if not receipt.get('fullStackAccepted'):
        worker = receipt.get('worker', {})
        need(worker.get('readiness') == 'BLOCKED_NATIVE_BROKER' and
             worker.get('toolsAndModelReadable') is True and
             worker.get('bootFailureCode') == 'MEDIA_ISOLATION_UNAVAILABLE' and
             worker.get('brokerConnectCode') in ['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT'],
             'UNCLASSIFIED_LOCAL_READINESS_FAILURE')
    return {'applicationComponentsAccepted': True, 'nativeAcceptanceRequired': True}
