"""One owned private E2E deployment. Run only through the authorized controller.
Reuses the accepted native containment, daemon, runtime and cleanup primitives.
"""
import argparse,hashlib,importlib.util,ipaddress,json,os,re,select,shutil,signal,socket,stat,subprocess,sys,tarfile,threading,time,urllib.parse,urllib.request
from pathlib import Path

def need(value,code):
 if not value:raise RuntimeError(code)
def module(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def volume_identity(info,session):
 # Bounded, non-secret diagnostics; never emit container Env or volume contents.
 labels=info.get('Labels') or {}
 fields={key:info.get(key) for key in ['Name','Driver','Mountpoint']} | {'project':labels.get('com.docker.compose.project'),'logicalVolume':labels.get('com.docker.compose.volume'),'expectedDaemonSession':session}
 return {key:value[:512] if isinstance(value,str) else None for key,value in fields.items()}

def owned_volume(info,session,expected=None):
 need(re.fullmatch('[a-f0-9]{16}',session) is not None,'INVALID_DAEMON_SESSION')
 p=Path(info.get('Mountpoint',''));root=Path('/var/tmp/clipforge-media-isolated-'+session+'/docker-data/volumes')
 labels=info.get('Labels') or {}
 need(p.name=='_data' and p.parent.parent==root and labels.get('com.docker.compose.project')=='clip-google-staging','FOREIGN_VOLUME_DENIED')
 if expected is not None:
  name=info.get('Name');need(name in expected and info.get('Driver')=='local' and not info.get('Options') and p==root/name/'_data' and labels.get('com.docker.compose.volume')==expected[name],'FOREIGN_VOLUME_DENIED')
 need(p.resolve()==p and not p.is_symlink(),'UNSAFE_VOLUME_PATH');return p

def compose_volume_owners(config):
 result={}
 for logical,value in config.get('volumes',{}).items():
  value=value or {};need(not value.get('external'),'FOREIGN_VOLUME_DENIED')
  name=value.get('name','clip-google-staging_'+logical)
  need(name=='clip-google-staging_'+logical,'FOREIGN_VOLUME_DENIED');result[name]=logical
 return result

def owned_volume_inventory(docker,session,config,emit=lambda *args:None):
 names=docker('volume','ls','-q').stdout.decode().split();need(len(names)==len(set(names)),'PRIVATE_VOLUME_INVENTORY_INCOMPLETE')
 expected=compose_volume_owners(config);mounts={}
 # Validate the entire inventory before any caller writes or removes a volume.
 for name in names:
  values=json.loads(docker('volume','inspect',name).stdout)
  need(len(values)==1 and values[0].get('Name')==name,'PRIVATE_VOLUME_INVENTORY_INCOMPLETE')
  emit('privateVolumeIdentity',volume_identity(values[0],session))
  mounts[name]=owned_volume(values[0],session,expected)
 required=set()
 for service in config.get('services',{}).values():
  for mount in service.get('volumes',[]):
   if mount.get('type')=='volume':
    logical=mount.get('source');need(logical in config.get('volumes',{}),'FOREIGN_VOLUME_DENIED');required.add('clip-google-staging_'+logical)
 need(required.issubset(mounts),'PRIVATE_VOLUME_INVENTORY_INCOMPLETE')
 return mounts

def owned_container_inventory(docker,images):
 # Docker's default -q is abbreviated; inspect always returns canonical IDs.
 ids=docker('ps','-aq','--no-trunc',timeout=10).stdout.decode().split()
 need(len(ids)==len(set(ids)) and all(re.fullmatch('[a-f0-9]{64}',v) for v in ids),'PRIVATE_CONTAINER_INVENTORY_INCOMPLETE')
 inventory=json.loads(docker('inspect',*ids,timeout=10).stdout) if ids else []
 need(len(inventory)==len(ids) and {item.get('Id') for item in inventory}==set(ids),'PRIVATE_CONTAINER_INVENTORY_INCOMPLETE')
 created_services(inventory,images)
 return inventory


def cleanup_container_images(config):
 # Before configuration admission, preserve quarantine instead of inferring a
 # cleanup manifest from an unfinished deployment. No removal is authorized.
 need(isinstance(config,dict) and isinstance(config.get('services'),dict) and bool(config['services']),'PRECONFIGURATION_CACHE_QUARANTINED')
 images={name:service.get('image') for name,service in config['services'].items()}
 need(all(isinstance(image,str) and re.fullmatch(r'sha256:[a-f0-9]{64}',image) for image in images.values()),'UNPROVEN_CLEANUP_IMAGES')
 return images


def worker_tls_environment():
 return {key:'/run/clipforge-media/'+name for key,name in [('MEDIA_CLIENT_CA_PATH','ca.crt'),('MEDIA_CLIENT_CERT_PATH','worker.crt'),('MEDIA_CLIENT_KEY_PATH','worker.key')]}

def bind_initializer_volume(config,contract):
 # Normalize the reviewed retained operator input; never inspect/adopt host data.
 need(contract=='named-initializer-data-v1','INITIALIZER_VOLUME_CONTRACT_REQUIRED')
 service=config['services']['minio-init'];logical='private-minio-init-data'
 mounts=service.get('volumes',[])
 need(not mounts or len(mounts)==1 and mounts[0].get('type')=='volume' and mounts[0].get('source')==logical and mounts[0].get('target')=='/data','FOREIGN_INITIALIZER_VOLUME_DENIED')
 value=config.setdefault('volumes',{}).get(logical) or {}
 need(not value.get('external') and value.get('name','clip-google-staging_'+logical)=='clip-google-staging_'+logical,'FOREIGN_INITIALIZER_VOLUME_DENIED')
 config['volumes'][logical]={'name':'clip-google-staging_'+logical}
 service['volumes']=[{'type':'volume','source':logical,'target':'/data'}]

def initializer_diagnostic(service,exit_code,raw,environment):
 text=raw.decode(errors='replace')
 for key,value in environment.items():
  if re.search('PASSWORD|SECRET|TOKEN|KEY|DATABASE_URL',key) and isinstance(value,str) and len(value)>=4:text=text.replace(value,'[REDACTED]')
 text=re.sub(r'(?i)(postgres(?:ql)?|https?)://[^\s/@]+:[^\s/@]+@',r'\1://[REDACTED]@',text)
 text=re.sub(r'(?i)(password|secret|token|authorization)([=:]\s*)[^\s,]+',r'\1\2[REDACTED]',text)
 return {'service':service,'exitCode':exit_code,'logBytes':len(raw),'logSha256':hashlib.sha256(raw).hexdigest(),'tail':text[-2000:]}

def bind_migration_engine(config,engine,artifact,staging):
 need(isinstance(engine,dict),'MIGRATION_ENGINE_CONTRACT_REQUIRED')
 need(engine.get('commit')=='0edf323efd1d98336f3f0a68684b56f689b900d3' and engine.get('platform')=='debian-openssl-3.0.x' and engine.get('package')=='@prisma/engines@7.10.0','UNREVIEWED_MIGRATION_ENGINE')
 if engine.get('mode')=='immutable-image':
  service=config['services']['migrate']
  need(engine.get('sha256')=='29557c21d47da6f1695ec1a747cb6c607dade5e44e8b3e4fa687bd4dc226956d' and engine.get('bytes')==23510888,'MIGRATION_ENGINE_INTEGRITY')
  need(isinstance(engine.get('image'),str) and re.fullmatch(r'sha256:[a-f0-9]{64}',engine['image']) and service.get('image')==engine['image'],'MIGRATION_ENGINE_IMAGE_MISMATCH')
  need(not service.get('volumes') and not artifact,'UNREVIEWED_MIGRATION_BIND')
  service.setdefault('environment',{})['PRISMA_SCHEMA_ENGINE_BINARY']='/opt/clipforge/schema-engine'
  return None
 need(engine.get('mode') in [None,'readonly-artifact'] and isinstance(artifact,dict),'MIGRATION_ENGINE_CONTRACT_REQUIRED')
 need(re.fullmatch('[a-f0-9]{64}',engine.get('sha256','')) and engine['sha256']==artifact.get('sha256') and engine.get('bytes')==artifact.get('bytes') and 0<engine['bytes']<80*1024**2,'MIGRATION_ENGINE_INTEGRITY')
 target='/run/clipforge-migration/schema-engine';source=Path(staging)/'assets'/engine['sha256'];service=config['services']['migrate']
 need(not service.get('volumes'),'UNREVIEWED_MIGRATION_BIND')
 service['volumes']=[{'type':'bind','source':str(source),'target':target,'read_only':True,'bind':{'create_host_path':False}}]
 service.setdefault('environment',{})['PRISMA_SCHEMA_ENGINE_BINARY']=target
 return source

def validate_cache_marker(marker,group,data_root,native_sha,identity_field='sourceBoundNativeArchive'):
 need(identity_field in ['sourceBoundNativeArchive','sourceBoundApplicationArchive'],'UNREVIEWED_CACHE_IDENTITY_FIELD')
 need(marker.get('authorityGroup')==group and marker.get('dataRoot')==str(data_root) and marker.get('quiescent') is True and marker.get(identity_field)==native_sha,'CACHED_DAEMON_OWNERSHIP_UNPROVEN')

def consume_cache_admission(marker,group,data_root,native_sha,identity_field='sourceBoundNativeArchive'):
 marker=Path(marker);need(not marker.is_symlink(),'UNSAFE_CACHE_MARKER')
 validate_cache_marker(json.loads(marker.read_text()),group,data_root,native_sha,identity_field)
 # Admission proves a stopped cache only. Consume before starting a writer so
 # a crash cannot leave an apparently reusable quiescent receipt.
 marker.unlink()

def consume_application_cache(marker,control,data_root,archive_sha):
 marker=Path(marker);need(not marker.is_symlink(),'UNSAFE_CACHE_MARKER')
 receipt=json.loads(marker.read_text())
 if receipt.get('sourceBoundApplicationArchive')==archive_sha:
  consume_cache_admission(marker,control['authorityGroup'],data_root,archive_sha,'sourceBoundApplicationArchive');return
 # This one reviewed engine-only upgrade preserves the three application images.
 # Consume the old quiescent ownership receipt; never relabel/adopt actual volumes.
 prior=control.get('applicationCachePredecessor',{})
 need(prior.get('archiveSha256')=='3f0682e9f99cb2d6931f2fa93e61aee2bc43f569abebb8bda423f92ea32fddb9' and archive_sha=='fda7240c832a6db5a7fe0f7238b1dca920eb9db8bb58baae4843cb7ea79f085f','UNREVIEWED_APPLICATION_CACHE_UPGRADE')
 images=control.get('applicationImages',{});old=prior.get('images',{})
 need(set(old)==set(images)=={'api','worker','web','migrate'} and all(old[k]==images[k] for k in ['api','worker','web']) and old['migrate']=='sha256:fed52adbf98887a18f66018f58918ade5125ac3ac30b523b595f63f2e359038a' and images['migrate']=='sha256:45c6cf95ae1576cabbf00336779f288cd516e8a0bc1ff8fd6c1df7e14b804424','UNREVIEWED_APPLICATION_IMAGE_UPGRADE')
 consume_cache_admission(marker,control['authorityGroup'],data_root,prior['archiveSha256'],'sourceBoundApplicationArchive')

def preserve_predecessor_archive(path,current_sha,predecessor_sha):
 path=Path(path);need(not path.is_symlink(),'UNSAFE_CACHED_ARTIFACT')
 if not path.exists():return
 need(path.is_file(),'UNSAFE_CACHED_ARTIFACT')
 with path.open('rb') as stream:actual=hashlib.file_digest(stream,'sha256').hexdigest()
 if actual==current_sha:return
 need(actual==predecessor_sha,'CACHED_ARTIFACT_INTEGRITY_FAILURE')
 retained=path.with_name(path.name+'.predecessor-'+actual)
 need(not retained.exists() and not retained.is_symlink(),'PREDECESSOR_ARCHIVE_ALREADY_PRESENT')
 path.rename(retained)

def readable_public_cache(root):
 # Public, hash-verified model data only. Never use this for TLS or application secrets.
 for path in [root,*root.rglob('*')]:
  need(not path.is_symlink(),'PUBLIC_CACHE_SYMLINK_DENIED');path.chmod(0o755 if path.is_dir() else 0o444)

def bounded_native_completion(expected,probe,load,deadline,now=time.monotonic,sleep=time.sleep,stage='IMAGE_LOAD',reserve=15):
 """One mutation only; reconcile CLI timeout against authoritative daemon state."""
 need(deadline-now()>reserve+5,stage+'_RESERVE_EXHAUSTED')
 present=probe();need(now()<deadline,stage+'_RESERVE_EXHAUSTED')
 if present==set(expected):return 'VERIFIED_CACHE_REUSED'
 budget=deadline-now()-reserve;need(budget>1,stage+'_RESERVE_EXHAUSTED')
 try:load(budget)
 except TimeoutError:
  while now()<deadline:
   if probe()==set(expected) and now()<deadline:return 'VERIFIED_AFTER_CLIENT_TIMEOUT'
   sleep(min(.5,max(0,deadline-now())))
  raise RuntimeError(stage+'_COMPLETION_UNPROVEN')
 need(now()<deadline and probe()==set(expected),stage+'_COMPLETION_UNPROVEN')
 return 'VERIFIED_IMPORT'

def container_creation_deadline(began,setup_seconds,development,now=time.monotonic):
 # Native VFS creation copied >18GiB and was still progressing at 19 minutes.
 # Extend only development setup; retain the original 30-minute service reserve.
 return min(began+setup_seconds-1800,now()+(2400 if development else 1200))

def bounded_image_load(expected,probe,load,deadline,now=time.monotonic,sleep=time.sleep):
 return bounded_native_completion(expected,probe,load,deadline,now,sleep)

def created_services(inventory,images):
 seen=set();ready=set()
 for item in inventory:
  labels=item.get('Config',{}).get('Labels',{});service=labels.get('com.docker.compose.service')
  need(labels.get('com.docker.compose.project')=='clip-google-staging' and service in images,'UNEXPECTED_PRIVATE_SERVICE')
  need(service not in seen and item.get('Image')==images[service],'PRIVATE_CONTAINER_IDENTITY_CHANGED')
  seen.add(service)
  if item.get('State',{}).get('Status')=='created':ready.add(service)
 return ready

def stop_running_owned_containers(docker,images):
 # Compose stop can wait on an unfinished create graph even when nothing runs.
 # Inspect exact owned identities and stop only actual processes; absence is
 # independently verified by the later remove/poll/daemon-quiescence checks.
 inventory=owned_container_inventory(docker,images)
 running=[item['Id'] for item in inventory if item.get('State',{}).get('Running') or item.get('State',{}).get('Status') in ['running','restarting','paused']]
 if running:docker('stop','--time','15',*running,timeout=45)

def remove_owned_containers(docker,images,session,config,emit=lambda *args:None):
 inventory=owned_container_inventory(docker,images)
 mounts=owned_volume_inventory(docker,session,config,emit)
 ids=[item['Id'] for item in inventory]
 if ids:docker('rm',*ids,timeout=45)
 need(not docker('ps','-aq','--no-trunc').stdout.strip(),'CONTAINER_ABSENCE_UNPROVEN')
 return mounts

def application_daemon_plan(daemon,session,launch_identity=None):
 namespace=session+':private-applications'
 if launch_identity is not None:
  need(re.fullmatch('[a-f0-9]{32}',launch_identity),'INVALID_APPLICATION_LAUNCH_IDENTITY')
  namespace+=':fresh:'+launch_identity
 app_session=hashlib.sha256(namespace.encode()).hexdigest()[:16]
 paths,containerd,config=daemon.configurations(app_session)
 need(app_session!=session and config['storage-driver']=='vfs','APPLICATION_DAEMON_SEPARATION')
 config={**config,'storage-driver':'overlay2'}
 return app_session,paths,containerd,config

def verify_fresh_application_root(path,identity=None):
 info=path.lstat()
 need(path.resolve()==path and stat.S_ISDIR(info.st_mode) and info.st_uid==0 and
      stat.S_IMODE(info.st_mode)==0o700,'FRESH_APPLICATION_ROOT_UNPROVEN')
 current=(info.st_dev,info.st_ino)
 need(identity is None or current==identity,'FRESH_APPLICATION_ROOT_CHANGED')
 return current

def claim_fresh_application_root(path,min_free,filesystem=shutil.disk_usage):
 need(path.parent.resolve()==path.parent,'FRESH_APPLICATION_PARENT_UNPROVEN')
 need(filesystem(path.parent).free>=min_free,'FRESH_APPLICATION_DISK_RESERVE')
 # Atomic exclusive claim. An interrupted or pre-existing directory is never
 # admitted, even if it contains a receipt that looks valid.
 try:path.mkdir(mode=0o700)
 except FileExistsError:raise RuntimeError('FRESH_APPLICATION_ROOT_ALREADY_EXISTS') from None
 return verify_fresh_application_root(path)

def verify_fresh_application_daemon(info,volumes,images,config):
 status=dict(info.get('DriverStatus') or [])
 need(info.get('Driver')=='overlay2' and info.get('DockerRootDir')==config['data-root'] and
      info.get('Containers')==0 and info.get('Images')==0 and
      status.get('driver-type')!='io.containerd.snapshotter.v1' and
      not volumes.stdout.strip() and not volumes.stderr and
      not images.stdout.strip() and not images.stderr,'FRESH_APPLICATION_DAEMON_UNPROVEN')

def fresh_media_plan(daemon,session,token,excluded):
 need(re.fullmatch('[a-f0-9]{32}',token),'INVALID_MEDIA_LAUNCH_IDENTITY')
 identity=hashlib.sha256((session+':private-media:fresh:'+token).encode()).hexdigest()[:16]
 need(identity not in {session,*excluded},'MEDIA_DAEMON_SEPARATION')
 paths,containerd,config=daemon.configurations(identity)
 need(config['storage-driver']=='vfs' and config['hosts']==['unix://'+paths['socket']],
      'MEDIA_DAEMON_SEPARATION')
 return identity,paths,containerd,config

def record_fresh_media_admission(path,check,watchdog_healthy,admission):
 need(check.get('ready') is True,'NATIVE_RUNTIME_NOT_READY')
 need(watchdog_healthy,'HOST_WATCHDOG_FAILED')
 result={**admission,'nativeChecksPassed':True,'cacheReuseAuthorized':False}
 with path.open('x') as receipt:
  json.dump(result,receipt)
  receipt.flush()
  os.fsync(receipt.fileno())
 return result

def preflight_fresh_application_dependencies(root,session,control,public):
 # Keep the accepted media admission path intact. If its historical cache is
 # quarantined, stop before creating staging files or opening either daemon.
 media_data=Path('/var/tmp/clipforge-media-isolated-'+session)
 marker=root/'cache-retained.json'
 if media_data.exists() or media_data.is_symlink():
  need(marker.is_file() and not marker.is_symlink(),'MEDIA_CACHE_ADMISSION_RECEIPT_REQUIRED')
  validate_cache_marker(json.loads(marker.read_text()),control['authorityGroup'],media_data,
                        public[control['nativeRuntimeObject']]['sha256'])

def support_cache_plan(images,rejected):
 rejected=set(rejected);expected={v['configId'] for v in images.values()}
 need(rejected.issubset(expected),'UNREVIEWED_SUPPORT_CACHE_REJECTION')
 restore=[(name,item) for name,item in images.items() if item['configId'] in rejected]
 for name,item in restore:need(re.fullmatch(r'[^\s]+@sha256:[a-f0-9]{64}',item['source']) is not None,'SUPPORT_SOURCE_NOT_PINNED')
 return sorted(expected-rejected),restore

def bind_worker_gateway(config,gateway):
 address=ipaddress.ip_address(gateway);need(address.version==4 and address.is_private,'PRIVATE_BROKER_GATEWAY_REQUIRED')
 worker=config['services']['worker'];expected=['media-broker.internal:'+str(address)]
 changed=worker.get('extra_hosts')!=expected;worker['extra_hosts']=expected
 return changed

def whisper_readiness_target(item,image,network,endpoint):
 labels=item.get('Config',{}).get('Labels',{});url=urllib.parse.urlparse(endpoint)
 need(re.fullmatch('[a-f0-9]{64}',item.get('Id','')) and item.get('Image')==image and item.get('State',{}).get('Running') is True and labels.get('com.docker.compose.project')=='clip-google-staging' and labels.get('com.docker.compose.service')=='staging-whisper','FOREIGN_WHISPER_SERVICE')
 nets=[value for value in item.get('NetworkSettings',{}).get('Networks',{}).values() if value.get('NetworkID')==network]
 need(url.scheme=='http' and url.hostname=='staging-whisper' and url.port==8000 and len(nets)==1,'PRIVATE_WHISPER_ENDPOINT_REQUIRED')
 address=ipaddress.ip_address(nets[0]['IPAddress']);need(address.version==4 and address.is_private and not address.is_loopback,'PRIVATE_WHISPER_ENDPOINT_REQUIRED')
 return str(address),8000

def daemon_cache_clean(exits):
 return set(exits)=={'dockerd.log','containerd.log'} and all(code==0 for code in exits.values())

def stop_owned_process(process,name,signal_group=None,group_of=None,owner_pid=None,now=time.monotonic):
 started=now();forced=False
 if process.poll() is None:
  if signal_group is None or group_of is None:
   need(os.name=='posix','LOCAL_CAPABILITY_UNAVAILABLE');signal_group=os.killpg;group_of=os.getpgid
  owner_pid=os.getpid() if owner_pid is None else owner_pid
  need(group_of(process.pid)==process.pid and process.pid!=owner_pid,'PROCESS_GROUP_OWNERSHIP')
  signal_group(process.pid,signal.SIGTERM)
  try:process.wait(timeout=60 if name in ['dockerd.log','containerd.log','app-dockerd.log','app-containerd.log'] else 8)
  except subprocess.TimeoutExpired:forced=True;signal_group(process.pid,getattr(signal,'SIGKILL',9));process.wait(timeout=5)
 return {'name':name,'pid':process.pid,'exitCode':process.returncode if process.returncode is not None and process.returncode>=0 else None,'signal':-process.returncode if process.returncode is not None and process.returncode<0 else None,'forced':forced,'elapsedSeconds':round(now()-started,3)}

def reuse_verified_artifact(destination,cache,wanted,ensure_capacity=None):
 destination,cache=Path(destination),Path(cache)
 for candidate in dict.fromkeys([destination,cache]):
  need(not candidate.is_symlink(),'UNSAFE_CACHED_ARTIFACT')
  if not candidate.exists():continue
  need(candidate.is_file() and candidate.stat().st_size==wanted['bytes'],'CACHED_ARTIFACT_INTEGRITY_FAILURE')
  with candidate.open('rb') as stream:need(hashlib.file_digest(stream,'sha256').hexdigest()==wanted['sha256'],'CACHED_ARTIFACT_INTEGRITY_FAILURE')
  if candidate!=destination:
   partial=destination.with_name(destination.name+'.partial');need(not partial.exists() and not partial.is_symlink(),'UNSAFE_CACHED_ARTIFACT')
   with candidate.open('rb') as src,partial.open('xb') as out:
    while block:=src.read(4*1024*1024):
     if ensure_capacity:ensure_capacity()
     out.write(block)
   with partial.open('rb') as out:need(hashlib.file_digest(out,'sha256').hexdigest()==wanted['sha256'],'CACHED_ARTIFACT_INTEGRITY_FAILURE')
   partial.replace(destination)
  return True
 need(not wanted.get('cacheRequired'),'REQUIRED_GUEST_ARTIFACT_CACHE_MISSING')
 return False

def run(session,packet,token):
 began=time.monotonic()
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{16}',session),'NATIVE_ROOT_SESSION_REQUIRED');os.umask(0o077)
 root=Path('/var/lib/clipforge-private-e2e-'+session);need(root.is_dir() and root.resolve()==root,'OWNED_ROOT_REQUIRED')
 control=json.loads((packet/'deployment.json').read_text());need(control['session']==session and control['memoryBytes']==268435456 and control['pids']==16,'DEPLOYMENT_BINDING_INVALID')
 g=module('accepted_guest',packet/'tests/native/acceptance_guest.py');g.containment()
 need(control.get('applicationRootPolicy') in (None,'fresh-per-attempt-v1'),'UNKNOWN_APPLICATION_ROOT_POLICY')
 fresh_application=control.get('applicationRootPolicy')=='fresh-per-attempt-v1'
 need(not fresh_application or (control.get('development') is True and control.get('applicationStorageDriver')=='overlay2'),'FRESH_APPLICATION_POLICY_UNSUPPORTED')
 public=json.loads((packet/'objects.json').read_text())
 need(control.get('mediaRootPolicy') in (None,'fresh-per-attempt-v1'),'UNKNOWN_MEDIA_ROOT_POLICY')
 fresh_media=control.get('mediaRootPolicy')=='fresh-per-attempt-v1'
 need(not fresh_media or fresh_application,'FRESH_MEDIA_POLICY_REQUIRES_FRESH_APPLICATION')
 if fresh_application and not fresh_media:preflight_fresh_application_dependencies(root,session,control,public)
 secrets=json.loads(sys.stdin.readline(131072));credential=secrets.pop('stagingCredential');need(credential['expiresAt']>time.time()+300 or (root/'cache-retained.json').exists(),'STAGING_CREDENTIAL_EXPIRED')
 need(fresh_media,'TEMPORARY_DATA_DISK_REQUIRES_FRESH_ROOTS')
 disk_contract=module('private_data_disk',packet/'scripts/private-gce-data-disk.py')
 disk_authority=secrets.pop('temporaryDataDisk',None);candidate_sha=control.get('sourceCandidateSha256')
 need(isinstance(disk_authority,dict) and isinstance(candidate_sha,str),'DATA_DISK_AUTHORIZATION_REQUIRED')
 data_root=Path('/mnt/clipforge-e2e-'+control['authorityGroup'])
 disk_ops=disk_contract.LinuxDiskOperations();disk_device=disk_ops.inspect_device(disk_authority.get('disk',{}).get('deviceName',''))
 disk_resume=secrets.pop('temporaryDataDiskReceipt',None)
 disk_receipt=disk_contract.provision_linux(disk_authority,session,control['authorityGroup'],candidate_sha,
  disk_authority.get('bootDiskIds',[]),disk_device,data_root,disk_ops,approved=True,resume=disk_resume)
 data_mountpoint=data_root
 disk_cache=disk_contract.verify_staged_cache(data_mountpoint,public)
 print(json.dumps({'kind':'privateDiskStageInventory','data':disk_cache}),flush=True)
 staging=data_root/'staging';native=data_root/'native'
 def download(name,destination):
  v=public[name];destination=Path(destination);cache=staging/'assets'/v['sha256'];disk_contract.ensure_runtime_reserve(data_mountpoint)
  if name=='application-images.tar' and destination==staging/'application-images.tar' and control.get('applicationCachePredecessor'):
   need(v['sha256']=='fda7240c832a6db5a7fe0f7238b1dca920eb9db8bb58baae4843cb7ea79f085f' and control['applicationCachePredecessor'].get('archiveSha256')=='3f0682e9f99cb2d6931f2fa93e61aee2bc43f569abebb8bda423f92ea32fddb9','UNREVIEWED_APPLICATION_CACHE_UPGRADE')
   preserve_predecessor_archive(destination,v['sha256'],control['applicationCachePredecessor']['archiveSha256'])
  if reuse_verified_artifact(destination,cache,v,lambda:disk_contract.ensure_runtime_reserve(data_mountpoint)):
   print(json.dumps({'kind':'privateArtifactReused','data':{'name':name,'bytes':v['bytes']}}),flush=True);return
  need(credential['expiresAt']>time.time()+60,'STAGING_CREDENTIAL_EXPIRED')
  tmp=destination.with_name(destination.name+'.partial');h=hashlib.sha256();count=0
  url='https://storage.googleapis.com/download/storage/v1/b/'+control['bucket']+'/o/'+urllib.parse.quote(name,safe='')+'?alt=media&generation='+v['generation']
  with urllib.request.urlopen(urllib.request.Request(url,headers={'Authorization':'Bearer '+credential['token']}),timeout=30) as src,tmp.open('xb') as out:
   while data:=src.read(4*1024*1024):
    need(time.monotonic()-began<control['guestSeconds']-360,'TRANSFER_DEADLINE');disk_contract.ensure_runtime_reserve(data_root);h.update(data);count+=len(data);need(count<=v['bytes'],'STAGED_ARTIFACT_SIZE_EXCEEDED');out.write(data)
  need(count==v['bytes'] and h.hexdigest()==v['sha256'],'STAGED_ARTIFACT_INTEGRITY_FAILURE');tmp.rename(destination)
 need(shutil.disk_usage(root).free>2*1024**3,'BOOT_DISK_RUNTIME_RESERVE')
 disk_contract.check_capacity(data_root,disk_contract.MIN_PROVISIONED_FREE)
 for name,object_info in public.items():
  print(json.dumps({'kind':'privateArtifactStaging','data':{'name':name,'bytes':object_info['bytes']}}),flush=True);download(name,staging/'assets'/object_info['sha256'])
 download(control['nativeRuntimeObject'],staging/'native.tar.gz')
 print(json.dumps({'kind':'privateArtifactsVerified','data':{'count':len(public),'sha256Verified':True}}),flush=True)
 disk_contract.ensure_runtime_reserve(data_mountpoint)
 with tarfile.open(staging/'native.tar.gz') as t:
  need(sum(m.size for m in t)<2*1024**3,'NATIVE_EXPANSION_LIMIT');t.extractall(native,filter='data')
 disk_contract.ensure_runtime_reserve(data_mountpoint)
 # All code below is from the separately hash-bound accepted native payload.
 for path in [native,*native.rglob('*')]:
  if path.is_symlink():need(native in path.resolve().parents,'NATIVE_SOURCE_SYMLINK_ESCAPE');continue
  os.chown(path,0,0);os.chmod(path,0o750 if path.is_dir() else 0o640)
 disk_contract.check_capacity(data_root,disk_contract.MIN_PROVISIONED_FREE)
 node=str(native/'node');os.chmod(node,0o550)
 daemon=module('private_daemon',native/'host/workers/media-isolation/isolated_daemon.py');paths,containerd,daemon_cfg=daemon.configurations(session)
 media_session=session;media_root_identity=None;media_work_identity=None;backing_owned=False;media_work=root
 if fresh_media:
  excluded=[application_daemon_plan(daemon,session,t)[0] for t in (None,token)]
  media_session,paths,containerd,daemon_cfg=fresh_media_plan(daemon,session,token,excluded)
 app_paths=None;app_session=None;app_root_identity=None;media_env=None;media_paths=paths;app_admitted=False;processes=[];loop=None;mounted=False;runtime=None;cfg=None;config=None;watchdog=None;broker=None;errors=[];success=False;cached_ids=[];daemon_admitted=False;ack=False;mount=root/'xfs';finish=root/'finish';phase='DAEMON';evidence=root/'evidence';
 if evidence.exists():evidence.rename(root/('evidence-'+str(time.time_ns())))
 evidence.mkdir(mode=0o700)
 if finish.exists():need(not finish.is_symlink(),'UNSAFE_FINISH_FILE');finish.unlink()
 sample_stop=threading.Event();sample_errors=[];samples={};sampler=None;process_exits={}
 mappings={str(p):hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else None for p in [Path('/etc/projects'),Path('/etc/projid')]}
 def emit(kind,data):print(json.dumps({'kind':kind,'data':data}),flush=True)
 def remaining(reserve=360):need(time.monotonic()-began<control['guestSeconds']-reserve,'GUEST_DEADLINE')
 def call(args,timeout=30,data=None,env=None,check=True):
  left=control['guestSeconds']-(time.monotonic()-began)-(0 if phase=='CLEANUP' else 360)
  need(left>0,'GUEST_OPERATION_DEADLINE');return g.call(args,timeout=min(timeout,left),data=data,env=env,check=check)
 def bind_data_root(source,target):
  plan=disk_contract.bind_plan(source,target,data_root)
  target=Path(plan['target']);source=Path(plan['source'])
  need(not target.exists() and not target.is_symlink(),'DATA_DISK_BIND_TARGET_ALREADY_EXISTS')
  source.mkdir(mode=0o700,exist_ok=True);need(source.stat().st_uid==0 and stat.S_IMODE(source.stat().st_mode)==0o700,'DATA_DISK_BIND_SOURCE_OWNERSHIP')
  target.mkdir(mode=0o700)
  call(['mount','--bind',str(source),str(target)],timeout=15)
  need(target.resolve()==target and target.stat().st_dev==source.stat().st_dev and target.stat().st_uid==0 and
       stat.S_IMODE(target.stat().st_mode)==0o700,'DATA_DISK_BIND_IDENTITY_UNPROVEN')
  return (target.stat().st_dev,target.stat().st_ino)
 def launch(args,name,env=None):
  log=(evidence/name).open('wb');p=subprocess.Popen(args,env=env or {'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8'},stdout=log,stderr=subprocess.STDOUT,start_new_session=True);processes.append((p,log));return p
 def stop(p):
  if p.pid in process_exits:return
  name=next((Path(log.name).name for process,log in processes if process is p),'unknown');process_exits[p.pid]=stop_owned_process(p,name);emit('privateProcessExit',process_exits[p.pid])
 def wait(fn,seconds=45):
  until=time.monotonic()+seconds
  while time.monotonic()<until:
   if fn():return
   time.sleep(.5)
  raise RuntimeError('SERVICE_READINESS_TIMEOUT')
 env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C.UTF-8','DOCKER_HOST':'unix://'+paths['socket'],'DOCKER_CONFIG':paths['client']}
 def docker(*args,**kw):
  if phase!='CLEANUP':disk_contract.ensure_runtime_reserve(data_root)
  result=call(['/usr/bin/docker',*args],env=env,**kw)
  if phase!='CLEANUP':disk_contract.ensure_runtime_reserve(data_root)
  return result
 def compose(*args,**kw):return docker('compose','--parallel','2','--project-directory',str(packet/'infrastructure'),'--env-file',str(Path('/run/clipforge-private-e2e-'+session)/'app.env'),'-f',str(packet/'compose.json'),*args,**kw)
 try:
  call(['mount','--make-rprivate','/'])
  os.environ['TMPDIR']=str(data_mountpoint/'job-tmp')
  if fresh_media:
   app_session,app_paths,app_containerd,app_config=application_daemon_plan(daemon,session,token)
   app_data_bind_identity=bind_data_root(data_root/'application-daemon',Path(app_paths['data']))
   app_root_identity=verify_fresh_application_root(Path(app_paths['data']))
   media_bind_identity=bind_data_root(data_root/'media-daemon',Path(paths['data']))
  data_root=Path(paths['data'])
  if fresh_media:
   media_root_identity=verify_fresh_application_root(data_root)
   disk_contract.check_capacity(data_root,disk_contract.MIN_PROVISIONED_FREE)
   media_work=Path('/mnt/clipforge-e2e-'+control['authorityGroup'])/('media-attempt-'+media_session)
   media_work_identity=claim_fresh_application_root(media_work,0)
   mount=media_work/'xfs'
   storage_layout=disk_contract.storage_path_map(data_mountpoint,
    Path(app_config['data-root']),Path(app_paths['data'])/'containerd-data',
    Path(daemon_cfg['data-root']),Path(paths['data'])/'containerd-data',media_work)
   emit('privateStorageLayout',storage_layout)
  for key in ['run','client']:need(not Path(paths[key]).exists(),'PRIVATE_DAEMON_RESIDUE');Path(paths[key]).mkdir(mode=0o700)
  if not fresh_media and data_root.exists():
   need(control.get('development') is True and data_root.resolve()==data_root and data_root.stat().st_uid==0 and not data_root.stat().st_mode&0o022,'CACHED_DAEMON_OWNERSHIP_UNPROVEN')
   consume_cache_admission(root/'cache-retained.json',control['authorityGroup'],data_root,public[control['nativeRuntimeObject']]['sha256'])
  elif not fresh_media:data_root.mkdir(mode=0o700)
  Path(paths['containerdConfig']).write_text(containerd);Path(paths['dockerConfig']).write_text(json.dumps(daemon_cfg))
  launch(['/usr/bin/containerd','--config',paths['containerdConfig']],'containerd.log');wait(lambda:Path(paths['containerdSocket']).is_socket())
  docker_daemon=launch(['/usr/bin/dockerd','--config-file',paths['dockerConfig']],'dockerd.log');wait(lambda:docker('info',check=False).returncode==0)
  info=json.loads(docker('info','--format','{{json .}}').stdout);need(info['DockerRootDir']==daemon_cfg['data-root'] and info['Driver']=='vfs' and info['Containers']==0,'PRIVATE_DAEMON_NOT_EMPTY')
  if fresh_media:
   verify_fresh_application_root(data_root,media_root_identity)
   for args in [('volume','ls','-q'),('image','ls','-aq')]:
    listing=docker(*args);need(not listing.stdout.strip() and not listing.stderr,'FRESH_MEDIA_INVENTORY_UNPROVEN')
   need(info.get('Images')==0,'FRESH_MEDIA_INVENTORY_UNPROVEN')
  daemon_admitted=True
  manifest=json.loads((native/'manifest.json').read_text());need(hashlib.file_digest((native/'images.tar').open('rb'),'sha256').hexdigest()==manifest['imageArchive']['sha256'],'NATIVE_IMAGE_ARCHIVE_INTEGRITY')
  native_ids=[control['runtimePolicy']['image'],control['supportImages']['postgres']['configId'],control['supportImages']['minio']['configId']]
  present=docker('image','ls','--all','--no-trunc','--format','{{.ID}}').stdout.decode().split()
  if not set(native_ids).issubset(present):docker('load','-i',str(native/'images.tar'),timeout=300 if control.get('development') else 90)
  phase='APPLICATION_STORAGE'
  if control.get('applicationStorageDriver')=='overlay2':
   if not fresh_media:
    app_session,app_paths,app_containerd,app_config=application_daemon_plan(daemon,session,token if fresh_application else None)
   need(not fresh_application or app_session!=application_daemon_plan(daemon,session)[0],'APPLICATION_DAEMON_SEPARATION')
   need(not Path(app_paths['run']).exists(),'APPLICATION_DAEMON_RESIDUE')
   app_data=Path(app_paths['data'])
   if fresh_application:
    if fresh_media:verify_fresh_application_root(app_data,app_root_identity)
    else:app_root_identity=claim_fresh_application_root(app_data,50*1024**3)
    for name in ['dockerd','containerd']:
     need(bool(call(['/usr/bin/'+name,'--version'],timeout=10).stdout.strip()),'APPLICATION_STORAGE_RUNTIME_UNPROVEN')
   elif app_data.exists():
    need(control.get('development') is True and app_data.resolve()==app_data and app_data.stat().st_uid==0 and not app_data.stat().st_mode&0o077,'APPLICATION_CACHE_OWNERSHIP_UNPROVEN')
    consume_application_cache(root/'application-cache-retained.json',control,app_data,public['application-images.tar']['sha256'])
   else:app_data.mkdir(mode=0o700)
   for key in ['run','client']:Path(app_paths[key]).mkdir(mode=0o700)
   # Probe only this disposable application root. Media's accepted VFS/XFS policy is unchanged.
   probe=Path(app_paths['data'])/'overlay-probe';probe.mkdir(mode=0o700)
   for name in ['lower','upper','work','merged']:(probe/name).mkdir()
   (probe/'lower/sentinel').write_text('sealed-lower');probe_mounted=False
   try:
    result=call(['mount','-t','overlay','overlay','-o','lowerdir='+str(probe/'lower')+',upperdir='+str(probe/'upper')+',workdir='+str(probe/'work'),str(probe/'merged')],timeout=10,check=False)
    need(result.returncode==0,'APPLICATION_OVERLAY_CAPABILITY_UNAVAILABLE');probe_mounted=True
    (probe/'merged/sentinel').write_text('copy-on-write');need((probe/'lower/sentinel').read_text()=='sealed-lower' and (probe/'upper/sentinel').read_text()=='copy-on-write','APPLICATION_OVERLAY_COPYUP_FAILED')
   finally:
    if probe_mounted:call(['umount','--',str(probe/'merged')],timeout=10)
   shutil.rmtree(probe)
   media_env=env.copy()
   Path(app_paths['containerdConfig']).write_text(app_containerd);Path(app_paths['dockerConfig']).write_text(json.dumps(app_config))
   launch(['/usr/bin/containerd','--config',app_paths['containerdConfig']],'app-containerd.log');wait(lambda:Path(app_paths['containerdSocket']).is_socket())
   launch(['/usr/bin/dockerd','--config-file',app_paths['dockerConfig']],'app-dockerd.log')
   env={**env,'DOCKER_HOST':'unix://'+app_paths['socket'],'DOCKER_CONFIG':app_paths['client']}
   wait(lambda:docker('info',check=False).returncode==0)
   app_info=json.loads(docker('info','--format','{{json .}}').stdout);need(app_info['Driver']=='overlay2' and app_info['DockerRootDir']==app_config['data-root'] and app_info['Containers']==0,'APPLICATION_DAEMON_IDENTITY_CHANGED')
   if fresh_application:
    verify_fresh_application_root(app_data,app_root_identity)
    verify_fresh_application_daemon(app_info,docker('volume','ls','-q'),docker('image','ls','-aq'),app_config)
    with (evidence/'fresh-application-initialized.json').open('x') as receipt:
     json.dump({'applicationSession':app_session,'authorityGroup':control['authorityGroup'],'dataRoot':app_config['data-root'],
                'rootIdentity':app_root_identity,'driver':'overlay2','emptyInventory':True,
                'applicationArchiveSha256':public['application-images.tar']['sha256'],
                'deploymentSha256':hashlib.sha256((packet/'deployment.json').read_bytes()).hexdigest(),
                'cacheReuseAuthorized':False},receipt)
   app_admitted=True
   # Prefer source archives when a former daemon cache was rejected by Docker CRC.
   rejected=set(control.get('rejectedSupportImageIds',[]));all_support={v['configId'] for v in control['supportImages'].values()}
   support_ids,restore_support=support_cache_plan(control['supportImages'],rejected);support_archive=(evidence if fresh_application else root)/'application-support.tar'
   if support_archive.exists():
    need(not support_archive.is_symlink(),'UNSAFE_SUPPORT_ARCHIVE');prior_sha=hashlib.file_digest(support_archive.open('rb'),'sha256').hexdigest();support_archive.rename(evidence/('rejected-support-'+prior_sha+'.partial.tar'))
   if control.get('rehydratedMediaCache') is True:
    need(set(support_ids)=={control['supportImages'][name]['configId'] for name in ['postgres','minio']},'NATIVE_SUPPORT_PLAN_CHANGED')
    source_archive=native/'images.tar';support_sha=hashlib.file_digest(source_archive.open('rb'),'sha256').hexdigest();need(support_sha==manifest['imageArchive']['sha256'],'NATIVE_IMAGE_ARCHIVE_INTEGRITY')
   else:
    call(['/usr/bin/docker','save','-o',str(support_archive),*sorted(set(support_ids)|{control['runtimePolicy']['image']})],env=media_env,timeout=300)
    need(support_archive.stat().st_size<6*1024**3 and shutil.disk_usage(root).free>12*1024**3,'DISK_RESERVE_EXHAUSTED')
    source_archive=support_archive;support_sha=hashlib.file_digest(source_archive.open('rb'),'sha256').hexdigest()
   app_present=docker('image','ls','--all','--no-trunc','--format','{{.ID}}').stdout.decode().split()
   if not set(support_ids).issubset(app_present):docker('load','-i',str(source_archive),timeout=600)
   for image in support_ids:need(json.loads(docker('image','inspect',image).stdout)[0]['Id']==image,'SUPPORT_IMAGE_CHANGED')
   if support_archive.exists():support_archive.unlink()
   for name,item in restore_support:
    if docker('image','inspect',item['configId'],check=False).returncode:docker('pull','--platform','linux/amd64',item['source'],timeout=1200)
    need(json.loads(docker('image','inspect',item['configId']).stdout)[0]['Id']==item['configId'],'RESTORED_SUPPORT_IMAGE_CHANGED')
    emit('privateRejectedSupportRestored',{'service':name,'image':item['configId'],'source':item['source'],'reason':'PRIOR_DOCKER_EXPORT_CHECKSUM_REJECTION'})
   emit('privateApplicationStorage',{'driver':'overlay2','mediaDriver':'vfs','separateDaemon':True,'copyupVerified':True,'supportImagesVerified':len(all_support),'locallyReusedSupportImages':len(support_ids),'rejectedCacheImages':sorted(rejected),'localSupportArchiveSha256':support_sha,'dataRoot':app_info['DockerRootDir'],'freeBytes':shutil.disk_usage(root).free})
  phase='APPLICATION_IMAGES';download('application-images.tar',staging/'application-images.tar')
  expected=set(control['applicationImages'].values())
  def image_probe():
   present=set()
   for image in expected:
    value=docker('image','inspect',image,timeout=3,check=False)
    if value.returncode==0:
     need(json.loads(value.stdout)[0]['Id']==image,'APPLICATION_IMAGE_CHANGED');present.add(image)
   return present
  def import_once(timeout):
   failures=[];original_emit=g.emit
   def capture(kind,value):
    if kind=='nativeCommandFailure':failures.append(value)
    original_emit(kind,value)
   g.emit=capture
   try:docker('load','-i',str(staging/'application-images.tar'),timeout=timeout)
   except RuntimeError:
    if failures and failures[-1].get('timedOut') is True:raise TimeoutError('IMAGE_LOAD_CLIENT_TIMEOUT') from None
    raise
   finally:g.emit=original_emit
  # Original controller setup deadline, with four minutes retained for remaining services.
  import_deadline=min(began+control['setupSeconds']-600,time.monotonic()+1800) if control.get('development') else min(began+control['setupSeconds']-240,time.monotonic()+300)
  emit('privateImageImportStarted',{'deadlineSecondsRemaining':round(import_deadline-time.monotonic(),2),'expectedImages':len(expected),'freeBytes':shutil.disk_usage(root).free})
  import_stop=threading.Event();resource_violation=[]
  def import_samples():
   while not import_stop.is_set():
    try:
     io={}
     for process,log in processes:
      try:io[str(process.pid)]={line.split(':')[0]:int(line.split(':')[1]) for line in Path('/proc/'+str(process.pid)+'/io').read_text().splitlines() if line.startswith(('read_bytes:','write_bytes:','rchar:','wchar:'))}
      except (OSError,ValueError):pass
      try:
       values=Path('/proc/'+str(process.pid)+'/stat').read_text().rsplit(')',1)[1].split();io.setdefault(str(process.pid),{})['cpuTicks']=int(values[11])+int(values[12])
      except (OSError,ValueError,IndexError):pass
     free=shutil.disk_usage(root).free;present=[]
     try:
      probe=subprocess.run(['/usr/bin/docker','image','ls','--all','--no-trunc','--format','{{.ID}}'],env=env,capture_output=True,timeout=3)
      if probe.returncode==0:present=sorted(expected.intersection(probe.stdout.decode().split()))
     except subprocess.TimeoutExpired:pass
     emit('privateImageImportProgress' if phase=='APPLICATION_IMAGES' else 'privateSetupProgress',{'stage':phase,'elapsedSeconds':round(time.monotonic()-began,2),'freeBytes':free,'presentImages':present,'daemonIo':io})
     if free<12*1024**3:
      resource_violation.append('DISK_RESERVE_EXHAUSTED');emit('privateResourceViolation',{'code':'DISK_RESERVE_EXHAUSTED'});stop(docker_daemon);return
    except Exception:emit('privateImageImportProgressUnavailable',True)
    import_stop.wait(15)
  import_thread=threading.Thread(target=import_samples,daemon=True);import_thread.start()
  try:
   try:outcome=bounded_image_load(expected,image_probe,import_once,import_deadline)
   finally:import_stop.set();import_thread.join(5)
   need(not resource_violation,'HOST_RESOURCE_PROTECTION_FAILURE')
  except BaseException:
   try:emit('privateImageImportIncomplete',{'presentImages':sorted(image_probe()),'freeBytes':shutil.disk_usage(root).free,'signalContext':g.signal_snapshot()})
   except Exception:emit('privateImageImportDiagnosticUnavailable',True)
   raise
  emit('privateImageImportVerified',{'outcome':outcome,'images':sorted(expected)})
  for name,image in control['applicationImages'].items():need(json.loads(docker('image','inspect',image).stdout)[0]['Id']==image,'APPLICATION_IMAGE_CHANGED')
  phase='SUPPORT_IMAGES'
  for name,v in control['supportImages'].items():
   if docker('image','inspect',v['configId'],check=False).returncode:
    remaining(780);docker('pull','--platform','linux/amd64',v['source'],timeout=1200 if control.get('development') else 240)
   need(json.loads(docker('image','inspect',v['configId']).stdout)[0]['Id']==v['configId'],'SUPPORT_IMAGE_CHANGED')
   need(shutil.disk_usage(root).free>12*1024**3,'DISK_RESERVE_EXHAUSTED')
  phase='PRIVATE_CONFIGURATION';tls=Path('/run/clipforge-private-e2e-'+session);tls.mkdir(mode=0o700)
  for name,text in secrets['tls'].items():need(name in ['ca.crt','frontend.crt','frontend.key','broker.crt','broker.key','worker.crt','worker.key'],'PRIVATE_FILE_NOT_ALLOWLISTED');(tls/name).write_text(text);(tls/name).chmod(0o440 if name=='worker.key' else 0o600 if name.endswith('.key') else 0o444)
  os.chown(tls/'worker.key',0,10001)
  shared=module('shared_deployment',packet/'scripts/private-deployment.py')
  application=shared.normalize_environment(secrets['environment']);application['APP_ENV_FILE']=str(tls/'app.env');application['PRIVATE_E2E_TLS_ROOT']=str(tls)
  application.update(worker_tls_environment())
  (tls/'app.env').write_text(''.join(k+'='+v+'\n' for k,v in application.items()));(tls/'app.env').chmod(0o600)
  config=secrets.pop('compose');
  bind_initializer_volume(config,control.get('initializerVolumeContract'))
  config=shared.normalize_runtime({'compose':config,'environment':application},control,tls,packet/'infrastructure/Caddyfile.private-gce-e2e')
  migration_engine=bind_migration_engine(config,control.get('migrationEngine'),public.get('prisma-schema-engine'),staging)
  if migration_engine is not None:
   need(migration_engine.is_file() and not migration_engine.is_symlink() and migration_engine.resolve()==migration_engine,'UNSAFE_MIGRATION_ENGINE_PATH');migration_engine.chmod(0o555)
  emit('privateMigrationEngineBound',{'commit':control['migrationEngine']['commit'],'sha256':control['migrationEngine']['sha256'],'readOnly':True,'mode':control['migrationEngine'].get('mode','readonly-artifact')})
  env.update(application)
  config['services']['staging-whisper']['environment']['HF_HUB_OFFLINE']='1'
  plugin=packet/'docker-compose';need(plugin.is_file(),'REVIEWED_COMPOSE_PLUGIN_REQUIRED');plugins=Path((app_paths or paths)['client'])/'cli-plugins';plugins.mkdir(mode=0o700);shutil.copyfile(plugin,plugins/'docker-compose');(plugins/'docker-compose').chmod(0o550)
  # Secrets are materialized only in the protected session root.
  compose_file=packet/'compose.json';compose_file.write_text(json.dumps(config));compose_file.chmod(0o600)
  validation="import{readFileSync}from'node:fs';import{validatePrivateGceDeployment}from'"+(packet/'scripts/private-gce-deployment.mjs').as_uri()+"';const control=JSON.parse(readFileSync(process.argv[2],'utf8'));validatePrivateGceDeployment({compose:JSON.parse(readFileSync(process.argv[1],'utf8')),environment:process.env},{images:control.applicationImages,supportImages:control.supportImages,migrationEngine:control.migrationEngine});console.log('PRIVATE_CONFIG_VALID');"
  call([node,'--input-type=module','-e',validation,str(compose_file),str(packet/'deployment.json')],env=env)
  create_images={name:service['image'] for name,service in config['services'].items()}
  def create_probe():
   ids=docker('ps','-aq','--filter','label=com.docker.compose.project=clip-google-staging',timeout=5).stdout.decode().split()
   return created_services(json.loads(docker('inspect',*ids,timeout=10).stdout) if ids else [],create_images)
  def create_once(timeout):
   failures=[];original_emit=g.emit
   def capture(kind,value):
    if kind=='nativeCommandFailure':failures.append(value)
    original_emit(kind,value)
   g.emit=capture
   try:compose('create','--no-build','--pull','never',timeout=timeout)
   except RuntimeError:
    if failures and failures[-1].get('timedOut') is True:raise TimeoutError('CONTAINER_CREATE_CLIENT_TIMEOUT') from None
    raise
   finally:g.emit=original_emit
  create_deadline=container_creation_deadline(began,control['setupSeconds'],control.get('development') is True)
  emit('privateContainerCreateStarted',{'services':sorted(create_images),'deadlineSecondsRemaining':round(create_deadline-time.monotonic(),2),'parallelLimit':2})
  import_stop.clear();import_thread=threading.Thread(target=import_samples,daemon=True);import_thread.start()
  try:create_outcome=bounded_native_completion(set(create_images),create_probe,create_once,create_deadline,stage='CONTAINER_CREATE',reserve=60)
  finally:import_stop.set();import_thread.join(5)
  need(not resource_violation,'HOST_RESOURCE_PROTECTION_FAILURE');emit('privateContainerCreateVerified',{'outcome':{'VERIFIED_IMPORT':'VERIFIED_CREATE','VERIFIED_CACHE_REUSED':'VERIFIED_EXISTING_CONTAINERS'}.get(create_outcome,create_outcome),'services':sorted(create_images)})
  mounts=owned_volume_inventory(docker,app_session or session,config,emit)
  emit('privateVolumesVerified',{'names':sorted(mounts),'ownershipProven':True})
  qwen=mounts['clip-google-staging_google-ollama-models'];whisper=mounts['clip-google-staging_google-whisper-cache'];frames=mounts['clip-google-staging_reframe-models'];scratch=mounts['clip-google-staging_worker-scratch'];os.chown(scratch,10001,10001)
  for name,v in public.items():
   if name.startswith('sha256-') or name=='8b':dest=qwen/shared.cache_relative('qwen',name)
   elif name.startswith('whisper/'):dest=whisper/shared.cache_relative('whisper',name.split('/')[-1],control['whisperRevision'])
   elif name=='version-RFB-320.onnx':dest=frames/name
   else:continue
   dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755);download(name,dest)
   if name=='version-RFB-320.onnx':
    dest.chmod(0o444);frames.chmod(0o755)
  refs=whisper/'hub/models--Systran--faster-whisper-base.en/refs';refs.mkdir(parents=True,exist_ok=True);(refs/'main').write_text(control['whisperRevision'])
  for cache in [qwen,whisper,frames]:readable_public_cache(cache)
  phase='XFS';disk_contract.ensure_runtime_reserve(data_root);mount.mkdir(mode=0o700);backing=media_work/'scratch.xfs';fd=os.open(backing,os.O_CREAT|os.O_EXCL|os.O_RDWR|os.O_NOFOLLOW,0o600);backing_owned=True
  try:os.posix_fallocate(fd,0,512*1024**2);os.fsync(fd)
  finally:os.close(fd)
  disk_contract.ensure_runtime_reserve(data_root)
  loop=call(['/usr/sbin/losetup','--find','--show',str(backing)]).stdout.decode().strip();need(re.fullmatch('/dev/loop[0-9]+',loop),'UNSAFE_LOOP_DEVICE');need(call(['/usr/sbin/losetup','-n','-O','BACK-FILE',loop]).stdout.decode().strip()==str(backing),'LOOP_OWNERSHIP')
  call(['/usr/sbin/mkfs.xfs','-f',loop]);call(['mount','-t','xfs','-o','prjquota,nodev,nosuid,noexec',loop,str(mount)]);mounted=True
  disk_contract.ensure_runtime_reserve(data_root)
  cfg=control['runtimePolicy'];need(cfg['root']==str(root/'xfs') and cfg['daemonSession']==session and cfg['memoryBytes']==268435456 and cfg['pids']==16 and cfg['inodes']==16,'EXECUTOR_POLICY_CHANGED');cfg={**cfg,'daemonSession':media_session,'root':str(mount)};policy=tls/'runtime.json';policy.write_text(json.dumps(cfg));runtime_path=native/'host/workers/media-isolation/runtime.py';runtime=module('private_native_runtime',runtime_path);runtime.policy(cfg)
  watchdog=launch(['/usr/bin/python3','-B',str(runtime_path),'watchdog','--config',str(policy)],'watchdog.log');wait(lambda:time.monotonic()-runtime.journal(cfg).watchdog()<1)
  check=json.loads(call(['/usr/bin/python3','-B',str(runtime_path),'check','--config',str(policy)]).stdout);need(check.get('ready') is True,'NATIVE_RUNTIME_NOT_READY')
  if fresh_media:
   verify_fresh_application_root(Path(paths['data']),media_root_identity)
   admission={'daemonSession':media_session,'dataRoot':daemon_cfg['data-root'],'rootIdentity':media_root_identity,
              'authorityGroup':control['authorityGroup'],'nativeArchiveSha256':public[control['nativeRuntimeObject']]['sha256'],
              'memoryBytes':cfg['memoryBytes'],'pids':cfg['pids']}
   admission=record_fresh_media_admission(evidence/'fresh-media-admission.json',check,
              watchdog.poll() is None and 0<=time.monotonic()-runtime.journal(cfg).watchdog()<2,admission)
   emit('privateFreshMediaAdmission',admission)
  phase='DATABASE';compose('up','-d','--no-recreate','--no-build','--pull','never',*shared.services_for(packet,'foundation'),timeout=90)
  for service in shared.services_for(packet,'foundation'):
   wait(lambda service=service: json.loads(docker('inspect',compose('ps','-q',service).stdout.decode().strip()).stdout)[0]['State'].get('Health',{}).get('Status')=='healthy',60)
  for service in shared.services_for(packet,'initializers'):
   compose('up','-d','--no-recreate','--no-deps',service,timeout=60)
   cid=compose('ps','-a','-q',service).stdout.decode().strip()
   wait(lambda:json.loads(docker('inspect',cid).stdout)[0]['State']['Status']=='exited',90)
   exit_code=json.loads(docker('inspect',cid).stdout)[0]['State']['ExitCode']
   if exit_code!=0:
    result=docker('logs','--tail','40',cid,timeout=10,check=False)
    emit('privateInitializerExit',initializer_diagnostic(service,exit_code,result.stdout+result.stderr,application))
   need(exit_code==0,'OWNED_INITIALIZATION_FAILED')
  postgres_id=compose('ps','-q','postgres').stdout.decode().strip()
  applied=docker('exec',postgres_id,'psql','-v','ON_ERROR_STOP=1','-U',application['POSTGRES_USER'],'-d',application['POSTGRES_DB'],'-At','-c',"SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL").stdout.decode().strip()
  need(applied=='24','OWNED_MIGRATION_COUNT_MISMATCH')
  emit('privateMigrationsVerified',{'applied':24})
  emit('privateInitializersVerified',{'services':shared.services_for(packet,'initializers'),'exitCodes':[0,0]})
  def sample():
   while not sample_stop.wait(.05):
    try:
     for identity,value in g.resource_sample(runtime,cfg).items():
      need(value['memory.max']==268435456 and value['pids.max']==16 and value.get('memory.events',{}).get('oom_kill',0)==0,'EXECUTOR_RESOURCE_BOUNDARY_FAILED')
      old=samples.get(identity,{});value['memory.peak']=max(value['memory.peak'],old.get('memory.peak',0));samples[identity]=value
    except Exception as error:
     sample_errors.append(str(error) if re.fullmatch('[A-Z0-9_]{1,80}',str(error)) else type(error).__name__);return
  sampler=threading.Thread(target=sample,daemon=True);sampler.start()
  inventory={}
  for name in ['postgres','minio']:
   cid=compose('ps','-a','-q',name).stdout.decode().strip();item=json.loads(docker('inspect',cid).stdout)[0];net=next(v for k,v in item['NetworkSettings']['Networks'].items() if 'default' in k);inventory[name]={'id':item['Id'],'ip':net['IPAddress'],'networkId':net['NetworkID']}
  network=json.loads(docker('network','inspect',inventory['postgres']['networkId']).stdout)[0];need(network['Internal'] is True,'PUBLIC_NETWORK_DENIED');gateway=network['IPAM']['Config'][0]['Gateway']
  # Proxy isn't started yet; its address is allocated by create/start before readiness.
  worker_routing_changed=bind_worker_gateway(config,gateway)
  compose_file.write_text(json.dumps(config))
  environment={**(media_env or env),**application,'DATABASE_URL':application['DATABASE_URL'].replace('@postgres:','@'+inventory['postgres']['ip']+':'),'S3_ENDPOINT':'http://'+inventory['minio']['ip']+':9000'}
  broker_stage=media_work/'stage'
  broker_config={'host':gateway,'port':19443,'ca':str(tls/'ca.crt'),'cert':str(tls/'broker.crt'),'key':str(tls/'broker.key'),'policy':str(policy),'runtimeScript':str(runtime_path),'stagingRoot':str(broker_stage),'peers':[{'fingerprint':control['workerFingerprint'],'workerId':application['WORKER_ID']}]}
  broker_stage.mkdir(mode=0o700,exist_ok=not fresh_media);broker_file=tls/'broker.json';broker_file.write_text(json.dumps(broker_config));environment['MEDIA_BROKER_CONFIG']=str(broker_file)
  broker=launch([node,str(native/'app/dist/media-broker-main.js')],'broker.log',environment);wait(lambda:b'MEDIA_BROKER_READY' in (evidence/'broker.log').read_bytes(),30)
  phase='APPLICATION_READINESS';compose('up','-d','--no-recreate','--no-deps','--no-build','--pull','never',*shared.services_for(packet,'application'),timeout=120)
  for service in shared.services_for(packet,'applicationHealthy'):
   cid=compose('ps','-q',service).stdout.decode().strip();wait(lambda:json.loads(docker('inspect',cid).stdout)[0]['State'].get('Health',{}).get('Status')=='healthy',90)
  whisper_cid=compose('ps','-q','staging-whisper').stdout.decode().strip()
  whisper_target=whisper_readiness_target(json.loads(docker('inspect',whisper_cid).stdout)[0],control['supportImages']['staging-whisper']['configId'],inventory['postgres']['networkId'],application['TRANSCRIPTION_ENDPOINT'])
  def whisper_listening():
   try:
    with socket.create_connection(whisper_target,timeout=2):return True
   except OSError:return False
  wait(whisper_listening,90);emit('privateWhisperEndpointReady',{'transport':'private-tcp','inferenceAccepted':False})
  # Recreate the inactive worker when its offline gateway placeholder changed.
  compose('up','-d',*(() if worker_routing_changed else ('--no-recreate',)),'--no-deps','--no-build','--pull','never',*shared.services_for(packet,'worker'),timeout=60)
  worker_cid=compose('ps','-q','worker').stdout.decode().strip();wait(lambda:json.loads(docker('inspect',worker_cid).stdout)[0]['State'].get('Health',{}).get('Status')=='healthy',90)
  # Compose up can recreate the worker with its derived gateway; inspect actual identities.
  for name in ['proxy','private-staging-mailpit','worker']:
   cid=compose('ps','-q',name).stdout.decode().strip();item=json.loads(docker('inspect',cid).stdout)[0];need(item['Config']['Labels']['com.docker.compose.project']=='clip-google-staging','FOREIGN_SERVICE')
   net=next(v for k,v in item['NetworkSettings']['Networks'].items() if 'default' in k or name=='private-staging-mailpit');inventory[name]={'id':item['Id'],'ip':net['IPAddress']}
  ollama_cid=compose('ps','-q','ollama').stdout.decode().strip();oi=json.loads(docker('inspect',ollama_cid).stdout)[0];oip=next(iter(oi['NetworkSettings']['Networks'].values()))['IPAddress']
  with urllib.request.urlopen('http://'+oip+':11434/api/tags',timeout=10) as response:model_inventory=json.load(response)
  model_file=root/'model-inventory.json';model_file.write_text(json.dumps(model_inventory))
  model_validation="import{readFileSync}from'node:fs';import{validateStagingModelInventory}from'"+(packet/'scripts/staging-model-profile.mjs').as_uri()+"';validateStagingModelInventory(process.env,JSON.parse(readFileSync(process.argv[1],'utf8')));console.log('PINNED_MODEL_READY');"
  call([node,'--input-type=module','-e',model_validation,str(model_file)],env=env)
  remaining(780);need(watchdog.poll() is None and broker.poll() is None,'HOST_SUPERVISOR_FAILED');emit('privateReady',{'proxyIp':inventory['proxy']['ip'],'mailpitIp':inventory['private-staging-mailpit']['ip'],'workerContainer':inventory['worker']['id'],'executorMemoryBytes':cfg['memoryBytes'],'executorPids':cfg['pids']})
  phase='UPLOAD_TO_DOWNLOAD'
  while not finish.exists():
   remaining(360);need(not sample_errors,'EXECUTOR_RESOURCE_BOUNDARY_FAILED');need(watchdog.poll() is None and broker.poll() is None and time.monotonic()-runtime.journal(cfg).watchdog()<2,'HOST_WATCHDOG_FAILED');time.sleep(.5)
  success=finish.read_text().strip()=='PASS'
  phase='BACKUP_RESTORE'
  if success:
   backup=call([node,str(packet/'scripts/private-gce-db-checkpoint.mjs'),'--execute-owned-checkpoint','--session',session,'--daemon-session',app_session or session,'--container',inventory['postgres']['id'],'--postgres-image-id',control['supportImages']['postgres']['configId']],timeout=90,env=env)
   emit('privateDatabaseRestore',json.loads(backup.stdout))
 except BaseException as error:
  emit('privateFailure',{'stage':phase,'code':str(error) if re.fullmatch('[A-Z0-9_]{1,80}',str(error)) else type(error).__name__});success=False
 finally:
  phase='CLEANUP';cleaned=True
  sample_stop.set()
  if sampler:sampler.join(3);cleaned=not sampler.is_alive() and not sample_errors
  emit('privateResourceSamples',{'executors':samples,'errors':sample_errors,'samplerStopped':sampler is None or not sampler.is_alive()})
  emit('quotaEvidenceReady',{'token':token});ack=False
  if select.select([sys.stdin],[],[],5)[0]:ack=sys.stdin.readline(128).strip()=='ACK:'+token
  try:
   if broker:stop(broker)
   if paths and Path((app_paths or paths)['socket']).exists() and config is not None:
    stop_running_owned_containers(docker,{name:service['image'] for name,service in config['services'].items()})
   if broker:stop(broker)
   if runtime:
    wait(lambda:not runtime.journal(cfg).records(),40)
    with runtime.journal(cfg).connection() as db:records=[dict(row) for row in db.execute('SELECT * FROM native_operations')]
    for record in records:g.verified_reclaimed(runtime,cfg,record,'private-e2e')
    emit('privateQuotaReclaimed',{'operations':len(records),'allZero':True})
   if paths and Path((app_paths or paths)['socket']).exists():
    cached_ids=call(['/usr/bin/docker','image','ls','--all','--no-trunc','--format','{{.ID}}'],env=media_env or env).stdout.decode().split()
    if fresh_application and config is None:
     need(app_admitted,'FRESH_APPLICATION_DAEMON_UNPROVEN')
     for args in [('ps','-aq','--no-trunc'),('volume','ls','-q')]:
      result=docker(*args);need(not result.stdout.strip() and not result.stderr,'FRESH_APPLICATION_CLEANUP_INVENTORY_UNPROVEN')
     owned_mounts=[]
    else:owned_mounts=remove_owned_containers(docker,cleanup_container_images(config),app_session or session,config,emit)
    if media_env:
     result=call(['/usr/bin/docker','ps','-aq'],env=media_env);need(not result.stdout.strip(),'MEDIA_CONTAINER_ABSENCE_UNPROVEN')
     # Retain only public model caches; every retry receives fresh test DB/storage.
     model_volumes={'clip-google-staging_'+name for name in ['google-ollama-models','google-whisper-cache','reframe-models']}
     for name in owned_mounts:
      if name not in model_volumes:docker('volume','rm',name,timeout=30)
  except Exception as e:cleaned=False;errors.append(str(e) if re.fullmatch('[A-Z0-9_]{1,80}',str(e)) else type(e).__name__)
  if not g.quiesce_controllers(processes,stop):cleaned=False;errors.append('CONTROLLERS_NOT_QUIESCENT')
  for process,log in reversed(processes):
   try:stop(process)
   except Exception:cleaned=False;errors.append('PROCESS_CLEANUP')
   log.close()
  if cleaned:
   mounted,loop,failures=g.release_filesystem(mount,mounted,loop);errors+=failures;cleaned=not failures
  if cleaned and app_paths:
   try:
    need(app_admitted and all(process.returncode==0 for process,log in processes if Path(log.name).name in ['app-dockerd.log','app-containerd.log']),'APPLICATION_DAEMON_QUIESCENCE_UNPROVEN')
    g.release_owned_daemon_mounts(app_paths,app_session,True)
    if fresh_application:verify_fresh_application_root(Path('/mnt/clipforge-e2e-'+control['authorityGroup'])/'application-daemon',app_root_identity)
    for key in (['run'] if control.get('development') and not fresh_application else ['run','data']):
     target=Path(app_paths[key]);need(target.name=='clipforge-media-isolated-'+app_session and target.resolve()==target and not target.is_symlink(),'UNSAFE_APPLICATION_DAEMON_CLEANUP');shutil.rmtree(target)
    if control.get('development') and not fresh_application:
     (root/'application-cache-retained.json').write_text(json.dumps({'authorityGroup':control['authorityGroup'],'dataRoot':app_paths['data'],'quiescent':True,'sourceBoundApplicationArchive':public['application-images.tar']['sha256']}))
   except Exception:cleaned=False;errors.append('APPLICATION_DAEMON_CLEANUP_UNPROVEN')
  if cleaned:
   try:
    if fresh_media:
     need(daemon_admitted,'FRESH_MEDIA_CLEANUP_UNPROVEN')
     verify_fresh_application_root(Path(paths['data']),media_root_identity)
     need(daemon_cache_clean({Path(log.name).name:process.returncode for process,log in processes if Path(log.name).name in ['dockerd.log','containerd.log']}),'FRESH_MEDIA_CLEANUP_UNPROVEN')
    g.release_owned_daemon_mounts(paths,media_session,True)
   except Exception:cleaned=False;errors.append('OWNED_DAEMON_MOUNTS')
  need(all((hashlib.sha256(Path(p).read_bytes()).hexdigest() if Path(p).exists() else None)==h for p,h in mappings.items()),'GLOBAL_PROJECT_MAPPING_CHANGED')
  cache_preserved=False
  if cleaned and control.get('development') and daemon_admitted and not fresh_media:
   exits={Path(log.name).name:process.returncode for process,log in processes if Path(log.name).name in ['dockerd.log','containerd.log']}
   if daemon_cache_clean(exits):cache_preserved=True
   else:cleaned=False;errors.append('DAEMON_CACHE_NOT_QUIESCENT')
  # Scrub owned secret copies even when storage must remain quarantined.
  try:
   private_config=packet/'compose.json'
   if private_config.exists():need(packet.resolve()==root/'packet' and not private_config.is_symlink(),'UNSAFE_PRIVATE_CONFIG_CLEANUP');private_config.unlink()
   tls_root=Path('/run/clipforge-private-e2e-'+session)
   if tls_root.exists():need(not tls_root.is_symlink() and tls_root.resolve()==tls_root,'UNSAFE_TLS_CLEANUP');shutil.rmtree(tls_root)
  except Exception:cleaned=False;cache_preserved=False;errors.append('PRIVATE_CONFIGURATION_CLEANUP_UNPROVEN')
  if cleaned:
   for key in (['run'] if cache_preserved else ['run','data']):
    target=Path(paths[key]);need(target.name=='clipforge-media-isolated-'+media_session and not target.is_symlink(),'UNSAFE_OWNED_CLEANUP');shutil.rmtree(target)
  if cleaned:
   need(root.name=='clipforge-private-e2e-'+session and root.parent==Path('/var/lib') and root.resolve()==root,'UNSAFE_SESSION_CLEANUP')
   if cache_preserved:
    for name in ['packet/compose.json','scratch.xfs']:
     item=root/name
     if item.exists():need(not item.is_symlink(),'UNSAFE_PRIVATE_CACHE_CLEANUP');item.unlink()
    if mount.exists():mount.rmdir()
    stage=root/'stage'
    if stage.exists():need(not stage.is_symlink(),'UNSAFE_PRIVATE_CACHE_CLEANUP');shutil.rmtree(stage)
    (root/'cache-retained.json').write_text(json.dumps({'authorityGroup':control['authorityGroup'],'dataRoot':paths['data'],'quiescent':True,'verifiedImageIds':cached_ids,'sourceBoundNativeArchive':public[control['nativeRuntimeObject']]['sha256']}))
   elif fresh_media:
    verify_fresh_application_root(media_work,media_work_identity)
    if backing_owned:backing.unlink()
    if mount.exists():mount.rmdir()
    stage=media_work/'stage'
    if stage.exists():verify_fresh_application_root(stage);stage.rmdir()
    media_work.rmdir()
   else:shutil.rmtree(root)
   tls_root=Path('/run/clipforge-private-e2e-'+session)
   if tls_root.exists():need(not tls_root.is_symlink(),'UNSAFE_TLS_CLEANUP');shutil.rmtree(tls_root)
  try:g.containment()
  except Exception as error:
   cleaned=False;cache_preserved=False;code=str(error) if re.fullmatch('[A-Z0-9_]{1,80}',str(error)) else 'HOST_CONTAINMENT_CLEANUP_FAILED';errors.append(code);emit('privateFailure',{'stage':'CLEANUP','code':code})
   for name in ['cache-retained.json','application-cache-retained.json']:
    marker=root/name
    if not fresh_media and marker.exists() and not marker.is_symlink():marker.unlink()
  data_disk_unmounted=False
  if cleaned and fresh_media and ack:
   try:
    live_identity={'diskId':disk_receipt['diskId'],'uuid':disk_receipt['uuid'],'mountpoint':str(data_mountpoint)}
    exits={Path(log.name).name:process.returncode for process,log in processes if Path(log.name).name in ['dockerd.log','containerd.log','app-dockerd.log','app-containerd.log']}
    disk_contract.cleanup_permit(disk_authority,disk_receipt,True,len(exits)==4 and all(code==0 for code in exits.values()),True,not mounted,loop is None,
      not disk_ops.is_mounted(Path(paths['data'])) and not disk_ops.is_mounted(Path(app_paths['data'])),live_identity)
    disk_ops.verify_mounted_source(data_mountpoint,disk_device['resolvedPath'],disk_receipt['uuid'],'ext4',('nodev','nosuid'))
    disk_contract.unmount_owned(data_mountpoint,disk_receipt,live_identity,disk_ops);data_disk_unmounted=True
   except Exception:cleaned=False;errors.append('DATA_DISK_CLEANUP_UNPROVEN')
  emit('privateCleanup',{'cleaned':cleaned,'errors':errors,'unmounted':not mounted,'loopDetached':loop is None,'dataDiskUnmounted':data_disk_unmounted,'dataDiskId':disk_receipt.get('diskId') if data_disk_unmounted else None,'dataDiskName':disk_receipt.get('diskName') if data_disk_unmounted else None,'dataDiskUuid':disk_receipt.get('uuid') if data_disk_unmounted else None,'dataDiskSession':session if data_disk_unmounted else None,'authorityGroup':control['authorityGroup'] if data_disk_unmounted else None,'mappingHashesUnchanged':True,'quarantinePreserved':not cleaned,'evidenceAcknowledged':ack,'ownedSessionRemoved':cleaned and not cache_preserved and not fresh_media,'freshDaemonsRemoved':cleaned and fresh_media,'cachePreserved':cache_preserved,'processExits':list(process_exits.values()),'tlsCopiesRemoved':not Path('/run/clipforge-private-e2e-'+session).exists()})
  emit('privateE2ePassed',success and cleaned and ack)
  if not(success and cleaned and ack):raise SystemExit(1)
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--execute-private-e2e',action='store_true');a.add_argument('--session',required=True);a.add_argument('--packet',required=True);a.add_argument('--evidence-token',required=True);v=a.parse_args();need(v.execute_private_e2e and re.fullmatch('[a-f0-9]{32}',v.evidence_token),'EXPLICIT_E2E_EXECUTION_REQUIRED');
 try:run(v.session,Path(v.packet),v.evidence_token)
 except Exception as error:
  code=str(error) if re.fullmatch('[A-Z0-9_]{1,96}',str(error)) else type(error).__name__
  print(json.dumps({'kind':'privateFailure','data':{'stage':'EARLY_OR_UNHANDLED_FAILURE','code':code}}),flush=True);raise
