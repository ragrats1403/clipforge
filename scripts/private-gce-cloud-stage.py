"""Bounded cloud-side staging of one pinned public model; no IAM mutations."""
import argparse,base64,concurrent.futures,datetime,hashlib,importlib.util,json,os,re,shutil,ssl,threading,time,urllib.error,urllib.parse,urllib.request
from pathlib import Path

def need(v,code):
 if not v:raise RuntimeError(code)

def offset(headers,total):
 value=headers.get('Range')
 if not value:return 0
 match=re.fullmatch(r'bytes=0-(\d+)',value);need(match is not None,'UPLOAD_RANGE_INVALID');n=int(match[1])+1;need(0<n<=total,'UPLOAD_RANGE_INVALID');return n

def session_url(value):
 u=urllib.parse.urlparse(value);need(u.scheme=='https' and u.hostname in ['storage.googleapis.com','www.googleapis.com'] and not u.username and not u.password and u.path.startswith('/upload/'),'UPLOAD_SESSION_ORIGIN_INVALID');return value

def validate_range(status,header,data,start,end,total):
 need(status==206 and header==f'bytes {start}-{end}/{total}' and len(data)==end-start+1,'MODEL_READBACK_RANGE_INTEGRITY_FAILURE')
 return data

def bounded_range_body(response,length,deadline,now=time.monotonic):
 data=bytearray()
 while len(data)<length:
  need(now()<deadline,'MODEL_READBACK_RANGE_DEADLINE')
  part=response.read(min(64*1024,length-len(data)))
  if not part:break
  data.extend(part)
 return bytes(data)

def verify_readback(root,name,complete=False):
 os.umask(0o077);control=json.loads((root/'deployment.json').read_text());expected=json.loads((root/'expected-browser-objects-final.json').read_text())
 if complete and control.get('mediaRootPolicy')=='fresh-per-attempt-v1':
  models=json.loads((root/'infrastructure/private-gce-deployment.contract.json').read_text())['modelCache']['whisper']
  need(models['revision']==control['whisperRevision'],'WHISPER_REVISION_MISMATCH')
  expected.update({'whisper/'+v['file']:{'size':str(v['bytes']),'sha256':v['sha256']} for v in models['files']})
  names=sorted(expected)
 else:
  need(name in expected and re.fullmatch(r'sha256-[a-f0-9]{64}',name) is not None and name[7:]==expected[name]['sha256'],'PINNED_MODEL_REQUIRED')
  names=[name]
 for n in names:verify_generation(root,control['bucket'],n,expected[n])

