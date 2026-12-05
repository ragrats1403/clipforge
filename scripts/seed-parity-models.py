"""Copy only hash-verified public models into new, run-owned volumes."""
import json
import importlib.util
from pathlib import Path


def seed(docker, config, run, image, helper_ids, model_root, whisper_source, control, private):
    source = json.loads(docker('volume', 'inspect', whisper_source).stdout)[0]
    labels = source.get('Labels') or {}
    if (source['Name'] != whisper_source or source['Driver'] != 'local' or source.get('Options') or
            labels.get('com.docker.compose.project') != 'clip-local-staging-3f1' or
            labels.get('com.docker.compose.volume') != 'staging-whisper-cache'):
        raise RuntimeError('MODEL_SOURCE_OWNERSHIP_UNPROVEN')
    metadata = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location('shared_cache', metadata / 'scripts/private-deployment.py')
    shared = importlib.util.module_from_spec(spec); spec.loader.exec_module(shared)
    expected_file = private / 'expected-models.json'
    expected = json.loads((metadata / 'infrastructure/private-gce-deployment.contract.json').read_text())['modelCache']
    # This source-bound list is prepared from the existing GCE model receipt.
    entries = []
    for name, value in expected['qwen'].items():
        relative = 'manifests/registry.ollama.ai/library/qwen3/8b' if name == '8b' else 'blobs/' + name
        entries.append({'source': '/source/qwen/' + relative, 'destination': '/target/qwen/' + shared.cache_relative('qwen', name),
                        'sha256': value['sha256'], 'bytes': int(value['size'])})
    revision = control['whisperRevision']
    if expected['whisper']['revision'] != revision:
        raise RuntimeError('WHISPER_REVISION_MISMATCH')
    for value in expected['whisper']['files']:
        relative = shared.cache_relative('whisper', value['file'], revision)
        entries.append({'source': '/source/whisper/' + relative, 'destination': '/target/whisper/' + relative,
                        'sha256': value['sha256'], 'bytes': value['bytes']})
    onnx = metadata / '.models/reframe/version-RFB-320.onnx'
    if not onnx.is_file():
        raise RuntimeError('VERIFIED_REFRAME_MODEL_SOURCE_MISSING')
    entries.append({'source': '/source/reframe/version-RFB-320.onnx',
                    'destination': '/target/reframe/version-RFB-320.onnx',
                    'sha256': '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017',
                    'bytes': onnx.stat().st_size})
    expected_file.write_text(json.dumps(entries))
    script = r"""
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const rows=JSON.parse(fs.readFileSync('/plan/expected-models.json'));
async function sha(p){const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(p))h.update(b);return h.digest('hex');}
(async()=>{
 for(const x of rows){let real=fs.realpathSync(x.source);if(!real.startsWith('/source/')||!x.destination.startsWith('/target/')||fs.statSync(real).size!==x.bytes||await sha(real)!==x.sha256)throw Error('MODEL_SOURCE_INTEGRITY');}
 for(const x of rows){fs.mkdirSync(path.dirname(x.destination),{recursive:true,mode:0o755});if(fs.existsSync(x.destination))throw Error('NONEMPTY_NEW_MODEL_CACHE');fs.copyFileSync(x.source,x.destination);fs.chmodSync(x.destination,0o444);if(await sha(x.destination)!==x.sha256)throw Error('MODEL_COPY_INTEGRITY');}
 let refs='/target/whisper/hub/models--Systran--faster-whisper-base.en/refs';fs.mkdirSync(refs,{recursive:true});fs.writeFileSync(refs+'/main',process.argv[1]);
 console.log(JSON.stringify({verifiedCopies:rows.length}));
})().catch(()=>{console.error('MODEL_CACHE_SEED_FAILED');process.exitCode=1;});
"""
    values = ['create', '--name', config['name'] + '-model-seed', '--network', 'none', '--user', '0:0',
              '--label', 'clipforge.parity.run=' + run, '--entrypoint', 'node']
    for source_path, target, kind, readonly in [
            (str(model_root.resolve()), '/source/qwen', 'bind', True),
            (str(onnx.parent), '/source/reframe', 'bind', True),
            (str(private), '/plan', 'bind', True),
            (whisper_source, '/source/whisper', 'volume', True),
            (config['volumes']['google-ollama-models']['name'], '/target/qwen', 'volume', False),
            (config['volumes']['google-whisper-cache']['name'], '/target/whisper', 'volume', False),
            (config['volumes']['reframe-models']['name'], '/target/reframe', 'volume', False)]:
        values += ['--mount', 'type=' + kind + ',source=' + source_path + ',target=' + target + (',readonly' if readonly else '')]
    cid = docker(*values, image, '-e', script, revision).stdout.strip()
    helper_ids.append(cid)
    result = docker('start', '-a', cid, timeout=600)
    state = json.loads(docker('container', 'inspect', cid).stdout)[0]['State']
    if state['ExitCode'] != 0:
        raise RuntimeError('MODEL_CACHE_SEED_FAILED')
    (private / 'model-copy-proof.json').write_text(result.stdout)
    docker('rm', cid)
    helper_ids.remove(cid)
