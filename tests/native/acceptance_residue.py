"""Audited one-session residue gate. Never uses the original Docker socket.

Default is inspection; cleanup requires the explicit reviewed CLI action.
No paths, session identities or expected hashes are accepted from guest callers.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import time

SESSION = '33e8250f8e4cf643'
EXPECTED_CLEAN_SESSION = '399fe83a3b02b29f'
BUNDLE = 'a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522'
MANIFEST = '291d8f1ddd45c71aa1c81d4feeb0ca2100029983a0c8e10ce68e20ea4e55ceb3'
DEADLINE = float('inf')


def need(value, code):
    if not value: raise RuntimeError(code)


def digest(path):
    value = hashlib.sha256()
    with open(path, 'rb') as stream:
        while data := stream.read(1024*1024):
            need(time.monotonic() < DEADLINE, 'RESIDUE_DEADLINE')
            value.update(data)
    return value.hexdigest()


def owner(path):
    info = path.lstat()
    need(path.resolve() == path and not path.is_symlink() and info.st_uid == 0 and
         info.st_mode & 0o077 == 0, 'RESIDUE_OWNER_UNPROVEN')
    return {'device': info.st_dev, 'inode': info.st_ino, 'mode': stat.S_IMODE(info.st_mode)}


def validate_tree(root, data, run):
    inventory = {'session': SESSION, 'paths': {}, 'loopsDetached': []}
    existing = [path for path in (root, data, run) if path.exists() or path.is_symlink()]
    if not existing: return inventory
    need(root in existing and root.is_dir(), 'RESIDUE_SOURCE_PROOF_MISSING')
    for path in existing:
        need(path.is_dir(), 'RESIDUE_TYPE_UNPROVEN')
        inventory['paths'][str(path)] = owner(path)
    allowed = {'bundle.tgz', 'app', 'host', 'migrations', 'node', 'media', 'media-derived', 'images.tar', 'manifest.json',
               'xfs', 'scratch.xfs', 'runtime.json', 'tls', 'broker-staging', 'broker.json'}
    need({path.name for path in root.iterdir()} <= allowed, 'UNKNOWN_RESIDUE_ENTRY')
    need(not (root/'manifest.json').is_symlink() and not (root/'bundle.tgz').is_symlink(), 'RESIDUE_SOURCE_SYMLINK')
    manifest = json.loads((root/'manifest.json').read_text())
    need(hashlib.sha256(json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()).hexdigest() == MANIFEST,
         'RESIDUE_MANIFEST_MISMATCH')
    need(digest(root/'bundle.tgz') == BUNDLE, 'RESIDUE_BUNDLE_MISMATCH')
    for name, expected in manifest['sourceFiles'].items():
        path = root/'host'/name
        need(path.resolve() == path and path.is_file() and not path.is_symlink() and
             path.stat().st_uid == 0 and path.stat().st_nlink == 1 and digest(path) == expected, 'RESIDUE_HOST_SOURCE_MISMATCH')
    cfg = json.loads((root/'runtime.json').read_text())
    need(cfg['root'] == str(root/'xfs') and cfg['daemonSession'] == SESSION and
         cfg['projectStart'] == 1911000000 and cfg['projectCount'] == 64 and cfg['image'] == manifest['executorImage'],
         'RESIDUE_POLICY_MISMATCH')
    image = root/'scratch.xfs'
    need(image.is_file() and not image.is_symlink() and image.stat().st_uid == 0 and
         image.stat().st_nlink == 1 and image.stat().st_size == 512*1024**2, 'RESIDUE_IMAGE_UNPROVEN')
    inventory.update(image={'path': str(image), 'device': image.stat().st_dev, 'inode': image.stat().st_ino,
                            'bytes': image.stat().st_size}, projectRange=[cfg['projectStart'], cfg['projectCount']])
    tls = root/'tls'
    if tls.is_symlink(): need(os.readlink(tls) == str(run/'private/tls'), 'RESIDUE_CERTIFICATE_TARGET_UNPROVEN')
    need(not run.exists(), 'UNEXPECTED_OLD_RUNTIME_AFTER_REBOOT')
    return inventory


def references(paths, loops):
    """Read all live namespaces/FDs; refuse ambiguity rather than force unmount."""
    result = []; seen = set()
    matches = lambda value: any(value == str(path) or value.startswith(str(path)+'/') or
                               value.startswith(str(path)+' (deleted)') for path in paths)
    for proc in Path('/proc').glob('[0-9]*'):
        need(time.monotonic() < DEADLINE, 'RESIDUE_DEADLINE')
        try:
            command = (proc/'cmdline').read_bytes()[:65536].split(b'\0')
            if any(matches(arg.decode(errors='replace')) for arg in command): result.append({'pid': int(proc.name), 'kind': 'process'})
            namespace = os.readlink(proc/'ns/mnt')
            if namespace not in seen:
                seen.add(namespace)
                for line in (proc/'mountinfo').read_text().splitlines():
                    fields = line.split()
                    if any(matches(field) or field in loops for field in fields):
                        result.append({'pid': int(proc.name), 'kind': 'mount', 'namespace': namespace, 'mountId': fields[0]})
            for descriptor in (proc/'fd').iterdir():
                need(time.monotonic() < DEADLINE, 'RESIDUE_DEADLINE')
                try:
                    value = os.readlink(descriptor)
                    if matches(value): result.append({'pid': int(proc.name), 'kind': 'descriptor', 'fd': descriptor.name})
                except FileNotFoundError: pass
        except (FileNotFoundError, ProcessLookupError): pass
    return result


def run_command(args, deadline):
    remaining = min(15, deadline-time.monotonic())
    need(remaining > 0, 'RESIDUE_DEADLINE')
    process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True,
                               env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C'})
    try: out, err = process.communicate(timeout=remaining)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL); process.wait(timeout=2)
        raise RuntimeError('RESIDUE_COMMAND_DEADLINE')
    need(process.returncode == 0, 'RESIDUE_COMMAND_FAILED')
    return out


def require_clean_session_absent(paths, loops):
    need(not any(path.exists() or path.is_symlink() for path in paths), 'EXPECTED_CLEAN_SESSION_RESIDUE')
    need(not any(any(str(entry.get('back-file', '')).startswith(str(path)+os.sep) for path in paths) for entry in loops), 'EXPECTED_CLEAN_SESSION_LOOP')
    need(not references(paths, []), 'EXPECTED_CLEAN_SESSION_REFERENCES')


def execute(cleanup=False):
    global DEADLINE
    need(sys.platform == 'linux' and os.geteuid() == 0 and shutil.rmtree.avoids_symlink_attacks, 'NATIVE_RESIDUE_GATE_REQUIRED')
    began = time.monotonic(); deadline = began+28
    DEADLINE = deadline
    root = Path('/var/lib/clipforge-native-'+SESSION)
    data = Path('/var/tmp/clipforge-media-isolated-'+SESSION)
    run = Path('/run/clipforge-media-isolated-'+SESSION)
    proof = validate_tree(root, data, run)
    loops = json.loads(run_command(['/usr/sbin/losetup', '--json'], deadline)).get('loopdevices', [])
    clean_paths = [Path(prefix+EXPECTED_CLEAN_SESSION) for prefix in
                   ('/var/lib/clipforge-native-', '/var/tmp/clipforge-media-isolated-', '/run/clipforge-media-isolated-')]
    require_clean_session_absent(clean_paths, loops)
    proof['expectedCleanSessionAbsent'] = EXPECTED_CLEAN_SESSION
    owned = [entry for entry in loops if entry.get('back-file') == str(root/'scratch.xfs')]
    need(not any(str(entry.get('back-file', '')).startswith(str(root)+'/') and entry not in owned for entry in loops), 'UNKNOWN_RESIDUE_LOOP')
    refs = references([root, data, run], [entry['name'] for entry in owned])
    proof.update(references=refs, loops=owned, elapsedSeconds=time.monotonic()-began)
    print(json.dumps({'kind': 'priorResidueInspection', 'data': proof}), flush=True)
    need(not refs, 'RESIDUE_LIVE_REFERENCES')
    if cleanup:
        for entry in owned:
            need(proof.get('image') is not None and entry['name'].startswith('/dev/loop') and
                 stat.S_ISBLK(os.stat(entry['name']).st_mode) and os.major(os.stat(entry['name']).st_rdev) == 7, 'RESIDUE_LOOP_IDENTITY')
            run_command(['/usr/sbin/losetup', '-d', entry['name']], deadline); proof['loopsDetached'].append(entry['name'])
        for path in (data, run, root):
            if str(path) in proof['paths']:
                need(owner(path) == proof['paths'][str(path)], 'RESIDUE_IDENTITY_CHANGED')
                run_command([sys.executable, '-B', '-c', 'import shutil,sys;shutil.rmtree(sys.argv[1])', str(path)], deadline)
        need(not any(path.exists() or path.is_symlink() for path in (root, data, run)), 'RESIDUE_REMOVAL_INCOMPLETE')
        after = json.loads(run_command(['/usr/sbin/losetup', '--json'], deadline)).get('loopdevices', [])
        need(not any(entry.get('back-file') == str(root/'scratch.xfs') for entry in after), 'RESIDUE_LOOP_REMAINS')
    print(json.dumps({'kind': 'priorResidueCleanup', 'data': {'passed': cleanup, 'session': SESSION,
                      'pathsAbsent': cleanup, 'loopsDetached': proof['loopsDetached'], 'elapsedSeconds': time.monotonic()-began}}), flush=True)


if __name__ == '__main__':
    try:
        need(len(sys.argv) == 2 and sys.argv[1] in ('inspect', 'cleanup'), 'EXPLICIT_RESIDUE_ACTION_REQUIRED')
        execute(sys.argv[1] == 'cleanup')
    except BaseException as error:
        print(json.dumps({'kind': 'priorResidueFailure', 'data': {'code': str(error) if isinstance(error, RuntimeError) else type(error).__name__,
                          'errno': getattr(error, 'errno', None)}}), flush=True)
        sys.exit(1)