def verify_generation(root,bucket,name,wanted):
 spec=importlib.util.spec_from_file_location('st',root/'tests/native/acceptance_storage.py');st=importlib.util.module_from_spec(spec);spec.loader.exec_module(st);token,expiry=st.source_credential(120)
 encoded=urllib.parse.quote(name,safe='')
 api='https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/'+encoded
 with st.request(api,token) as response:meta=json.load(response)
 need(meta['size']==wanted['size'],'COMMITTED_MODEL_INTEGRITY_FAILURE');generation=meta['generation'];h=hashlib.sha256();md5=hashlib.md5();count=0;deadline=time.monotonic()+1200;total=int(wanted['size']);chunk=1024**2;workers=64
 url='https://storage.googleapis.com/download/storage/v1/b/'+bucket+'/o/'+encoded+'?alt=media&generation='+generation+'&ifGenerationMatch='+generation
 credential={'token':token,'expires':datetime.datetime.fromisoformat(expiry).timestamp()};lock=threading.Lock()
 def piece(start):
  last=min(total,start+chunk)-1
  for attempt in range(2):
   need(time.monotonic()<deadline,'MODEL_READBACK_DEADLINE')
   with lock:
    while credential['expires']<time.time()+60:
     try:
      refreshed,expires=st.source_credential(30);credential.update(token=refreshed,expires=datetime.datetime.fromisoformat(expires).timestamp());break
     except RuntimeError as error:
      if str(error)!='SOURCE_CREDENTIAL_LIFETIME_UNSUITABLE':raise
      need(time.monotonic()+5<deadline,'MODEL_READBACK_DEADLINE');time.sleep(5)
    current=credential['token']
   try:
    piece_deadline=min(deadline,time.monotonic()+60)
    with st.request(url,current,headers={'Range':f'bytes={start}-{last}'},timeout=min(30,max(1,deadline-time.monotonic()))) as response:
     data=bounded_range_body(response,last-start+1,piece_deadline);return validate_range(response.status,response.headers.get('Content-Range'),data,start,last,total)
   except (TimeoutError,urllib.error.URLError) as error:
    if isinstance(error,urllib.error.HTTPError) and error.code not in [408,429,500,502,503,504]:raise
    if isinstance(getattr(error,'reason',None),ssl.SSLError) or attempt:raise
    time.sleep(1)
 print('MODEL_READBACK_STARTED',total,'parallelRanges',workers,'rangeBytes',chunk,flush=True)
 # Small ranges limit head-of-line blocking and trickling reads. ~64MiB buffered.
 with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
  starts=iter(range(0,total,chunk));pending=[pool.submit(piece,start) for start in [next(starts,None) for _ in range(workers)] if start is not None]
  while pending:
   data=pending.pop(0).result(timeout=max(1,deadline-time.monotonic()));count+=len(data);h.update(data);md5.update(data)
   if count%(256*1024**2)==0 or count==total:print('MODEL_READBACK_PROGRESS',count,total,flush=True)
   start=next(starts,None)
   if start is not None:pending.append(pool.submit(piece,start))
 need(count==int(wanted['size']) and h.hexdigest()==wanted['sha256'] and
      ('md5Hash' not in wanted or base64.b64encode(md5.digest()).decode()==wanted['md5Hash']),'MODEL_READBACK_INTEGRITY_FAILURE')
 path=root/'staging-readbacks.json';receipts=json.loads(path.read_text()) if path.exists() else {};receipts[name]={**wanted,'generation':generation,'crc32c':meta['crc32c']};partial=path.with_suffix('.partial');partial.write_text(json.dumps(receipts,indent=2));partial.chmod(0o600);partial.replace(path)
 print('FULL_GENERATION_BOUND_SHA256_READBACK_PASS',name,count,flush=True)

