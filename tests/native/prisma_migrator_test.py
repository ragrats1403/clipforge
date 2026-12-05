"""Focused immutable-engine admission negatives; Docker acceptance is separate."""
import copy,importlib.util,pathlib,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
def load(name,path):
 spec=importlib.util.spec_from_file_location(name,ROOT/path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
guest=load('prisma_guest','tests/native/private_gce_guest.py')
verify=load('prisma_verify','scripts/verify-prisma-migrator.py')
class Migrator(unittest.TestCase):
 def setUp(self):
  self.image='sha256:'+'a'*64
  self.config={'services':{'migrate':{'image':self.image}}}
  self.engine={'mode':'immutable-image','image':self.image,'commit':verify.COMMIT,'platform':'debian-openssl-3.0.x','package':'@prisma/engines@7.10.0','sha256':verify.ENGINE_SHA,'bytes':23510888}
 def test_image_bound_engine_needs_no_guest_bind(self):
  self.assertIsNone(guest.bind_migration_engine(self.config,self.engine,None,'unused'))
  self.assertEqual(self.config['services']['migrate']['environment']['PRISMA_SCHEMA_ENGINE_BINARY'],'/opt/clipforge/schema-engine')
  self.assertNotIn('volumes',self.config['services']['migrate'])
 def test_wrong_image_tag_or_missing_image_fails(self):
  for image in ['sha256:'+'b'*64,'mutable:latest',None]:
   with self.subTest(image=image):
    engine={**self.engine,'image':image}
    with self.assertRaisesRegex(RuntimeError,'MIGRATION_ENGINE_IMAGE_MISMATCH'):guest.bind_migration_engine(copy.deepcopy(self.config),engine,None,'unused')
 def test_wrong_commit_platform_hash_or_length_fails(self):
  for field,value in [('commit','wrong'),('platform','debian-openssl-1.1.x'),('sha256','0'*64),('bytes',0),('package','@prisma/engines@other')]:
   with self.subTest(field=field):
    with self.assertRaises(RuntimeError):guest.bind_migration_engine(copy.deepcopy(self.config),{**self.engine,field:value},None,'unused')
 def test_foreign_mount_and_mixed_artifact_fail(self):
  config=copy.deepcopy(self.config);config['services']['migrate']['volumes']=['foreign:/data']
  for cfg,artifact in [(config,None),(self.config,{'sha256':verify.ENGINE_SHA})]:
   with self.assertRaisesRegex(RuntimeError,'UNREVIEWED_MIGRATION_BIND'):guest.bind_migration_engine(copy.deepcopy(cfg),self.engine,artifact,'unused')
 def test_missing_contract_and_unknown_mode_fail(self):
  for engine in [None,{**self.engine,'mode':'unreviewed'}]:
   with self.assertRaisesRegex(RuntimeError,'MIGRATION_ENGINE_CONTRACT_REQUIRED'):guest.bind_migration_engine(copy.deepcopy(self.config),engine,None,'unused')
 def test_corrupt_engine_rejected_before_docker(self):
  with tempfile.TemporaryDirectory() as root:
   path=pathlib.Path(root)/'engine';path.write_bytes(b'not an engine')
   with self.assertRaisesRegex(ValueError,'ENGINE_INTEGRITY'):verify.check_engine(path)
if __name__=='__main__':unittest.main()
