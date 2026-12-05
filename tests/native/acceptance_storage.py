"""Task-owned private GCS staging; source OAuth credentials never leave Cloud Shell.

Only a Google-issued, exact-object Credential Access Boundary token is sent to
the pinned SSH consumer. No IAM writes, service-account keys or public URLs.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

PROJECT = 'inspiring-tower-423517-i6'
SHA = '9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c'
SIZE = 333163702


def need(value, code):
    if not value: raise RuntimeError(code)


def now():
    return datetime.datetime.now(datetime.timezone.utc)


def validate_manifest(value):
    need(isinstance(value, dict) and isinstance(value.get('group'), str) and re.fullmatch('[a-f0-9]{16}', value['group']), 'STORAGE_GROUP_INVALID')
    need(value.get('bucket') == 'clipforge-native-'+value['group'] and value.get('object') == 'acceptance.tar.gz' and
         value.get('project') == PROJECT and value.get('sha256') == SHA and value.get('bytes') == SIZE and
         isinstance(value.get('generation'), str) and re.fullmatch('[0-9]{1,24}', value['generation']), 'STORAGE_MANIFEST_INVALID')
    return value


def object_url(value, media=False):
    validate_manifest(value)
    query = {'generation': value['generation'], 'ifGenerationMatch': value['generation']}
    if media: query['alt'] = 'media'
    return 'https://storage.googleapis.com/storage/v1/b/'+value['bucket']+'/o/'+urllib.parse.quote(value['object'], safe='')+'?'+urllib.parse.urlencode(query)


def boundary(group):
    need(re.fullmatch('[a-f0-9]{16}', group), 'STORAGE_GROUP_INVALID')
    bucket = 'clipforge-native-'+group
    return {'accessBoundary': {'accessBoundaryRules': [{
        'availableResource': '//storage.googleapis.com/projects/_/buckets/'+bucket,
        'availablePermissions': ['inRole:roles/storage.objectViewer'],
        'availabilityCondition': {'expression': "resource.name == 'projects/_/buckets/"+bucket+"/objects/acceptance.tar.gz'"},
    }]}}


def source_credential(minimum_seconds=120):
    # Never print this response or include it in an exception/evidence record.
    for refresh in (False, True):
        args = ['gcloud', 'config', 'config-helper', '--format=json', '--quiet']
        if refresh: args.append('--force-auth-refresh')
        raw = subprocess.run(args, capture_output=True, timeout=25)
        need(raw.returncode == 0, 'SOURCE_CREDENTIAL_UNAVAILABLE')
        value = json.loads(raw.stdout)['credential']
        expiry = datetime.datetime.fromisoformat(value['token_expiry'].replace('Z', '+00:00'))
        if minimum_seconds < (expiry-now()).total_seconds() <= 3700: return value['access_token'], expiry.isoformat()
    raise RuntimeError('SOURCE_CREDENTIAL_LIFETIME_UNSUITABLE')


def request(url, token=None, method='GET', value=None, data=None, timeout=30, headers=None):
    fields = dict(headers or {})
    if token: fields['Authorization'] = 'Bearer '+token
    if value is not None: fields['Content-Type'] = 'application/json'; data = json.dumps(value).encode()
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl): return None
    return urllib.request.build_opener(NoRedirect).open(urllib.request.Request(url, data=data, method=method, headers=fields), timeout=timeout)


def issue(group):
    source, expires = source_credential(180)
    form = urllib.parse.urlencode({'grant_type': 'urn:ietf:params:oauth:grant-type:token-exchange',
        'requested_token_type': 'urn:ietf:params:oauth:token-type:access_token',
        'subject_token_type': 'urn:ietf:params:oauth:token-type:access_token',
        'subject_token': source, 'options': json.dumps(boundary(group))}).encode()
    with request('https://sts.googleapis.com/v1/token', method='POST', data=form,
                 headers={'Content-Type': 'application/x-www-form-urlencoded'}) as response:
        value = json.load(response)
    token = value.get('access_token')
    need(isinstance(token, str) and len(token) > 40 and token != source, 'CAB_CREDENTIAL_INVALID')
    return {'token': token, 'expiresAt': expires}


def bucket_url(group):
    need(re.fullmatch('[a-f0-9]{16}', group), 'STORAGE_GROUP_INVALID')
    return 'https://storage.googleapis.com/storage/v1/b/clipforge-native-'+group


def validate_bucket(value, group):
    need(value.get('name') == 'clipforge-native-'+group and value.get('location') == 'US-CENTRAL1' and
         value.get('storageClass') == 'STANDARD' and value.get('labels', {}).get('clipforge-acceptance') == group and
         value.get('iamConfiguration', {}).get('publicAccessPrevention') == 'enforced' and
         value.get('iamConfiguration', {}).get('uniformBucketLevelAccess', {}).get('enabled') is True and
         int(value.get('softDeletePolicy', {}).get('retentionDurationSeconds', 0)) == 0 and
         not value.get('retentionPolicy') and
         any(rule.get('action', {}).get('type') == 'Delete' and rule.get('condition', {}).get('age') == 1
             for rule in value.get('lifecycle', {}).get('rule', [])), 'PRIVATE_BUCKET_POLICY_INVALID')


def status(url, token=None, method='GET', data=None):
    try:
        with request(url, token, method=method, data=data) as response: return response.status
    except urllib.error.HTTPError as error: return error.code


def regular(file):
    info = file.lstat()
    need(stat.S_ISREG(info.st_mode) and not file.is_symlink() and info.st_nlink == 1 and
         (not hasattr(os, 'getuid') or info.st_uid == os.getuid()), 'UNSAFE_DOWNLOAD_FILE')
    return info


def file_digest(file, algorithm='sha256'):
    with Path(file).open('rb') as source: return hashlib.file_digest(source, algorithm).hexdigest()


def download(value, credential, destination, budget_seconds=75):
    import fcntl
    import signal
    need(type(budget_seconds) is int and 1 <= budget_seconds <= 75, 'STORAGE_DOWNLOAD_BUDGET_INVALID')
    need(hasattr(signal, 'setitimer') and signal.getitimer(signal.ITIMER_REAL)[0] == 0, 'STORAGE_ABSOLUTE_DEADLINE_UNAVAILABLE')
    destination = Path(destination)
    parent = destination.parent.lstat()
    need(stat.S_ISDIR(parent.st_mode) and parent.st_uid == os.getuid() and parent.st_mode & 0o077 == 0, 'UNSAFE_DOWNLOAD_DIRECTORY')
    fd = os.open(str(destination)+'.download.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    def expired(_signum, _frame): raise RuntimeError('STORAGE_DOWNLOAD_DEADLINE')
    previous_handler = signal.signal(signal.SIGALRM, expired)
    signal.setitimer(signal.ITIMER_REAL, budget_seconds)
    try:
        info = os.fstat(fd)
        need(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1, 'UNSAFE_DOWNLOAD_FILE')
        until = time.monotonic()+8
        while True:
            try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB); break
            except BlockingIOError:
                need(time.monotonic() < until, 'STORAGE_DOWNLOAD_ALREADY_ACTIVE'); time.sleep(.1)
        return _download(value, credential, destination)
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous_handler)
        os.close(fd)


def _download(value, credential, destination):
    validate_manifest(value)
    expiry = datetime.datetime.fromisoformat(credential['expiresAt'].replace('Z', '+00:00'))
    need(expiry > now()+datetime.timedelta(seconds=120), 'CAB_CREDENTIAL_EXPIRED')
    destination = Path(destination)
    partial = destination.with_name(destination.name+'.partial')
    need(destination.parent.is_dir() and not destination.parent.is_symlink(), 'UNSAFE_DOWNLOAD_DIRECTORY')
    if hasattr(os, 'getuid'):
        parent = destination.parent.stat()
        need(parent.st_uid == os.getuid() and parent.st_mode & 0o077 == 0, 'UNSAFE_DOWNLOAD_DIRECTORY')
    digest = file_digest
    if destination.exists() or destination.is_symlink():
        need(regular(destination).st_size == value['bytes'] and digest(destination) == value['sha256'], 'ARTIFACT_INTEGRITY_FAILURE')
        return {'reused': True, 'bytes': value['bytes'], 'sha256': value['sha256'], 'generation': value['generation']}
    started = time.monotonic()
    for attempt in range(3):
        need(time.monotonic()-started < 75, 'STORAGE_DOWNLOAD_DEADLINE')
        offset = regular(partial).st_size if partial.exists() or partial.is_symlink() else 0
        need(offset <= value['bytes'], 'ARTIFACT_SIZE_INVALID')
        if offset == value['bytes']: break
        try:
            with request(object_url(value, True), credential['token'], timeout=15, headers={'Range': 'bytes='+str(offset)+'-'}) as response:
                need(response.status == 206 and response.headers.get('Content-Range') ==
                     'bytes '+str(offset)+'-'+str(value['bytes']-1)+'/'+str(value['bytes']), 'STORAGE_RANGE_INVALID')
                flags = os.O_RDWR | os.O_CREAT | getattr(os, 'O_NOFOLLOW', 0)
                if offset == 0 and not partial.exists(): flags |= os.O_EXCL
                fd = os.open(partial, flags, 0o600)
                with os.fdopen(fd, 'r+b') as output:
                    info = os.fstat(output.fileno())
                    need(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
                         (not hasattr(os, 'getuid') or info.st_uid == os.getuid()), 'UNSAFE_DOWNLOAD_FILE')
                    output.seek(offset)
                    while data := response.read(1024*1024):
                        need(time.monotonic()-started < 75, 'STORAGE_DOWNLOAD_DEADLINE')
                        need(output.tell()+len(data) <= value['bytes'], 'ARTIFACT_SIZE_INVALID')
                        output.write(data)
                    output.flush(); os.fsync(output.fileno())
            if regular(partial).st_size == value['bytes']: break
        except urllib.error.HTTPError as error:
            if error.code not in (408, 429, 500, 502, 503, 504): raise RuntimeError('STORAGE_HTTP_'+str(error.code)) from None
            if attempt == 2: raise RuntimeError('STORAGE_DOWNLOAD_RETRIES_EXHAUSTED') from None
        except (TimeoutError, ConnectionError, urllib.error.URLError):
            if attempt == 2: raise RuntimeError('STORAGE_DOWNLOAD_RETRIES_EXHAUSTED') from None
        time.sleep(.25*(2**attempt))
    need(regular(partial).st_size == value['bytes'] and digest(partial) == value['sha256'], 'ARTIFACT_INTEGRITY_FAILURE')
    os.replace(partial, destination)
    fd = os.open(destination.parent, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0)); os.fsync(fd); os.close(fd)
    return {'reused': False, 'bytes': value['bytes'], 'sha256': value['sha256'], 'generation': value['generation'],
            'attempts': attempt+1, 'elapsedSeconds': time.monotonic()-started}


def verify(value):
    validate_manifest(value)
    source, _ = source_credential()
    with request(bucket_url(value['group']), source) as response: validate_bucket(json.load(response), value['group'])
    with request(object_url(value), source) as response: metadata = json.load(response)
    need(metadata['size'] == str(SIZE) and metadata['generation'] == value['generation'] and
         metadata.get('metadata', {}).get('sha256') == SHA and metadata['md5Hash'] == value['md5Hash'], 'STAGED_OBJECT_CHANGED')
    return metadata


def stage(group, root, bundle):
    root, bundle = Path(root), Path(bundle)
    need(file_digest(bundle) == SHA and bundle.stat().st_size == SIZE, 'LOCAL_ARTIFACT_INTEGRITY_FAILURE')
    source, _ = source_credential()
    url = bucket_url(group)
    try:
        with request(url, source) as response: bucket = json.load(response)
        need((root/'bucket-create-claim.json').exists(), 'UNOWNED_BUCKET_COLLISION')
    except urllib.error.HTTPError as error:
        need(error.code == 404, 'BUCKET_INSPECTION_FAILED')
        need(not (root/'storage-cleanup.json').exists(), 'BUCKET_AUTHORIZATION_ALREADY_USED')
        claim = root/'bucket-create-claim.json'
        if claim.exists(): need(json.loads(claim.read_text()) == {'bucket': 'clipforge-native-'+group}, 'UNOWNED_BUCKET_COLLISION')
        else:
            with claim.open('x') as output: json.dump({'bucket': 'clipforge-native-'+group}, output)
        body = {'name': 'clipforge-native-'+group, 'location': 'US-CENTRAL1', 'storageClass': 'STANDARD',
            'iamConfiguration': {'uniformBucketLevelAccess': {'enabled': True}, 'publicAccessPrevention': 'enforced'},
            'labels': {'clipforge-acceptance': group}, 'softDeletePolicy': {'retentionDurationSeconds': '0'},
            'lifecycle': {'rule': [{'action': {'type': 'Delete'}, 'condition': {'age': 1}}]}}
        with request('https://storage.googleapis.com/storage/v1/b?project='+PROJECT, source, method='POST', value=body) as response: bucket = json.load(response)
    validate_bucket(bucket, group)
    uri = 'gs://clipforge-native-'+group+'/acceptance.tar.gz'
    # Existing CLI supplies bounded resumable upload and server checksum checks.
    raw_url = url+'/o/'+urllib.parse.quote('acceptance.tar.gz', safe='')
    exists = status(raw_url, source)
    need(exists in (200, 404), 'OBJECT_INSPECTION_FAILED')
    result_code = 0
    if exists == 404:
        result = upload_process(['gcloud', 'storage', 'cp', str(bundle), uri, '--if-generation-match=0',
            '--content-type=application/octet-stream', '--custom-metadata=sha256='+SHA, '--quiet'])
        result_code = result.returncode
    source, _ = source_credential()
    with request(raw_url, source) as response: metadata = json.load(response)
    need(metadata['size'] == str(SIZE) and metadata.get('metadata', {}).get('sha256') == SHA, 'STAGED_OBJECT_INVALID')
    md5 = base64.b64encode(bytes.fromhex(file_digest(bundle, 'md5'))).decode()
    need(metadata['md5Hash'] == md5, 'STAGED_OBJECT_INTEGRITY_FAILURE')
    value = {'group': group, 'project': PROJECT, 'bucket': bucket['name'], 'object': 'acceptance.tar.gz',
        'generation': metadata['generation'], 'bytes': SIZE, 'sha256': SHA, 'md5Hash': md5,
        'publicAccessPrevention': 'enforced', 'uniformBucketLevelAccess': True, 'planningReservationUsd': .20}
    (root/'storage-staging.json').write_text(json.dumps(value, indent=2))
    credential = issue(group)
    probes = {'anonymousDenied': status(object_url(value, True)) in (401, 403),
        'listDenied': status(url+'/o', credential['token']) == 403,
        'otherObjectDenied': status(url+'/o/forbidden-object?alt=media', credential['token']) == 403,
        'writeDenied': status('https://storage.googleapis.com/upload/storage/v1/b/'+bucket['name']+
            '/o?uploadType=media&name=denied-probe&ifGenerationMatch=0', credential['token'], 'POST', b'boundary-probe') == 403}
    need(all(probes.values()), 'CAB_AUTHORIZATION_BOUNDARY_FAILED')
    target = root/'storage-download-probe.tar.gz'
    downloaded = download(value, credential, target)
    target.unlink()
    Path(str(target)+'.download.lock').unlink()
    value.update(negativeTests=probes, prebootDownload=downloaded, verifiedAt=now().isoformat(), uploadExitCode=result_code,
                 sourceCredentialForwarded=False, sourceIdentity='existing-authorized-principal', credentialMaxSeconds=3600)
    (root/'storage-staging.json').write_text(json.dumps(value, indent=2))
    return {k: v for k, v in value.items() if k != 'md5Hash'}


def upload_process(argv, timeout=240):
    """One bounded POSIX upload owner, including CLI descendants on timeout."""
    import signal
    need(os.name == 'posix', 'LOCAL_CAPABILITY_UNAVAILABLE')
    child = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True,
        env={**os.environ, 'CLOUDSDK_STORAGE_PARALLEL_COMPOSITE_UPLOAD_ENABLED': 'False',
             'CLOUDSDK_STORAGE_PROCESS_COUNT': '1', 'CLOUDSDK_STORAGE_THREAD_COUNT': '1'})
    try:
        stdout, stderr = child.communicate(timeout=timeout)
        return subprocess.CompletedProcess(argv, child.returncode, stdout, stderr)
    except BaseException:
        # A timed-out gcloud parent can leave worker children alive. Only the
        # fresh session owned by this invocation may be killed; retain CLI resume
        # trackers and generation-pinned object state for classified recovery.
        try: os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError: pass
        child.communicate(timeout=5)
        raise


def cleanup(root):
    root = Path(root)
    value = validate_manifest(json.loads((root/'storage-staging.json').read_text()))
    source, _ = source_credential()
    url = bucket_url(value['group'])
    with request(url, source) as response: bucket = json.load(response)
    validate_bucket(bucket, value['group'])
    with request(url+'/o', source) as response: objects = json.load(response).get('items', [])
    need(all(item['name'] == value['object'] and item['generation'] == value['generation'] for item in objects), 'UNEXPECTED_BUCKET_OBJECTS')
    if objects:
        with request(object_url(value), source, method='DELETE'): pass
    with request(url+'/o', source) as response: need(not json.load(response).get('items'), 'BUCKET_NOT_EMPTY')
    with request(url+'?ifMetagenerationMatch='+bucket['metageneration'], source, method='DELETE'): pass
    proof = {'bucketDeleted': True, 'objectDeleted': True, 'group': value['group'], 'checkedAt': now().isoformat()}
    (root/'storage-cleanup.json').write_text(json.dumps(proof, indent=2))
    return proof


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['stage', 'credential', 'verify', 'download', 'cleanup'])
    parser.add_argument('--group'); parser.add_argument('--root'); parser.add_argument('--bundle'); parser.add_argument('--destination')
    parser.add_argument('--budget-seconds', type=int, default=75)
    args = parser.parse_args()
    if args.mode == 'download':
        body = json.load(sys.stdin)
        result = download(body['manifest'], body['credential'], args.destination, args.budget_seconds)
    elif args.mode == 'stage': result = stage(args.group, args.root, args.bundle)
    elif args.mode == 'cleanup': result = cleanup(args.root)
    else:
        value = json.loads((Path(args.root)/'storage-staging.json').read_text())
        verify(value)
        result = issue(value['group']) if args.mode == 'credential' else {'verified': True}
    print(json.dumps(result))


if __name__ == '__main__':
    try: main()
    except Exception as error:
        # Never print raw HTTP request/response data, credentials or subprocess output.
        code = ('STORAGE_HTTP_'+str(error.code) if isinstance(error, urllib.error.HTTPError) else
                str(error) if type(error) is RuntimeError and re.fullmatch('[A-Z0-9_]+', str(error)) else 'STORAGE_OPERATION_FAILED')
        print(json.dumps({'passed': False, 'cause': code})); sys.exit(1)
