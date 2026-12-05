"""Read-only diagnosis using the immutable worker's real configuration defaults."""
import json


PROGRAM = r"""
(async()=>{
 const {loadConfig}=await import('@clip/config');const cfg=loadConfig();
 const f=require('fs'),h=require('https'),c=require('child_process');
 for(const n of ['FFMPEG_PATH','FFPROBE_PATH'])c.execFileSync(cfg[n],['-version'],{stdio:'ignore'});
 f.accessSync(cfg.REFRAME_MODEL_PATH,f.constants.R_OK);
 const options={ca:f.readFileSync(process.env.MEDIA_BROKER_CA_FILE),cert:f.readFileSync(process.env.MEDIA_BROKER_CERT_FILE),key:f.readFileSync(process.env.MEDIA_BROKER_KEY_FILE),servername:'media-broker.internal',rejectUnauthorized:true};
 return await new Promise(resolve=>{const q=h.get(process.env.MEDIA_BROKER_URL+'/ready',options,r=>{resolve({toolsAndModelReadable:true,brokerHttpStatus:r.statusCode});r.resume();});q.setTimeout(5000,()=>q.destroy(Object.assign(Error(),{code:'ETIMEDOUT'})));q.on('error',e=>resolve({toolsAndModelReadable:true,brokerConnectCode:e.code}));});
})().then(v=>console.log(JSON.stringify(v))).catch(()=>console.log(JSON.stringify({toolsAndModelReadable:false,code:'WORKER_PREREQUISITE_CHECK_FAILED'})));
"""


def diagnose(docker, identity):
    return json.loads(docker('exec', identity, 'node', '-e', PROGRAM, timeout=20).stdout)


def diagnose_stopped(docker, item, project, nonce, private, helper_ids):
    path = private / 'worker-diagnosis.env'
    path.write_text('\n'.join(item['Config']['Env']))
    hosts = item['HostConfig'].get('ExtraHosts') or []
    if len(hosts) != 1 or not hosts[0].startswith('media-broker.internal:'):
        raise RuntimeError('UNPROVEN_BROKER_ROUTE')
    cid = docker('create', '--network', project + '_default', '--add-host', hosts[0], '--volumes-from', item['Id'] + ':ro',
                 '--env-file', path, '--label', 'clipforge.parity.run=' + nonce,
                 '--entrypoint', 'node', item['Image'], '-e', PROGRAM).stdout.strip()
    helper_ids.append(cid)
    result = docker('start', '-a', cid, timeout=20)
    docker('rm', cid)
    helper_ids.remove(cid)
    return json.loads(result.stdout)
