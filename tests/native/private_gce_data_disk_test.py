import importlib.util
import pathlib
import tempfile
import unittest
from types import SimpleNamespace

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('data_disk', ROOT/'scripts/private-gce-data-disk.py')
disk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(disk)


def authority():
    group = 'a'*16
    name = 'clipforge-e2e-'+group
    disk_obj = {'id': '1234567890123456', 'name': name, 'deviceName': name,
        'selfLink': f'https://compute.googleapis.com/compute/v1/projects/p/zones/{disk.ZONE}/disks/{name}',
        'sizeGb': 64, 'type': 'pd-balanced', 'attachedInstanceId': disk.VM_ID, 'autoDelete': False}
    vm = f'https://compute.googleapis.com/compute/v1/projects/p/zones/{disk.ZONE}/instances/clipforge-staging'
    return {
        'authorized': True, 'formatAuthorized': True, 'deleteAuthorized': True, 'vmId': disk.VM_ID, 'zone': disk.ZONE,
        'session': 'b'*16, 'authorityGroup': group, 'sourceCandidateSha256': 'c'*64,
        'filesystem': 'ext4', 'disk': disk_obj, 'vmSelfLink': vm,
        'diskReadback': {key: disk_obj[key] for key in ('id', 'name', 'selfLink', 'sizeGb', 'type')} | {
            'zone': disk.ZONE, 'status': 'READY', 'users': [vm]},
    }


def device(value=None):
    return {'path': '/dev/disk/by-id/google-'+authority()['disk']['deviceName'],
            'resolvedPath': '/dev/sdb', 'type': 'disk', 'parent': None, 'serial': 'google-'+authority()['disk']['deviceName'],
            'bytes': disk.EXPECTED_BYTES, 'mountpoints': [], 'swap': False, 'signatures': [],
            'filesystem': None, 'uuid': None, 'label': None, **(value or {})}


