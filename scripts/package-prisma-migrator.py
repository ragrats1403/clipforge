"""Save verified release images and bind the offline repair to source bytes."""
import hashlib,importlib.util,json,pathlib,subprocess,sys,tarfile
ROOT=pathlib.Path(__file__).resolve().parents[1]
def load(name,file):
 spec=importlib.util.spec_from_file_location(name,ROOT/file);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
verify=load('verify_migrator','scripts/verify-prisma-migrator.py')
native=load('prepare_native','scripts/prepare-native-acceptance.py')
def digest(path):
 with pathlib.Path(path).open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
def main(output):
 output=pathlib.Path(output).resolve()
 if output==ROOT or ROOT in output.parents:raise ValueError('EXTERNAL_ARTIFACT_DIRECTORY_REQUIRED')
 result=json.loads((output/'migration-test.json').read_text())
 if result.get('status')!='PASS' or not result.get('ownedResourcesRemoved') or len(result.get('runs',[]))!=2 or any(r.get('exitCode')!=0 or r.get('verifiedAppliedMigrations')!=24 for r in result['runs']):raise ValueError('MIGRATION_ACCEPTANCE_REQUIRED')
 lockpath=ROOT/'infrastructure/releases/private-gce-e2e.lock.json'
 lock=json.loads(lockpath.read_text());original=output/'release.before.json'
 if original.exists():raise ValueError('PRESERVED_RELEASE_ALREADY_EXISTS')
 original.write_bytes(lockpath.read_bytes())
 tags=[lock['images'][role]['tag'] for role in ['api','worker','web']]+[verify.IMAGE]
 archive=output/'application-images.tar'
 verify.docker('image','save','-o',str(archive),*tags)
 count=0
 with tarfile.open(archive) as bundle:
  for member in bundle:
   if member.isfile() and member.name.startswith('blobs/sha256/'):
    with bundle.extractfile(member) as stream:actual=hashlib.file_digest(stream,'sha256').hexdigest()
    if actual!=member.name.rsplit('/',1)[-1]:raise ValueError('ARCHIVE_BLOB_INTEGRITY')
    count+=1
  for role,tag in zip(['api','worker','web','migrate'],tags):
   store_id=verify.inspect(tag)['Id'];config_id,config=native.archive_image_identity(bundle,store_id)
   if role!='migrate':
    if config_id!=lock['images'][role]['image']:raise ValueError('UNCHANGED_IMAGE_IDENTITY')
    continue
   if store_id!=result['image']:raise ValueError('TESTED_IMAGE_CHANGED')
   lock['images'][role].update(image=config_id,manifestDigest=store_id,sourceStoreId=store_id,tag=tag,runtimeSmoke='PASS: offline engine and 24 migrations, idempotent rerun',repairBaseImage=lock['images'][role]['image'])
 lock['archive']={'file':archive.name,'sha256':digest(archive),'bytes':archive.stat().st_size,'blobsVerified':count}
 lock['migrationEngine']={'mode':'immutable-image','image':lock['images']['migrate']['image'],'commit':verify.COMMIT,'platform':'debian-openssl-3.0.x','package':'@prisma/engines@7.10.0','sha256':verify.ENGINE_SHA,'bytes':23510888}
 files=set()
 for pattern in ['tests/native/*.py','scripts/private-gce*','scripts/*prisma-migrator.py','infrastructure/Dockerfile.migrate*','packages/database/prisma/migrations/*/migration.sql']:
  files.update(p for p in ROOT.glob(pattern) if p.is_file())
 files.update(ROOT/name for name in ['pnpm-lock.yaml','pnpm-workspace.yaml','packages/database/package.json','packages/database/prisma.config.ts','packages/database/prisma/schema.prisma','infrastructure/compose.private-gce-e2e.yml'])
 source={p.relative_to(ROOT).as_posix():digest(p) for p in sorted(files)}
 snapshot=output/'repair-source.tar.gz'
 with tarfile.open(snapshot,'w:gz') as bundle:
  for path in sorted(files):bundle.add(path,arcname=path.relative_to(ROOT).as_posix(),recursive=False)
 if any(digest(ROOT/name)!=expected for name,expected in source.items()):raise ValueError('SOURCE_CHANGED_DURING_PACKAGING')
 lock['migrationRepair']={'sourceFiles':source,'sourceArchiveSha256':digest(snapshot),'engineProvenanceSha256':digest(output/'engine-provenance.json'),'migrationTestSha256':digest(output/'migration-test.json'),'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()}
 text=json.dumps(lock,indent=2)+'\n';(output/'release.lock.json').write_text(text);lockpath.write_text(text)
 print(json.dumps({'image':lock['images']['migrate']['image'],'manifestDigest':result['image'],'archiveSha256':lock['archive']['sha256'],'blobsVerified':count,'sourceFiles':len(source)}))
if __name__=='__main__':main(sys.argv[1])
