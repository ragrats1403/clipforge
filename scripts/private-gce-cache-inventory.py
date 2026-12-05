"""Strict GET-only native inventory. Never starts a daemon or admits resources."""
import argparse,hashlib,http.client,json,os,pathlib,re,socket,stat,sys,urllib.parse

def need(value,code):
 if not value:raise RuntimeError(code)
def canonical(value):return isinstance(value,str) and re.fullmatch(r'sha256:[a-f0-9]{64}',value)

def audit(get,contract):
 """Inspect a complete stable graph; output contains no Env or volume contents."""
 info=get('/info');need(info.get('DockerRootDir')==contract['dataRoot'] and info.get('Driver')==contract.get('storageDriver','overlay2'),'UNPROVEN_DAEMON_IDENTITY')
 initial=get('/containers/json?all=1');need(isinstance(initial,list) and len(initial)<=24,'INCOMPLETE_CONTAINER_INVENTORY')
 ids=[x.get('Id') for x in initial];need(len(set(ids))==len(ids) and all(isinstance(x,str) and re.fullmatch('[a-f0-9]{64}',x) for x in ids),'INCOMPLETE_CONTAINER_INVENTORY')
 containers=[];issues=[]
 for identity in ids:
  item=get('/containers/'+identity+'/json');need(item.get('Id')==identity,'INCOMPLETE_CONTAINER_INVENTORY')
  labels=item.get('Config',{}).get('Labels') or {};service=labels.get('com.docker.compose.service')
  mounts=item.get('Mounts');need(isinstance(mounts,list) and len(mounts)<=24,'INCOMPLETE_CONTAINER_MOUNT_INVENTORY')
  containers.append({'id':identity,'image':item.get('Image'),'service':service,'project':labels.get('com.docker.compose.project'),'state':item.get('State',{}).get('Status'),'mounts':[{key:m.get(key) for key in ['Type','Name','Source','Destination','Driver','RW']} for m in mounts]})
  if labels.get('com.docker.compose.project')!='clip-google-staging' or contract['serviceImages'].get(service)!=item.get('Image'):issues.append('FOREIGN_CONTAINER_DENIED')
 if ids:issues.append('QUARANTINE_EXPECTED_ZERO_CONTAINERS')
 listed=get('/volumes');need(not listed.get('Warnings'),'INCOMPLETE_VOLUME_INVENTORY')
 need('Volumes' in listed,'INCOMPLETE_VOLUME_INVENTORY');volumes=[] if listed['Volumes'] is None else listed['Volumes'];need(isinstance(volumes,list) and len(volumes)<=24,'INCOMPLETE_VOLUME_INVENTORY')
 names=[x.get('Name') for x in volumes];need(all(isinstance(x,str) and re.fullmatch('[A-Za-z0-9_.-]{1,160}',x) for x in names) and len(names)==len(set(names)),'INCOMPLETE_VOLUME_INVENTORY')
 records=[]
 for name in names:
  item=get('/volumes/'+urllib.parse.quote(name,safe=''));need(item.get('Name')==name,'INCOMPLETE_VOLUME_INVENTORY')
  labels=item.get('Labels') or {};logical=contract['retainedVolumes'].get(name);mount=contract['dataRoot']+'/volumes/'+name+'/_data'
  owned=logical is not None and item.get('Driver')=='local' and not item.get('Options') and item.get('Mountpoint')==mount and labels.get('com.docker.compose.project')=='clip-google-staging' and labels.get('com.docker.compose.volume')==logical
  if not owned:issues.append('FOREIGN_OR_UNIDENTIFIED_VOLUME_DENIED')
  records.append({'name':name,'driver':item.get('Driver'),'mountpoint':item.get('Mountpoint'),'project':labels.get('com.docker.compose.project'),'logicalVolume':labels.get('com.docker.compose.volume'),'ownershipProven':owned})
 if set(names)!=set(contract['retainedVolumes']):issues.append('QUARANTINE_VOLUME_SET_INCOMPLETE_OR_EXTRA')
 need(all(m.get('Name') in names for c in containers for m in c['mounts'] if m.get('Type')=='volume'),'INCOMPLETE_CONTAINER_VOLUME_GRAPH')
 listed_images=get('/images/json?all=1');image_ids=[x.get('Id') for x in listed_images]
 need(len(image_ids)<=64 and len(set(image_ids))==len(image_ids) and all(canonical(x) for x in image_ids),'INCOMPLETE_IMAGE_INVENTORY')
 need(set(contract['serviceImages'].values()).issubset(image_ids),'REQUIRED_CACHE_IMAGE_MISSING')
 unknown_images=set(image_ids)-set(contract.get('knownRetainedImages',contract['serviceImages'].values()))
 if unknown_images:issues.append('UNREVIEWED_CACHED_IMAGE_NOT_ADMITTED')
 images=[]
 for identity in sorted(set(contract['serviceImages'].values())):
  need(canonical(identity),'UNPINNED_INVENTORY_IMAGE');item=get('/images/'+identity+'/json')
  need(item.get('Id')==identity and item.get('Os')=='linux' and item.get('Architecture')=='amd64','CACHED_IMAGE_IDENTITY_UNPROVEN')
  images.append(identity)
 final=get('/containers/json?all=1');final_volumes=get('/volumes');final_images=get('/images/json?all=1');need(not final_volumes.get('Warnings') and 'Volumes' in final_volumes,'INCOMPLETE_VOLUME_INVENTORY')
 final_rows=[] if final_volumes['Volumes'] is None else final_volumes['Volumes'];need(isinstance(final_rows,list),'INCOMPLETE_VOLUME_INVENTORY')
 need(sorted(x.get('Id') for x in final)==sorted(ids) and sorted(x.get('Name') for x in final_rows)==sorted(names),'INVENTORY_CHANGED_DURING_READ')
 def volume_stamp(rows):return {x['Name']:{key:x.get(key) for key in ['Driver','Options','Mountpoint','Labels','CreatedAt']} for x in rows}
 need(volume_stamp(final_rows)==volume_stamp(volumes),'INVENTORY_CHANGED_DURING_READ')
 need(info.get('Containers')==len(ids),'INCOMPLETE_CONTAINER_INVENTORY')
 need(sorted(x.get('Id') for x in final_images)==sorted(image_ids),'INVENTORY_CHANGED_DURING_READ')
 return {'inventoryComplete':True,'phase':'precreate-quarantine','ownershipProven':not issues,'issues':sorted(set(issues)),'containers':containers,'volumes':records,'allImageIds':sorted(image_ids),'unreviewedImageIds':sorted(unknown_images),'verifiedImageIds':images,'readOnlyRequests':True,'admissionAuthorized':False,'quiescenceAccepted':False}

