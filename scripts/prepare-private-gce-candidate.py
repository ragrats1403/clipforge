"""Render source overlays offline; secrets stay in the designated private folder."""
import argparse,hashlib,importlib.util,json,os,pathlib,subprocess
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('shared_deployment',ROOT/'scripts/private-deployment.py');shared=importlib.util.module_from_spec(spec);spec.loader.exec_module(shared)
OVERLAYS=shared.contract(ROOT)['overlays']
def sha(path):
 with pathlib.Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
def prepare(private_input,private_output,context='desktop-linux'):
 private_output=private_output.resolve();assert ROOT not in private_output.parents and private_output!=ROOT
 private_output.mkdir(parents=True,exist_ok=True)
 value=json.loads(private_input.read_text());env=shared.normalize_environment(value['environment']);release=json.loads((ROOT/'infrastructure/releases/private-gce-e2e.lock.json').read_text())
 tls=private_output/'tls';tls.mkdir(exist_ok=True)
 for name,content in value['tls'].items():
  assert name in ['ca.crt','frontend.crt','frontend.key','broker.crt','broker.key','worker.crt','worker.key']
  path=tls/name
  if path.exists():assert path.read_text()==content,'PRIVATE_TLS_COPY_CHANGED'
  else:path.write_text(content)
 for role,key in [('ca','MEDIA_CLIENT_CA_PATH'),('worker.crt','MEDIA_CLIENT_CERT_PATH'),('worker.key','MEDIA_CLIENT_KEY_PATH')]:env[key]=str(tls/('ca.crt' if role=='ca' else role))
 env.update({f'PRIVATE_E2E_{role.upper()}_IMAGE':entry['image'] for role,entry in release['images'].items()})
 env.update(APP_ENV_FILE=str(private_output/'app.env'),PRIVATE_E2E_TLS_ROOT=str(tls),MEDIA_BROKER_GATEWAY='172.30.247.1')
 (private_output/'app.env').write_text('\n'.join(k+'='+json.dumps(v) for k,v in env.items())+'\n')
 args=['docker','--context',context,'compose','--env-file',str(private_output/'app.env')]
 for name in OVERLAYS:args+=['-f',str(ROOT/'infrastructure'/name)]
 result=subprocess.run(args+['config','--format','json'],capture_output=True,text=True,env={**os.environ,**env},timeout=30)
 (private_output/'render.stderr').write_text(result.stderr)
 assert result.returncode==0,'COMPOSE_RENDER_FAILED_PROTECTED_DIAGNOSTICS'
 config=json.loads(result.stdout);config['services']={name:service for name,service in config['services'].items() if not service.get('profiles')}
 for service in config['services'].values():service.pop('build',None);service.pop('env_file',None)
 control={'applicationImages':{k:v['image'] for k,v in release['images'].items()},'sourceRevisions':{k:v['sourceRevision'] for k,v in release['images'].items()},'supportImages':shared.contract(ROOT)['supportImages']}
 config=shared.normalize_runtime({'compose':config,'environment':env},control,tls,ROOT/'infrastructure/Caddyfile.private-gce-e2e')
 # Guest execution rewrites only the reviewed role bind targets into its own
 # tmpfs. This local candidate uses real protected TLS files for offline checks.
 value.update(compose=config,environment=env);path=private_output/'candidate.private.json';path.write_text(json.dumps(value))
 return {'privatePayloadSha256':sha(path),'overlays':{name:sha(ROOT/'infrastructure'/name) for name in OVERLAYS},'immutableRuntimeNormalization':['exclude inactive profiles','remove build/env_file metadata','bind baked engine','offline Whisper cache'],'deploymentAuthorized':False}
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--private-input',type=pathlib.Path,required=True);parser.add_argument('--private-output',type=pathlib.Path,required=True);parser.add_argument('--context',default='desktop-linux');args=parser.parse_args();print(json.dumps(prepare(args.private_input,args.private_output,args.context)))
