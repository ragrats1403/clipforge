"""Offline, isolated acceptance of the immutable Prisma repair; no host ports/volumes."""
import hashlib,json,pathlib,subprocess,sys,time,uuid

ENGINE_SHA='29557c21d47da6f1695ec1a747cb6c607dade5e44e8b3e4fa687bd4dc226956d'
COMMIT='0edf323efd1d98336f3f0a68684b56f689b900d3'
BASE='clipforge-private/migrate:4b1d5eabba5f'
BASE_ID='sha256:937c52280f1587323a5d43f0d3fb6d956c1558a726b6f2125ca43255de4d5ca8'
IMAGE='clipforge-private/migrate:prisma-repair-20261114'
PG='sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24'
REPO=pathlib.Path(__file__).resolve().parents[1]

def check_engine(path):
 data=pathlib.Path(path).read_bytes()
 if hashlib.sha256(data).hexdigest()!=ENGINE_SHA:raise ValueError('ENGINE_INTEGRITY')
 if data[:6]!=b'\x7fELF\x02\x01' or int.from_bytes(data[18:20],'little')!=62:raise ValueError('ENGINE_PLATFORM')
 return len(data)

def docker(*args,check=True):
 p=subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True,text=True,timeout=240)
 if check and p.returncode:raise RuntimeError('docker '+args[0]+' failed: '+p.stderr[-1500:])
 return p

def inspect(image):return json.loads(docker('image','inspect',image).stdout)[0]

def main(root):
 root=pathlib.Path(root).resolve();root.mkdir(parents=True,exist_ok=True)
 check_engine(root/'schema-engine-debian-openssl-3.0.x')
 base=inspect(BASE);image=inspect(IMAGE)
 if base['Id']!=BASE_ID:raise ValueError('BASE_IDENTITY')
 if image['RootFS']['Layers'][:len(base['RootFS']['Layers'])]!=base['RootFS']['Layers']:raise ValueError('BASE_LAYER_IDENTITY')
 if image['Os']!='linux' or image['Architecture']!='amd64':raise ValueError('IMAGE_PLATFORM')
 identity=docker('run','--rm','--network','none','--entrypoint','sh',IMAGE,'-c',
  '''id -u; stat -c %a /opt/clipforge/schema-engine; sha256sum /opt/clipforge/schema-engine; /opt/clipforge/schema-engine --version; node -p 'require("./node_modules/prisma/package.json").version' ''').stdout
 if not all(x in identity for x in ['1000','555',ENGINE_SHA,COMMIT,'7.10.0']):raise ValueError('RUNTIME_IDENTITY')
 # Compare actual image migration bytes to the working source before any DB work.
 script='const fs=require("fs"),c=require("crypto");let p="prisma/migrations",h=x=>c.createHash("sha256").update(x).digest("hex");console.log(JSON.stringify(Object.fromEntries(fs.readdirSync(p).filter(n=>fs.existsSync(p+"/"+n+"/migration.sql")).map(n=>{let b=fs.readFileSync(p+"/"+n+"/migration.sql");return [n,{raw:h(b),lf:h(b.toString().replace(/\\r\\n/g,"\\n"))}]}))))'
 bundled=json.loads(docker('run','--rm','--network','none','--entrypoint','node',IMAGE,'-e',script).stdout)
 # The immutable Linux release uses LF; this Windows checkout uses CRLF.
 source={p.parent.name:hashlib.sha256(p.read_bytes().replace(b'\r\n',b'\n')).hexdigest() for p in (REPO/'packages/database/prisma/migrations').glob('*/migration.sql')}
 if len(source)!=24 or {k:v['lf'] for k,v in bundled.items()}!=source:raise ValueError('MIGRATION_SOURCE_PARITY')
 token=uuid.uuid4().hex[:12];network='cf-prisma-'+token;db=network+'-db';created_network=False;created_db=False
 result={'engineSha256':ENGINE_SHA,'engineCommit':COMMIT,'image':image['Id'],'postgres':PG,'migrationCount':24,'sourceParity':True,'runtimeIdentity':identity.strip(),'runs':[]}
 try:
  docker('network','create','--internal','--label','clipforge.prisma-test='+token,network);created_network=True
  docker('run','-d','--name',db,'--network',network,'--network-alias','database','--label','clipforge.prisma-test='+token,'--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_PASSWORD='+token,'-e','POSTGRES_DB=prisma_disposable',PG);created_db=True
  for _ in range(45):
   if docker('exec',db,'pg_isready','-U','postgres','-d','prisma_disposable',check=False).returncode==0:break
   time.sleep(1)
  else:raise RuntimeError('DISPOSABLE_POSTGRES_NOT_READY')
  url='postgresql://postgres:'+token+'@database:5432/prisma_disposable'
  for iteration in range(2):
   run=docker('run','--rm','--network',network,'--label','clipforge.prisma-test='+token,'-e','DATABASE_URL='+url,IMAGE,check=False)
   log=(run.stdout+run.stderr).replace(url,'[DISPOSABLE_DB_URL]')
   (root/('migrate-'+str(iteration+1)+'.log')).write_text(log)
   result['runs'].append({'exitCode':run.returncode,'logSha256':hashlib.sha256(log.encode()).hexdigest()})
   if run.returncode:raise RuntimeError('MIGRATE_DEPLOY_FAILED: '+log[-1500:])
   rows=docker('exec',db,'psql','-U','postgres','-d','prisma_disposable','-At','-c','SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL FROM _prisma_migrations ORDER BY migration_name').stdout.strip().splitlines()
   actual={r.split('|')[0]:r.split('|')[1] for r in rows if r.endswith('|t')}
   if len(rows)!=24 or actual!={k:v['raw'] for k,v in bundled.items()}:raise ValueError('MIGRATION_DATABASE_PARITY')
   result['runs'][-1]['verifiedAppliedMigrations']=len(rows)
  result['status']='PASS'
 finally:
  if created_db:docker('rm','-f',db)
  if created_network:docker('network','rm',network)
  result['ownedResourcesRemoved']=True
  (root/'migration-test.json').write_text(json.dumps(result,indent=2)+'\n')
 print(json.dumps({'status':result['status'],'migrations':24,'runs':2,'image':image['Id'],'ownedResourcesRemoved':True}))

if __name__=='__main__':main(sys.argv[1])
