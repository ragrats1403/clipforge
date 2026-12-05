"""Bounded forensic daemon admission: inventory only, no create/import/remove/adopt.

Run through the authorized pinned transport in a private mount namespace.
"""
import hashlib,importlib.util,json,os,re,shutil,signal,subprocess,sys,time
from pathlib import Path

def need(value,code):
 if not value:raise RuntimeError(code)

def inspect(session,application=True,action=None,expected_images=()):
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{16}',session),'NATIVE_ROOT_SESSION_REQUIRED')
 root=Path('/var/lib/clipforge-private-e2e-'+session)
 need(root.resolve()==root and root.stat().st_uid==0 and not root.stat().st_mode&0o077,'FOREIGN_SESSION_ROOT')
 source=root/'native/host/workers/media-isolation/isolated_daemon.py'
 need(hashlib.sha256(source.read_bytes()).hexdigest()=='d30d8bce2db708f50e84d15e8d74aebf7128a79b554c93ca287fc85e76c30efa','DAEMON_SOURCE_INTEGRITY')
 spec=importlib.util.spec_from_file_location('daemon',source);daemon=importlib.util.module_from_spec(spec);spec.loader.exec_module(daemon)
 app=hashlib.sha256((session+':private-applications').encode()).hexdigest()[:16] if application else session
 paths,ctr,cfg=daemon.configurations(app);cfg={**cfg,'storage-driver':'overlay2' if application else 'vfs'}
 data=Path(paths['data']);run=Path(paths['run'])
 need(data.resolve()==data and data.stat().st_uid==0 and not data.stat().st_mode&0o077,'FOREIGN_APPLICATION_ROOT')
 mappings={str(p):hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else None for p in [Path('/etc/projects'),Path('/etc/projid')]}
 def call(args,timeout=20,check=True):
  p=subprocess.run(args,capture_output=True,timeout=timeout,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8'})
  need(not check or p.returncode==0,'INSPECTION_COMMAND_FAILED');return p.stdout
 need(call(['systemctl','is-enabled','docker.service','docker.socket','containerd.service'],check=False).decode().splitlines()==['masked']*3,'ORIGINAL_SERVICE_MASK_CHANGED')
 for p in Path('/proc').glob('[0-9]*/comm'):
  try:need(p.read_text().strip() not in ['dockerd','containerd','runc'],'UNEXPECTED_DAEMON_PROCESS')
  except FileNotFoundError:pass
 # Refuse auto-restoration of processes before starting any forensic writer.
 for p in (data/'docker-data/containers').glob('*/config.v2.json'):
  need(p.resolve()==p and not p.is_symlink(),'UNSAFE_METADATA_PATH')
  c=json.loads(p.read_text());state=c.get('State') or {};h=json.loads((p.parent/'hostconfig.json').read_text())
  need(not state.get('Running') and not state.get('Pid') and h.get('RestartPolicy',{}).get('Name')=='no','CONTAINER_RESTART_STATE_UNPROVEN')
 need(not run.exists(),'APPLICATION_RUN_RESIDUE')
 run.mkdir(mode=0o700);Path(paths['client']).mkdir(mode=0o700)
 Path(paths['containerdConfig']).write_text(ctr);Path(paths['dockerConfig']).write_text(json.dumps(cfg))
 processes=[];rows=[];volumes=[];image_volumes={};exits=[];error=None;action_result=None;verified_images=[]
 def launch(args):
  p=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True);processes.append(p);return p
 def docker(*args):return call(daemon.client_argv(app,*args))
 def wait(fn,seconds):
  end=time.monotonic()+seconds
  while time.monotonic()<end:
   try:
    if fn():return
   except RuntimeError:pass
   time.sleep(.5)
  raise RuntimeError('FORENSIC_DAEMON_READINESS_TIMEOUT')
 try:
  call(['mount','--make-rprivate','/'])
  launch(['/usr/bin/containerd','--config',paths['containerdConfig']]);wait(lambda:Path(paths['containerdSocket']).is_socket(),30)
  launch(['/usr/bin/dockerd','--config-file',paths['dockerConfig']]);wait(lambda:bool(docker('info')),60)
  info=json.loads(docker('info','--format','{{json .}}'));need(info['DockerRootDir']==cfg['data-root'] and info['Driver']==cfg['storage-driver'],'FORENSIC_DAEMON_IDENTITY_CHANGED')
  ids=docker('ps','-aq','--no-trunc').decode().split();need(len(ids)<=24 and len(ids)==len(set(ids)),'INCOMPLETE_CONTAINER_INVENTORY')
  inventory=json.loads(docker('inspect',*ids)) if ids else []
  need(len(inventory)==len(ids) and {i.get('Id') for i in inventory}==set(ids),'INCOMPLETE_CONTAINER_INVENTORY')
  for item in inventory:
   labels=item['Config'].get('Labels') or {};state=item['State'];need(not state.get('Running') and not state.get('Pid'),'RUNNING_FORENSIC_CONTAINER')
   rows.append({'id':item['Id'],'image':item['Image'],'project':labels.get('com.docker.compose.project'),'service':labels.get('com.docker.compose.service'),'state':state.get('Status'),'running':state.get('Running'),'pid':state.get('Pid'),'mounts':[{k:m.get(k) for k in ['Type','Name','Source','Destination','Driver','RW']} for m in item.get('Mounts',[])]})
   image=json.loads(docker('image','inspect',item['Image']))[0];need(image['Id']==item['Image'],'IMAGE_IDENTITY_CHANGED');image_volumes[item['Image']]=sorted((image.get('Config',{}).get('Volumes') or {}).keys())
  for image_id in expected_images:
   value=json.loads(docker('image','inspect',image_id))[0];need(value['Id']==image_id,'CACHED_IMAGE_IDENTITY_CHANGED');verified_images.append(image_id)
  names=docker('volume','ls','-q').decode().split();need(len(names)<=32 and len(names)==len(set(names)),'INCOMPLETE_VOLUME_INVENTORY')
  for name in names:
   value=json.loads(docker('volume','inspect',name));need(len(value)==1 and value[0].get('Name')==name,'INCOMPLETE_VOLUME_INVENTORY')
   v=value[0];labels=v.get('Labels') or {};volumes.append({k:v.get(k) for k in ['Name','Driver','Mountpoint','CreatedAt']}|{'project':labels.get('com.docker.compose.project'),'logicalVolume':labels.get('com.docker.compose.volume'),'optionKeys':sorted((v.get('Options') or {}).keys())})
  if action:action_result=action(docker,{'applicationSession':app,'inventoryComplete':True,'containers':rows,'volumes':volumes,'imageDeclaredVolumes':image_volumes},root)
 except Exception as e:error=str(e) if re.fullmatch('[A-Z0-9_]{1,100}',str(e)) else type(e).__name__
 finally:
  for p in reversed(processes):
   forced=False
   if p.poll() is None:
    need(os.getpgid(p.pid)==p.pid,'PROCESS_GROUP_OWNERSHIP');os.killpg(p.pid,signal.SIGTERM)
    try:p.wait(timeout=60)
    except subprocess.TimeoutExpired:forced=True;os.killpg(p.pid,signal.SIGKILL);p.wait(timeout=5)
   exits.append({'pid':p.pid,'exitCode':p.returncode,'forced':forced})
  clean=len(exits)==2 and all(x['exitCode']==0 and not x['forced'] for x in exits)
  need(all((hashlib.sha256(Path(p).read_bytes()).hexdigest() if Path(p).exists() else None)==h for p,h in mappings.items()),'GLOBAL_PROJECT_MAPPING_CHANGED')
  mounts=[line.split(' ')[4] for line in Path('/proc/self/mountinfo').read_text().splitlines()]
  clean=clean and all(not m.startswith(str(run)+'/') and m!=str(run) and not m.startswith(str(data)+'/') for m in mounts)
  if clean:need(run.resolve()==run and not run.is_symlink(),'UNSAFE_RUN_CLEANUP');shutil.rmtree(run)
 if error is None and clean and action_result is not None:
  control=json.loads((root/'packet/deployment.json').read_text());public=json.loads((root/'packet/objects.json').read_text())
  marker=root/('application-cache-retained.json' if application else 'cache-retained.json')
  key='sourceBoundApplicationArchive' if application else 'sourceBoundNativeArchive';obj='application-images.tar' if application else control['nativeRuntimeObject']
  marker.write_text(json.dumps({'authorityGroup':control['authorityGroup'],'dataRoot':str(data),'quiescent':True,'verifiedImageIds':verified_images,key:public[obj]['sha256']}));marker.chmod(0o600)
 print(json.dumps({'applicationSession':app,'inventoryComplete':error is None,'containers':rows,'volumes':volumes,'imageDeclaredVolumes':image_volumes,'processExits':exits,'quiescent':clean,'quarantinePreserved':True,'error':error,'actionResult':action_result,'verifiedImages':verified_images}),flush=True)
 need(error is None and clean,'FORENSIC_INVENTORY_NOT_ACCEPTED')

if __name__=='__main__':inspect(sys.argv[1])
