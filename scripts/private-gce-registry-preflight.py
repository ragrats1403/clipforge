"""Read-only pinned public registry preflight. Never pulls image layers or cloud credentials."""
import base64,hashlib,json,re,urllib.error,urllib.parse,urllib.request
ACCEPT=', '.join(['application/vnd.oci.image.index.v1+json','application/vnd.docker.distribution.manifest.list.v2+json','application/vnd.oci.image.manifest.v1+json','application/vnd.docker.distribution.manifest.v2+json'])
def require(v,code):
 if not v:raise RuntimeError(code)
def decode_manifest(data,digest):
 require(re.fullmatch('sha256:[a-f0-9]{64}',digest) and hashlib.sha256(data).hexdigest()==digest[7:],'REGISTRY_INTEGRITY_FAILURE');j=json.loads(data);require(j.get('schemaVersion')==2,'REGISTRY_SCHEMA_INVALID');return j
def select_linux_amd64(j):
 rows=[x for x in j.get('manifests',[]) if x.get('platform',{}).get('os')=='linux' and x.get('platform',{}).get('architecture')=='amd64'];require(len(rows)==1,'REGISTRY_PLATFORM_AMBIGUOUS');return rows[0]['digest']
def inspect(source):
 require(re.fullmatch(r'[a-zA-Z0-9./:_-]+@sha256:[a-f0-9]{64}',source),'IMMUTABLE_REGISTRY_REFERENCE_REQUIRED');name,digest=source.split('@');name=name.split(':')[0];parts=name.split('/');registry=parts.pop(0) if '.' in parts[0] else 'registry-1.docker.io';repo='/'.join(parts);repo=repo if '/' in repo else 'library/'+repo;require(registry in ['registry-1.docker.io','quay.io'],'REGISTRY_NOT_ALLOWLISTED');token=None
 def get(path):
  nonlocal token
  url='https://'+registry+'/v2/'+repo+'/'+path;headers={'Accept':ACCEPT,'User-Agent':'ClipForge-pinned-preflight'}
  if token:headers['Authorization']='Bearer '+token
  try:
   with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=30) as r:return r.read(4*1024*1024)
  except urllib.error.HTTPError as e:
   if e.code!=401 or token:raise RuntimeError('REGISTRY_HTTP_'+str(e.code)) from None
   challenge=e.headers.get('WWW-Authenticate','');fields=dict(re.findall(r'(\w+)="([^"]+)"',challenge));realm=fields.get('realm','');require(realm.startswith('https://auth.docker.io/') or realm.startswith('https://quay.io/'),'UNTRUSTED_AUTH_REALM');query=urllib.parse.urlencode({k:fields[k] for k in ['service','scope'] if k in fields})
   with urllib.request.urlopen(realm+('?' if '?' not in realm else '&')+query,timeout=20) as r:auth=json.load(r)
   token=auth.get('token') or auth.get('access_token');require(isinstance(token,str) and len(token)>16,'REGISTRY_TOKEN_MISSING');headers['Authorization']='Bearer '+token
   with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=30) as r:return r.read(4*1024*1024)
 data=get('manifests/'+digest);j=decode_manifest(data,digest);child=digest
 if 'manifests' in j:child=select_linux_amd64(j);j=decode_manifest(get('manifests/'+child),child)
 require(isinstance(j.get('layers'),list) and j.get('config',{}).get('digest'),'REGISTRY_IMAGE_REQUIRED');config=j['config']['digest'];data=get('blobs/'+config);require(hashlib.sha256(data).hexdigest()==config[7:],'REGISTRY_CONFIG_INTEGRITY_FAILURE');c=json.loads(data);require(c.get('architecture')=='amd64' and c.get('os')=='linux','REGISTRY_WRONG_PLATFORM');return {'source':source,'manifestDigest':child,'configId':config,'compressedLayerBytes':sum(x['size'] for x in j['layers']),'layers':[{k:x[k] for k in ['digest','size']} for x in j['layers']],'verified':True}

def inspect_archive(source, archive):
 import tarfile
 digest=source.split('@')[-1]
 require(hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()=='583a8e42cdcdcaeb742a5e8bd22ab401a3b1bbb04d05bf70cd0a2b45d1d54e39','OFFLINE_ARCHIVE_INTEGRITY_FAILURE')
 with tarfile.open(archive) as t:
  def read(d):
   raw=t.extractfile('blobs/sha256/'+d[7:]).read();require(hashlib.sha256(raw).hexdigest()==d[7:],'OFFLINE_BLOB_INTEGRITY_FAILURE');return raw
  j=decode_manifest(read(digest),digest);child=digest
  if 'manifests' in j:child=select_linux_amd64(j);j=decode_manifest(read(child),child)
  config=j['config']['digest'];c=json.loads(read(config));require(c.get('architecture')=='amd64' and c.get('os')=='linux','REGISTRY_WRONG_PLATFORM')
  for layer in j['layers']:
   require(hashlib.file_digest(t.extractfile('blobs/sha256/'+layer['digest'][7:]),'sha256').hexdigest()==layer['digest'][7:],'OFFLINE_LAYER_INTEGRITY_FAILURE')
  return {'source':source,'manifestDigest':child,'configId':config,'compressedLayerBytes':sum(x['size'] for x in j['layers']),'layers':[{k:x[k] for k in ['digest','size']} for x in j['layers']],'verified':True,'offlineArchiveSha256':'583a8e42cdcdcaeb742a5e8bd22ab401a3b1bbb04d05bf70cd0a2b45d1d54e39'}

if __name__=='__main__':
 import sys,pathlib
 config=json.loads(pathlib.Path(sys.argv[1]).read_text());result={}
 for role in ['postgres','redis','minio','proxy','ollama','staging-whisper','private-staging-mailpit']:
  result[role]=inspect_archive(config['services'][role]['image'],pathlib.Path(sys.argv[3])) if role=='minio' else inspect(config['services'][role]['image']);pathlib.Path(sys.argv[2]).write_text(json.dumps(result,indent=2));print(json.dumps({'role':role,'verified':True,'compressedMiB':round(result[role]['compressedLayerBytes']/1048576,1)}),flush=True)
 pathlib.Path(sys.argv[2]).write_text(json.dumps(result,indent=2))