class DataDiskContract(unittest.TestCase):
    def test_exact_candidate_disk_authority_and_capacity_are_required(self):
        value = authority()
        self.assertEqual(disk.validate_authority(value, 'b'*16, 'a'*16, 'c'*64, ['boot-disk-id'])['id'], value['disk']['id'])
        for change, code in [({'disk': {**value['disk'], 'id': '9876543210987654'}}, 'DATA_DISK_LIVE_READBACK_MISMATCH'),
                             ({'disk': {**value['disk'], 'sizeGb': 100}}, 'DATA_DISK_SPEC_MISMATCH'),
                             ({'diskReadback': {**value['diskReadback'], 'id': '8765432109876543'}}, 'DATA_DISK_LIVE_READBACK_MISMATCH'),
                             ({'sourceCandidateSha256': 'd'*64}, 'DATA_DISK_CANDIDATE_BINDING_MISMATCH'),
                             ({'formatAuthorized': False}, 'DATA_DISK_FORMAT_AUTHORIZATION_REQUIRED')]:
            with self.subTest(code=code), self.assertRaisesRegex(RuntimeError, code):
                disk.validate_authority({**value, **change}, 'b'*16, 'a'*16, 'c'*64, [])
        with self.assertRaisesRegex(RuntimeError, 'BOOT_DISK_FORMAT_DENIED'):
            disk.validate_authority(value, 'b'*16, 'a'*16, 'c'*64, [value['disk']['id']])

    def test_only_exact_blank_nonboot_whole_device_can_be_formatted(self):
        value = authority()['disk']
        self.assertTrue(disk.device_matches(device(), value, ['/dev/sda']))
        for altered, code in [({'serial': 'google-other'}, 'DATA_DISK_DEVICE_IDENTITY_MISMATCH'),
                              ({'bytes': disk.EXPECTED_BYTES+1}, 'DATA_DISK_CAPACITY_MISMATCH'),
                              ({'type': 'part', 'parent': '/dev/sda'}, 'DATA_DISK_WHOLE_DEVICE_REQUIRED'),
                              ({'mountpoints': ['/']}, 'DATA_DISK_NOT_BLANK'),
                              ({'signatures': ['LVM2']}, 'DATA_DISK_NOT_BLANK'),
                              ({'resolvedPath': '/dev/sda'}, 'BOOT_DISK_FORMAT_DENIED')]:
            with self.subTest(code=code), self.assertRaisesRegex(RuntimeError, code):
                disk.device_matches(device(altered), value, ['/dev/sda'])

    def test_capacity_gate_enforces_50_gib_then_12_gib_reserve(self):
        path = pathlib.Path('.')
        self.assertEqual(disk.check_capacity(path, disk.MIN_PROVISIONED_FREE,
                         lambda _: SimpleNamespace(free=50*disk.GIB)), 50*disk.GIB)
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_RESERVE_EXHAUSTED'):
            disk.check_capacity(path, disk.MIN_PROVISIONED_FREE,
                                lambda _: SimpleNamespace(free=50*disk.GIB-1))
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_RESERVE_EXHAUSTED'):
            disk.ensure_runtime_reserve(path, lambda _: SimpleNamespace(free=12*disk.GIB-1))

    def test_receipt_resume_is_bound_to_disk_uuid_session_and_candidate(self):
        value = authority(); receipt = disk.mount_receipt(value, 'uuid-1', 'c'*64)
        self.assertEqual(disk.validate_resume(receipt, value, 'uuid-1', receipt['label'], 'c'*64), receipt)
        for kwargs in [dict(uuid='uuid-2'), dict(label='foreign'), dict(candidate_sha256='d'*64)]:
            args = {'uuid': 'uuid-1', 'label': receipt['label'], 'candidate_sha256': 'c'*64}
            args.update(kwargs)
            with self.subTest(args=args), self.assertRaisesRegex(RuntimeError, 'DATA_DISK_CHECKPOINT_STALE_OR_UNOWNED'):
                disk.validate_resume(receipt, value, args['uuid'], args['label'], args['candidate_sha256'])

    def test_mount_contract_keeps_docker_roots_on_attempt_disk_and_preserves_old_roots(self):
        with tempfile.TemporaryDirectory() as temp:
            root = pathlib.Path(temp).resolve(); source = root/'application-daemon'; source.mkdir()
            target = pathlib.Path('/var/tmp/clipforge-media-isolated-'+'d'*16)
            plan = disk.bind_plan(source, target, root)
            self.assertEqual(plan, {'source': str(source), 'target': str(target), 'mustBeAbsent': True, 'bind': True})
            with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_SOURCE_ESCAPE'):
                disk.bind_plan(pathlib.Path(temp).parent, target, root)
            with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_TARGET_NOT_ATTEMPT_SCOPED'):
                disk.bind_plan(source, pathlib.Path('/var/tmp/clipforge-media-isolated-history'), root)
            mapping = disk.storage_path_map(root, '/var/tmp/clipforge-media-isolated-'+'d'*16+'/docker-data',
                '/var/tmp/clipforge-media-isolated-'+'d'*16+'/containerd-data',
                '/var/tmp/clipforge-media-isolated-'+'e'*16+'/docker-data',
                '/var/tmp/clipforge-media-isolated-'+'e'*16+'/containerd-data',root/'media-attempt')
            self.assertEqual(mapping['staging'], str(root/'staging'))
            self.assertEqual(mapping['nativeExtraction'], str(root/'native'))
            self.assertEqual(mapping['jobTemporaryFiles'], str(root/'job-tmp'))
            self.assertEqual(mapping['videoAndXfsBacking'], str(root/'media-attempt'))
            self.assertEqual(mapping['applicationDockerRoot'], '/var/tmp/clipforge-media-isolated-'+'d'*16+'/docker-data')
            self.assertEqual(mapping['applicationContainerdRoot'], '/var/tmp/clipforge-media-isolated-'+'d'*16+'/containerd-data')
            self.assertEqual(mapping['mediaDockerVfsRoot'], '/var/tmp/clipforge-media-isolated-'+'e'*16+'/docker-data')
            self.assertEqual(mapping['mediaContainerdRoot'], '/var/tmp/clipforge-media-isolated-'+'e'*16+'/containerd-data')

    def test_cleanup_fails_closed_until_every_quiescence_proof_is_present(self):
        value = authority(); receipt = disk.mount_receipt(value, 'uuid-1', 'c'*64)
        kwargs = dict(evidence_exported=True, daemons_stopped=True, containers_absent=True,
                      xfs_unmounted=True, loop_detached=True, bind_mounts_inactive=True,
                      mount_identity={'diskId': value['disk']['id'], 'uuid': 'uuid-1'})
        self.assertEqual(disk.cleanup_permit(value, receipt, **kwargs)['diskId'], value['disk']['id'])
        for missing in ['evidence_exported', 'daemons_stopped', 'containers_absent', 'xfs_unmounted', 'loop_detached', 'bind_mounts_inactive']:
            failed = {**kwargs, missing: False}
            with self.subTest(missing=missing), self.assertRaisesRegex(RuntimeError, 'DATA_DISK_CLEANUP_NOT_QUIESCENT'):
                disk.cleanup_permit(value, receipt, **failed)
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_CLEANUP_OWNERSHIP_UNPROVEN'):
            disk.cleanup_permit(value, receipt, **{**kwargs, 'mount_identity': {'diskId': 'foreign', 'uuid': 'uuid-1'}})

    def test_mount_requires_explicit_authorization_before_any_format_operation(self):
        class Ops:
            def __init__(self): self.formatted = False
            def boot_device_paths(self): return ['/dev/sda']
            def format_ext4(self, *_): self.formatted = True
        operations = Ops()
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_CLOUD_AUTHORIZATION_REQUIRED'):
            disk.provision_linux(authority(), 'b'*16, 'a'*16, 'c'*64, [], device(),
                pathlib.Path('/mnt/clipforge-e2e-'+'a'*16), operations)
        self.assertFalse(operations.formatted)

    def test_provider_cleanup_targets_only_proven_owned_disk_after_termination(self):
        value = authority(); receipt = disk.mount_receipt(value, 'uuid-1', 'c'*64)
        live_disk = {**value['disk'], 'sizeGb': '64', 'type': 'https://compute.googleapis.com/compute/v1/projects/p/zones/us-central1-a/diskTypes/pd-balanced',
                     'zone': 'https://compute.googleapis.com/compute/v1/projects/p/zones/us-central1-a',
                     'users': [value['vmSelfLink']]}
        live_vm = {'id': disk.VM_ID, 'status': 'TERMINATED', 'automaticRestart': False,
                   'selfLink': value['vmSelfLink']}
        proof = {'cleaned': True, 'dataDiskUnmounted': True, 'evidenceAcknowledged': True,
                 'diskId': receipt['diskId'], 'diskName': receipt['diskName'], 'uuid': 'uuid-1',
                 'session': receipt['session'], 'authorityGroup': receipt['authorityGroup'],
                 'sourceCandidateSha256': value['sourceCandidateSha256']}
        self.assertEqual(disk.provider_cleanup_plan(value, receipt, live_disk, live_vm, proof)['detachRequired'], True)
        for changes, code in [({'id': '9999999999999999'}, 'DATA_DISK_LIVE_READBACK_MISMATCH'),
                              ({'users': [value['vmSelfLink'], 'foreign']}, 'DATA_DISK_HAS_FOREIGN_ATTACHMENTS')]:
            with self.subTest(code=code), self.assertRaisesRegex(RuntimeError, code):
                disk.provider_cleanup_plan(value, receipt, {**live_disk, **changes}, live_vm, proof)
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_VM_NOT_TERMINATED'):
            disk.provider_cleanup_plan(value, receipt, live_disk, {**live_vm, 'status': 'RUNNING'}, proof)
        with self.assertRaisesRegex(RuntimeError, 'DATA_DISK_CLEANUP_PROOF_REQUIRED'):
            disk.provider_cleanup_plan(value, receipt, live_disk, live_vm, {**proof, 'dataDiskUnmounted': False})


if __name__ == '__main__':
    unittest.main()
