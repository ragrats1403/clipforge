"""Private E2E preflight and independent STOP/restore envelope. Never grants IAM."""
import argparse,base64,datetime,hashlib,importlib.util,json,os,re,secrets,shutil,signal,stat,subprocess,sys,tarfile,time,urllib.error,urllib.parse
from pathlib import Path
PROJECT='inspiring-tower-423517-i6';ZONE='us-central1-a';VM='clipforge-staging';ID='1495688738560510510'
def need(v,c):
 if not v:raise RuntimeError(c)
def sha(p):
 with Path(p).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()

def reusable_operator_node(path,expected='141542ec0c8f73b568cd774ea8df43f23768cb086eb5bf21d2dea33072fb2f56'):
 path=Path(path)
 need(not path.is_symlink(),'UNSAFE_NODE_PATH')
 if not path.exists():return False
 need(path.is_file() and sha(path)==expected,'OPERATOR_NODE_INTEGRITY')
 return True

def required_guest_cache_object(wanted):
 need(isinstance(wanted.get('sha256'),str) and re.fullmatch('[a-f0-9]{64}',wanted['sha256']) and str(wanted.get('size','')).isdigit() and 0<int(wanted['size'])<6*1024**3,'CACHE_SOURCE_IDENTITY_INVALID')
 return {'sha256':wanted['sha256'],'bytes':int(wanted['size']),'cacheRequired':True}

def staged_object_matches(got,wanted,receipt=None,source_proof=None):
 if got.get('size')!=wanted['size']:return False
 if got.get('md5Hash')==wanted['md5Hash']:return True
 if (not got.get('md5Hash') and int(got.get('componentCount',0))>0 and source_proof and
  source_proof.get('sourceVerified') is True and source_proof.get('sha256')==wanted['sha256'] and
  source_proof.get('md5Hash')==wanted['md5Hash'] and source_proof.get('size')==wanted['size'] and
  source_proof.get('name')==got.get('name')=='sha256-'+wanted['sha256'] and
  source_proof.get('crc32c')==got.get('crc32c') and bool(got.get('crc32c'))):
  # Google's composite-object transfer checksum. Cryptographic source identity
  # stays pinned; the guest must verify the entire SHA256 before any use.
  return True
 # Composite objects have no MD5. Require a full generation-bound SHA256 AND
 # MD5 readback, rather than trusting declared metadata or a weaker CRC alone.
 return bool(not got.get('md5Hash') and int(got.get('componentCount',0))>0 and receipt and
  receipt.get('generation')==got.get('generation') and receipt.get('size')==wanted['size'] and
  receipt.get('sha256')==wanted['sha256'] and receipt.get('md5Hash')==wanted['md5Hash'] and
  receipt.get('crc32c')==got.get('crc32c') and bool(got.get('crc32c')))

def require_complete_staging(expected,whisper,items,readbacks):
 artifacts={**expected,**{'whisper/'+v['file']:{'sha256':v['sha256'],'size':v['bytes']} for v in whisper['files']}}
 need(set(items)==set(artifacts),'FRESH_MEDIA_ARTIFACT_INVENTORY_MISMATCH')
 for name,wanted in artifacts.items():
  live=items[name];readback=readbacks.get(name,{})
  need(re.fullmatch('[0-9]+',str(live.get('generation',''))) and
       readback.get('generation')==live['generation'] and str(live.get('size'))==str(wanted['size']) and
       str(readback.get('size'))==str(wanted['size']) and readback.get('sha256')==wanted['sha256'] and
       readback.get('crc32c')==live.get('crc32c') and bool(live.get('crc32c')),
       'FRESH_MEDIA_ARTIFACT_READBACK_REQUIRED')

def downscoped_expiry(source_expiry,issued,now):
 seconds=issued.get('expires_in',3600)
 need(type(seconds) is int and 0<seconds<=3600,'CAB_EXPIRATION_INVALID')
 return min(datetime.datetime.fromisoformat(source_expiry.replace('Z','+00:00')).timestamp(),now+seconds)

def supervision_action(elapsed,child_exited,development=False):
 need(isinstance(elapsed,(int,float)) and 0<=elapsed<86400,'WATCHDOG_CLOCK_INVALID')
 end,stop=(6000,4400) if development else (2100,1450)
 return 'deadline' if elapsed>=end else 'stop' if elapsed>=stop or child_exited else 'wait'
def supervise_controller(began,controller,development,request_stop,read_state,now=time.monotonic,sleep=time.sleep,heartbeat=lambda:None):
 # This process owns STOP even if its controller child exits or loses SSH.
 deadline=6000 if development else 2100
 requested=False
 while now()-began<deadline:
  failed=False
  try:heartbeat()
  except (OSError, ValueError):failed=True
  if failed or supervision_action(now()-began,controller.poll() is not None,development)=='stop':
   try:
    requested=request_stop() is not False or requested
    if read_state()=='TERMINATED' and now()-began<=deadline:return True,requested
   except (RuntimeError, subprocess.TimeoutExpired):
    print('INDEPENDENT_STOP_RETRY_REQUIRED',flush=True)
  sleep(min(5,max(0,deadline-(now()-began))))
 return False,requested

