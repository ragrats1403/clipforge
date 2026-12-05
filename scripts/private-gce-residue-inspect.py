"""Read-only, bounded diagnostics before admitting a retained disposable daemon."""
import hashlib,json,os,re,subprocess,sys
from pathlib import Path

def container_metadata(daemon_roots):
 containers=[]
 for owner,data_root in daemon_roots:
  for p in (data_root/'docker-data/containers').glob('*/config.v2.json'):
   if len(containers)>=24:raise RuntimeError('RESIDUE_CONTAINER_LIMIT')
   try:
    if p.is_symlink() or p.resolve()!=p:raise ValueError('UNSAFE_METADATA')
    c=json.loads(p.read_text());h=json.loads((p.parent/'hostconfig.json').read_text());labels=c.get('Config',{}).get('Labels') or {};state=c.get('State') or {}
    mounts=[]
    for destination,mount in (c.get('MountPoints') or {}).items():
     if len(mounts)>=24:raise ValueError('MOUNT_LIMIT')
     mounts.append({k:str(v)[:512] if v is not None else None for k,v in {'destination':destination,'name':mount.get('Name'),'source':mount.get('Source'),'driver':mount.get('Driver'),'type':mount.get('Type')}.items()})
    containers.append({'daemonSession':owner,'id':c.get('ID'),'image':c.get('Image'),'project':labels.get('com.docker.compose.project'),'service':labels.get('com.docker.compose.service'),'running':state.get('Running'),'pid':state.get('Pid'),'restart':h.get('RestartPolicy',{}).get('Name'),'startedBefore':c.get('HasBeenStartedBefore'),'mounts':mounts})
   except (OSError,ValueError):containers.append({'daemonSession':owner,'metadataIncomplete':True,'id':p.parent.name})
 return containers

def inspect(session):
 if not re.fullmatch('[a-f0-9]{16}',session):raise ValueError('INVALID_SESSION')
 def command(args):
  p=subprocess.run(args,capture_output=True,timeout=20)
  return {'exit':p.returncode,'stdout':p.stdout.decode(errors='replace')[-16000:]}
 app_session=hashlib.sha256((session+':private-applications').encode()).hexdigest()[:16]
 roots=[Path('/var/lib/clipforge-private-e2e-'+session),Path('/var/tmp/clipforge-media-isolated-'+session)]
 daemon_roots=[(session,roots[1]),(app_session,Path('/var/tmp/clipforge-media-isolated-'+app_session))]
 logs=[]
 for name in ['dockerd.log','containerd.log']:
  p=roots[0]/'evidence'/name
  if p.is_file() and not p.is_symlink():
   with p.open('rb') as f:
    digest=hashlib.file_digest(f,'sha256').hexdigest();f.seek(max(0,p.stat().st_size-20000));tail=f.read().decode(errors='replace')
   tail=re.sub(r'(?i)(authorization|password|token|secret)([=: ]+)[^\s,]+',r'\1\2[REDACTED]',tail)
   logs.append({'name':name,'bytes':p.stat().st_size,'sha256':digest,'tail':tail})
 containers=container_metadata(daemon_roots)
 return {'session':session,'containers':containers,'nativeRootExists':(roots[0]/'native/host/workers/media-isolation/isolated_daemon.py').is_file(),'rootExists':[p.exists() for p in roots],'logs':logs,
  'masks':command(['systemctl','is-enabled','docker.service','docker.socket','containerd.service']),
  'disk':command(['df','-B1','/var/lib']),
  'processes':command(['ps','-eo','pid,ppid,pgid,comm']),
  'mounts':command(['findmnt','-rn','-o','TARGET,SOURCE,FSTYPE']),
  'loops':command(['losetup','--list','--json']),
  'memory':Path('/proc/meminfo').read_text()[:2000]}

if __name__=='__main__':
 if os.geteuid()!=0:raise RuntimeError('NATIVE_ROOT_REQUIRED')
 print(json.dumps(inspect(sys.argv[1])),flush=True)
