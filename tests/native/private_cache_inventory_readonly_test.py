import copy,importlib.util,pathlib,unittest
spec=importlib.util.spec_from_file_location('inventory',pathlib.Path(__file__).resolve().parents[2]/'scripts/private-gce-cache-inventory.py');inventory=importlib.util.module_from_spec(spec);spec.loader.exec_module(inventory)
spec=importlib.util.spec_from_file_location('guest',pathlib.Path(__file__).with_name('private_gce_guest.py'));guest=importlib.util.module_from_spec(spec);spec.loader.exec_module(guest)
class ReadOnly(unittest.TestCase):
 def setUp(self):
  self.image='sha256:'+'a'*64;self.name='clip-google-staging_google-ollama-models';self.root='/var/tmp/owned/docker-data';self.calls=[]
  self.contract={'dataRoot':self.root,'serviceImages':{'migrate':self.image},'retainedVolumes':{self.name:'google-ollama-models'}}
  self.volume={'Name':self.name,'Driver':'local','Options':None,'Mountpoint':self.root+'/volumes/'+self.name+'/_data','Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.volume':'google-ollama-models'}}
  self.responses={'/info':{'DockerRootDir':self.root,'Driver':'overlay2','Containers':0},'/containers/json?all=1':[],'/volumes':{'Volumes':[self.volume]},'/volumes/'+self.name:self.volume,'/images/json?all=1':[{'Id':self.image}],'/images/'+self.image+'/json':{'Id':self.image,'Os':'linux','Architecture':'amd64'}}
 def get(self,path):self.calls.append(path);return copy.deepcopy(self.responses[path])
 def test_complete_known_inventory_is_still_never_admission(self):
  result=inventory.audit(self.get,self.contract);self.assertTrue(result['ownershipProven']);self.assertFalse(result['admissionAuthorized']);self.assertFalse(result['quiescenceAccepted']);self.assertTrue(result['readOnlyRequests'])
 def test_foreign_driver_label_mount_and_options_are_not_admitted(self):
  for change in [{'Driver':'nfs'},{'Labels':{}},{'Mountpoint':'/foreign/_data'},{'Options':{'device':'/host'}}]:
   with self.subTest(change=change):
    self.responses['/volumes/'+self.name]={**self.volume,**change};result=inventory.audit(self.get,self.contract);self.assertFalse(result['ownershipProven']);self.assertFalse(result['admissionAuthorized'])
 def test_missing_duplicate_and_interrupted_inventory_fail_closed(self):
  self.responses['/volumes']={'Volumes':[]};self.assertFalse(inventory.audit(self.get,self.contract)['ownershipProven'])
  self.responses['/volumes']={'Volumes':[self.volume,self.volume]}
  with self.assertRaisesRegex(RuntimeError,'INCOMPLETE_VOLUME_INVENTORY'):inventory.audit(self.get,self.contract)
  def interrupted(path):
   if path.startswith('/volumes/'):raise TimeoutError('interrupted read')
   return self.get(path)
  self.responses['/volumes']={'Volumes':[self.volume]}
  with self.assertRaises(TimeoutError):inventory.audit(interrupted,self.contract)
 def test_changed_inventory_and_wrong_image_are_denied(self):
  count=0
  def changed(path):
   nonlocal count
   if path=='/volumes':
    count+=1
    if count>1:return {'Volumes':[]}
   return self.get(path)
  with self.assertRaisesRegex(RuntimeError,'INVENTORY_CHANGED'):inventory.audit(changed,self.contract)
  self.responses['/images/'+self.image+'/json']['Id']='sha256:'+'b'*64
  with self.assertRaisesRegex(RuntimeError,'IMAGE_IDENTITY_UNPROVEN'):inventory.audit(self.get,self.contract)
 def test_media_vfs_empty_inventory_is_explicit_not_an_omitted_inventory(self):
  self.contract.update(storageDriver='vfs',retainedVolumes={});self.responses['/info']['Driver']='vfs';self.responses['/volumes']={'Volumes':None}
  self.assertTrue(inventory.audit(self.get,self.contract)['ownershipProven'])
  self.responses['/volumes']={}
  with self.assertRaisesRegex(RuntimeError,'INCOMPLETE_VOLUME_INVENTORY'):inventory.audit(self.get,self.contract)
 def test_unidentified_container_graph_never_admits_and_metadata_races_fail(self):
  cid='b'*64;self.responses['/containers/json?all=1']=[{'Id':cid}];self.responses['/info']['Containers']=1
  self.responses['/containers/'+cid+'/json']={'Id':cid,'Image':self.image,'Config':{'Labels':{'com.docker.compose.project':'foreign'}},'State':{'Status':'created'},'Mounts':[{'Type':'volume','Name':self.name,'Source':self.volume['Mountpoint'],'Destination':'/data'}]}
  result=inventory.audit(self.get,self.contract);self.assertFalse(result['ownershipProven']);self.assertEqual(result['containers'][0]['mounts'][0]['Name'],self.name)
  count=0
  def raced(path):
   nonlocal count
   result=self.get(path)
   if path=='/volumes':
    count+=1
    if count>1:result['Volumes'][0]['Labels']={}
   return result
  with self.assertRaisesRegex(RuntimeError,'INVENTORY_CHANGED'):inventory.audit(raced,self.contract)
 def test_whisper_readiness_is_bound_to_the_owned_running_image_and_network(self):
  item={'Id':'a'*64,'Image':self.image,'State':{'Running':True},'Config':{'Labels':{'com.docker.compose.project':'clip-google-staging','com.docker.compose.service':'staging-whisper'}},'NetworkSettings':{'Networks':{'default':{'NetworkID':'b'*64,'IPAddress':'172.30.247.5'}}}}
  self.assertEqual(guest.whisper_readiness_target(item,self.image,'b'*64,'http://staging-whisper:8000/v1/audio/transcriptions'),('172.30.247.5',8000))
  for delta in [{'Image':'foreign'},{'State':{'Running':False}},{'Config':{'Labels':{}}},{'NetworkSettings':{'Networks':{}}}]:
   with self.subTest(delta=delta),self.assertRaises(RuntimeError):guest.whisper_readiness_target({**item,**delta},self.image,'b'*64,'http://staging-whisper:8000/v1/audio/transcriptions')
if __name__=='__main__':unittest.main()
