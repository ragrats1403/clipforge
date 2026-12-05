import copy,hashlib,importlib.util,json,pathlib,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('guest',ROOT/'tests/native/private_gce_guest.py');guest=importlib.util.module_from_spec(spec);spec.loader.exec_module(guest)
OLD='3f0682e9f99cb2d6931f2fa93e61aee2bc43f569abebb8bda423f92ea32fddb9'
NEW='fda7240c832a6db5a7fe0f7238b1dca920eb9db8bb58baae4843cb7ea79f085f'
class Upgrade(unittest.TestCase):
 def test_archive_replacement_preserves_proven_bytes_and_denies_unknown_or_overwrite(self):
  for kind in ['known','unknown','existing-target','current']:
   with self.subTest(kind=kind),tempfile.TemporaryDirectory() as directory:
    path=pathlib.Path(directory)/'application-images.tar';path.write_bytes(b'old');old=hashlib.sha256(b'old').hexdigest();new=hashlib.sha256(b'new').hexdigest();retained=path.with_name(path.name+'.predecessor-'+old)
    if kind=='existing-target':retained.write_bytes(b'preserved')
    if kind in ['unknown','existing-target']:
     with self.assertRaises(RuntimeError):guest.preserve_predecessor_archive(path,new,'0'*64 if kind=='unknown' else old)
     self.assertEqual(path.read_bytes(),b'old')
    else:
     guest.preserve_predecessor_archive(path,old if kind=='current' else new,old)
     self.assertEqual(path.exists(),kind=='current')
     if kind=='known':self.assertEqual(retained.read_bytes(),b'old')
 def test_reviewed_upgrade_and_fail_closed_receipts(self):
  lock=json.loads((ROOT/'infrastructure/releases/private-gce-e2e.lock.json').read_text());images={k:v['image'] for k,v in lock['images'].items()};old={**images,'migrate':lock['images']['migrate']['repairBaseImage']}
  control={'authorityGroup':'owned','applicationImages':images,'applicationCachePredecessor':{'archiveSha256':OLD,'images':old}}
  for kind in ['pass','foreign','incomplete','interrupted','unknown-archive','changed-api','missing-image']:
   with self.subTest(kind=kind),tempfile.TemporaryDirectory() as directory:
    marker=pathlib.Path(directory)/'receipt';data=pathlib.Path(directory)/'data';c=copy.deepcopy(control)
    receipt={'authorityGroup':'owned','dataRoot':str(data),'quiescent':True,'sourceBoundApplicationArchive':OLD}
    if kind=='foreign':receipt['authorityGroup']='other'
    if kind=='incomplete':receipt.pop('dataRoot')
    if kind=='unknown-archive':c['applicationCachePredecessor']['archiveSha256']='0'*64
    if kind=='changed-api':c['applicationImages']['api']='sha256:'+'0'*64
    if kind=='missing-image':c['applicationCachePredecessor']['images'].pop('worker')
    if kind!='interrupted':marker.write_text(json.dumps(receipt))
    if kind=='pass':guest.consume_application_cache(marker,c,data,NEW);self.assertFalse(marker.exists())
    else:
     with self.assertRaises((RuntimeError,FileNotFoundError)):guest.consume_application_cache(marker,c,data,NEW)
     self.assertEqual(marker.exists(),kind!='interrupted')
if __name__=='__main__':unittest.main()