def stop_fence(vm, prior, requested, observed):
 need(vm['id']==ID,'STOP_INSTANCE_ID_MISMATCH')
 if vm['status']=='TERMINATED':return None
 boot=vm.get('lastStartTimestamp')
 need(boot and boot!=prior and requested,'STOP_START_IDENTITY_UNPROVEN')
 actual=datetime.datetime.fromisoformat(boot.replace('Z','+00:00'))
 start=datetime.datetime.fromisoformat(requested.replace('Z','+00:00'))
 need(0<=(actual-start).total_seconds()<=120 and (observed is None or observed==boot),'STOP_START_IDENTITY_UNPROVEN')
 return boot

def load(name,p):
 s=importlib.util.spec_from_file_location(name,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def gcloud(*args):
 p=subprocess.run(['gcloud',*args,'--project='+PROJECT,'--quiet'],capture_output=True,timeout=45);need(p.returncode==0,'GCLOUD_COMMAND_FAILED');return p.stdout
def read(*args):return json.loads(gcloud(*args,'--format=json'))
def write(p,data):
 p=Path(p);p.write_text(json.dumps(data,indent=2));p.chmod(0o600)

def validate_operator_compose(root,private,images,node=None,support=None,migration_engine=None,worker_fingerprint=None):
 # Validate the actual protected payload, not merely portable fixture configs.
 # Only fixed public error codes may leave the child; never emit its secrets.
 complete=support is not None or migration_engine is not None
 source=root/('scripts/private-gce-deployment.mjs' if complete else 'scripts/private-gce-profile.mjs')
 function='validatePrivateGceDeployment' if complete else 'validatePrivateGceCompose'
 argument="JSON.parse(readFileSync(process.argv[1],'utf8'))"+('' if complete else '.compose')
 tls_check="validatePrivateGceSessionTls(JSON.parse(readFileSync(process.argv[1],'utf8')),JSON.parse(process.argv[2]));" if complete else ''
 program="import{readFileSync}from'node:fs';import{"+function+(',validatePrivateGceSessionTls' if complete else '')+"}from'"+source.as_uri()+"';try{"+function+"("+argument+",JSON.parse(process.argv[2]));"+tls_check+"console.log('PRIVATE_OPERATOR_COMPOSE_VALID')}catch(e){console.log(/^[A-Z0-9_]{1,96}$/.test(e.message)?e.message:'PRIVATE_OPERATOR_COMPOSE_INVALID');process.exitCode=1}"
 result=subprocess.run([str(node or root/'node'),'--input-type=module','-e',program,str(private),json.dumps({'images':images,'supportImages':support,'migrationEngine':migration_engine,'workerFingerprint':worker_fingerprint})],capture_output=True,text=True,timeout=15)
 cause=result.stdout.strip()
 need(result.returncode==0 and cause=='PRIVATE_OPERATOR_COMPOSE_VALID',cause if re.fullmatch('[A-Z0-9_]{1,96}',cause) else 'PRIVATE_OPERATOR_COMPOSE_INVALID')
def main(root,mode):
 os.umask(0o077);need(root.resolve()==root and root.stat().st_uid==os.getuid() and not(root.stat().st_mode&0o077),'UNSAFE_OPERATOR_ROOT')
 control=json.loads((root/'deployment.json').read_text());group=control['authorityGroup'];bucket=control['bucket'];need(re.fullmatch('[a-f0-9]{16}',group) and bucket=='clipforge-e2e-'+group,'OWNED_STAGING_REQUIRED')
 authority=json.loads((root/'authorization.json').read_text());development=authority.get('profile')=='private-development'
 if development:
  billing=json.loads((root/'billing-preflight.json').read_text());need(billing['billingEnabled'] and billing['accountOpen'] and billing['remainingTrialUsd']>=authority['ceilingUsd'] and authority['ceilingUsd']==1 and billing['plannedTotalUsd']<=authority['ceilingUsd'] and authority['nativeSeconds']==5400 and authority['externalSeconds']==4500 and authority['terminationSeconds']==6000,'BILLING_OR_DEVELOPMENT_ENVELOPE_INVALID')
 if mode in ['authorize-key','execute']:
  need(authority.get('maximumStarts')==1 and authority.get('consumedStarts',0)==0,'CURRENT_TASK_AUTHORIZATION_EXHAUSTED')
 if mode=='authorize-key':need(authority.get('temporaryKeyRegistrationAuthorized') is True and authority.get('temporaryKeyRegistrations')==1,'TEMPORARY_KEY_AUTHORIZATION_REQUIRED')
 storage=load('storage',root/'tests/native/acceptance_storage.py');native_gate=load('native_gate',root/'tests/native/acceptance_preflight.py')
 def infrastructure():
  vm=read('compute','instances','describe',VM,'--zone='+ZONE);need(vm['id']==ID and vm['status']=='TERMINATED' and vm['scheduling']['automaticRestart'] is False and vm['scheduling']['instanceTerminationAction']=='STOP' and not vm.get('resourcePolicies'),'VM_NOT_SAFE_TERMINATED')
  need(vm['machineType'].endswith('/e2-standard-4') and vm['scheduling']['maxRunDuration']['seconds']=='7200','ORIGINAL_MACHINE_OR_STOP_CHANGED')
  need(len(vm['disks'])==1 and vm['disks'][0]['boot'] and vm['disks'][0]['autoDelete'] is False and vm['disks'][0]['source'].endswith('/zones/'+ZONE+'/disks/'+VM),'ORIGINAL_BOOT_DISK_CHANGED')
  disk=read('compute','disks','describe',VM,'--zone='+ZONE);snapshot=read('compute','snapshots','describe','clipforge-r1i-20261031-safety');need(disk['id']=='8575457467158465070' and disk['sizeGb']=='100' and snapshot['id']=='6228353909720123868' and snapshot['sourceDiskId']==disk['id'] and snapshot['status']=='READY','PROTECTED_DISK_OR_SNAPSHOT_CHANGED')
  canonical=lambda x:hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':')).encode()).hexdigest()
  need(canonical(read('projects','get-iam-policy',PROJECT))=='b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50','IAM_CHANGED');need(canonical(read('compute','firewall-rules','list'))=='1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe','FIREWALL_CHANGED')
  return vm
 if mode=='prepare':
  manifest=json.loads((root/'code-manifest.json').read_text())
  need(all(name in manifest for name in ['scripts/private-deployment.py','infrastructure/private-gce-deployment.contract.json']),'CANONICAL_DEPLOYMENT_SOURCE_UNBOUND')
  if control.get('requireRetainedArtifactCache') is True:
   need(all(name in manifest for name in ['scripts/private-gce-authority.py','retained-authority-source.json','quarantine-inventory.contract.json','quarantine-media-inventory.contract.json']),'RETAINED_AUTHORITY_SOURCE_UNBOUND')
  for name,digest in manifest.items():need(sha(root/name)==digest,'OPERATOR_SOURCE_CHANGED')
  if control.get('requireRetainedArtifactCache') is True:
   binding=load('retained_authority',root/'scripts/private-gce-authority.py')
   proof=json.loads((root/'retained-authority-source.json').read_text())
   binding.validate_retained_continuation(control,proof['priorControl'],proof['nativeIdentity'],[json.loads((root/name).read_text()) for name in ['quarantine-inventory.contract.json','quarantine-media-inventory.contract.json']])
  vm=infrastructure();private=root/'private-operator-input.json';need(sha(private)==control['privateInputSha256'],'PRIVATE_INPUT_CHANGED');private.chmod(0o600);data=json.loads(private.read_text());ca=root/'ca.crt';need(not ca.is_symlink(),'UNSAFE_CA_PATH');need(not ca.exists() or ca.read_text()==data['tls']['ca.crt'],'CA_CHANGED');ca.chmod(0o600) if ca.exists() else None;ca.write_text(data['tls']['ca.crt']);ca.chmod(0o444)
  if control.get('requireDeploymentParity') is True:
   need('deployment-parity-proof.json' in manifest,'LOCAL_PARITY_PROOF_UNBOUND')
   shared=load('shared_deployment',root/'scripts/private-deployment.py');proof=json.loads((root/'deployment-parity-proof.json').read_text())
   images={**control['applicationImages'],**{k:v['configId'] for k,v in control['supportImages'].items()},'minio-init':control['supportImages']['minio']['configId']}
   resolved=shared.normalize_runtime(data,control,'/run/tls','/packet/Caddyfile');projection=shared.parity_projection(resolved,images,data['environment'],resolved['name'],'')
   shared.validate_parity_receipt(proof,control,hashlib.sha256(json.dumps(projection,sort_keys=True).encode()).hexdigest())
   for name,digest in proof['sourceFiles'].items():need(not Path(name).is_absolute() and '..' not in Path(name).parts and sha(root/name)==digest,'LOCAL_PARITY_SOURCE_CHANGED')
  expected=json.loads((root/'expected-browser-objects-final.json').read_text());source,expiry=storage.source_credential(120)
  with storage.request('https://storage.googleapis.com/storage/v1/b/'+bucket,source) as response:bm=json.load(response)
  need(bm.get('labels',{}).get('clipforge-e2e')==group and bm['iamConfiguration']['publicAccessPrevention']=='enforced' and bm['iamConfiguration']['uniformBucketLevelAccess']['enabled'] and int(bm['softDeletePolicy']['retentionDurationSeconds'])==0,'PRIVATE_STAGING_POLICY_INVALID')
  with storage.request('https://storage.googleapis.com/storage/v1/b/'+bucket+'/o',source) as response:listing=json.load(response)
  rows=listing.get('items',[]);items={x['name']:x for x in rows}
  fresh_media=control.get('mediaRootPolicy')=='fresh-per-attempt-v1'
  cache_mode=control.get('requireRetainedArtifactCache') is True and not fresh_media
  if cache_mode:
   prior=json.loads((root/'cache-source-native-evidence.json').read_text())
   need(prior.get('native') is True and prior.get('allStagedArtifactsSha256CheckedBeforeUse') is True and prior.get('expectedApplicationImagesVerified')==4 and prior.get('protectedDiskSnapshotIamFirewallPreserved') is True and prior.get('import')=='PASS' and control['session']=='b1d18195201e90e3','RETAINED_CACHE_SOURCE_PROOF_REQUIRED')
  objects={};readbacks=json.loads((root/'staging-readbacks.json').read_text()) if (root/'staging-readbacks.json').exists() else {};source_proof=json.loads((root/'model-source-checksums.json').read_text()) if (root/'model-source-checksums.json').exists() else None
  if fresh_media:
   need(not listing.get('nextPageToken') and len(items)==len(rows),'FRESH_MEDIA_ARTIFACT_INVENTORY_MISMATCH')
   wh=json.loads((root/'infrastructure/private-gce-deployment.contract.json').read_text())['modelCache']['whisper']
   need(wh['revision']==control['whisperRevision'],'WHISPER_REVISION_MISMATCH')
   require_complete_staging(expected,wh,items,readbacks)
  else:wh=json.loads((root/'whisper-cache-verification.json').read_text())
  for name,wanted in expected.items():
   if cache_mode and name!='real-ai-short.mp4' and name not in items:objects[name]=required_guest_cache_object(wanted);continue
   got=items.get(name,{});need(staged_object_matches(got,wanted,readbacks.get(name),source_proof),'STAGED_BROWSER_OBJECT_MISMATCH');objects[name]={'sha256':wanted['sha256'],'bytes':int(wanted['size']),'generation':got['generation']}
   if got.get('componentCount') and not got.get('md5Hash'):write(root/'composite-transfer-verification.json',{'name':name,'generation':got['generation'],'sourceSha256':wanted['sha256'],'gcsCrc32c':got['crc32c'],'method':'PINNED_SOURCE_SHA256_GCS_CRC32C','fullGcsSha256Readback':name in readbacks,'guestFullSha256BeforeUseRequired':True})
  for v in wh['files']:
   name='whisper/'+v['file']
   if cache_mode and name not in items:objects[name]=required_guest_cache_object({'sha256':v['sha256'],'size':str(v['bytes'])});continue
   got=items.get(name,{});need(int(got.get('size',0))==v['bytes'] and got.get('metadata',{}).get('sha256')==v['sha256'],'WHISPER_STAGE_MISMATCH');objects[name]={'sha256':v['sha256'],'bytes':v['bytes'],'generation':got['generation']}
  write(root/'objects.json',objects)
  fixture=root/'real-ai-short.mp4'
  if not fixture.exists():
   url='https://storage.googleapis.com/download/storage/v1/b/'+bucket+'/o/real-ai-short.mp4?alt=media&generation='+objects['real-ai-short.mp4']['generation']
   with storage.request(url,source) as r,fixture.open('xb') as f:shutil.copyfileobj(r,f,1024*1024)
  need(sha(fixture)==control['fixtureSha256'],'FIXTURE_INTEGRITY')
  if not reusable_operator_node(root/'node'):
   archive=Path.home()/'clipforge-native-acceptance-abd5fd752a57fa9e/acceptance.tar.gz';need(sha(archive)=='9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c','ACCEPTED_NODE_SOURCE_CHANGED')
   with tarfile.open(archive) as t:
    m=t.getmember('node');need(m.isfile() and m.size<200*1024**2,'NODE_MEMBER_INVALID')
    need(not (root/'node').is_symlink(),'UNSAFE_NODE_PATH');(root/'node').chmod(0o700) if (root/'node').exists() else None
    with t.extractfile(m) as source_node,(root/'node').open('wb') as dest:shutil.copyfileobj(source_node,dest)
  (root/'node').chmod(0o550);need(subprocess.check_output([str(root/'node'),'--version']).startswith(b'v24.'),'RELEASE_NODE_VERSION_REQUIRED')
  validate_operator_compose(root,private,control['applicationImages'],support=control['supportImages'],migration_engine=control['migrationEngine'],worker_fingerprint=control['workerFingerprint'])
  plugin=Path('/usr/libexec/docker/cli-plugins/docker-compose');need(sha(plugin)=='7758048ad38e580f22559603312874fec8bb638d021a9e64182385fc17cc12a2','COMPOSE_PLUGIN_CHANGED');need(not (root/'docker-compose').is_symlink(),'UNSAFE_PLUGIN_PATH');(root/'docker-compose').chmod(0o700) if (root/'docker-compose').exists() else None;shutil.copyfile(plugin,root/'docker-compose');(root/'docker-compose').chmod(0o550)
  for args in ([[str(root/'node'),'--test',str(root/'tests/native/private-development.test.cjs')]] if development else [[str(root/'node'),'--test',str(root/'tests/native/acceptance-transport.test.cjs')],[str(root/'node'),'--test',str(root/'tests/native/private-gce-controller.test.cjs')],['python3',str(root/'tests/native/private_gce_preflight_test.py')],[str(root/'node'),'--input-type=module','-e',"await import('"+(root/'scripts/private-gce-operator.mjs').as_uri()+"');"]]):
   p=subprocess.run(args,capture_output=True,timeout=45);(root/('test-'+str(len(list(root.glob('test-*.log'))))+'.log')).write_bytes(p.stdout+p.stderr);need(p.returncode==0,'PORTABLE_OPERATOR_TEST_FAILED')
  write(root/'prepared.json',{'passed':True,'objects':len(objects),'guestCacheObjects':sum(v.get('cacheRequired',False) for v in objects.values()),'nativeCacheAvailability':'REHASH_REQUIRED' if cache_mode else 'NOT_USED','immutableSourceVerified':True,'nativeSecurityStatus':'S2D_PASS_UNCHANGED','vmStarts':0,'derivedFiles':{name:sha(root/name) for name in ['objects.json','node','docker-compose','real-ai-short.mp4','private-operator-input.json']},'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()});print('PRIVATE_PREFLIGHT_STAGING_AND_LINUX_TESTS_PASS');return
 if mode=='authorize-key':
  need(json.loads((root/'prepared.json').read_text())['passed'],'PREPARE_REQUIRED');vm=infrastructure();claim=root/'key-registration-claim.json'
  if not claim.exists():
   need(not read('compute','os-login','describe-profile').get('sshPublicKeys'),'UNEXPECTED_EXISTING_OSLOGIN_KEYS')
   with claim.open('x') as f:json.dump({'authorized':True,'maximumRegistrations':1,'publicKeySha256':sha(Path.home()/'.ssh/google_compute_engine.pub')},f)
   gcloud('compute','os-login','ssh-keys','add','--key-file='+str(Path.home()/'.ssh/google_compute_engine.pub'),'--ttl='+('85m' if development else '45m'),'--format=json')
  identity=native_gate.transport_readiness();need(identity['authorizationVerified'] and datetime.datetime.fromisoformat(identity['keyExpiresAt'].replace('Z','+00:00')).timestamp()>time.time()+(4600 if development else 2100),'KEY_WINDOW_UNSUITABLE');write(root/'identity.json',identity)
  print('ONE_TEMPORARY_OSLOGIN_KEY_VERIFIED');return
 if mode=='execute':
  prepared=json.loads((root/'prepared.json').read_text());need(prepared['passed'],'PREPARE_REQUIRED');infrastructure()
  for name,digest in prepared['derivedFiles'].items():need(sha(root/name)==digest,'PREPARED_ARTIFACT_CHANGED')
  need(not (root/'start-1.json').exists(),'START_AUTHORITY_EXHAUSTED')
  if control.get('mediaRootPolicy')=='fresh-per-attempt-v1':
   disk_file=root/'temporary-data-disk.json';need(not disk_file.is_symlink() and disk_file.is_file() and stat.S_IMODE(disk_file.stat().st_mode)==0o600,'DATA_DISK_AUTHORITY_REQUIRED')
   disk_authority=json.loads(disk_file.read_text());vm=read('compute','instances','describe',VM,'--zone='+ZONE);disk_record=disk_authority.get('disk',{})
   live=read('compute','disks','describe',disk_record.get('name',''),'--zone='+ZONE)
   vm_link=vm.get('selfLink','');users=live.get('users',[]);boot_ids=[];attachments=[]
   for attached in vm.get('disks',[]):
    source_id=str(attached.get('source','').rsplit('/',1)[-1]);disk_id=str(re.search(r'/disks/([0-9]+)$',attached.get('source','')).group(1)) if re.search(r'/disks/([0-9]+)$',attached.get('source','')) else source_id
    if attached.get('boot') is True:boot_ids.append(disk_id)
    if attached.get('deviceName')==disk_record.get('deviceName'):attachments.append(attached)
   live_view={'id':str(live.get('id')),'name':live.get('name'),'selfLink':live.get('selfLink'),
     'sizeGb':int(live.get('sizeGb',0)),'type':'pd-balanced' if live.get('type','').endswith('/pd-balanced') else live.get('type'),
     'zone':ZONE if live.get('zone','').endswith('/zones/'+ZONE) else live.get('zone'),
     'status':live.get('status'),'users':users}
   need(not any(live.get(key) for key in ['sourceImage','sourceSnapshot','sourceDisk']),'DATA_DISK_MUST_BE_NEW_BLANK')
   need(disk_authority.get('diskReadback')==live_view and disk_authority.get('vmSelfLink')==vm_link and
     len(attachments)==1 and attachments[0].get('source')==live.get('selfLink') and
     attachments[0].get('boot') is False and attachments[0].get('autoDelete') is False,
     'DATA_DISK_LIVE_READBACK_MISMATCH')
   candidate_sha=sha(root/'code-manifest.json');disk_contract=load('data_disk',root/'scripts/private-gce-data-disk.py')
   disk_contract.validate_authority(disk_authority,control['session'],control['authorityGroup'],candidate_sha,boot_ids)
  identity=native_gate.transport_readiness();need(identity['authorizationVerified'],'TRANSPORT_AUTHORIZATION_REQUIRED');write(root/'identity.json',identity)
  source,expiry=storage.source_credential(600 if development else 2600)
  if control.get('mediaRootPolicy')=='fresh-per-attempt-v1':
   with storage.request('https://storage.googleapis.com/storage/v1/b/'+bucket+'/o',source) as response:listing=json.load(response)
   rows=listing.get('items',[]);live={x['name']:x for x in rows}
   objects=json.loads((root/'objects.json').read_text())
   need(not listing.get('nextPageToken') and len(rows)==len(live) and
        set(live)==set(objects) and all(live[n]['generation']==v['generation'] for n,v in objects.items()),
        'FRESH_MEDIA_STAGE_GENERATION_CHANGED')
  boundary={'accessBoundary':{'accessBoundaryRules':[{'availableResource':'//storage.googleapis.com/projects/_/buckets/'+bucket,'availablePermissions':['inRole:roles/storage.objectViewer'],'availabilityCondition':{'expression':"resource.name.startsWith('projects/_/buckets/"+bucket+"/objects/')"}}]}}
  form=urllib.parse.urlencode({'grant_type':'urn:ietf:params:oauth:grant-type:token-exchange','requested_token_type':'urn:ietf:params:oauth:token-type:access_token','subject_token_type':'urn:ietf:params:oauth:token-type:access_token','subject_token':source,'options':json.dumps(boundary)}).encode()
  with storage.request('https://sts.googleapis.com/v1/token',method='POST',data=form,headers={'Content-Type':'application/x-www-form-urlencoded'}) as response:issued=json.load(response)
  expires=downscoped_expiry(expiry,issued,time.time());need(expires>time.time()+(600 if development else 2400),'CAB_LIFETIME_INSUFFICIENT');token=issued['access_token'];need(token!=source,'CAB_NOT_DOWNSCOPED')
  fixture=json.loads((root/'objects.json').read_text())['real-ai-short.mp4']
  with storage.request('https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/real-ai-short.mp4?generation='+fixture['generation'],token) as response:need(json.load(response)['generation']==fixture['generation'],'CAB_READ_FAILED')
  need(storage.status('https://storage.googleapis.com/storage/v1/b/'+bucket,token)==403,'CAB_BUCKET_SCOPE_NOT_ENFORCED')
  write(root/'staging-credential.json',{'token':token,'expiresAt':expires})
  members=['deployment.json','objects.json','docker-compose','tests/native/private_gce_guest.py','tests/native/acceptance_guest.py','scripts/private-gce-data-disk.py','scripts/private-gce-db-checkpoint.mjs','scripts/private-gce-profile.mjs','scripts/private-deployment.py','scripts/private-gce-deployment.mjs','infrastructure/private-gce-deployment.contract.json','workers/jobs/src/broker-bind.ts','scripts/staging-model-profile.mjs','infrastructure/Caddyfile.private-gce-e2e']
  with tarfile.open(root/'guest-packet.tar.gz','w:gz') as packet:
   for name in members:packet.add(root/name,arcname=name,recursive=False)
  # Validate certificate chain, purpose, identity and remaining lifetime without printing keys.
  private=json.loads((root/'private-operator-input.json').read_text());certs=root/'certificate-check';certs.mkdir(mode=0o700,exist_ok=True)
  for name,text in private['tls'].items():(certs/name).write_text(text);(certs/name).chmod(0o600)
  for role,purpose,hostname in [('frontend','sslserver','clipforge-staging.internal'),('broker','sslserver','media-broker.internal'),('worker','sslclient',None)]:
   args=['openssl','verify','-CAfile',str(certs/'ca.crt'),'-purpose',purpose]
   if hostname:args+=['-verify_hostname',hostname]
   need(subprocess.run(args+[str(certs/(role+'.crt'))],capture_output=True,timeout=5).returncode==0,'TLS_CHAIN_OR_IDENTITY_INVALID')
   need(subprocess.run(['openssl','x509','-in',str(certs/(role+'.crt')),'-checkend',('11000' if development else '2400'),'-noout'],capture_output=True,timeout=5).returncode==0,'TLS_LIFETIME_INSUFFICIENT')
  manifest=json.loads((root/'code-manifest.json').read_text())
  for name,digest in manifest.items():need(sha(root/name)==digest,'OPERATOR_SOURCE_CHANGED')
  write(root/'preflight.json',{'passed':True,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'controllerSha256':sha(root/'private-gce-controller.cjs'),'applicationReleaseSha256':sha(root/'infrastructure/releases/private-gce-e2e.lock.json'),'sourceFiles':{**manifest,**{name:sha(root/name) for name in ['objects.json','guest-packet.tar.gz','private-operator-input.json','node','docker-compose']}},'costPlanUsd':(.85 if development else .20),'sourceBound':True})
  # Python owns an independent monotonic STOP deadline even if the Node supervisor fails.
  began=time.monotonic();process=None;terminated=False;stop_requested=False;prior=None;observed=None
  def read_vm():return read('compute','instances','describe',VM,'--zone='+ZONE)
  def read_state():
   live=read_vm();need(live['id']==ID,'STOP_INSTANCE_ID_MISMATCH')
   return live['status']
  def request_stop():
   nonlocal observed
   live=read_vm()
   claim=root/'start-1.json'
   requested=json.loads(claim.read_text()).get('requestedAt') if claim.exists() else None
   boot=stop_fence(live,prior,requested,observed)
   if boot is None:return False
   observed=boot
   gcloud('compute','instances','stop',VM,'--zone='+ZONE,'--async')
   return True
  scheduling_attempted=False
  try:
   scheduling_attempted=True
   gcloud('compute','instances','set-scheduling',VM,'--zone='+ZONE,'--max-run-duration='+('5400s' if development else '1800s'),'--instance-termination-action=STOP','--no-restart-on-failure')
   vm=read('compute','instances','describe',VM,'--zone='+ZONE);need(vm['id']==ID and vm['status']=='TERMINATED' and vm['scheduling']['instanceTerminationAction']=='STOP' and vm['scheduling']['maxRunDuration'].get('nanos',0)==0 and vm['scheduling']['maxRunDuration']['seconds']==('5400' if development else '1800') and vm['scheduling']['automaticRestart'] is False,'ARMED_STOP_READBACK_FAILED')
   prior=vm.get('lastStartTimestamp');nonce=secrets.token_hex(16);sequence=0
   def beat():
    nonlocal sequence
    if development and process.poll() is None:
     sequence+=1
     process.stdin.write((json.dumps({'pid':os.getpid(),'nonce':nonce,'seq':sequence,'sentAt':time.time_ns()//1000000})+'\n').encode())
     process.stdin.flush()
   log=(root/'independent-supervisor.log').open('xb')
   process=subprocess.Popen([str(root/'node'),str(root/'private-gce-controller.cjs'),'--execute-private-e2e']+(['--development'] if development else []),cwd=root,stdout=log,stderr=subprocess.STDOUT,start_new_session=True,stdin=subprocess.PIPE if development else subprocess.DEVNULL,env={**os.environ,'CLIPFORGE_WATCHDOG_PID':str(os.getpid()),'CLIPFORGE_WATCHDOG_NONCE':nonce})
   terminated,stop_requested=supervise_controller(began,process,development,request_stop,read_state,heartbeat=beat)
   need(terminated,'TERMINATION_DEADLINE_EXHAUSTED')
  finally:
   if not terminated:
    try:stop_requested=request_stop() or stop_requested
    except (RuntimeError, subprocess.TimeoutExpired):print('INDEPENDENT_STOP_RETRY_REQUIRED',flush=True)
    until=began+(6000 if development else 2100)
    while time.monotonic()<until:
     try:
      if read_state()=='TERMINATED' and time.monotonic()<=until:terminated=True;break
      stop_requested=request_stop() or stop_requested
     except (RuntimeError, subprocess.TimeoutExpired):print('INDEPENDENT_STOP_RETRY_REQUIRED',flush=True)
     time.sleep(5)
   if process and process.poll() is None:
    os.killpg(process.pid,signal.SIGTERM)
    try:process.wait(timeout=10)
    except subprocess.TimeoutExpired:os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=5)
   restored=False;restoration_error=None;last_scheduling=None
   if terminated:
    try:
     live=read_vm();need(live['id']==ID and live['status']=='TERMINATED','RESTORATION_TARGET_NOT_TERMINATED')
     last_scheduling={k:live['scheduling'].get(k) for k in ['maxRunDuration','instanceTerminationAction','automaticRestart']}
     if scheduling_attempted and last_scheduling['maxRunDuration']!= {'seconds':'7200','nanos':0}:
      gcloud('compute','instances','set-scheduling',VM,'--zone='+ZONE,'--max-run-duration=7200s','--instance-termination-action=STOP','--no-restart-on-failure')
     vm=infrastructure();last_scheduling={k:vm['scheduling'].get(k) for k in ['maxRunDuration','instanceTerminationAction','automaticRestart']};restored=True
    except Exception as error:
     restoration_error=str(error) if re.fullmatch('[A-Z0-9_]{1,96}',str(error)) else type(error).__name__
     try:
      live=read_vm();need(live['id']==ID,'RESTORATION_TARGET_MISMATCH')
      last_scheduling={k:live['scheduling'].get(k) for k in ['maxRunDuration','instanceTerminationAction','automaticRestart']}
     except Exception:last_scheduling=None
   write(root/'shutdown.pending.json',{'terminated':terminated,'restored7200':restored,'restorationError':restoration_error,'providerSchedulingReadback':last_scheduling,'externalStopRequested':stop_requested,'elapsedSeconds':round(time.monotonic()-began,2),'startsClaimed':int((root/'start-1.json').exists())})
   with (root/'shutdown.pending.json').open('rb+') as receipt:os.fsync(receipt.fileno())
   (root/'shutdown.pending.json').replace(root/'shutdown.json')
  need(restored,'ORIGINAL_STOP_NOT_RESTORED')
  print('PRIVATE_E2E_SESSION_TERMINATED_RESTORED');return
 if mode=='cleanup':
  infrastructure()
  disk_file=root/'temporary-data-disk.json';disk_proof_file=root/'data-disk-cleanup.json'
  if disk_file.exists():
   need(not disk_file.is_symlink() and disk_file.is_file() and stat.S_IMODE(disk_file.stat().st_mode)==0o600 and
        not disk_proof_file.is_symlink() and disk_proof_file.is_file() and stat.S_IMODE(disk_proof_file.stat().st_mode)==0o600,
        'DATA_DISK_CLEANUP_PROOF_REQUIRED')
   disk_authority=json.loads(disk_file.read_text());proof=json.loads(disk_proof_file.read_text());disk_name=disk_authority['disk']['name']
   vm=read('compute','instances','describe',VM,'--zone='+ZONE);live=read('compute','disks','describe',disk_name,'--zone='+ZONE)
   data_disk=load('data_disk',root/'scripts/private-gce-data-disk.py');receipt=data_disk.mount_receipt(disk_authority,proof['uuid'],disk_authority['sourceCandidateSha256'])
   def cleanup_view(instance,disk_record):
    return ({'id':str(instance.get('id')),'status':instance.get('status'),'automaticRestart':instance.get('scheduling',{}).get('automaticRestart'),'selfLink':instance.get('selfLink')},disk_record)
   vm_view,live=cleanup_view(vm,live);plan=data_disk.provider_cleanup_plan(disk_authority,receipt,live,vm_view,proof)
   attachments=[x for x in vm.get('disks',[]) if x.get('deviceName')==plan['deviceName']]
   if plan['detachRequired']:
    need(len(attachments)==1 and attachments[0].get('boot') is False and attachments[0].get('autoDelete') is False and
         attachments[0].get('source')==live.get('selfLink'),'DATA_DISK_ATTACHMENT_OWNERSHIP_UNPROVEN')
    gcloud('compute','instances','detach-disk',VM,'--disk='+plan['diskName'],'--zone='+ZONE)
    until=time.monotonic()+60
    while time.monotonic()<until:
     vm=read('compute','instances','describe',VM,'--zone='+ZONE);live=read('compute','disks','describe',plan['diskName'],'--zone='+ZONE)
     if vm['status']=='TERMINATED' and not live.get('users') and not any(x.get('deviceName')==plan['deviceName'] for x in vm.get('disks',[])):break
     time.sleep(2)
    need(vm['status']=='TERMINATED' and not live.get('users') and not any(x.get('deviceName')==plan['deviceName'] for x in vm.get('disks',[])),
         'DATA_DISK_DETACH_UNPROVEN')
   else:need(not attachments,'DATA_DISK_ATTACHMENT_OWNERSHIP_UNPROVEN')
   vm_view,live=cleanup_view(vm,live);plan=data_disk.provider_cleanup_plan(disk_authority,receipt,live,vm_view,proof)
   need(not plan['detachRequired'] and str(live.get('id'))==plan['diskId'],'DATA_DISK_DELETE_IDENTITY_UNPROVEN')
   gcloud('compute','disks','delete',plan['diskName'],'--zone='+ZONE)
   deadline=time.monotonic()+45;removed=False
   while time.monotonic()<deadline:
    probe=subprocess.run(['gcloud','compute','disks','describe',plan['diskName'],'--zone='+ZONE,'--project='+PROJECT,'--format=json'],capture_output=True,timeout=15)
    if probe.returncode and b'not found' in probe.stderr.lower():removed=True;break
    time.sleep(2)
   need(removed,'DATA_DISK_DELETE_UNPROVEN')
   write(root/'data-disk-deleted.json',{'diskId':plan['diskId'],'diskName':plan['diskName'],'deleted':True,'verifiedAbsent':True})
  # Remove only the exact public key recorded by this authorization, never other keys.
  claim=root/'key-registration-claim.json'
  if claim.exists():
   public=Path.home()/'.ssh/google_compute_engine.pub';need(sha(public)==json.loads(claim.read_text())['publicKeySha256'],'TEMPORARY_KEY_IDENTITY_CHANGED');parts=public.read_text().split()[:2]
   profile=read('compute','os-login','describe-profile')
   for fingerprint,value in profile.get('sshPublicKeys',{}).items():
    if value.get('key','').split()[:2]==parts:gcloud('compute','os-login','ssh-keys','remove','--key='+fingerprint)
   need(not any(v.get('key','').split()[:2]==parts for v in read('compute','os-login','describe-profile').get('sshPublicKeys',{}).values()),'TEMPORARY_KEY_REMOVAL_UNPROVEN')
  info=read('storage','buckets','describe','gs://'+bucket);need(info.get('labels',{}).get('clipforge-e2e')==group,'FOREIGN_BUCKET_DENIED')
  p=subprocess.run(['gcloud','storage','rm','--recursive','gs://'+bucket,'--project='+PROJECT,'--quiet'],capture_output=True,timeout=180);need(p.returncode==0,'OWNED_STAGING_REMOVAL_FAILED');print('OWNED_STAGING_AND_TEMPORARY_KEY_REMOVED')
  return
 raise RuntimeError('MODE_NOT_IMPLEMENTED')
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('mode',choices=['prepare','authorize-key','execute','cleanup']);a.add_argument('--root',required=True);v=a.parse_args()
 try:main(Path(v.root),v.mode)
 except Exception as e:print('PRIVATE_PREFLIGHT_FAILED',str(e) if re.fullmatch('[A-Z0-9_]{1,100}',str(e)) else type(e).__name__);raise SystemExit(1)
