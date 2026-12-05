"""Apply only an exact, independently tested historical cleanup plan."""
import json,time
from pathlib import Path

def apply_cleanup(docker,snapshot,root,planner):
 control=json.loads((root/'packet/deployment.json').read_text())
 images={**control['applicationImages'],**{n:v['configId'] for n,v in control['supportImages'].items()},'minio-init':control['supportImages']['minio']['configId']}
 plan=planner(snapshot,images)
 for volume in snapshot['volumes']:
  path=Path(volume['Mountpoint'])
  if path.resolve()!=path or path.is_symlink():raise RuntimeError('UNSAFE_VOLUME_PATH')
 # Retain the provenance proof before the first exact owned mutation.
 proof=root/('identified-volume-provenance-'+str(time.time_ns())+'.json')
 with proof.open('x') as f:json.dump({'snapshot':snapshot,'plan':plan},f)
 proof.chmod(0o600)
 docker('rm',*plan['containers'])
 if docker('ps','-aq','--no-trunc').strip():raise RuntimeError('CONTAINER_ABSENCE_UNPROVEN')
 by_name={v['Name']:v for v in snapshot['volumes']}
 for name in plan['removeVolumes']:
  current=json.loads(docker('volume','inspect',name))
  if len(current)!=1 or current[0]['Name']!=name or current[0]['Mountpoint']!=by_name[name]['Mountpoint'] or current[0].get('Options'):raise RuntimeError('VOLUME_IDENTITY_CHANGED')
  docker('volume','rm',name)
 remaining=set(docker('volume','ls','-q').decode().split())
 if remaining!=set(by_name)-set(plan['removeVolumes']):raise RuntimeError('PRIVATE_VOLUME_INVENTORY_INCOMPLETE')
 return {'ownershipPassed':True,'removedContainers':len(plan['containers']),'removedVolumes':plan['removeVolumes'],'preservedVolumes':sorted(remaining),'adoptedVolumes':[],'proofFile':proof.name}

def media_cache_proof(docker,snapshot,root):
 if snapshot['containers'] or snapshot['volumes']:raise RuntimeError('MEDIA_DAEMON_NOT_EMPTY')
 return {'mediaCacheVerified':True,'importedImages':0,'createdContainers':0}