def main(file):
 need(sys.platform=='linux' and os.geteuid()==0,'NATIVE_READ_ONLY_TARGET_REQUIRED');contract=json.loads(file.read_text());session=contract['session'];group=contract['authorityGroup']
 need(re.fullmatch('[a-f0-9]{16}',session) and re.fullmatch('[a-f0-9]{16}',group),'UNREVIEWED_INVENTORY_CONTRACT')
 kind=contract.get('daemonKind');need(kind in ['application','media'],'UNREVIEWED_DAEMON_KIND')
 app=hashlib.sha256((session+':private-applications').encode()).hexdigest()[:16] if kind=='application' else session
 need(contract['storageDriver']==('overlay2' if kind=='application' else 'vfs'),'UNREVIEWED_STORAGE_DRIVER')
 root=pathlib.Path('/var/lib/clipforge-private-e2e-'+session);run=pathlib.Path('/run/clipforge-media-isolated-'+app);data=pathlib.Path('/var/tmp/clipforge-media-isolated-'+app)
 for path in [root,run,data]:need(path.resolve(strict=True)==path and not path.is_symlink() and path.stat().st_uid==0 and not path.stat().st_mode&0o077,'UNPROVEN_NATIVE_ROOT')
 need(json.loads((root/'authority.json').read_text()).get('authorityGroup')==group and contract['dataRoot']==str(data/'docker-data'),'UNPROVEN_CACHE_AUTHORITY')
 cfg=json.loads((run/'docker.json').read_text());sock=run/'docker.sock'
 need(cfg['data-root']==contract['dataRoot'] and cfg['storage-driver']==contract['storageDriver'] and cfg['hosts']==['unix://'+str(sock)] and stat.S_ISSOCK(sock.stat().st_mode) and sock.stat().st_uid==0,'UNPROVEN_NATIVE_SOCKET')
 pid=int((run/'docker.pid').read_text());process=pathlib.Path('/proc')/str(pid)
 need(process.stat().st_uid==0 and (process/'comm').read_text().strip()=='dockerd' and str(run/'docker.json').encode() in (process/'cmdline').read_bytes().split(b'\0'),'UNPROVEN_NATIVE_DAEMON_PROCESS')
 def get(path):
  need(path.startswith(('/info','/containers/','/volumes','/images/')),'UNREVIEWED_READ_PATH')
  connection=http.client.HTTPConnection('localhost',timeout=10);connection.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);connection.sock.settimeout(10);connection.sock.connect(str(sock))
  try:
   connection.request('GET',path);response=connection.getresponse();need(response.status==200,'NATIVE_INVENTORY_READ_FAILED');raw=response.read(2*1024**2+1);need(len(raw)<=2*1024**2,'NATIVE_INVENTORY_LIMIT');return json.loads(raw)
  finally:connection.close()
 result=audit(get,contract)
 for volume in result['volumes']:
  if volume['ownershipProven']:
   path=pathlib.Path(volume['mountpoint']);need(path.resolve(strict=True)==path and not path.is_symlink() and path.is_dir(),'UNSAFE_VOLUME_PATH')
 print(json.dumps(result),flush=True)
 return result
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--contract',type=pathlib.Path,required=True);args=parser.parse_args()
 try:
  result=main(args.contract)
  if not result['ownershipProven']:raise SystemExit(2)
 except Exception as error:
  code=str(error) if re.fullmatch('[A-Z0-9_]{1,96}',str(error)) else 'NATIVE_INVENTORY_UNAVAILABLE'
  print(json.dumps({'inventoryComplete':False,'ownershipProven':False,'admissionAuthorized':False,'readOnlyRequests':True,'code':code}));raise SystemExit(1)
