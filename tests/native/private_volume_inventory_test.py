"""Offline ownership/inventory regressions; no Docker daemon or cloud access."""
import copy, importlib.util, json, pathlib, unittest, tempfile
from types import SimpleNamespace
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('guest',pathlib.Path(__file__).with_name('private_gce_guest.py'))
guest=importlib.util.module_from_spec(spec);spec.loader.exec_module(guest)
SESSION='1234567890abcdef'
NAME='clip-google-staging_private-caddy-config'
CID='a'*64
CONFIG={'volumes':{'private-caddy-config':{}},'services':{'proxy':{'volumes':[{'type':'volume','source':'private-caddy-config','target':'/config'}]}}}

class Inventory(unittest.TestCase):
 def test_migration_engine_is_exact_pinned_and_readonly_without_public_network(self):
  engine={'commit':'0edf323efd1d98336f3f0a68684b56f689b900d3','platform':'debian-openssl-3.0.x','package':'@prisma/engines@7.10.0','sha256':'a'*64,'bytes':1024};artifact={'sha256':'a'*64,'bytes':1024}
  config={'services':{'migrate':{}}};source=guest.bind_migration_engine(config,engine,artifact,pathlib.Path('/owned/staging'))
  self.assertEqual(source,pathlib.Path('/owned/staging/assets')/('a'*64));self.assertTrue(config['services']['migrate']['volumes'][0]['read_only']);self.assertFalse(config['services']['migrate']['volumes'][0]['bind']['create_host_path'])
  for delta in [{'commit':'unknown'},{'platform':'windows'},{'sha256':'b'*64},{'bytes':100*1024**2}]:
   with self.assertRaises(RuntimeError):guest.bind_migration_engine({'services':{'migrate':{}}},{**engine,**delta},artifact,pathlib.Path('/owned'))
  with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_MIGRATION_BIND'):guest.bind_migration_engine(config,engine,artifact,pathlib.Path('/owned'))
 def test_initializer_errors_are_bounded_and_redact_secrets_before_emission(self):
  value=guest.initializer_diagnostic('migrate',1,('x'*5000+' postgres://user:private-pass@postgres/db token=private-token SECRET_VALUE').encode(),{'DATABASE_URL':'postgres://user:private-pass@postgres/db','SESSION_SECRET':'SECRET_VALUE'})
  self.assertLessEqual(len(value['tail']),2000);self.assertEqual(value['exitCode'],1)
  for secret in ['private-pass','private-token','SECRET_VALUE']:self.assertNotIn(secret,value['tail'])
 def test_initializer_binding_is_explicit_idempotent_and_never_adopts_a_foreign_mount(self):
  config={'services':{'minio-init':{}},'volumes':{}}
  guest.bind_initializer_volume(config,'named-initializer-data-v1');expected=copy.deepcopy(config)
  guest.bind_initializer_volume(config,'named-initializer-data-v1');self.assertEqual(config,expected)
  config['services']['minio-init']['volumes'][0]['source']='unknown'
  with self.assertRaisesRegex(RuntimeError,'FOREIGN_INITIALIZER_VOLUME_DENIED'):guest.bind_initializer_volume(config,'named-initializer-data-v1')
  with self.assertRaisesRegex(RuntimeError,'CONTRACT_REQUIRED'):guest.bind_initializer_volume(expected,None)
 def setUp(self):
  self.volume={'Name':NAME,'Driver':'local','Options':None,'Mountpoint':f'/var/tmp/clipforge-media-isolated-{SESSION}/docker-data/volumes/{NAME}/_data','Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.volume':'private-caddy-config'}}
  self.item={'Id':CID,'Image':'sha256:approved','Config':{'Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.service':'proxy'}},'State':{'Status':'created','Running':False}}
  self.calls=[];self.ids=[CID];self.items=[self.item];self.volume_rows=[self.volume];self.interrupt=False
  self.resolve=patch.object(pathlib.Path,'resolve',lambda p:p);self.resolve.start();self.addCleanup(self.resolve.stop)
  self.symlink=patch.object(pathlib.Path,'is_symlink',lambda p:False);self.symlink.start();self.addCleanup(self.symlink.stop)
 def docker(self,*args,**kwargs):
  self.calls.append(args)
  if args[0]=='ps':value='\n'.join(self.ids)
  elif args[0]=='inspect':value=json.dumps(self.items)
  elif args[:2]==('volume','ls'):value=NAME
  elif args[:2]==('volume','inspect'):value=json.dumps(self.volume_rows)
  elif args[0]=='rm':
   if self.interrupt:raise TimeoutError('interrupted cleanup')
   self.ids=[];self.items=[];value=''
  else:value=''
  return SimpleNamespace(stdout=value.encode())
 def cleanup(self):return guest.remove_owned_containers(self.docker,{'proxy':'sha256:approved'},SESSION,CONFIG)
 def test_complete_canonical_inventory_and_named_volume_pass(self):
  self.assertEqual(set(self.cleanup()),{NAME});self.assertIn(('ps','-aq','--no-trunc'),self.calls)
  self.assertEqual([c for c in self.calls if c[0]=='rm'],[('rm',CID)])
 def test_short_ids_are_never_compared_as_complete(self):
  self.ids=[CID[:12]]
  with self.assertRaisesRegex(RuntimeError,'INVENTORY_INCOMPLETE'):self.cleanup()
  self.assertFalse(any(c[0]=='rm' for c in self.calls))
 def test_missing_duplicate_extra_and_foreign_containers_block_mutation(self):
  for items in [[],[self.item,self.item],[{**self.item,'Id':'b'*64}],[{**self.item,'Image':'foreign'}]]:
   self.items=items;self.calls=[]
   with self.assertRaises(RuntimeError):self.cleanup()
   self.assertFalse(any(c[0]=='rm' for c in self.calls))
 def test_anonymous_wrong_label_wrong_root_driver_and_options_denied(self):
  for delta in [{'Labels':None},{'Name':'unknown'},{'Mountpoint':self.volume['Mountpoint'].replace(SESSION,'f'*16)},{'Driver':'nfs'},{'Options':{'device':'/host'}},{'Labels':{**self.volume['Labels'],'com.docker.compose.volume':'other'}}]:
   self.volume_rows=[{**self.volume,**delta}];self.calls=[]
   with self.assertRaises(RuntimeError):self.cleanup()
   self.assertFalse(any(c[0]=='rm' for c in self.calls))
 def test_incomplete_volume_inspect_blocks_all_removal(self):
  for rows in [[],[self.volume,self.volume]]:
   self.volume_rows=rows;self.calls=[]
   with self.assertRaisesRegex(RuntimeError,'VOLUME_INVENTORY_INCOMPLETE'):self.cleanup()
   self.assertFalse(any(c[0]=='rm' for c in self.calls))
 def test_omitted_required_volume_and_unproven_removal_never_pass(self):
  original=self.docker
  def omitted(*args,**kwargs):
   if args[:2]==('volume','ls'):return SimpleNamespace(stdout=b'')
   return original(*args,**kwargs)
  with self.assertRaisesRegex(RuntimeError,'VOLUME_INVENTORY_INCOMPLETE'):guest.remove_owned_containers(omitted,{'proxy':'sha256:approved'},SESSION,CONFIG)
  self.assertFalse(any(c[0]=='rm' for c in self.calls))
  def retained(*args,**kwargs):
   if args[0]=='rm':return SimpleNamespace(stdout=b'')
   return original(*args,**kwargs)
  with self.assertRaisesRegex(RuntimeError,'CONTAINER_ABSENCE_UNPROVEN'):guest.remove_owned_containers(retained,{'proxy':'sha256:approved'},SESSION,CONFIG)
 def test_interrupted_cleanup_returns_no_admission_and_can_reconcile_absence(self):
  self.interrupt=True
  with self.assertRaises(TimeoutError):self.cleanup()
  self.assertFalse(any(c[:2]==('volume','rm') for c in self.calls))
  self.interrupt=False;self.ids=[];self.items=[];self.calls=[]
  self.assertEqual(set(self.cleanup()),{NAME})
  self.assertFalse(any(c[0]=='rm' for c in self.calls))
 def test_symlink_and_nested_volume_escape_denied(self):
  with patch.object(pathlib.Path,'is_symlink',lambda p:True):
   with self.assertRaisesRegex(RuntimeError,'UNSAFE_VOLUME_PATH'):self.cleanup()
  self.volume_rows=[{**self.volume,'Mountpoint':self.volume['Mountpoint'].replace('/_data','/extra/_data')}]
  with self.assertRaisesRegex(RuntimeError,'FOREIGN_VOLUME_DENIED'):self.cleanup()
 def test_external_or_renamed_volume_is_never_adopted(self):
  for value in [{'external':True},{'name':'foreign'}]:
   with self.assertRaisesRegex(RuntimeError,'FOREIGN_VOLUME_DENIED'):guest.compose_volume_owners({'volumes':{'data':value}})
 def test_diagnostic_contains_only_bounded_ownership_fields(self):
  info={**self.volume,'Secrets':'hidden','Labels':{**self.volume['Labels'],'private':'hidden'}}
  self.assertNotIn('hidden',json.dumps(guest.volume_identity(info,SESSION)))
  self.assertLess(len(json.dumps(guest.volume_identity({**info,'Name':'x'*10000},SESSION))),4000)
 def test_retained_metadata_includes_application_mount_owner_without_secrets(self):
  path=pathlib.Path(__file__).resolve().parents[2]/'scripts/private-gce-residue-inspect.py'
  spec=importlib.util.spec_from_file_location('residue',path);residue=importlib.util.module_from_spec(spec);spec.loader.exec_module(residue)
  with tempfile.TemporaryDirectory() as folder:
   root=pathlib.Path(folder);p=root/'docker-data/containers'/CID;p.mkdir(parents=True)
   value={'ID':CID,'Image':'sha256:approved','Config':{'Env':['PASSWORD=hidden'],'Labels':{'com.docker.compose.service':'proxy'}},'MountPoints':{'/config':{'Name':'anonymous','Source':'/owned/anonymous/_data','Type':'volume','Driver':'local'}}}
   (p/'config.v2.json').write_text(json.dumps(value));(p/'hostconfig.json').write_text('{}')
   result=residue.container_metadata([(SESSION,root)])
   self.assertEqual(result[0]['daemonSession'],SESSION);self.assertEqual(result[0]['mounts'][0]['name'],'anonymous');self.assertNotIn('hidden',json.dumps(result))
   (p/'config.v2.json').write_text('{')
   self.assertTrue(residue.container_metadata([(SESSION,root)])[0]['metadataIncomplete'])

if __name__=='__main__':unittest.main()
