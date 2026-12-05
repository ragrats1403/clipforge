"""Exercise actual operator payload admission before any cloud startup."""
import copy,importlib.util,json,pathlib,shutil,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('control',ROOT/'scripts/private-gce-control.py');control=importlib.util.module_from_spec(spec);spec.loader.exec_module(control)
class OperatorCompose(unittest.TestCase):
 def setUp(self):
  self.images={role:'sha256:'+'a'*64 for role in ['api','worker','web','migrate']}
  self.config={'name':'clip-google-staging','networks':{'default':{'internal':True}},'volumes':{'caddy-data':{},'private-caddy-config':{},'private-minio-init-data':{}},'services':{role:{'image':image,'restart':'no','pull_policy':'never'} for role,image in self.images.items()}}
  self.config['services']['worker'].update(scale=1,environment={'WORKER_CONCURRENCY':'1'})
  self.config['services']['ollama']={'restart':'no','pull_policy':'never','environment':{'OLLAMA_NUM_PARALLEL':'1'}}
  self.config['services']['proxy']={'restart':'no','pull_policy':'never','volumes':[{'type':'volume','source':'caddy-data','target':'/data'},{'type':'volume','source':'private-caddy-config','target':'/config'}]}
  self.config['services']['minio-init']={'restart':'no','pull_policy':'never','volumes':[{'type':'volume','source':'private-minio-init-data','target':'/data'}]}
 def check(self,config):
  with tempfile.TemporaryDirectory() as directory:
   private=pathlib.Path(directory)/'private.json';private.write_text(json.dumps({'compose':config,'environment':{'TEST_SECRET':'must-not-be-printed'}}))
   control.validate_operator_compose(ROOT,private,self.images,node=shutil.which('node'))
 def test_complete_actual_payload_passes(self):self.check(self.config)
 def test_stale_payload_missing_caddy_mount_fails_before_start(self):
  for target in ['/data','/config']:
   config=copy.deepcopy(self.config);config['services']['proxy']['volumes']=[v for v in config['services']['proxy']['volumes'] if v['target']!=target]
   with self.subTest(target=target),self.assertRaisesRegex(RuntimeError,'PRIVATE_PROXY_NAMED_VOLUME_REQUIRED'):self.check(config)
 def test_foreign_proxy_volume_and_missing_initializer_are_denied(self):
  config=copy.deepcopy(self.config);config['volumes']['private-caddy-config']={'external':True}
  with self.assertRaisesRegex(RuntimeError,'PRIVATE_PROXY_NAMED_VOLUME_REQUIRED'):self.check(config)
  config=copy.deepcopy(self.config);config['services']['minio-init']['volumes']=[]
  with self.assertRaisesRegex(RuntimeError,'PRIVATE_INITIALIZER_NAMED_VOLUME_REQUIRED'):self.check(config)
 def test_mutable_images_or_public_ports_still_fail(self):
  config=copy.deepcopy(self.config);config['services']['migrate']['image']='mutable:latest'
  with self.assertRaisesRegex(RuntimeError,'VERIFIED_RELEASE_IMAGE_REQUIRED'):self.check(config)
  config=copy.deepcopy(self.config);config['services']['proxy']['ports']=['443:443']
  with self.assertRaisesRegex(RuntimeError,'PRIVATE_NO_RESTART_OR_PORTS_REQUIRED'):self.check(config)
if __name__=='__main__':unittest.main()