def main(root,name):
 os.umask(0o077);control=json.loads((root/'deployment.json').read_text());expected=json.loads((root/'expected-browser-objects-final.json').read_text())[name]
 need(re.fullmatch(r'sha256-[a-f0-9]{64}',name) is not None and name[7:]==expected['sha256'],'PINNED_MODEL_REQUIRED')
 spec=importlib.util.spec_from_file_location('st',root/'tests/native/acceptance_storage.py');st=importlib.util.module_from_spec(spec);spec.loader.exec_module(st);token,_=st.source_credential(120)
 api='https://storage.googleapis.com/storage/v1/b/'+control['bucket']+'/o/'+name
 def existing():
  try:
   with st.request(api,token) as response:return json.load(response)
  except urllib.error.HTTPError as error:
   if error.code==404:return None
   raise
 def verify(meta):
  need(int(meta['size'])==int(expected['size']) and meta['md5Hash']==expected['md5Hash'],'COMMITTED_MODEL_INTEGRITY_FAILURE')
  if meta.get('metadata',{}).get('sha256')!=expected['sha256']:
   with st.request(api+'?ifGenerationMatch='+meta['generation'],token,method='PATCH',value={'metadata':{'sha256':expected['sha256']}}) as response:json.load(response)
  print('CLOUD_MODEL_COMMITTED_VERIFIED',name,expected['size'],flush=True)
 if meta:=existing():verify(meta);return
 cache=Path('/tmp')/('clipforge-model-stage-'+control['authorityGroup']);cache.mkdir(mode=0o700,exist_ok=True);need(cache.resolve()==cache and not cache.is_symlink(),'UNSAFE_MODEL_CACHE');file=cache/name;total=int(expected['size']);deadline=time.monotonic()+1800
 if not file.exists():
  partial=file.with_suffix('.partial');need(not partial.is_symlink(),'UNSAFE_MODEL_CACHE');need(shutil.disk_usage(cache).free>total-(partial.stat().st_size if partial.exists() else 0)+512*1024**2,'MODEL_STAGING_DISK_RESERVE')
  for attempt in range(3):
   start=partial.stat().st_size if partial.exists() else 0
   try:
    url='https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:'+expected['sha256'];request=urllib.request.Request(url,headers={'Range':'bytes='+str(start)+'-'} if start else {})
    with urllib.request.urlopen(request,timeout=60) as src,partial.open('ab') as dst:
     need(src.status==(206 if start else 200),'MODEL_RESUME_RESPONSE_INVALID')
     while data:=src.read(4*1024**2):
      need(time.monotonic()<deadline and dst.tell()+len(data)<=total,'MODEL_DOWNLOAD_DEADLINE_OR_SIZE');dst.write(data)
    need(partial.stat().st_size==total and hashlib.file_digest(partial.open('rb'),'sha256').hexdigest()==expected['sha256'],'MODEL_DOWNLOAD_INTEGRITY_FAILURE');partial.rename(file);break
   except (TimeoutError,urllib.error.URLError) as error:
    if isinstance(error,urllib.error.HTTPError) and error.code not in [408,429,500,502,503,504]:raise
    if attempt==2:raise
    time.sleep(2**attempt)
 need(file.is_file() and not file.is_symlink() and file.stat().st_size==total and hashlib.file_digest(file.open('rb'),'sha256').hexdigest()==expected['sha256'],'MODEL_CACHE_INTEGRITY_FAILURE')
 print('CLOUD_MODEL_DOWNLOADED_VERIFIED',name,total,flush=True)
 state=cache/'upload-session.json'
 if state.exists():upload=session_url(json.loads(state.read_text())['url'])
 else:
  url='https://storage.googleapis.com/upload/storage/v1/b/'+control['bucket']+'/o?uploadType=resumable&name='+name+'&ifGenerationMatch=0'
  with st.request(url,token,method='POST',value={'metadata':{'sha256':expected['sha256']}},headers={'X-Upload-Content-Length':str(total),'X-Upload-Content-Type':'application/octet-stream'}) as response:upload=session_url(response.headers['Location'])
  state.write_text(json.dumps({'url':upload}));state.chmod(0o600)
 def position():
  try:
   with st.request(upload,token,method='PUT',data=b'',headers={'Content-Range':'bytes */'+str(total),'Content-Length':'0'}) as response:return total,json.load(response)
  except urllib.error.HTTPError as error:
   if error.code==308:return offset(error.headers,total),None
   raise
 n,meta=position()
 with file.open('rb') as source:
  while n<total:
   need(time.monotonic()<deadline,'MODEL_UPLOAD_DEADLINE');source.seek(n);data=source.read(min(32*1024**2,total-n))
   try:
    with st.request(upload,token,method='PUT',data=data,headers={'Content-Type':'application/octet-stream','Content-Range':f'bytes {n}-{n+len(data)-1}/{total}'},timeout=60) as response:n=total;meta=json.load(response)
   except urllib.error.HTTPError as error:
    if error.code==308:n=offset(error.headers,total)
    elif error.code==412:
     meta=existing();need(meta is not None,'MODEL_COMMIT_CONFLICT');verify(meta);state.unlink(missing_ok=True);return
    else:raise
   except (TimeoutError,urllib.error.URLError):n,meta=position()
   print('CLOUD_MODEL_UPLOAD_PROGRESS',n,total,flush=True)
 verify(meta or existing());state.unlink(missing_ok=True)

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',required=True);p.add_argument('--object');m=p.add_mutually_exclusive_group();m.add_argument('--verify-only',action='store_true');m.add_argument('--verify-all',action='store_true');a=p.parse_args()
 if bool(a.object)==a.verify_all:p.error('specify one --object or --verify-all')
 try:
  if a.verify_all or a.verify_only:verify_readback(Path(a.root),a.object,a.verify_all)
  else:main(Path(a.root),a.object)
 except Exception as error:print('CLOUD_MODEL_STAGING_FAILED',str(error) if re.fullmatch('[A-Z0-9_]{1,96}',str(error)) else type(error).__name__,flush=True);raise SystemExit(1)
