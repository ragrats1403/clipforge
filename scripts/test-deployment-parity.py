"""Disposable twelve-service rehearsal; never substitutes an S2D media provider."""
import argparse
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


shared = load('shared', ROOT / 'scripts/private-deployment.py')


def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def run(args):
    os.umask(0o077)
    out = args.evidence.resolve()
    out.mkdir(parents=True, exist_ok=True)
    private = out / ('private-' + secrets.token_hex(6))
    private.mkdir()
    nonce = secrets.token_hex(6)
    project = 'clip-parity-' + nonce
    payload = json.loads(args.private_input.read_text())
    candidate = args.candidate.resolve()
    control = json.loads((candidate / 'deployment.json').read_text())
    release = json.loads((ROOT / 'infrastructure/releases/private-gce-e2e.lock.json').read_text())
    authority = load('authority', ROOT / 'scripts/private-gce-authority.py')
    proof = json.loads((candidate / 'retained-authority-source.json').read_text())
    authority.validate_retained_continuation(control, proof['priorControl'], proof['nativeIdentity'],
        [json.loads((candidate / name).read_text()) for name in
         ['quarantine-inventory.contract.json', 'quarantine-media-inventory.contract.json']])
    shared.need(digest(args.private_input) == control['privateInputSha256'], 'SOURCE_PAYLOAD_INTEGRITY')
    baseline = {}
    baseline_volumes = []
    report = {'project': project, 'status': 'NOT_READY', 'cloudOperations': 0,
              'nativeS2d': 'LOCAL_CAPABILITY_UNAVAILABLE', 'fullStackAccepted': False,
              'videoE2e': 'NOT_RUN', 'stages': {}, 'cleanup': False}
    canonical = {**control['applicationImages'],
                 **{n: v['configId'] for n, v in control['supportImages'].items()},
                 'minio-init': control['supportImages']['minio']['configId']}
    actual_images = {}
    bundled_sql = {}
    config = None
    created_networks = []
    helper_ids = []
    labels = {'clipforge.parity.run': nonce}
    current_stage = 'PREPARE'

    def save():
        (out / 'result.json').write_text(json.dumps(report, indent=2))

    def command(command, timeout=60, check=True):
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
        if check and result.returncode:
            text = result.stdout + result.stderr
            for key, value in payload['environment'].items():
                if re.search('SECRET|PASSWORD|TOKEN|DATABASE_URL|KEY', key) and len(value) >= 4:
                    text = text.replace(value, '[REDACTED]')
            (private / ('failure-' + str(time.time_ns()) + '.log')).write_text(text[-16000:])
            raise RuntimeError('COMMAND_FAILED_' + Path(command[0]).stem.upper())
        return result

    def docker(*values, **kw):
        return command(['docker', '--context', args.context, *map(str, values)], **kw)

    def inspect(kind, names):
        return json.loads(docker(kind, 'inspect', *names).stdout) if names else []

    def compose(*values, **kw):
        return docker('compose', '--parallel', '2', '--project-name', project,
                      '--env-file', private / 'empty.env', '-f', private / 'compose.json', *values, **kw)

    def scoped():
        # Prefix and label views must agree: an unlabelled collision is foreign.
        ids = docker('ps', '-aq', '--no-trunc', '--filter', 'name=^/' + project + '-').stdout.split()
        rows = inspect('container', ids)
        names = [n for n in docker('volume', 'ls', '-q').stdout.split() if n.startswith(project + '_')]
        return rows, inspect('volume', names)

    def persist_config():
        (private / 'compose.json').write_text(json.dumps(config))

    def wait_service(name, healthy=True, timeout=150):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            ids = compose('ps', '-a', '-q', name).stdout.split()
            if len(ids) == 1:
                item = inspect('container', ids)[0]
                state = item['State']
                if healthy and state.get('Health', {}).get('Status') == 'healthy': return item
                if not healthy and state['Status'] == 'running': return item
                if state['Status'] == 'exited': raise RuntimeError('SERVICE_EXITED_' + name.upper())
            time.sleep(2)
        raise RuntimeError('READINESS_TIMEOUT_' + name.upper())

    def initializer(name):
        compose('up', '-d', '--no-recreate', '--no-deps', '--no-build', '--pull', 'never', name)
        cid = compose('ps', '-a', '-q', name).stdout.strip()
        until = time.monotonic() + 120
        while time.monotonic() < until:
            item = inspect('container', [cid])[0]
            if item['State']['Status'] == 'exited':
                (private / (name + '.log')).write_text(docker('logs', cid).stdout[-12000:])
                shared.need(item['State']['ExitCode'] == 0, 'INITIALIZER_FAILED_' + name.upper())
                return cid
            time.sleep(1)
        raise RuntimeError('INITIALIZER_TIMEOUT')

    def migration_rows():
        cid = compose('ps', '-q', 'postgres').stdout.strip()
        query = 'SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL FROM _prisma_migrations ORDER BY migration_name'
        rows = docker('exec', cid, 'psql', '-U', payload['environment']['POSTGRES_USER'], '-d',
                      payload['environment']['POSTGRES_DB'], '-At', '-c', query).stdout.strip().splitlines()
        expected = {p.parent.name: hashlib.sha256(p.read_bytes().replace(b'\r\n', b'\n')).hexdigest()
                    for p in (ROOT / 'packages/database/prisma/migrations').glob('*/migration.sql')}
        return shared.verify_migration_bytes(bundled_sql, expected, rows)

    def node_probe(cid, program, timeout=40):
        return json.loads(docker('exec', cid, 'node', '-e', program, timeout=timeout).stdout)

    save()
    try:
        # No imports, retags or substitutions: accept only the reviewed immutable identity.
        for name, entry in {**{k: {'source': v['sourceStoreId'], 'allowed': [v['sourceStoreId']]}
                              for k, v in release['images'].items()},
                            **{k: {'source': v['source'], 'allowed': [v['source'].split('@')[-1], v['manifestDigest'], v['configId']]}
                               for k, v in control['supportImages'].items()}}.items():
            # Desktop may retain immutable content while dropping its repo@digest
            # association across engine wake/restart. Never retag or substitute:
            # resolve only the source-bound index/manifest/config identities.
            def read_pinned(reference):
                found = docker('image', 'inspect', reference, check=False)
                if found.returncode:
                    shared.need('No such image' in found.stderr, 'IMAGE_INVENTORY_UNAVAILABLE')
                    return None
                return json.loads(found.stdout)[0]
            item = shared.resolve_pinned_image(entry, read_pinned)
            shared.need(item['Id'] in entry['allowed'] and item['Os'] == 'linux' and
                        item['Architecture'] == 'amd64', 'IMMUTABLE_IMAGE_IDENTITY_MISMATCH')
            actual_images[name] = item['Id']
        actual_images['minio-init'] = actual_images['minio']
        sql_probe = 'const f=require("fs"),c=require("crypto"),p="prisma/migrations",h=x=>c.createHash("sha256").update(x).digest("hex");console.log(JSON.stringify(Object.fromEntries(f.readdirSync(p).filter(n=>f.existsSync(p+"/"+n+"/migration.sql")).map(n=>{let b=f.readFileSync(p+"/"+n+"/migration.sql");return[n,{raw:h(b),lf:h(b.toString().replace(/\\r\\n/g,"\\n"))}]}))))'
        bundled_sql = json.loads(docker('run', '--rm', '--network', 'none', '--label', 'clipforge.parity.run=' + nonce,
                                '--entrypoint', 'node', actual_images['migrate'], '-e', sql_probe).stdout)
        (private / 'image-sql-hashes.json').write_text(json.dumps(bundled_sql))
        ids = docker('ps', '-aq', '--no-trunc').stdout.split()
        baseline = {x['Id']: {'State': x['State'], 'Mounts': x['Mounts'], 'Labels': x['Config'].get('Labels')}
                    for x in inspect('container', ids)}
        baseline_volumes = inspect('volume', docker('volume', 'ls', '-q').stdout.split())
        (private / 'baseline.json').write_text(json.dumps(baseline))
        shared.need(not docker('ps', '-aq', '--filter', 'name=^/' + project + '-').stdout.strip() and
                    not any(n.startswith(project + '_') for n in docker('volume', 'ls', '-q').stdout.split()),
                    'DISPOSABLE_NAMESPACE_COLLISION')
        tls = private / 'tls'
        tls.mkdir()
        for name, value in payload['tls'].items():
            shared.need(name in ['ca.crt', 'frontend.crt', 'frontend.key', 'broker.crt', 'broker.key', 'worker.crt', 'worker.key'], 'UNREVIEWED_TLS_FILE')
            (tls / name).write_text(value)
        bound_cloud = shared.normalize_runtime(payload, control, '/run/clipforge-private-e2e-' + control['session'],
                                         '/packet/infrastructure/Caddyfile.private-gce-e2e')
        renderer = load('renderer', ROOT / 'scripts/prepare-private-gce-candidate.py')
        render_receipt = renderer.prepare(args.private_input, private / 'rendered', args.context)
        payload = json.loads((private / 'rendered/candidate.private.json').read_text())
        cloud = shared.normalize_runtime(payload, control, '/run/clipforge-private-e2e-' + control['session'],
                                         '/packet/infrastructure/Caddyfile.private-gce-e2e')
        source_diff = shared.parity_differences(
            shared.parity_projection(bound_cloud, canonical, {}, bound_cloud['name'], ''),
            shared.parity_projection(cloud, canonical, {}, cloud['name'], ''))
        report['sourceOverlayDifferences'] = source_diff
        shared.need(not source_diff, 'SOURCE_OVERLAY_CANDIDATE_DRIFT')
        report['sourceOverlays'] = render_receipt['overlays']
        env = payload['environment'] = shared.normalize_environment(payload['environment'])
        env.update(POSTGRES_USER='clip_parity', POSTGRES_PASSWORD=secrets.token_hex(24),
                   S3_BUCKET='clip-parity-' + nonce, S3_ACCESS_KEY_ID=secrets.token_hex(12),
                   S3_SECRET_ACCESS_KEY=secrets.token_hex(24), WORKER_ID='private-gce-' + control['session'])
        env['DATABASE_URL'] = 'postgresql://' + env['POSTGRES_USER'] + ':' + env['POSTGRES_PASSWORD'] + '@postgres:5432/' + env['POSTGRES_DB']
        payload['compose']['services']['postgres']['environment'].update({k: env[k] for k in ['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']})
        payload['compose']['services']['minio']['environment'].update(MINIO_ROOT_USER=env['S3_ACCESS_KEY_ID'], MINIO_ROOT_PASSWORD=env['S3_SECRET_ACCESS_KEY'])
        payload['compose']['services']['minio-init']['environment'].update({k: env[k] for k in ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']})
        config = shared.normalize_runtime(payload, control, tls, ROOT / 'infrastructure/Caddyfile.private-gce-e2e', project, actual_images)
        for value in [*config['volumes'].values(), *config['networks'].values(), *config['services'].values()]:
            value.setdefault('labels', {}).update(labels)
        first = shared.parity_projection(cloud, canonical, {}, cloud['name'], '')
        second = shared.parity_projection(config, canonical, env, project, nonce)
        report['parityDifferences'] = shared.parity_differences(first, second)
        shared.need(first == second, 'RESOLVED_LOCAL_CLOUD_PARITY_MISMATCH')
        report['stages']['resolvedParity'] = {'status': 'PASS', 'services': 12, 'volumes': 10,
            'canonicalSha256': hashlib.sha256(json.dumps(first, sort_keys=True).encode()).hexdigest()}
        (private / 'input.json').write_text(json.dumps({**payload, 'compose': config}))
        expected = {'images': control['applicationImages'], 'supportImages': control['supportImages'],
                    'migrationEngine': control['migrationEngine'], 'localImages': actual_images,
                    'workerFingerprint': control['workerFingerprint']}
        (private / 'expected.json').write_text(json.dumps(expected))
        code = "import{readFileSync}from'node:fs';import{validatePrivateLocalDeployment,validatePrivateGceSessionTls}from'" + (ROOT / 'scripts/private-gce-deployment.mjs').as_uri() + "';let p=JSON.parse(readFileSync(process.argv[1])),e=JSON.parse(readFileSync(process.argv[2]));validatePrivateLocalDeployment(p,e);validatePrivateGceSessionTls(p,e);"
        command(['node', '--input-type=module', '-e', code, str(private / 'input.json'), str(private / 'expected.json')])
        for role in ['api', 'worker']:
            env_file = private / (role + '-runtime.env')
            env_file.write_text('\n'.join(k + '=' + str(v) for k, v in config['services'][role]['environment'].items()))
            docker('run', '--rm', '--network', 'none', '--label', 'clipforge.parity.run=' + nonce,
                   '--env-file', env_file, '--entrypoint', 'node', actual_images[role], '--input-type=module',
                   '-e', "import{loadConfig}from'@clip/config';loadConfig();console.log('IMMUTABLE_RUNTIME_CONFIG_VALID')")
        report['stages']['immutableRuntimeConfiguration'] = 'PASS_API_AND_WORKER'
        persist_config()
        (private / 'empty.env').write_text('')
        save()
        if not args.execute:
            report['status'] = 'PREPARED_NOT_EXECUTED'
            return report
        current_stage = 'CREATE'
        for logical, value in config['networks'].items():
            name = value['name']
            shared.need(docker('network', 'inspect', name, check=False).returncode != 0, 'NETWORK_COLLISION')
            identity = docker('network', 'create', '--internal', '--label', 'clipforge.parity.run=' + nonce,
                '--label', 'com.docker.compose.project=' + project, '--label', 'com.docker.compose.network=' + logical, name).stdout.strip()
            created_networks.append(identity)
            if logical == 'default':
                network = inspect('network', [identity])[0]
                config['services']['worker']['extra_hosts'] = ['media-broker.internal:' + network['IPAM']['Config'][0]['Gateway']]
        persist_config()
        compose('create', '--no-build', '--pull', 'never', timeout=240)
        rows, volumes = scoped()
        report['stages']['completeInventory'] = shared.verify_inventory(config, rows, volumes, nonce, actual_images)
        save()
        current_stage = 'MODELS'
        seed = load('seed', ROOT / 'scripts/seed-parity-models.py')
        seed.seed(docker, config, nonce, actual_images['worker'], helper_ids, args.model_root,
                  args.whisper_source, control, private)
        report['stages']['modelCaches'] = 'PASS_VERIFIED_FRESH_COPIES'
        save()
        current_stage = 'FOUNDATION'
        compose('up', '-d', '--no-recreate', '--no-build', '--pull', 'never', *shared.services_for(ROOT, 'foundation'), timeout=120)
        for name in shared.services_for(ROOT, 'foundation'): wait_service(name)
        report['stages']['foundation'] = 'PASS'
        current_stage = 'INITIALIZERS'
        for name in shared.services_for(ROOT, 'initializers'):
            cid = initializer(name)
            if name == 'migrate':
                count = migration_rows()
                docker('start', '-a', cid, timeout=120)
                shared.need(inspect('container', [cid])[0]['State']['ExitCode'] == 0 and migration_rows() == count, 'MIGRATION_REPEAT_FAILED')
        report['stages']['migrations'] = {'status': 'PASS', 'applied': 24, 'repeat': 'PASS', 'sqlChecksums': 'PASS'}
        report['stages']['storageInitialization'] = 'PASS'
        save()
        current_stage = 'APPLICATION'
        compose('up', '-d', '--no-recreate', '--no-deps', '--no-build', '--pull', 'never', *shared.services_for(ROOT, 'application'), timeout=120)
        for name in shared.services_for(ROOT, 'applicationHealthy'): wait_service(name)
        for name in ['proxy', 'staging-whisper']: wait_service(name, False)
        api = compose('ps', '-q', 'api').stdout.strip()
        inference = node_probe(api, "(async()=>{let r=await fetch('http://staging-whisper:8000/openapi.json',{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('WHISPER_NOT_READY');console.log(JSON.stringify({whisper:r.status}));})().catch(()=>process.exit(1))", 40)
        report['stages']['applicationServices'] = {'status': 'PASS', **inference}
        save()
        current_stage = 'AI'
        report['stages']['qwenInference'] = node_probe(api, "(async()=>{let r=await fetch('http://ollama:11434/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'qwen3:8b',stream:false,think:false,messages:[{role:'user',content:'Reply with exactly ready'}],options:{num_predict:12}}),signal:AbortSignal.timeout(240000)});let x=await r.json();if(!r.ok||!x.message?.content){console.log(JSON.stringify({status:'FAIL',code:'QWEN_HTTP_'+r.status}));return;}console.log(JSON.stringify({status:'PASS',model:x.model,responsePresent:true}));})().catch(e=>console.log(JSON.stringify({status:'FAIL',code:e.name==='TimeoutError'?'QWEN_TIMEOUT':'QWEN_REQUEST_FAILED'})))", 250)
        save()
        current_stage = 'WORKER_DIAGNOSTIC'
        # Start the actual unchanged worker only as a negative readiness diagnostic.
        # No fake broker, local media adapter, security relaxation or video submission.
        compose('up', '-d', '--no-recreate', '--no-deps', '--no-build', '--pull', 'never', *shared.services_for(ROOT, 'worker'), timeout=90)
        worker_ready = False
        try:
            wait_service('worker', timeout=25)
            worker_ready = True
        except RuntimeError:
            pass
        worker = inspect('container', compose('ps', '-a', '-q', 'worker').stdout.split())[0]
        report['stages']['worker'] = {'process': worker['State']['Status'], 'readiness': 'NOT_ACCEPTED',
                                    'blocker': 'ACCEPTED_NATIVE_S2D_BROKER_UNAVAILABLE'}
        if not worker_ready and worker['State']['Status'] == 'running':
            diagnosis = load('worker_diagnosis', ROOT / 'scripts/diagnose-parity-worker.py')
            detail = diagnosis.diagnose(docker, worker['Id'])
            report['stages']['worker'].update(detail)
            if not detail.get('toolsAndModelReadable') or detail.get('brokerConnectCode') not in ['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT']:
                report['stages']['worker']['blocker'] = 'WORKER_READINESS_UNCLASSIFIED'
        elif not worker_ready:
            diagnosis = load('worker_diagnosis', ROOT / 'scripts/diagnose-parity-worker.py')
            log = docker('logs', '--tail', '30', worker['Id'], check=False)
            if 'MEDIA_ISOLATION_UNAVAILABLE' in log.stdout + log.stderr:
                detail = diagnosis.diagnose_stopped(docker, worker, project, nonce, private, helper_ids)
                report['stages']['worker'].update(detail)
                if detail.get('toolsAndModelReadable') and detail.get('brokerConnectCode') in ['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT']:
                    report['stages']['worker'].update(readiness='BLOCKED_NATIVE_BROKER',bootFailureCode='MEDIA_ISOLATION_UNAVAILABLE')
                else: report['stages']['worker']['blocker'] = 'WORKER_READINESS_UNCLASSIFIED'
            else: report['stages']['worker']['blocker'] = 'WORKER_PROCESS_STARTUP_FAILED'
        if worker_ready:
            report['stages']['worker'] = {'process': worker['State']['Status'], 'readiness': 'PASS',
                                          'brokerMtlsRuntimeReadiness': 'PASS', 'nativeS2dAccepted': False}
        current_stage = 'ROUTING'
        probe_args = ['node', str(ROOT / 'scripts/probe-parity-routing.mjs'), str(private / 'input.json'), str(private / 'routing.json')]
        if worker_ready and args.fixture:
            shared.need(digest(args.fixture) == control['fixtureSha256'], 'VIDEO_FIXTURE_INTEGRITY')
            plan = {'session': control['session'], 'fixtureSha256': control['fixtureSha256'],
                    'releaseManifestSha256': digest(ROOT / 'infrastructure/releases/private-gce-e2e.lock.json')}
            (private / 'video-plan.json').write_text(json.dumps(plan))
            probe_args += [str(args.fixture.resolve()), str(private / 'video-plan.json')]
        transport = load('local_transport', ROOT / 'scripts/parity-private-transport.py')
        report['stages']['routing'] = transport.probe(docker, config, nonce, actual_images, payload, private, helper_ids, not worker_ready, args.fixture if worker_ready else None)
        report['videoE2e'] = report['stages']['routing'].get('videoE2e', 'NOT_RUN')
        report['applicationComponentsAccepted'] = report['stages']['qwenInference'].get('status') == 'PASS' and report['stages']['routing'].get('transportStatus') == 'PASS'
        report['fullStackAccepted'] = worker_ready and report['applicationComponentsAccepted'] and report['videoE2e'] == 'PASS'
        report['status'] = 'PARTIAL_LOCAL_CAPABILITY_UNAVAILABLE'
        if not report['applicationComponentsAccepted']: report['status'] = 'PARTIAL_PORTABLE_FAILURES'
        if report['fullStackAccepted']: report['status'] = 'PASS_LOCAL_ONLY'
    except Exception as error:
        report['failedStage'] = current_stage
        report['error'] = str(error) if re.fullmatch('[A-Z0-9_-]{1,120}', str(error)) else type(error).__name__
    finally:
        if args.execute and config:
            try:
                for cid in helper_ids:
                    item = inspect('container', [cid])[0]
                    shared.need(item['Config'].get('Labels', {}).get('clipforge.parity.run') == nonce,
                                'FOREIGN_HELPER_DENIED')
                    shared.need(item['Image'] in [actual_images['worker'],actual_images['api']], 'FOREIGN_HELPER_IMAGE_DENIED')
                    docker('rm', '-f', cid)
                rows, volumes = scoped()
                shared.verify_inventory(config, rows, volumes, nonce, actual_images, complete=False)
                for item in rows:
                    (private / ('container-' + item['Config']['Labels']['com.docker.compose.service'] + '.json')).write_text(json.dumps({'id': item['Id'], 'state': item['State'], 'mounts': item['Mounts']}))
                    logs = docker('logs', '--tail', '50', item['Id'], check=False)
                    text = logs.stdout + logs.stderr
                    for key, value in payload['environment'].items():
                        if re.search('SECRET|PASSWORD|TOKEN|DATABASE_URL|KEY', key) and len(value) >= 4:
                            text = text.replace(value, '[REDACTED]')
                    (private / ('container-' + item['Config']['Labels']['com.docker.compose.service'] + '.log')).write_text(text[-12000:])
                if rows: docker('rm', '-f', *[x['Id'] for x in rows], timeout=120)
                if volumes: docker('volume', 'rm', *[x['Name'] for x in volumes], timeout=90)
                for identity in created_networks:
                    item = inspect('network', [identity])[0]
                    shared.need(item.get('Labels', {}).get('clipforge.parity.run') == nonce and item['Internal'], 'FOREIGN_NETWORK_DENIED')
                    docker('network', 'rm', identity)
                report['cleanup'] = True
            except Exception as error:
                report['cleanupError'] = str(error) if re.fullmatch('[A-Z0-9_-]{1,120}', str(error)) else type(error).__name__
        if baseline:
            after = {x['Id']: {'State': x['State'], 'Mounts': x['Mounts'], 'Labels': x['Config'].get('Labels')}
                     for x in inspect('container', list(baseline))}
            report['existingContainersUnchanged'] = baseline == after
            report['existingVolumesUnchanged'] = baseline_volumes == inspect('volume', [x['Name'] for x in baseline_volumes])
        if report['fullStackAccepted'] and not (report['cleanup'] and report.get('existingContainersUnchanged') and report.get('existingVolumesUnchanged')):
            report['fullStackAccepted'] = False
            report['status'] = 'FAIL_CLEANUP_OR_PRESERVATION'
        save()
        print(json.dumps(report))
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--private-input', type=Path, required=True)
    parser.add_argument('--candidate', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    parser.add_argument('--context', default='desktop-linux')
    parser.add_argument('--model-root', type=Path, default=Path('D:/AIModels/Ollama'))
    parser.add_argument('--whisper-source', default='clip-local-staging-3f1_staging-whisper-cache')
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--fixture', type=Path)
    args = parser.parse_args()
    result = run(args)
    if args.execute:
        sys.exit(0 if result['fullStackAccepted'] else 2)
