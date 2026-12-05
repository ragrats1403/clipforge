"""Exact historical graph proof, not general anonymous-volume adoption."""
import re

ANONYMOUS='d011db93c96f2afb64cb073c5cee7750964b170aaaa8538c4409ca286921c8b8'
INITIALIZER='e9b3c408a32d67e58d3100bdbaf04861fa3380b68eb1dc7f240e682e9d1c264a'
SESSION='06d7dc85bac21eb1'
NAMED={'google-ollama-models','google-whisper-cache','minio-data','postgres-data','redis-data','reframe-models','worker-scratch'}

def need(value,code):
 if not value:raise RuntimeError(code)

def cleanup_plan(snapshot,images):
 need(snapshot.get('applicationSession')==SESSION and snapshot.get('inventoryComplete') is True,'QUARANTINE_INVENTORY_INCOMPLETE')
 rows=snapshot['containers'];volumes=snapshot['volumes'];seen=set();ids=set();references={}
 need(len(rows)==len(images),'QUARANTINE_INVENTORY_INCOMPLETE')
 for c in rows:
  service=c.get('service');cid=c.get('id')
  need(c.get('project')=='clip-google-staging' and service in images and service not in seen and c.get('image')==images[service],'FOREIGN_CONTAINER_DENIED')
  need(isinstance(cid,str) and re.fullmatch('[a-f0-9]{64}',cid) and cid not in ids and c.get('state')=='created' and c.get('running') is False and c.get('pid')==0,'QUARANTINE_CONTAINER_STATE_DENIED')
  seen.add(service);ids.add(cid)
  for m in c['mounts']:
   if m.get('Type')=='volume':references.setdefault(m.get('Name'),[]).append((c,m))
 names={v.get('Name') for v in volumes};expected={'clip-google-staging_'+n for n in NAMED}|{ANONYMOUS}
 need(len(names)==len(volumes) and names==expected and set(references)==expected,'QUARANTINE_VOLUME_INVENTORY_INCOMPLETE')
 base='/var/tmp/clipforge-media-isolated-'+SESSION+'/docker-data/volumes/'
 for v in volumes:
  name=v['Name'];source=base+name+'/_data'
  need(v.get('Driver')=='local' and not v.get('optionKeys') and v.get('Mountpoint')==source,'FOREIGN_VOLUME_DENIED')
  need(all(m.get('Source')==source and m.get('Driver')=='local' for _,m in references[name]),'FOREIGN_VOLUME_ATTACHMENT')
  if name==ANONYMOUS:
   need(v.get('project') is None and v.get('logicalVolume') is None and len(references[name])==1,'ANONYMOUS_OWNER_AMBIGUOUS')
   c,m=references[name][0]
   need(c['id']==INITIALIZER and c['service']=='minio-init' and m['Destination']=='/data' and '/data' in snapshot['imageDeclaredVolumes'].get(c['image'],[]),'ANONYMOUS_OWNER_UNPROVEN')
  else:need(v.get('project')=='clip-google-staging' and v.get('logicalVolume')==name.removeprefix('clip-google-staging_'),'FOREIGN_VOLUME_DENIED')
 return {'containers':sorted(ids),'removeVolumes':sorted(names-{'clip-google-staging_'+n for n in ['google-ollama-models','google-whisper-cache','reframe-models']}),'identifiedAnonymous':ANONYMOUS,'ownerContainer':INITIALIZER,'adoptVolumes':[]}
