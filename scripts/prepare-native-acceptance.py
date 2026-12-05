"""Prepare a private acceptance artifact from current builds and cached Linux deps.

No repository manifests, credentials, release locks or cloud resources are changed.
Run after targeted package/worker builds. Output must be outside the repository.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import posixpath
import subprocess
import tarfile
import gzip
import shutil
import os

REPO = Path(__file__).resolve().parents[1]


def run(args, **options):
    options.setdefault('timeout', 180)
    return subprocess.run(args, check=True, **options)


def capture(args):
    return subprocess.check_output(args, timeout=60)


def application_sources():
    files = [REPO/'pnpm-lock.yaml', REPO/'tests/native/acceptance-client.mjs', REPO/'tests/native/acceptance-media.mjs', REPO/'tests/native/acceptance-diagnostics.mjs', REPO/'tests/native/acceptance-fixtures.mjs']
    files.append(REPO/'tests/integration/fixtures/derived-media.ts')
    for base in ['workers/jobs', *['packages/'+name for name in ('config', 'database', 'shared', 'storage', 'video-engine', 'queue', 'caption-engine', 'reframe-engine')]]:
        root = REPO/base
        files.extend(path for path in root.rglob('*') if path.is_file() and
                     not any(part in ('node_modules', 'dist', '.generated') for part in path.relative_to(root).parts) and
                     (path.suffix in ('.ts', '.json', '.prisma', '.sql') or path.name == 'migration_lock.toml'))
    return {path.relative_to(REPO).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(set(files))}


def safe(member):
    name = member.name
    if name.startswith('/') or '..' in PurePosixPath(name).parts or member.isdev() or member.isfifo():
        raise RuntimeError('UNSAFE_ARTIFACT_MEMBER')
    if member.issym() or member.islnk():
        target = posixpath.normpath(posixpath.join(posixpath.dirname(name), member.linkname)) if member.issym() else member.linkname
        if target.startswith('/') or not (target == 'app' or target.startswith('app/')):
            raise RuntimeError('UNSAFE_ARTIFACT_LINK')
    member.uid = member.gid = 0
    member.uname = member.gname = 'root'
    member.mode &= ~0o022
    return member


def archive_image_identity(archive, source_id):
    """Bind a containerd index/manifest ID to the classic-store config digest."""
    def blob(identity):
        if not __import__('re').fullmatch(r'sha256:[a-f0-9]{64}', identity):
            raise RuntimeError('ARCHIVE_IMAGE_DIGEST_INVALID')
        data = archive.extractfile('blobs/sha256/'+identity.split(':')[1]).read()
        if 'sha256:'+hashlib.sha256(data).hexdigest() != identity:
            raise RuntimeError('ARCHIVE_IMAGE_DIGEST_MISMATCH')
        return data
    descriptor = json.loads(blob(source_id))
    if 'manifests' in descriptor:
        candidates = [m for m in descriptor['manifests'] if m.get('platform', {}).get('os') == 'linux' and
                      m.get('platform', {}).get('architecture') == 'amd64']
        if len(candidates) != 1:
            raise RuntimeError('ARCHIVE_IMAGE_PLATFORM_AMBIGUOUS')
        descriptor = json.loads(blob(candidates[0]['digest']))
    identity = descriptor['config']['digest']
    config = json.loads(blob(identity))
    if config.get('os') != 'linux' or config.get('architecture') != 'amd64':
        raise RuntimeError('ARCHIVE_IMAGE_PLATFORM_MISMATCH')
    return identity, config


def split_transfer_bundle(bundle, output, chunk_bytes=None):
    bundle, output = Path(bundle), Path(output)
    size = bundle.stat().st_size
    if not 0 < size <= 384*1024**2:
        raise RuntimeError('TRANSFER_BUNDLE_SIZE_INVALID')
    if chunk_bytes is not None and (not isinstance(chunk_bytes, int) or not 65536 <= chunk_bytes <= 8*1024**2):
        raise RuntimeError('TRANSFER_CHUNK_SIZE_INVALID')
    chunk_size = chunk_bytes or (size+3)//4
    count = (size+chunk_size-1)//chunk_size
    digest, parts = hashlib.sha256(), []
    with bundle.open('rb') as source:
        for index in range(count):
            data = source.read(chunk_size)
            if not data: raise RuntimeError('TRANSFER_BUNDLE_TRUNCATED')
            name = 'bundle.part'+str(index)
            with (output / name).open('xb') as target: target.write(data)
            digest.update(data)
            parts.append({'name': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
        if source.read(1): raise RuntimeError('TRANSFER_BUNDLE_GREW')
    plan = {'bundleSha256': digest.hexdigest(), 'bundleBytes': size, 'parts': parts}
    if chunk_bytes is not None: plan.update(version=2, chunkBytes=chunk_bytes)
    with (output / 'transfer-plan.json').open('x') as target: json.dump(plan, target, indent=2)
    return plan


def prepare_executor_refresh(manifest, image, output):
    """Explicit offline rebuild path; never accept changed executor source alone."""
    inspected = json.loads(capture(['docker', 'image', 'inspect', image]))[0]
    source_id = inspected['Id']
    if inspected['Os'] != 'linux' or inspected['Architecture'] != 'amd64' or inspected['Config'].get('User') != '65534:65534':
        raise RuntimeError('EXECUTOR_IMAGE_PLATFORM_OR_USER_MISMATCH')
    if inspected['Config'].get('Entrypoint') != ['python3', '-B', '/opt/executor/executor.py']:
        raise RuntimeError('EXECUTOR_IMAGE_ENTRYPOINT_MISMATCH')
    files = {'/opt/executor/executor.py': 'workers/media-isolation/executor.py',
             '/opt/executor/media_operations.py': 'workers/media-isolation/media_operations.py',
             '/opt/executor/fonts/fonts.conf': 'workers/media-isolation/fonts.conf',
             '/opt/executor/p3.py': 'prototypes/native-xfs/verify.py'}
    probe = 'import hashlib,json,pathlib;print(json.dumps({p:hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest() for p in '+repr(list(files))+'}))'
    actual = json.loads(capture(['docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--memory', '67108864', '--pids-limit', '16',
        '--entrypoint', 'python3', source_id, '-B', '-c', probe]))
    sources = {name: hashlib.sha256((REPO/name).read_bytes()).hexdigest() for name in files.values()}
    if any(actual.get(path) != sources[name] for path, name in files.items()):
        raise RuntimeError('EXECUTOR_SOURCE_HASH_MISMATCH')
    original = next(row for row in manifest['images'] if row['role'] == 'executor')
    base = json.loads(capture(['docker', 'image', 'inspect', original['sourceStoreId']]))[0]
    if inspected['RootFS']['Layers'][:-1] != base['RootFS']['Layers']:
        raise RuntimeError('EXECUTOR_BASE_LAYERS_CHANGED')
    archive_path = Path(output)/'replacement-images.tar'
    fixture_refs = [row['sourceStoreId'] for row in manifest['images'] if row['role'] != 'executor']
    run(['docker', 'save', '-o', str(archive_path), source_id, *fixture_refs])
    with tarfile.open(archive_path) as archive:
        identity, config = archive_image_identity(archive, source_id)
        entry = next(row for row in json.load(archive.extractfile('manifest.json'))
                     if identity.split(':')[1] in row['Config'])
        with tarfile.open(fileobj=archive.extractfile(entry['Layers'][-1])) as layer:
            previous = manifest.get('executorSourceFiles', manifest['sourceFiles'])
            expected = {path.removeprefix('/'): sources[name] for path, name in files.items()
                        if sources[name] != previous.get(name)}
            verify_executor_overlay(layer, expected)
        images = [dict(row) for row in manifest['images']]
        for row in images:
            if row['role'] == 'executor':
                row.update(id=identity, configDigest=identity, sourceStoreId=source_id,
                           entrypoint=config['config']['Entrypoint'], command=config['config'].get('Cmd'), repoDigests=[])
            else:
                observed, _ = archive_image_identity(archive, row['sourceStoreId'])
                if observed != row['id']: raise RuntimeError('FIXTURE_IMAGE_CHANGED')
    return {'archivePath': str(archive_path), 'archiveSha256': hashlib.sha256(archive_path.read_bytes()).hexdigest(),
            'images': images, 'executorImage': identity, 'executorSourceFiles': sources,
            'threadPolicy': {'id': 'musl-pthread-exact-flags-v1', 'cloneFlags': '0x7d0f00',
                             'clone3': 'EPERM; not used by pinned musl', 'ffprobePolicyUnchanged': True}}


def verify_executor_overlay(layer, expected):
    regular = [member for member in layer if not member.isdir()]
    names = [member.name.removeprefix('./') for member in regular]
    allowed = {'opt/executor/executor.py', 'opt/executor/media_operations.py'}
    if not expected or not set(expected).issubset(allowed) or len(names) != len(set(names)) or set(names) != set(expected) or any(
            not member.isfile() or hashlib.sha256(layer.extractfile(member).read()).hexdigest() != expected[name]
            for member, name in zip(regular, names)):
        raise RuntimeError('EXECUTOR_OVERLAY_NOT_SOURCE_ONLY')


def refresh_host_bundle(source, expected_sha256, output, bridge_receipt=None, executor_receipt=None):
    """Deterministically replace host sources in a hash-verified cached bundle.

    Allows Cloud Shell to reconstruct the exact reviewed bytes from its existing
    bundle plus a small source packet; no repeated329MB upload or registry access.
    """
    source, output = Path(source), Path(output)
    if hashlib.sha256(source.read_bytes()).hexdigest() != expected_sha256:
        raise RuntimeError('REUSE_BUNDLE_HASH_MISMATCH')
    with tarfile.open(source, 'r:gz') as original:
        manifest = json.load(original.extractfile('manifest.json'))
        refresh_client = 'app/acceptance-client.mjs' in original.getnames()
    replacement_images = None
    if executor_receipt is not None:
        replacement_images = Path(executor_receipt['archivePath'])
        if replacement_images.is_symlink() or hashlib.sha256(replacement_images.read_bytes()).hexdigest() != executor_receipt['archiveSha256']:
            raise RuntimeError('REPLACEMENT_IMAGE_ARCHIVE_HASH_MISMATCH')
        sources = executor_receipt['executorSourceFiles']
        if set(sources) != set(manifest['executorSourceFiles']) or any(
            hashlib.sha256((REPO/name).read_bytes()).hexdigest() != digest for name, digest in sources.items()):
            raise RuntimeError('EXECUTOR_SOURCE_HASH_MISMATCH')
        fixtures = lambda rows: {row['role']: row['id'] for row in rows if row['role'] != 'executor'}
        if fixtures(manifest['images']) != fixtures(executor_receipt['images']): raise RuntimeError('FIXTURE_IMAGE_CHANGED')
        manifest.update(executorSourceFiles=sources, executorImage=executor_receipt['executorImage'],
                        images=executor_receipt['images'], executorThreadPolicy=executor_receipt['threadPolicy'],
                        imageArchive={'path': 'images.tar', 'sha256': executor_receipt['archiveSha256'],
                                      'bytes': replacement_images.stat().st_size})
    current_sources = [*list((REPO/'workers/media-isolation').glob('*.py')), REPO/'workers/media-isolation/fonts.conf',
                       REPO/'prototypes/media-isolation/operations.py', REPO/'prototypes/native-xfs/verify.py']
    current_names = {path.relative_to(REPO).as_posix() for path in current_sources if path.is_file()}
    if current_names != set(manifest['sourceFiles']):
        raise RuntimeError('HOST_REFRESH_SOURCE_SET_CHANGED_FULL_BUNDLE_REQUIRED')
    for name in ('workers/media-isolation/executor.py', 'workers/media-isolation/media_operations.py', 'workers/media-isolation/fonts.conf', 'prototypes/native-xfs/verify.py'):
        if executor_receipt is None and name in manifest['sourceFiles'] and hashlib.sha256((REPO/name).read_bytes()).hexdigest() != manifest['sourceFiles'][name]:
            raise RuntimeError('EXECUTOR_SOURCE_CHANGED_FULL_BUNDLE_REQUIRED')
    replacements = {name: (REPO/name).read_bytes() for name in manifest['sourceFiles']}
    for name, data in replacements.items(): manifest['sourceFiles'][name] = hashlib.sha256(data).hexdigest()
    harness = {}
    if refresh_client:
        for name in ('acceptance-client.mjs', 'acceptance-diagnostics.mjs', 'acceptance-fixtures.mjs'):
            data = (REPO/'tests/native'/name).read_bytes()
            harness['app/'+name] = data
        thread_check = REPO/'tests/native/executor_thread_checks.py'
        if manifest.get('executorThreadPolicy') and thread_check.is_file():
            harness['harness/executor_thread_checks.py'] = thread_check.read_bytes()
        harness['harness/acceptance_guest.py'] = (REPO/'tests/native/acceptance_guest.py').read_bytes()
        manifest['nativeAcceptancePolicy'] = {'memoryBytes': 268435456, 'pids': 16,
            'driverSha256': hashlib.sha256(harness['harness/acceptance_guest.py']).hexdigest()}
        manifest['acceptanceHarnessSourceFiles'] = {name: hashlib.sha256(data).hexdigest() for name, data in harness.items()}
        for name, data in harness.items():
            manifest.setdefault('applicationSourceFiles', {})['tests/native/'+Path(name).name] = hashlib.sha256(data).hexdigest()
    bridge_source = 'workers/jobs/src/native-probe-executor.ts'
    if (REPO/bridge_source).exists() and bridge_source in manifest.get('applicationSourceFiles', {}):
        source_hash = hashlib.sha256((REPO/bridge_source).read_bytes()).hexdigest()
        if source_hash != manifest['applicationSourceFiles'][bridge_source]:
            if not bridge_receipt or bridge_receipt.get('sourceRelative') != bridge_source or bridge_receipt.get('sourceSha256') != source_hash:
                raise RuntimeError('CURRENT_BRIDGE_BUILD_REQUIRED')
            compiled = Path(bridge_receipt['compiledPath'])
            data = compiled.read_bytes()
            if compiled.is_symlink() or hashlib.sha256(data).hexdigest() != bridge_receipt.get('compiledSha256'):
                raise RuntimeError('BRIDGE_COMPILED_HASH_MISMATCH')
            name = 'app/dist/native-probe-executor.js'
            harness[name] = data
            manifest['applicationSourceFiles'][bridge_source] = source_hash
            manifest['applicationCompiledFiles'] = {name: bridge_receipt['compiledSha256']}
            manifest['bridgeBuild'] = {key: bridge_receipt[key] for key in ('sourceSha256', 'compiledSha256', 'buildLogSha256', 'recipe')}
    target_path = output/'acceptance.tar.gz'
    with target_path.open('xb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', compresslevel=3, mtime=0) as compressed, \
            tarfile.open(fileobj=compressed, mode='w|', format=tarfile.PAX_FORMAT) as target, tarfile.open(source, 'r:gz') as original:
        for member in original:
            data = None
            if member.name == 'manifest.json': data = json.dumps(manifest, sort_keys=True).encode()
            elif member.name in harness: data = harness.pop(member.name)
            elif member.name.startswith('host/') and member.name[5:] in replacements:
                data = replacements[member.name[5:]]
            if data is not None:
                member.size = len(data); member.mtime = 0
                member.pax_headers = {k: v for k, v in member.pax_headers.items() if k not in ('mtime', 'atime', 'ctime')}
                target.addfile(safe(member), io.BytesIO(data))
            elif member.name == 'images.tar':
                same_archive = replacement_images is not None and replacement_images.resolve() == (output/'images.tar').resolve()
                if not same_archive:
                    with (output/'images.tar').open('xb') as images:
                        if replacement_images is None: shutil.copyfileobj(original.extractfile(member), images)
                        else:
                            with replacement_images.open('rb') as replacement: shutil.copyfileobj(replacement, images)
                member.size = (output/'images.tar').stat().st_size
                with (output/'images.tar').open('rb') as images: target.addfile(safe(member), images)
            else: target.addfile(safe(member), original.extractfile(member) if member.isfile() else None)
        for name, data in harness.items():
            member = tarfile.TarInfo(name); member.size = len(data); member.mode = 0o444
            target.addfile(member, io.BytesIO(data))
    if hashlib.sha256((output/'images.tar').read_bytes()).hexdigest() != manifest['imageArchive']['sha256']:
        raise RuntimeError('REUSED_IMAGE_ARCHIVE_HASH_MISMATCH')
    manifest.update(bundleSha256=hashlib.sha256(target_path.read_bytes()).hexdigest(), bundleBytes=target_path.stat().st_size)
    (output/'manifest.json').write_text(json.dumps(manifest, indent=2))
    return {'bundle': str(target_path), 'sha256': manifest['bundleSha256'], 'bytes': manifest['bundleBytes']}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', required=True)
    parser.add_argument('--worker-image', default='clip-worker:ci-repair-3h1b')
    parser.add_argument('--executor-image', default='clipforge-s2d-executor:local')
    parser.add_argument('--fixture', default='D:/CodexData/s2d-runtime-fixture/media')
    parser.add_argument('--derived-fixture')
    parser.add_argument('--reuse-archives')
    parser.add_argument('--reuse-bundle')
    parser.add_argument('--bridge-build-receipt')
    parser.add_argument('--replacement-executor-image')
    parser.add_argument('--reuse-bundle-sha256')
    args = parser.parse_args()
    output = Path(args.output).resolve()
    if output.is_relative_to(REPO) or output.exists():
        raise RuntimeError('FRESH_EXTERNAL_OUTPUT_REQUIRED')
    output.mkdir(parents=True, mode=0o700)
    if args.reuse_bundle:
        if not args.reuse_bundle_sha256: raise RuntimeError('REUSE_BUNDLE_PIN_REQUIRED')
        receipt = json.loads(Path(args.bridge_build_receipt).read_text()) if args.bridge_build_receipt else None
        executor_receipt = None
        if args.replacement_executor_image:
            if hashlib.sha256(Path(args.reuse_bundle).read_bytes()).hexdigest() != args.reuse_bundle_sha256:
                raise RuntimeError('REUSE_BUNDLE_HASH_MISMATCH')
            with tarfile.open(args.reuse_bundle) as archive: previous = json.load(archive.extractfile('manifest.json'))
            executor_receipt = prepare_executor_refresh(previous, args.replacement_executor_image, output)
            (output/'executor-refresh.json').write_text(json.dumps(executor_receipt, indent=2))
        print(json.dumps(refresh_host_bundle(args.reuse_bundle, args.reuse_bundle_sha256, output, receipt, executor_receipt)))
        return
    before_build = application_sources()
    if not args.derived_fixture or not Path(args.derived_fixture).is_file(): raise RuntimeError('DERIVED_FIXTURE_REQUIRED')
    run(['pnpm.cmd' if os.name == 'nt' else 'pnpm', '-r', '--filter', '@clip/jobs-worker...', 'build'], cwd=REPO, timeout=240)
    if application_sources() != before_build:
        raise RuntimeError('APPLICATION_SOURCE_CHANGED_DURING_BUILD')
    packages = ['config', 'database', 'shared', 'storage', 'video-engine', 'caption-engine', 'reframe-engine']
    javascript = 'const fs=require("fs"),p={};for(const n of '+json.dumps(packages)+'){p[n]=fs.realpathSync("/app/node_modules/@clip/"+n);}console.log(JSON.stringify(p));'
    roots = json.loads(capture(['docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint', 'node', args.worker_image, '-e', javascript]))
    closure_code = '''const fs=require('fs'),{createRequire}=require('module'),seen=new Set();
function walk(p){p=fs.realpathSync(p);if(seen.has(p))return;seen.add(p);const m=JSON.parse(fs.readFileSync(p+'/package.json')),r=createRequire(p+'/package.json');
for(const n of Object.keys({...m.dependencies,...m.optionalDependencies})){for(const d of r.resolve.paths(n)||[]){const q=d+'/'+n;if(fs.existsSync(q+'/package.json')){walk(q);break;}}}}
for(const n of ['config','database','shared','storage','video-engine','queue','caption-engine','reframe-engine'])walk('/app/node_modules/@clip/'+n);
console.log(JSON.stringify([...seen]));'''
    closure = json.loads(capture(['docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint', 'node', args.worker_image, '-e', closure_code]))
    stores = {p.split('/node_modules/.pnpm/')[1].split('/')[0] for p in closure if '/node_modules/.pnpm/' in p}
    image = capture(['docker', 'image', 'inspect', args.worker_image, '--format', '{{.Id}}']).decode().strip()
    raw = Path(args.reuse_archives).resolve() if args.reuse_archives else output
    if not args.reuse_archives:
        container = capture(['docker', 'create', '--network', 'none', '--entrypoint', '/bin/true', image]).decode().strip()
        try:
            for source, filename in [('/app', 'app.tar'), ('/usr/local/bin/node', 'node.tar')]:
                with open(raw / filename, 'wb') as target:
                    run(['docker', 'cp', container+':'+source, '-'], stdout=target)
        finally:
            run(['docker', 'rm', container], stdout=subprocess.DEVNULL)
    replacements = {'app/dist': REPO / 'workers/jobs/dist'}
    for name, root in roots.items():
        replacements[root.lstrip('/')+'/dist'] = REPO / 'packages' / name / 'dist'
    fixture_names = ['postgres:17-alpine', 'quay.io/minio/minio:latest']
    fixture_images = {name: capture(['docker', 'image', 'inspect', name, '--format', '{{.Id}}']).decode().strip()
                      for name in fixture_names}
    registry_digests = {name: json.loads(capture(['docker', 'image', 'inspect', name, '--format', '{{json .RepoDigests}}']))[0]
                        for name in fixture_names}
    manifest = {'version': 2, 'workerDependencyImage': image, 'sourceFiles': {}, 'applicationSourceFiles': before_build, 'fixtureImages': fixture_images,
                'fixtureRegistryDigests': registry_digests, 'fixtureImagesTransferred': True,
                'dependencyPackageCount': len(closure), 'executorImage': capture(
        ['docker', 'image', 'inspect', args.executor_image, '--format', '{{.Id}}']).decode().strip()}
    image_sources = {'/opt/executor/executor.py': 'workers/media-isolation/executor.py',
                     '/opt/executor/media_operations.py': 'workers/media-isolation/media_operations.py',
                     '/opt/executor/fonts/fonts.conf': 'workers/media-isolation/fonts.conf',
                     '/opt/executor/p3.py': 'prototypes/native-xfs/verify.py'}
    source_probe = 'import hashlib,json,pathlib;print(json.dumps({p:hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest() for p in '+repr(list(image_sources))+'}))'
    actual_sources = json.loads(capture(['docker', 'run', '--rm', '--pull', 'never', '--network', 'none',
        '--read-only', '--memory', '67108864', '--pids-limit', '16', '--entrypoint', 'python3', manifest['executorImage'], '-B', '-c', source_probe]))
    if any(actual_sources.get(path) != hashlib.sha256((REPO/name).read_bytes()).hexdigest() for path, name in image_sources.items()):
        raise RuntimeError('EXECUTOR_SOURCE_HASH_MISMATCH')
    manifest['executorSourceFiles'] = {name: actual_sources[path] for path, name in image_sources.items()}
    # Transfer immutable cached IDs together. Guest acceptance must not depend
    # on public registry availability, credentials, rate limits or fresh pulls.
    run(['docker', 'save', '-o', str(output / 'images.tar'), manifest['executorImage'], *fixture_images.values()])
    manifest['imageArchive'] = {'path': 'images.tar', 'sha256': hashlib.sha256((output / 'images.tar').read_bytes()).hexdigest(),
                                'bytes': (output / 'images.tar').stat().st_size}
    manifest['images'] = []
    for role, reference in [('executor', manifest['executorImage']), *fixture_images.items()]:
        inspected = json.loads(capture(['docker', 'image', 'inspect', reference]))[0]
        if inspected['Id'] != reference or inspected['Os'] != 'linux' or inspected['Architecture'] != 'amd64':
            raise RuntimeError('RUNTIME_IMAGE_PLATFORM_OR_ID_MISMATCH')
        manifest['images'].append({'role': role, 'id': reference, 'platform': 'linux/amd64',
                                   'entrypoint': inspected['Config'].get('Entrypoint'),
                                   'command': inspected['Config'].get('Cmd'), 'repoDigests': inspected.get('RepoDigests', [])})
    with tarfile.open(output / 'images.tar') as archive:
        for image_record in manifest['images']:
            source_id = image_record['id']
            classic_id, image_config = archive_image_identity(archive, source_id)
            image_record.update(sourceStoreId=source_id, id=classic_id, configDigest=classic_id)
            if image_config['config'].get('Entrypoint') != image_record['entrypoint']:
                raise RuntimeError('ARCHIVE_ENTRYPOINT_MISMATCH')
            if image_record['role'] == 'executor':
                manifest['executorImage'] = classic_id
            else:
                manifest['fixtureImages'][image_record['role']] = classic_id
    manifest['targetImageStore'] = 'classic-vfs'
    manifest['brokerRuntime'] = {'kind': 'host-package', 'nodeMajor': 24, 'platform': 'linux/amd64',
                                'dependencyImageIsBuildInputOnly': True}
    target_path = output / 'acceptance.tar.gz'
    build_script="require(require.resolve('esbuild',{paths:[require.resolve('tsx')]})).buildSync("+json.dumps({
        'entryPoints':[str(REPO/'tests/native/acceptance-media.mjs')], 'bundle':True,'platform':'node','format':'esm','packages':'external','outfile':str(output/'acceptance-media.mjs')})+")"
    run(['node','-e',build_script],cwd=REPO,timeout=30)
    with tarfile.open(target_path, 'w:gz', compresslevel=3) as target, tarfile.open(raw / 'app.tar') as source:
        for member in source:
            if any(member.name == prefix or member.name.startswith(prefix+'/') for prefix in replacements):
                continue
            if PurePosixPath(member.name).name.startswith('.env'):
                continue
            if member.name.startswith('app/node_modules/.pnpm/'):
                store = member.name[len('app/node_modules/.pnpm/'):].split('/')[0]
                if store not in stores and store != 'node_modules':
                    continue
            # ONNX/GPU packages are not reachable from the broker or ingestion
            # inspection client; omit them from this metadata-only test artifact.
            if '/node_modules/.pnpm/onnxruntime-' in member.name:
                continue
            if member.name in [root.lstrip('/')+'/package.json' for root in roots.values()]:
                value = json.load(source.extractfile(member))
                name = next(name for name, root in roots.items() if member.name == root.lstrip('/')+'/package.json')
                value['exports'] = {'.': './dist/src/index.js' if name == 'database' else './dist/index.js'}
                if name == 'video-engine':
                    value['exports']['./isolated-probe'] = './dist/isolated-probe.js'
                    value['exports']['./isolated-media'] = './dist/isolated-media.js'
                if name == 'config':
                    value['exports']['./load-repository-env'] = './dist/load-repository-env.js'
                data = json.dumps(value).encode()
                member.size = len(data)
                target.addfile(safe(member), io.BytesIO(data))
            else:
                target.addfile(safe(member), source.extractfile(member) if member.isfile() else None)
        for prefix, directory in replacements.items():
            if not directory.is_dir():
                raise RuntimeError('CURRENT_BUILD_REQUIRED')
            target.add(directory, arcname=prefix, filter=safe)
        manifest['acceptanceHarnessSourceFiles'] = {}
        for name in ('acceptance-client.mjs', 'acceptance-diagnostics.mjs', 'acceptance-fixtures.mjs'):
            manifest['acceptanceHarnessSourceFiles']['app/'+name] = hashlib.sha256((REPO/'tests/native'/name).read_bytes()).hexdigest()
            target.add(REPO / 'tests/native' / name, arcname='app/'+name, filter=safe)
        thread_check = REPO/'tests/native/executor_thread_checks.py'
        manifest['acceptanceHarnessSourceFiles']['harness/executor_thread_checks.py'] = hashlib.sha256(thread_check.read_bytes()).hexdigest()
        target.add(thread_check, arcname='harness/executor_thread_checks.py', filter=safe)
        driver = REPO/'tests/native/acceptance_guest.py'
        manifest['acceptanceHarnessSourceFiles']['harness/acceptance_guest.py'] = hashlib.sha256(driver.read_bytes()).hexdigest()
        manifest['nativeAcceptancePolicy'] = {'memoryBytes': 268435456, 'pids': 16,
            'driverSha256': hashlib.sha256(driver.read_bytes()).hexdigest()}
        target.add(driver, arcname='harness/acceptance_guest.py', filter=safe)
        manifest['executorThreadPolicy'] = {'id': 'musl-pthread-exact-flags-v1', 'cloneFlags': '0x7d0f00',
                                           'clone3': 'EPERM; not used by pinned musl', 'ffprobePolicyUnchanged': True}
        target.add(output/'acceptance-media.mjs',arcname='app/acceptance-media.mjs',filter=safe)
        with tarfile.open(raw / 'node.tar') as node_source:
            member = next(m for m in node_source if m.isfile())
            member.name = 'node'
            target.addfile(safe(member), node_source.extractfile(member))
        paths = [*list((REPO / 'workers/media-isolation').glob('*.py')), REPO/'workers/media-isolation/fonts.conf',
                 REPO / 'prototypes/media-isolation/operations.py', REPO / 'prototypes/native-xfs/verify.py']
        for path in paths:
            relative = path.relative_to(REPO).as_posix()
            manifest['sourceFiles'][relative] = hashlib.sha256(path.read_bytes()).hexdigest()
            target.add(path, arcname='host/'+relative, filter=safe)
        target.add(REPO / 'packages/database/prisma/migrations', arcname='migrations', filter=safe)
        fixture = Path(args.fixture)
        manifest['fixtureSha256'] = hashlib.sha256(fixture.read_bytes()).hexdigest()
        target.add(fixture, arcname='media', filter=safe)
        manifest['derivedFixtureSha256']=hashlib.sha256(Path(args.derived_fixture).read_bytes()).hexdigest()
        target.add(Path(args.derived_fixture),arcname='media-derived',filter=safe)
        target.add(output / 'images.tar', arcname='images.tar', filter=safe)
        data = json.dumps(manifest, sort_keys=True).encode()
        info = tarfile.TarInfo('manifest.json'); info.size = len(data); info.mode = 0o444
        target.addfile(info, io.BytesIO(data))
    digest = hashlib.sha256(target_path.read_bytes()).hexdigest()
    if application_sources() != before_build:
        target_path.unlink()
        raise RuntimeError('APPLICATION_SOURCE_CHANGED_DURING_PACKAGING')
    (output / 'manifest.json').write_text(json.dumps({**manifest, 'bundleSha256': digest, 'bundleBytes': target_path.stat().st_size}, indent=2))
    print(json.dumps({'bundle': str(target_path), 'sha256': digest, 'bytes': target_path.stat().st_size}))


if __name__ == '__main__':
    main()
