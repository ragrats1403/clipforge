"""Fail-closed contract for one attempt-scoped GCE data disk.

This module has no import-time effects.  The guest execution path calls it only
inside its private mount namespace; tests use injected command runners.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

GIB = 1024 ** 3
EXPECTED_BYTES = 64 * GIB
MIN_PROVISIONED_FREE = 50 * GIB
MIN_RUNTIME_FREE = 12 * GIB
ZONE = 'us-central1-a'
VM_ID = '1495688738560510510'
FORMAT = 'ext4'


def need(value, code):
    if not value:
        raise RuntimeError(code)


def validate_authority(value, session, authority_group, candidate_sha256, boot_disk_ids):
    need(isinstance(value, dict) and value.get('authorized') is True, 'DATA_DISK_AUTHORIZATION_REQUIRED')
    need(value.get('vmId') == VM_ID and value.get('zone') == ZONE, 'DATA_DISK_TARGET_MISMATCH')
    need(value.get('session') == session and value.get('authorityGroup') == authority_group,
         'DATA_DISK_SESSION_MISMATCH')
    disk = value.get('disk') or {}
    need(isinstance(disk.get('id'), str) and re.fullmatch(r'[0-9]{8,24}', disk['id']), 'DATA_DISK_ID_INVALID')
    need(disk.get('name') == 'clipforge-e2e-' + authority_group and
         disk.get('deviceName') == disk.get('name'), 'DATA_DISK_NAME_MISMATCH')
    need(disk.get('selfLink', '').endswith('/zones/' + ZONE + '/disks/' + disk.get('name', '')),
         'DATA_DISK_SELF_LINK_MISMATCH')
    need(disk.get('sizeGb') == 64 and disk.get('type') == 'pd-balanced', 'DATA_DISK_SPEC_MISMATCH')
    need(disk.get('attachedInstanceId') == VM_ID and disk.get('autoDelete') is False,
         'DATA_DISK_ATTACHMENT_MISMATCH')
    need(disk['id'] not in set(boot_disk_ids), 'BOOT_DISK_FORMAT_DENIED')
    live = value.get('diskReadback') or {}
    expected = {key: disk.get(key) for key in ('id', 'name', 'selfLink', 'sizeGb', 'type')}
    expected.update({'zone': ZONE, 'status': 'READY'})
    need({key: live.get(key) for key in expected} == expected, 'DATA_DISK_LIVE_READBACK_MISMATCH')
    need(isinstance(value.get('vmSelfLink'), str) and
         value['vmSelfLink'].endswith('/instances/clipforge-staging') and
         live.get('users') == [value.get('vmSelfLink')], 'DATA_DISK_ATTACHMENT_MISMATCH')
    need(value.get('sourceCandidateSha256') == candidate_sha256 and
         re.fullmatch(r'[a-f0-9]{64}', candidate_sha256 or '') is not None,
         'DATA_DISK_CANDIDATE_BINDING_MISMATCH')
    need(value.get('formatAuthorized') is True, 'DATA_DISK_FORMAT_AUTHORIZATION_REQUIRED')
    need(value.get('deleteAuthorized') is True, 'DATA_DISK_DELETE_AUTHORIZATION_REQUIRED')
    need(value.get('filesystem', FORMAT) == FORMAT, 'DATA_DISK_FILESYSTEM_DENIED')
    return disk


def device_matches(device, disk, boot_devices=()):
    need(isinstance(device, dict), 'DATA_DISK_DEVICE_UNAVAILABLE')
    need(device.get('type') == 'disk' and not device.get('parent'), 'DATA_DISK_WHOLE_DEVICE_REQUIRED')
    need(device.get('serial') == 'google-' + disk['deviceName'], 'DATA_DISK_DEVICE_IDENTITY_MISMATCH')
    need(device.get('bytes') == EXPECTED_BYTES, 'DATA_DISK_CAPACITY_MISMATCH')
    need(device.get('path') == '/dev/disk/by-id/google-' + disk['deviceName'], 'DATA_DISK_DEVICE_PATH_MISMATCH')
    need(device.get('resolvedPath', '').startswith('/dev/'), 'DATA_DISK_DEVICE_PATH_MISMATCH')
    need(device.get('resolvedPath') not in set(boot_devices), 'BOOT_DISK_FORMAT_DENIED')
    need(not device.get('mountpoints') and not device.get('swap') and not device.get('signatures'),
         'DATA_DISK_NOT_BLANK')
    need(not device.get('filesystem') and not device.get('uuid') and not device.get('label'),
         'DATA_DISK_NOT_BLANK')
    return True


def disk_label(authority_group):
    need(re.fullmatch(r'[a-f0-9]{16}', authority_group or '') is not None, 'DATA_DISK_SESSION_MISMATCH')
    return 'CF-E2E-' + authority_group[:8]


def mount_receipt(authority, uuid, candidate_sha256):
    return {
        'schema': 1, 'diskId': authority['disk']['id'], 'diskName': authority['disk']['name'],
        'deviceName': authority['disk']['deviceName'], 'uuid': uuid, 'filesystem': FORMAT,
        'label': disk_label(authority['authorityGroup']), 'session': authority['session'],
        'authorityGroup': authority['authorityGroup'], 'candidateSha256': candidate_sha256,
        'authoritySha256': hashlib.sha256(json.dumps(authority, sort_keys=True,
            separators=(',', ':')).encode()).hexdigest(),
    }


def validate_resume(receipt, authority, uuid, label, candidate_sha256):
    expected = mount_receipt(authority, uuid, candidate_sha256)
    need(receipt == expected and label == expected['label'], 'DATA_DISK_CHECKPOINT_STALE_OR_UNOWNED')
    return expected


def check_capacity(path, minimum, disk_usage=shutil.disk_usage):
    need(type(minimum) is int and minimum >= MIN_RUNTIME_FREE, 'DATA_DISK_CAPACITY_POLICY_INVALID')
    free = disk_usage(path).free
    need(free >= minimum, 'DATA_DISK_RESERVE_EXHAUSTED')
    return free


def bind_plan(source, target, data_root):
    source, target, data_root = Path(source), Path(target), Path(data_root)
    need(source.resolve() == source and data_root.resolve() == data_root and
         (source == data_root or data_root in source.parents), 'DATA_DISK_SOURCE_ESCAPE')
    need(target.parent == Path('/var/tmp') and target.name.startswith('clipforge-media-isolated-') and
         re.fullmatch(r'clipforge-media-isolated-[a-f0-9]{16}', target.name) is not None,
         'DATA_DISK_TARGET_NOT_ATTEMPT_SCOPED')
    return {'source': str(source), 'target': str(target), 'mustBeAbsent': True, 'bind': True}


def storage_path_map(data_root, app_docker, app_containerd, media_docker, media_containerd, media_work):
    root = Path(data_root)
    return {
        'staging': str(root/'staging'), 'nativeExtraction': str(root/'native'),
        'applicationDockerRoot': str(app_docker), 'applicationContainerdRoot': str(app_containerd),
        'mediaDockerVfsRoot': str(media_docker), 'mediaContainerdRoot': str(media_containerd),
        'modelVolumes': str(Path(app_docker)/'volumes'),
        'jobTemporaryFiles': str(root/'job-tmp'), 'videoAndXfsBacking': str(media_work),
    }


def ensure_runtime_reserve(path, disk_usage=shutil.disk_usage):
    return check_capacity(path, MIN_RUNTIME_FREE, disk_usage)


def verify_staged_cache(data_root, public):
    staging = Path(data_root)/'staging'
    allowed = {'assets', 'application-images.tar', 'native.tar.gz'}
    need({item.name for item in staging.iterdir()} <= allowed, 'DATA_DISK_STAGING_INVENTORY_UNKNOWN')
    for item in staging.iterdir():
        info = item.lstat()
        need(item.resolve() == item and info.st_uid == 0 and info.st_mode & 0o077 == 0,
             'DATA_DISK_STAGING_OWNERSHIP')
        if item.name != 'assets':
            need(item.is_file(), 'DATA_DISK_STAGING_INVENTORY_UNKNOWN')
    assets = staging/'assets'
    if not assets.exists():
        assets.mkdir(mode=0o700)
    info = assets.lstat()
    need(assets.resolve() == assets and info.st_uid == 0 and info.st_mode & 0o170000 == 0o040000 and
         info.st_mode & 0o077 == 0, 'DATA_DISK_STAGING_OWNERSHIP')
    expected = {item['sha256']: int(item['bytes']) for item in public.values()}
    need({item.name for item in assets.iterdir()} <= set(expected), 'DATA_DISK_STAGING_INVENTORY_UNKNOWN')
    for item in assets.iterdir():
        info = item.lstat()
        need(item.is_file() and not item.is_symlink() and item.resolve() == item and info.st_uid == 0 and
             info.st_mode & 0o077 == 0 and info.st_size == expected[item.name], 'DATA_DISK_STAGING_ARTIFACT_INVALID')
    return {'files': len(list(assets.iterdir())), 'bytes': sum(item.stat().st_size for item in assets.iterdir())}


def run_checked(args, runner=subprocess.run):
    result = runner(args, check=False, capture_output=True, timeout=30)
    need(result.returncode == 0, 'DATA_DISK_NATIVE_OPERATION_FAILED')
    return result.stdout


def provision_linux(authority, session, authority_group, candidate_sha256, boot_disk_ids,
                    device, mountpoint, operations, approved=False, resume=None):
    """Format only a cloud-authorized blank non-boot device; resume needs a receipt."""
    need(approved is True, 'DATA_DISK_CLOUD_AUTHORIZATION_REQUIRED')
    disk = validate_authority(authority, session, authority_group, candidate_sha256, boot_disk_ids)
    boot_devices = operations.boot_device_paths()
    if resume is None:
        need(not device.get('filesystem') and not device.get('uuid') and not device.get('label'),
             'DATA_DISK_NOT_BLANK')
        device_matches(device, disk, boot_devices)
    else:
        need(device.get('type') == 'disk' and not device.get('parent') and
             device.get('serial') == 'google-' + disk['deviceName'] and
             device.get('bytes') == EXPECTED_BYTES and
             device.get('resolvedPath') not in set(boot_devices) and
             device.get('filesystem') == FORMAT and device.get('uuid') == resume.get('uuid') and
             device.get('label') == disk_label(authority_group) and not device.get('mountpoints') and
             not device.get('swap'), 'DATA_DISK_DEVICE_IDENTITY_MISMATCH')
    mountpoint = Path(mountpoint)
    need(mountpoint == Path('/mnt/clipforge-e2e-' + authority_group) and
         mountpoint.parent == Path('/mnt') and mountpoint.parent.resolve() == mountpoint.parent and
         not mountpoint.is_symlink(), 'DATA_DISK_MOUNTPOINT_INVALID')
    if resume is None:
        need(not mountpoint.exists(), 'DATA_DISK_MOUNTPOINT_NOT_EMPTY')
        mountpoint.mkdir(mode=0o700, parents=False)
        operations.format_ext4(device['resolvedPath'], disk_label(authority_group))
        operations.mount_ext4(device['resolvedPath'], mountpoint, ('nodev', 'nosuid'))
        operations.secure_root(mountpoint, uid=0, mode=0o700)
        uuid, label = operations.filesystem_identity(mountpoint)
        receipt = mount_receipt(authority, uuid, candidate_sha256)
        need(label == receipt['label'], 'DATA_DISK_FORMAT_VERIFICATION_FAILED')
        operations.write_receipt(mountpoint / '.clipforge-data-disk.json', receipt)
    else:
        need(not mountpoint.exists(), 'DATA_DISK_MOUNTPOINT_NOT_EMPTY')
        mountpoint.mkdir(mode=0o700, parents=False)
        operations.mount_ext4(device['resolvedPath'], mountpoint, ('nodev', 'nosuid'))
        uuid, label = operations.filesystem_identity(mountpoint)
        receipt = validate_resume(resume, authority, uuid, label, candidate_sha256)
        operations.verify_mounted_source(mountpoint, device['resolvedPath'], uuid, FORMAT, ('nodev', 'nosuid'))
    operations.verify_root(mountpoint, uid=0, mode=0o700)
    check_capacity(mountpoint, MIN_PROVISIONED_FREE, operations.disk_usage)
    for name in ('staging', 'native', 'application-daemon', 'media-daemon', 'job-tmp'):
        allowed = {'assets', 'application-images.tar', 'native.tar.gz'} if name == 'staging' else set()
        operations.claim_directory(mountpoint / name, uid=0, mode=0o700, allowed_children=allowed)
    ensure_runtime_reserve(mountpoint, operations.disk_usage)
    return receipt


class LinuxDiskOperations:
    """Small Linux-only adapter; destructive calls are exact-device bound."""
    def __init__(self, run=run_checked):
        self.run = run

    def _text(self, args):
        return self.run(args).decode().strip()

    def boot_device_paths(self):
        source = self._text(['findmnt', '-n', '-o', 'SOURCE', '--target', '/'])
        resolved = os.path.realpath(source)
        parent = self._text(['lsblk', '-ndo', 'PKNAME', resolved])
        return [resolved] + ([os.path.realpath('/dev/'+parent)] if parent else [])

    def inspect_device(self, device_name):
        path = '/dev/disk/by-id/google-' + device_name
        need(os.path.islink(path), 'DATA_DISK_DEVICE_UNAVAILABLE')
        resolved = os.path.realpath(path)
        raw = json.loads(self._text(['lsblk', '--json', '-b', '-o',
            'PATH,TYPE,SIZE,SERIAL,FSTYPE,UUID,LABEL,PKNAME,MOUNTPOINTS', resolved]))
        rows = raw.get('blockdevices', [])
        need(len(rows) == 1, 'DATA_DISK_DEVICE_UNAVAILABLE')
        row = rows[0]
        result = subprocess.run(['wipefs', '--no-act', '--noheadings', '--output', 'TYPE', resolved],
                                capture_output=True, timeout=10)
        need(result.returncode in (0, 1), 'DATA_DISK_SIGNATURE_INSPECTION_FAILED')
        signatures = result.stdout.decode().splitlines()
        swap = any(os.path.realpath(line.split()[0]) == resolved for line in
                   Path('/proc/swaps').read_text().splitlines()[1:] if line.split())
        return {'path': path, 'resolvedPath': resolved, 'type': row.get('type'),
            'parent': row.get('pkname'), 'serial': row.get('serial'), 'bytes': int(row.get('size') or 0),
            'mountpoints': row.get('mountpoints') or [], 'swap': swap, 'signatures': signatures,
            'filesystem': row.get('fstype'), 'uuid': row.get('uuid'), 'label': row.get('label')}

    def format_ext4(self, device, label):
        # No -F/wipefs: mkfs must independently refuse any unexpected signature.
        self.run(['mkfs.ext4', '-m', '0', '-L', label, device])

    def mount_ext4(self, device, target, options):
        self.run(['mount', '-t', FORMAT, '-o', ','.join(options), '--', device, str(target)])
        self.verify_mounted_source(target, device, None, FORMAT, options)

    def filesystem_identity(self, target):
        raw = self._text(['findmnt', '-n', '-o', 'FSTYPE,UUID,LABEL', '--target', str(target)]).split()
        need(len(raw) == 3 and raw[0] == FORMAT, 'DATA_DISK_FILESYSTEM_INVALID')
        return raw[1], raw[2]

    def verify_mounted_source(self, target, device, uuid, filesystem, options):
        raw = self._text(['findmnt', '-n', '-o', 'SOURCE,FSTYPE,UUID,OPTIONS', '--target', str(target)]).split()
        need(len(raw) == 4 and os.path.realpath(raw[0]) == os.path.realpath(device) and
             raw[1] == filesystem and (uuid is None or raw[2] == uuid) and
             all(option in raw[3].split(',') for option in options), 'DATA_DISK_MOUNT_IDENTITY_MISMATCH')

    def write_receipt(self, path, value):
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
        fd = os.open(path, flags, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream, sort_keys=True)
            stream.flush()
            os.fsync(stream.fileno())
        dirfd = os.open(path.parent, os.O_RDONLY)
        try: os.fsync(dirfd)
        finally: os.close(dirfd)

    def verify_root(self, path, uid, mode):
        path = Path(path); info = path.lstat()
        need(path.resolve() == path and info.st_uid == uid and
             info.st_mode & 0o170000 == 0o040000 and info.st_mode & 0o777 == mode,
             'DATA_DISK_ROOT_OWNERSHIP_UNPROVEN')

    def secure_root(self, path, uid, mode):
        os.chown(path, uid, uid)
        os.chmod(path, mode)
        self.verify_root(path, uid, mode)

    def claim_directory(self, path, uid, mode, allowed_children=()):
        path = Path(path)
        try:
            path.mkdir(mode=mode)
        except FileExistsError:
            info = path.lstat()
            need(path.resolve() == path and info.st_uid == uid and
                 info.st_mode & 0o170000 == 0o040000 and info.st_mode & 0o777 == mode and
                 {item.name for item in path.iterdir()} <= set(allowed_children), 'DATA_DISK_INTERRUPTED_DIRECTORY_UNSAFE')
        self.verify_root(path, uid, mode)

    def disk_usage(self, path): return shutil.disk_usage(path)

    def unmount(self, path): self.run(['umount', '--', str(path)])

    def is_mounted(self, path):
        result = subprocess.run(['findmnt', '-n', '--mountpoint', str(path)],
                                capture_output=True, timeout=10)
        return result.returncode == 0


def cleanup_permit(authority, receipt, evidence_exported, daemons_stopped, containers_absent,
                   xfs_unmounted, loop_detached, bind_mounts_inactive, mount_identity):
    need(all([evidence_exported, daemons_stopped, containers_absent, xfs_unmounted,
              loop_detached, bind_mounts_inactive]), 'DATA_DISK_CLEANUP_NOT_QUIESCENT')
    need(receipt.get('diskId') == authority.get('disk', {}).get('id') and
         receipt.get('authorityGroup') == authority.get('authorityGroup') and
         mount_identity.get('diskId') == receipt.get('diskId') and
         mount_identity.get('uuid') == receipt.get('uuid'), 'DATA_DISK_CLEANUP_OWNERSHIP_UNPROVEN')
    return {'diskId': receipt['diskId'], 'diskName': receipt['diskName'],
            'deviceName': receipt['deviceName'], 'uuid': receipt['uuid'],
            'requireVmTerminatedBeforeDetach': True,
            'requireRecheckIdentityBeforeDetachAndDelete': True}


def provider_cleanup_plan(authority, receipt, live_disk, live_vm, proof):
    """Return exact detach/delete targets only after guest and VM cleanup proofs."""
    need(live_vm.get('id') == VM_ID and live_vm.get('status') == 'TERMINATED' and
         live_vm.get('automaticRestart') is False, 'DATA_DISK_VM_NOT_TERMINATED')
    need(proof.get('dataDiskUnmounted') is True and proof.get('cleaned') is True and
         proof.get('evidenceAcknowledged') is True and proof.get('diskId') == receipt.get('diskId') and
         proof.get('session') == receipt.get('session') and proof.get('authorityGroup') == receipt.get('authorityGroup') and
         proof.get('sourceCandidateSha256') == authority.get('sourceCandidateSha256'),
         'DATA_DISK_CLEANUP_PROOF_REQUIRED')
    expected = authority.get('disk', {})
    need(receipt.get('diskId') == expected.get('id') and receipt.get('diskName') == expected.get('name') and
         receipt.get('uuid') == proof.get('uuid') and proof.get('diskName') == expected.get('name'),
         'DATA_DISK_CLEANUP_OWNERSHIP_UNPROVEN')
    need(str(live_disk.get('id')) == expected.get('id') and live_disk.get('name') == expected.get('name') and
         live_disk.get('sizeGb') in (64, '64') and live_disk.get('type', '').endswith('/pd-balanced') and
         live_disk.get('zone', '').endswith('/zones/'+ZONE) and not any(live_disk.get(key) for key in
         ('sourceImage', 'sourceSnapshot', 'sourceDisk')), 'DATA_DISK_LIVE_READBACK_MISMATCH')
    users = live_disk.get('users', [])
    vm_link = live_vm.get('selfLink')
    need(users in ([], [vm_link]), 'DATA_DISK_HAS_FOREIGN_ATTACHMENTS')
    return {'diskId': expected['id'], 'diskName': expected['name'],
            'deviceName': expected['deviceName'], 'detachRequired': users == [vm_link],
            'deleteAfterDetachReadback': True, 'requireTerminated': True}


def unmount_owned(mountpoint, receipt, live_identity, operations):
    need(receipt.get('diskId') == live_identity.get('diskId') and
         receipt.get('uuid') == live_identity.get('uuid') and
         live_identity.get('mountpoint') == str(mountpoint), 'DATA_DISK_UNMOUNT_OWNERSHIP_UNPROVEN')
    operations.unmount(mountpoint)
    need(not operations.is_mounted(mountpoint), 'DATA_DISK_UNMOUNT_UNPROVEN')
    Path(mountpoint).rmdir()
    return True

