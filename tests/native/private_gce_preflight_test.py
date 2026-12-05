"""Portable registry/ownership negatives. These are not native sandbox acceptance."""
import hashlib,importlib.util,json,pathlib,unittest,os,tempfile,subprocess,signal
repo=pathlib.Path(__file__).resolve().parents[2]
def load(name,file):
 s=importlib.util.spec_from_file_location(name,repo/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
registry=load('registry','scripts/private-gce-registry-preflight.py');guest=load('guest','tests/native/private_gce_guest.py')
control=load('control','scripts/private-gce-control.py')
class Preflight(unittest.TestCase):
 def test_application_cache_identity_is_separate_and_old_or_foreign_receipts_fail(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'receipt';root=pathlib.Path(d)/'application-data';v={'authorityGroup':'group','dataRoot':str(root),'quiescent':True,'sourceBoundApplicationArchive':'app-sha'}
   p.write_text(json.dumps(v));guest.consume_cache_admission(p,'group',root,'app-sha','sourceBoundApplicationArchive');self.assertFalse(p.exists())
   p.write_text(json.dumps(v))
   with self.assertRaisesRegex(RuntimeError,'CACHED_DAEMON_OWNERSHIP_UNPROVEN'):guest.consume_cache_admission(p,'group',root,'native-sha')
   self.assertTrue(p.exists())
   with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_CACHE_IDENTITY_FIELD'):guest.consume_cache_admission(p,'group',root,'app-sha','untrusted')
 def test_application_volume_owner_cannot_be_confused_with_media_or_system_root(self):
  app='1234567890abcdef';path=pathlib.Path('/var/tmp/clipforge-media-isolated-'+app+'/docker-data/volumes/model/_data')
  from unittest.mock import patch
  info={'Mountpoint':str(path),'Labels':{'com.docker.compose.project':'clip-google-staging'}}
  with patch.object(pathlib.Path,'resolve',lambda p:p),patch.object(pathlib.Path,'is_symlink',lambda p:False):
   self.assertEqual(guest.owned_volume(info,app),path)
   with self.assertRaisesRegex(RuntimeError,'FOREIGN_VOLUME_DENIED'):guest.owned_volume(info,'abcdef0123456789')
 def test_worker_gateway_changes_require_recreation_and_public_routes_fail_closed(self):
  config={'services':{'worker':{'extra_hosts':['media-broker.internal=172.30.247.1']}}}
  self.assertTrue(guest.bind_worker_gateway(config,'172.18.0.1'));self.assertEqual(config['services']['worker']['extra_hosts'],['media-broker.internal:172.18.0.1'])
  self.assertFalse(guest.bind_worker_gateway(config,'172.18.0.1'))
  with self.assertRaisesRegex(RuntimeError,'PRIVATE_BROKER_GATEWAY_REQUIRED'):guest.bind_worker_gateway(config,'8.8.8.8')
 def test_rejected_support_cache_requires_exact_allowlist_and_pinned_restoration(self):
  images={'whisper':{'configId':'expected','source':'registry.example/image@sha256:'+'a'*64},'healthy':{'configId':'healthy','source':'unused'}}
  ids,restore=guest.support_cache_plan(images,['expected']);self.assertEqual(ids,['healthy']);self.assertEqual(restore,[('whisper',images['whisper'])])
  self.assertEqual(guest.support_cache_plan(images,[]),(['expected','healthy'],[]))
  with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_SUPPORT_CACHE_REJECTION'):guest.support_cache_plan(images,['foreign'])
  images['whisper']['source']='registry.example/image:latest'
  with self.assertRaisesRegex(RuntimeError,'SUPPORT_SOURCE_NOT_PINNED'):guest.support_cache_plan(images,['expected'])
 def test_cache_admission_is_consumed_before_writes_and_invalid_receipt_is_retained(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'cache.json';root=pathlib.Path(d)/'data';v={'authorityGroup':'group','dataRoot':str(root),'quiescent':True,'sourceBoundNativeArchive':'sha'}
   p.write_text(json.dumps(v));guest.consume_cache_admission(p,'group',root,'sha');self.assertFalse(p.exists())
   p.write_text(json.dumps({**v,'quiescent':False}))
   with self.assertRaisesRegex(RuntimeError,'CACHED_DAEMON_OWNERSHIP_UNPROVEN'):guest.consume_cache_admission(p,'group',root,'sha')
   self.assertTrue(p.exists())
 def test_application_overlay_is_a_separate_daemon_and_never_changes_media_policy(self):
  daemon=load('isolated_daemon_policy','workers/media-isolation/isolated_daemon.py')
  session='b1d18195201e90e3';original=daemon.configurations(session)
  app,paths,ctr,config=guest.application_daemon_plan(daemon,session)
  self.assertNotEqual(app,session);self.assertEqual(config['storage-driver'],'overlay2')
  self.assertEqual(original,daemon.configurations(session));self.assertEqual(original[2]['storage-driver'],'vfs')
  self.assertNotEqual(paths['socket'],original[0]['socket']);self.assertNotEqual(paths['data'],original[0]['data'])
  for k in ['iptables','ip6tables','ip-forward','ip-masq','userland-proxy']:self.assertFalse(config[k])
  self.assertEqual(config['hosts'],['unix://'+paths['socket']])
 def test_fresh_application_sessions_separate_all_daemon_paths_and_reject_bad_identity(self):
  daemon=load('fresh_isolated_daemon_policy','workers/media-isolation/isolated_daemon.py')
  session='b1d18195201e90e3'
  plans=[guest.application_daemon_plan(daemon,session,token) for token in [None,'a'*32,'b'*32]]
  for key in plans[0][1]:
   self.assertEqual(len({plan[1][key] for plan in plans}|{daemon.layout(session)[key]}),4)
  self.assertEqual(plans[1][3]['features'],{'containerd-snapshotter':False})
  self.assertNotEqual(plans[1][3]['containerd-namespace'],plans[2][3]['containerd-namespace'])
  with self.assertRaisesRegex(RuntimeError,'INVALID_APPLICATION_LAUNCH_IDENTITY'):
   guest.application_daemon_plan(daemon,session,'../unowned')
 def test_fresh_root_exclusive_claim_capacity_and_interrupted_attempt(self):
  from types import SimpleNamespace
  from unittest.mock import patch
  with tempfile.TemporaryDirectory() as d:
   parent=pathlib.Path(d).resolve(); root=parent/'application'
   with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_DISK_RESERVE'):
    guest.claim_fresh_application_root(root,10,lambda _:SimpleNamespace(free=9))
   self.assertFalse(root.exists())
   with patch.object(guest,'verify_fresh_application_root',return_value=(1,2)) as verify:
    self.assertEqual(guest.claim_fresh_application_root(root,10,lambda _:SimpleNamespace(free=10)),(1,2))
    verify.assert_called_once_with(root)
    (root/'application-cache-retained.json').write_text('{"quiescent":true}')
    for name in ['application-cache-retained.json',None]:
     if name is None:(root/'application-cache-retained.json').unlink()
     with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_ROOT_ALREADY_EXISTS'):
      guest.claim_fresh_application_root(root,10,lambda _:SimpleNamespace(free=10))
   self.assertTrue(root.is_dir())
 def test_fresh_root_rejects_foreign_owner_permissions_and_replacement(self):
  from types import SimpleNamespace
  from unittest.mock import patch
  root=pathlib.Path.cwd()/'test-application-owned'
  with patch.object(pathlib.Path,'resolve',lambda p:p),patch.object(pathlib.Path,'lstat') as lstat:
   for owner,mode in [(0,0o700),(1000,0o700),(0,0o755)]:
    lstat.return_value=SimpleNamespace(st_uid=owner,st_mode=0o40000|mode,st_dev=1,st_ino=2)
    if owner or mode!=0o700:
     with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_ROOT_UNPROVEN'):guest.verify_fresh_application_root(root)
    else:
     self.assertEqual(guest.verify_fresh_application_root(root),(1,2))
     with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_ROOT_CHANGED'):guest.verify_fresh_application_root(root,(1,3))
 def test_fresh_daemon_requires_exact_isolated_identity_and_empty_inventory(self):
  from types import SimpleNamespace
  cfg={'data-root':'/owned/docker-data'}
  info={'Driver':'overlay2','DockerRootDir':cfg['data-root'],'Containers':0,'Images':0}
  empty=SimpleNamespace(stdout=b'',stderr=b'')
  guest.verify_fresh_application_daemon(info,empty,empty,cfg)
  for key,value in [('Driver','overlayfs'),('DockerRootDir','/var/lib/docker'),('Containers',1),('Images',1),('DriverStatus',[['driver-type','io.containerd.snapshotter.v1']])]:
   with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_DAEMON_UNPROVEN'):
    guest.verify_fresh_application_daemon({**info,key:value},empty,empty,cfg)
  for listing in [SimpleNamespace(stdout=b'retained',stderr=b''),SimpleNamespace(stdout=b'',stderr=b'incomplete')]:
   with self.assertRaisesRegex(RuntimeError,'FRESH_APPLICATION_DAEMON_UNPROVEN'):
    guest.verify_fresh_application_daemon(info,listing,empty,cfg)
 def test_fresh_application_cannot_bypass_media_quarantine(self):
  from unittest.mock import patch
  session='b1d18195201e90e3';media=str(pathlib.Path('/var/tmp/clipforge-media-isolated-'+session))
  control={'authorityGroup':'group','nativeRuntimeObject':'native'}
  public={'native':{'sha256':'sha'}}
  with tempfile.TemporaryDirectory() as d,patch.object(pathlib.Path,'exists',return_value=True):
   root=pathlib.Path(d); marker=root/'cache-retained.json'
   with self.assertRaisesRegex(RuntimeError,'MEDIA_CACHE_ADMISSION_RECEIPT_REQUIRED'):
    guest.preflight_fresh_application_dependencies(root,session,control,public)
   value={'authorityGroup':'group','dataRoot':media,'quiescent':True,'sourceBoundNativeArchive':'wrong'}
   marker.write_text(json.dumps(value))
   with self.assertRaisesRegex(RuntimeError,'CACHED_DAEMON_OWNERSHIP_UNPROVEN'):
    guest.preflight_fresh_application_dependencies(root,session,control,public)
   marker.write_text(json.dumps({**value,'sourceBoundNativeArchive':'sha'}))
   guest.preflight_fresh_application_dependencies(root,session,control,public)
   self.assertTrue(marker.is_file())
 def test_fresh_media_plan_never_reuses_historical_or_application_roots(self):
  daemon=load('fresh_media_daemon_policy','workers/media-isolation/isolated_daemon.py')
  session='b1d18195201e90e3';token='b'*32
  application=guest.application_daemon_plan(daemon,session,token)
  media=guest.fresh_media_plan(daemon,session,token,[application[0]])
  self.assertEqual(media[1:],daemon.configurations(media[0]))
  for key in media[1]:
   self.assertEqual(len({media[1][key],application[1][key],daemon.layout(session)[key]}),3)
  with self.assertRaisesRegex(RuntimeError,'MEDIA_DAEMON_SEPARATION'):
   guest.fresh_media_plan(daemon,session,token,[media[0]])
  self.assertNotEqual(media[0],guest.fresh_media_plan(daemon,session,'c'*32,[])[0])
 def test_media_admission_requires_native_probe_and_live_watchdog(self):
  with tempfile.TemporaryDirectory() as d:
   path=pathlib.Path(d)/'admission.json'
   for probe,healthy,error in [({},True,'NATIVE_RUNTIME_NOT_READY'),({'ready':True},False,'HOST_WATCHDOG_FAILED')]:
    with self.assertRaisesRegex(RuntimeError,error):
     guest.record_fresh_media_admission(path,probe,healthy,{})
    self.assertFalse(path.exists())
   receipt=guest.record_fresh_media_admission(path,{'ready':True},True,{'memoryBytes':268435456,'pids':16})
   self.assertEqual(json.loads(path.read_text()),receipt)
   self.assertFalse(receipt['cacheReuseAuthorized'])
   with self.assertRaises(FileExistsError):
    guest.record_fresh_media_admission(path,{'ready':True},True,{})
 def test_fresh_staging_requires_complete_generation_bound_readbacks(self):
  expected={'real-ai-short.mp4':{'sha256':'video','size':'8'}}
  whisper={'files':[{'file':'model.bin','sha256':'model','bytes':9}]}
  items={n:{'generation':'12','size':str(size),'crc32c':'checksum'} for n,size in [('real-ai-short.mp4',8),('whisper/model.bin',9)]}
  readbacks={n:{**row,'sha256':digest} for (n,row),digest in zip(items.items(),['video','model'])}
  control.require_complete_staging(expected,whisper,items,readbacks)
  for name in items:
   with self.assertRaisesRegex(RuntimeError,'FRESH_MEDIA_ARTIFACT_INVENTORY_MISMATCH'):
    control.require_complete_staging(expected,whisper,{n:v for n,v in items.items() if n!=name},readbacks)
   with self.assertRaisesRegex(RuntimeError,'FRESH_MEDIA_ARTIFACT_READBACK_REQUIRED'):
    control.require_complete_staging(expected,whisper,items,{**readbacks,name:{**readbacks[name],'generation':'13'}})
 def test_cleanup_stops_actual_owned_processes_without_compose_convergence(self):
  from types import SimpleNamespace
  calls=[];item={'Id':'a'*64,'Image':'sha256:approved','Config':{'Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.service':'api'}},'State':{'Status':'created','Running':False}}
  def docker(*args,**kwargs):
   calls.append(args)
   return SimpleNamespace(stdout=('a'*64+'\n').encode() if args[0]=='ps' else json.dumps([item]).encode() if args[0]=='inspect' else b'')
  guest.stop_running_owned_containers(docker,{'api':'sha256:approved'});self.assertEqual([x[0] for x in calls],['ps','inspect'])
  calls.clear();item['State']={'Status':'running','Running':True};guest.stop_running_owned_containers(docker,{'api':'sha256:approved'});self.assertEqual(calls[-1],('stop','--time','15','a'*64))
  calls.clear();item['Image']='sha256:foreign'
  with self.assertRaisesRegex(RuntimeError,'PRIVATE_CONTAINER_IDENTITY_CHANGED'):guest.stop_running_owned_containers(docker,{'api':'sha256:approved'})
  self.assertFalse(any(x[0]=='stop' for x in calls))
 def test_native_creation_window_preserves_original_service_reserve(self):
  self.assertEqual(guest.container_creation_deadline(0,7200,True,now=lambda:300),2700)
  self.assertEqual(guest.container_creation_deadline(0,3600,True,now=lambda:300),1800)
  self.assertEqual(guest.container_creation_deadline(0,7200,False,now=lambda:300),1500)
  self.assertLess(guest.container_creation_deadline(0,2000,True,now=lambda:300),300)
 def test_slow_container_create_reconciles_without_duplicate_creation(self):
  clock=[0];calls=[]
  def create(timeout):calls.append(timeout);clock[0]=540;raise TimeoutError()
  outcome=guest.bounded_native_completion({'api','worker'},lambda:{'api','worker'} if clock[0]>=550 else {'api'},create,600,now=lambda:clock[0],sleep=lambda n:clock.__setitem__(0,clock[0]+n),stage='CONTAINER_CREATE',reserve=60)
  self.assertEqual(outcome,'VERIFIED_AFTER_CLIENT_TIMEOUT');self.assertEqual(calls,[540]);self.assertEqual(clock[0],550)
 def test_stalled_container_creation_cannot_consume_reconciliation_reserve(self):
  clock=[0];calls=[]
  def create(timeout):calls.append(timeout);clock[0]=540;raise TimeoutError()
  with self.assertRaisesRegex(RuntimeError,'CONTAINER_CREATE_COMPLETION_UNPROVEN'):guest.bounded_native_completion({'api'},lambda:set(),create,600,now=lambda:clock[0],sleep=lambda n:clock.__setitem__(0,clock[0]+n),stage='CONTAINER_CREATE',reserve=60)
  self.assertEqual(calls,[540]);self.assertEqual(clock[0],600)
 def test_create_inventory_requires_approved_identity_and_complete_state(self):
  item={'Config':{'Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.service':'api'}},'Image':'sha256:approved','State':{'Status':'created'}}
  self.assertEqual(guest.created_services([item],{'api':'sha256:approved'}),{'api'})
  self.assertEqual(guest.created_services([{**item,'State':{'Status':'creating'}}],{'api':'sha256:approved'}),set())
  for inventory in [[{**item,'Image':'sha256:foreign'}],[item,item],[{**item,'Config':{'Labels':{'com.docker.compose.project':'legacy','com.docker.compose.service':'api'}}}]]:
   with self.assertRaises(RuntimeError):guest.created_services(inventory,{'api':'sha256:approved'})
 def test_unclean_daemon_exit_never_becomes_a_reusable_cache(self):
  self.assertTrue(guest.daemon_cache_clean({'dockerd.log':0,'containerd.log':0}))
  for exits in [{},{'dockerd.log':0},{'dockerd.log':0,'containerd.log':-15},{'dockerd.log':-9,'containerd.log':0},{'dockerd.log':None,'containerd.log':0}]:self.assertFalse(guest.daemon_cache_clean(exits))
 def test_owned_daemon_shutdown_grace_and_forced_signal_are_observable(self):
  class Process:
   pid=1234
   def __init__(self,stalled=False):self.returncode=None;self.waits=[];self.stalled=stalled
   def poll(self):return self.returncode
   def wait(self,timeout):
    self.waits.append(timeout)
    if self.stalled and len(self.waits)==1:raise subprocess.TimeoutExpired('fixture',timeout)
    self.returncode=-9 if self.stalled else 0
  for stalled in [False,True]:
   p=Process(stalled);signals=[];receipt=guest.stop_owned_process(p,'dockerd.log',signal_group=lambda pid,sig:signals.append(sig),group_of=lambda pid:pid,owner_pid=99,now=lambda:0)
   self.assertEqual(p.waits,[60,5] if stalled else [60]);self.assertEqual(receipt['forced'],stalled);self.assertEqual(receipt['signal'],9 if stalled else None);self.assertEqual(signals,[signal.SIGTERM,getattr(signal,'SIGKILL',9)] if stalled else [signal.SIGTERM])
  p=Process();signals=[]
  with self.assertRaisesRegex(RuntimeError,'PROCESS_GROUP_OWNERSHIP'):guest.stop_owned_process(p,'dockerd.log',signal_group=lambda *args:signals.append(args),group_of=lambda pid:99,owner_pid=99)
  self.assertEqual(signals,[])
 def test_verified_image_cache_is_reused_without_another_import(self):
  self.assertEqual(guest.bounded_image_load({'a'},lambda:{'a'},lambda _:self.fail('duplicate import'),100,now=lambda:0),'VERIFIED_CACHE_REUSED')
 def test_image_import_is_followed_by_authoritative_verification(self):
  loaded=[]
  self.assertEqual(guest.bounded_image_load({'a'},lambda:{'a'} if loaded else set(),lambda timeout:loaded.append(timeout),100,now=lambda:0),'VERIFIED_IMPORT');self.assertEqual(loaded,[85])
 def test_cli_timeout_can_reconcile_daemon_completion_without_replaying_import(self):
  clock=[0];calls=[]
  def load(timeout):calls.append(timeout);clock[0]=85;raise TimeoutError()
  def sleep(value):clock[0]+=value
  self.assertEqual(guest.bounded_image_load({'a'},lambda:{'a'} if clock[0]>=86 else set(),load,100,now=lambda:clock[0],sleep=sleep),'VERIFIED_AFTER_CLIENT_TIMEOUT');self.assertEqual(len(calls),1)
 def test_incomplete_image_load_fails_closed_at_fixed_deadline(self):
  clock=[0];calls=[]
  def load(timeout):calls.append(timeout);clock[0]=85;raise TimeoutError()
  with self.assertRaisesRegex(RuntimeError,'COMPLETION_UNPROVEN'):guest.bounded_image_load({'a'},lambda:set(),load,100,now=lambda:clock[0],sleep=lambda v:clock.__setitem__(0,clock[0]+v))
  self.assertEqual(clock[0],100);self.assertEqual(len(calls),1)
 def test_image_import_security_failure_is_not_retried_or_reclassified(self):
  def load(_):raise RuntimeError('INTEGRITY_FAILURE')
  with self.assertRaisesRegex(RuntimeError,'INTEGRITY_FAILURE'):guest.bounded_image_load({'a'},lambda:set(),load,100,now=lambda:0)
 def test_exhausted_image_import_budget_cannot_start_a_command(self):
  with self.assertRaisesRegex(RuntimeError,'RESERVE_EXHAUSTED'):guest.bounded_image_load({'a'},lambda:set(),lambda _:self.fail('started'),20,now=lambda:0)
 def test_late_image_presence_does_not_reset_the_deadline(self):
  clock=[0]
  def load(_):clock[0]=101
  with self.assertRaisesRegex(RuntimeError,'COMPLETION_UNPROVEN'):guest.bounded_image_load({'a'},lambda:{'a'} if clock[0] else set(),load,100,now=lambda:clock[0])
 def test_omitted_sts_expiry_never_outlives_source_and_short_expiry_is_preserved(self):
  source='1970-01-01T01:00:00+00:00';self.assertEqual(control.downscoped_expiry(source,{},1000),3600)
  self.assertEqual(control.downscoped_expiry(source,{'expires_in':60},1000),1060)
  for value in [0,-1,3601,'3600',True]:
   with self.assertRaisesRegex(RuntimeError,'CAB_EXPIRATION_INVALID'):control.downscoped_expiry(source,{'expires_in':value},1000)
 @unittest.skipUnless(os.name=='posix','LOCAL_CAPABILITY_UNAVAILABLE: POSIX mode enforcement')
 def test_nonroot_model_readability_does_not_change_private_files_or_model_bytes(self):
  with tempfile.TemporaryDirectory() as folder:
   root=pathlib.Path(folder);cache=root/'cache';cache.mkdir(mode=0o700);model=cache/'model';model.write_bytes(b'hash-bound-model');model.chmod(0o600);private=root/'private';private.write_bytes(b'private');private.chmod(0o600)
   guest.readable_public_cache(cache);self.assertEqual(model.read_bytes(),b'hash-bound-model');self.assertEqual(model.stat().st_mode&0o777,0o444);self.assertEqual(cache.stat().st_mode&0o777,0o755);self.assertEqual(private.stat().st_mode&0o777,0o600)
   model.chmod(0o600)
 def test_worker_tls_paths_match_container_bind_targets_not_host_paths(self):
  paths=guest.worker_tls_environment();self.assertEqual(paths['MEDIA_CLIENT_KEY_PATH'],'/run/clipforge-media/worker.key')
  self.assertEqual(set(paths.values()),{'/run/clipforge-media/ca.crt','/run/clipforge-media/worker.crt','/run/clipforge-media/worker.key'})
 def test_independent_shutdown_deadline_survives_stalls_and_early_child_failures(self):
  for elapsed in [0,60,600,1200,1449]:self.assertEqual(control.supervision_action(elapsed,False),'wait')
  for elapsed in [1450,1499,1500,1799,2099]:self.assertEqual(control.supervision_action(elapsed,False),'stop')
  for elapsed in [0,60,600,1200]:self.assertEqual(control.supervision_action(elapsed,True),'stop')
  self.assertEqual(control.supervision_action(2100,False),'deadline')
  with self.assertRaisesRegex(RuntimeError,'CLOCK'):control.supervision_action(-1,False)
 def test_registry_digest_binding(self):
  raw=json.dumps({'schemaVersion':2}).encode();self.assertEqual(registry.decode_manifest(raw,'sha256:'+hashlib.sha256(raw).hexdigest())['schemaVersion'],2)
  with self.assertRaisesRegex(RuntimeError,'INTEGRITY'):registry.decode_manifest(raw,'sha256:'+'0'*64)
 def test_wrong_or_ambiguous_platform(self):
  d={'digest':'sha256:'+'a'*64,'platform':{'os':'linux','architecture':'amd64'}}
  self.assertEqual(registry.select_linux_amd64({'manifests':[d]}),d['digest'])
  for rows in [[],[d,d],[{**d,'platform':{'os':'linux','architecture':'arm64'}}]]:
   with self.assertRaisesRegex(RuntimeError,'PLATFORM'):registry.select_linux_amd64({'manifests':rows})
 def test_mutable_tag_is_rejected_without_network(self):
  with self.assertRaisesRegex(RuntimeError,'IMMUTABLE'):registry.inspect('ollama/ollama:latest')
 def test_original_daemon_volume_is_never_admitted(self):
  with self.assertRaisesRegex(RuntimeError,'FOREIGN_VOLUME'):guest.owned_volume({'Mountpoint':'/var/lib/docker/volumes/clip-google-staging_data/_data','Labels':{'com.docker.compose.project':'clip-google-staging'}},'a'*16)
 def test_foreign_project_volume_is_never_admitted(self):
  with self.assertRaisesRegex(RuntimeError,'FOREIGN_VOLUME'):guest.owned_volume({'Mountpoint':'/var/tmp/clipforge-media-isolated-'+('a'*16)+'/docker-data/volumes/test/_data','Labels':{'com.docker.compose.project':'original-production'}},'a'*16)
 def test_cached_operator_node_reuse_requires_exact_integrity(self):
  import hashlib
  with tempfile.TemporaryDirectory() as folder:
   p=pathlib.Path(folder)/'node';self.assertFalse(control.reusable_operator_node(p))
   p.write_bytes(b'fixture-node');expected=hashlib.sha256(p.read_bytes()).hexdigest()
   self.assertTrue(control.reusable_operator_node(p,expected))
   p.write_bytes(b'changed-node')
   with self.assertRaisesRegex(RuntimeError,'OPERATOR_NODE_INTEGRITY'):control.reusable_operator_node(p,expected)
 def test_required_cache_missing_fails_before_network_fallback(self):
  with tempfile.TemporaryDirectory() as folder:
   p=pathlib.Path(folder);v={'sha256':'a'*64,'bytes':3,'cacheRequired':True}
   with self.assertRaisesRegex(RuntimeError,'REQUIRED_GUEST_ARTIFACT_CACHE_MISSING'):guest.reuse_verified_artifact(p/'destination',p/'cache',v)
 def test_retained_cache_rehashes_before_copy_and_rejects_corruption(self):
  import hashlib
  with tempfile.TemporaryDirectory() as folder:
   p=pathlib.Path(folder);cache=p/'cache';cache.write_bytes(b'abc');v=control.required_guest_cache_object({'sha256':hashlib.sha256(b'abc').hexdigest(),'size':'3'})
   self.assertTrue(guest.reuse_verified_artifact(p/'destination',cache,v));self.assertEqual((p/'destination').read_bytes(),b'abc');cache.write_bytes(b'bad');(p/'destination').unlink()
   with self.assertRaisesRegex(RuntimeError,'CACHED_ARTIFACT_INTEGRITY_FAILURE'):guest.reuse_verified_artifact(p/'destination',cache,v)
 def test_guest_cache_plan_rejects_missing_or_unbounded_identity(self):
  for v in [{'sha256':'a'*64,'size':'-1'},{'sha256':'x'*64,'size':'5'},{'sha256':'a'*64,'size':str(7*1024**3)}]:
   with self.assertRaisesRegex(RuntimeError,'CACHE_SOURCE_IDENTITY_INVALID'):control.required_guest_cache_object(v)
if __name__=='__main__':unittest.main()
