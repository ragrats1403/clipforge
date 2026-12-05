"""Historical anonymous-volume provenance; no cloud or Docker execution."""
import copy,importlib.util,pathlib,unittest,tempfile,json
from unittest.mock import patch
p=pathlib.Path(__file__).resolve().parents[2]/'scripts/private-gce-quarantine-plan.py'
s=importlib.util.spec_from_file_location('plan',p);plan=importlib.util.module_from_spec(s);s.loader.exec_module(plan)

def fixture():
 services=['api','worker','web','migrate','postgres','redis','minio','minio-init','proxy','ollama','staging-whisper','private-staging-mailpit']
 images={n:'sha256:'+str(i%10)*64 for i,n in enumerate(services)};images['minio-init']=images['minio']
 rows=[{'id':format(i+1,'064x'),'image':images[n],'project':'clip-google-staging','service':n,'state':'created','running':False,'pid':0,'mounts':[]} for i,n in enumerate(services)]
 initializer=next(c for c in rows if c['service']=='minio-init');initializer['id']=plan.INITIALIZER
 volumes=[]
 for logical in sorted(plan.NAMED):
  name='clip-google-staging_'+logical;source='/var/tmp/clipforge-media-isolated-'+plan.SESSION+'/docker-data/volumes/'+name+'/_data'
  volumes.append({'Name':name,'Driver':'local','Mountpoint':source,'project':'clip-google-staging','logicalVolume':logical,'optionKeys':[]})
  rows[0]['mounts'].append({'Type':'volume','Name':name,'Source':source,'Driver':'local','Destination':'/owned/'+logical})
 name=plan.ANONYMOUS;source='/var/tmp/clipforge-media-isolated-'+plan.SESSION+'/docker-data/volumes/'+name+'/_data'
 volumes.append({'Name':name,'Driver':'local','Mountpoint':source,'project':None,'logicalVolume':None,'optionKeys':[]})
 initializer['mounts']=[{'Type':'volume','Name':name,'Source':source,'Destination':'/data','Driver':'local'}]
 return {'applicationSession':plan.SESSION,'inventoryComplete':True,'containers':rows,'volumes':volumes,'imageDeclaredVolumes':{images['minio']:['/data']}},images

class Quarantine(unittest.TestCase):
 def test_interrupted_removal_never_deletes_volumes_or_returns_admission(self):
  source=p.with_name('private-gce-quarantine-reconcile.py');spec=importlib.util.spec_from_file_location('reconcile',source);reconcile=importlib.util.module_from_spec(spec);spec.loader.exec_module(reconcile)
  v,images=fixture();calls=[]
  def docker(*args):
   calls.append(args)
   if args[0]=='rm':raise TimeoutError('interrupted')
   self.fail('mutation continued after interruption')
  with tempfile.TemporaryDirectory() as folder:
   root=pathlib.Path(folder);(root/'packet').mkdir();(root/'packet/deployment.json').write_text(json.dumps({'applicationImages':{n:images[n] for n in ['api','worker','web','migrate']},'supportImages':{n:{'configId':i} for n,i in images.items() if n not in ['api','worker','web','migrate','minio-init']}}))
   with patch.object(pathlib.Path,'resolve',lambda x:x),patch.object(pathlib.Path,'is_symlink',lambda x:False):
    with self.assertRaises(TimeoutError):reconcile.apply_cleanup(docker,v,root,plan.cleanup_plan)
   self.assertEqual(len(calls),1);self.assertTrue(list(root.glob('identified-volume-provenance-*.json')))
 def test_exact_stopped_graph_identifies_only_observed_anonymous_owner(self):
  v,images=fixture();result=plan.cleanup_plan(v,images)
  self.assertEqual(len(result['containers']),12);self.assertEqual(result['adoptVolumes'],[])
  self.assertIn(plan.ANONYMOUS,result['removeVolumes']);self.assertNotIn('clip-google-staging_google-ollama-models',result['removeVolumes'])
 def test_missing_extra_duplicate_or_foreign_container_fails(self):
  for change in ['missing','extra','duplicate','image','project','running','pid','state']:
   v,images=fixture()
   if change=='missing':v['containers'].pop()
   elif change=='extra':v['containers'].append(copy.deepcopy(v['containers'][0]))
   elif change=='duplicate':v['containers'][1]=copy.deepcopy(v['containers'][0])
   else:v['containers'][0][change]={'image':'foreign','project':'foreign','running':True,'pid':7,'state':'exited'}[change]
   with self.subTest(change=change),self.assertRaises(RuntimeError):plan.cleanup_plan(v,images)
 def test_unidentified_detached_or_duplicate_volume_is_not_a_cleanup_candidate(self):
  for change in ['extra','missing','duplicate','detached','options','path','project']:
   v,images=fixture()
   if change=='extra':v['volumes'].append({**v['volumes'][0],'Name':'unknown'})
   elif change=='missing':v['volumes'].pop()
   elif change=='duplicate':v['volumes'][0]=copy.deepcopy(v['volumes'][1])
   elif change=='detached':v['containers'][0]['mounts'].pop()
   elif change=='options':v['volumes'][0]['optionKeys']=['device']
   else:v['volumes'][0]['Mountpoint' if change=='path' else 'project']='foreign'
   with self.subTest(change=change),self.assertRaises(RuntimeError):plan.cleanup_plan(v,images)
 def test_anonymous_requires_exact_single_attachment_image_declaration_and_container(self):
  for change in ['shared','destination','container','image-volume','labels']:
   v,images=fixture();c=next(c for c in v['containers'] if c['service']=='minio-init')
   if change=='shared':v['containers'][0]['mounts'].append(copy.deepcopy(c['mounts'][0]))
   elif change=='destination':c['mounts'][0]['Destination']='/other'
   elif change=='container':c['id']='f'*64
   elif change=='image-volume':v['imageDeclaredVolumes']={}
   else:v['volumes'][-1]['project']='foreign'
   with self.subTest(change=change),self.assertRaises(RuntimeError):plan.cleanup_plan(v,images)
 def test_incomplete_or_other_daemon_inventory_never_admitted(self):
  for change in [{'inventoryComplete':False},{'applicationSession':'f'*16}]:
   v,images=fixture();v.update(change)
   with self.assertRaises(RuntimeError):plan.cleanup_plan(v,images)

if __name__=='__main__':unittest.main()
