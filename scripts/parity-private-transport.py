"""Owned test observer: private TCP forwards, equivalent to IAP local forwards.

No application ports are published and no media executor is substituted.
"""
import json
import shutil
from pathlib import Path


def probe(docker, config, nonce, images, payload, private, helper_ids, transport_only, fixture=None):
    project = config['name']
    addresses = {}
    for name, logical in [('proxy', 'default'), ('private-staging-mailpit', 'private-mail')]:
        ids = docker('ps', '-aq', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + project,
                     '--filter', 'label=com.docker.compose.service=' + name).stdout.split()
        if len(ids) != 1: raise RuntimeError('UNPROVEN_TRANSPORT_TARGET')
        item = json.loads(docker('inspect', ids[0]).stdout)[0]
        if item['Config']['Labels'].get('clipforge.parity.run') != nonce or item['Image'] != images[name]:
            raise RuntimeError('UNPROVEN_TRANSPORT_TARGET')
        network = item['NetworkSettings']['Networks'][project + '_' + logical]
        net = json.loads(docker('network', 'inspect', network['NetworkID']).stdout)[0]
        if not net['Internal'] or net['Labels'].get('clipforge.parity.run') != nonce:
            raise RuntimeError('UNPROVEN_TRANSPORT_NETWORK')
        addresses[name] = network['IPAddress']
    code = private / 'transport-code'
    code.mkdir()
    root = Path(__file__).resolve().parents[1]
    for name in ['scripts/probe-parity-routing.mjs', 'scripts/private-gce-upload-e2e.mjs',
                 'scripts/private-gce-operator.mjs', 'tests/e2e/totp.mjs']:
        destination = code / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, destination)
    minimal = {'environment': {'S3_BUCKET': payload['environment']['S3_BUCKET']},
               'ownerCredentials': payload['ownerCredentials'], 'tls': {'ca.crt': payload['tls']['ca.crt']}}
    (code / 'input.json').write_text(json.dumps(minimal))
    if fixture:
        shutil.copyfile(fixture, code / 'fixture.mp4')
        shutil.copyfile(private / 'video-plan.json', code / 'video-plan.json')
    program = r"""
const net=require('net'),cp=require('child_process');
const targets=JSON.parse(process.argv[1]),skip=process.argv[2]==='true',video=process.argv[3]==='true';
function forward(port,host,target){return new Promise(resolve=>{const s=net.createServer(a=>{const b=net.connect(target,host);a.pipe(b).pipe(a);a.on('error',()=>b.destroy());b.on('error',()=>a.destroy());});s.listen(port,'127.0.0.1',()=>resolve(s));});}
(async()=>{const servers=await Promise.all([forward(18443,targets.proxy,443),forward(18025,targets['private-staging-mailpit'],8025)]);const child=cp.spawn(process.execPath,['/probe/scripts/probe-parity-routing.mjs','/probe/input.json','/results/routing.json',...(skip?['--transport-only']:[]),...(video?['/probe/fixture.mp4','/probe/video-plan.json']:[])],{stdio:'inherit'});child.on('exit',code=>{for(const s of servers)s.close();process.exitCode=code;});})().catch(()=>process.exitCode=1);
"""
    cid = docker('create', '--network', project + '_default', '--label', 'clipforge.parity.run=' + nonce,
                 '--mount', 'type=bind,source=' + str(code) + ',target=/probe,readonly',
                 '--mount', 'type=bind,source=' + str(private) + ',target=/results',
                 '--entrypoint', 'node', images['api'], '-e', program, json.dumps(addresses),
                 str(transport_only).lower(), str(bool(fixture)).lower()).stdout.strip()
    helper_ids.append(cid)
    docker('network', 'connect', project + '_private-mail', cid)
    docker('start', '-a', cid, timeout=1800 if fixture else 100, check=False)
    docker('rm', cid)
    helper_ids.remove(cid)
    result = private / 'routing.json'
    return json.loads(result.read_text()) if result.exists() else {'status': 'FAIL', 'code': 'OBSERVER_OUTPUT_MISSING'}
