"""Offline guard/parser tests, not evidence of native quota enforcement."""
import errno
import importlib.util
import io
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('native_quota', Path(__file__).with_name('verify.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class GuardTests(unittest.TestCase):

    def context(self):
        return {'uid': 65534, 'euid': 65534, 'gid': 65534, 'egid': 65534,
                'capabilities': {'effective': 0, 'permitted': 0, 'inheritable': 0},
                'seccompMode': 2, 'landlockAbi': 3, 'noNewPrivileges': 1}

    def mutation(self, number=errno.EPERM):
        return {'operation': 'FS_IOC_FSSETXATTR', 'errno': number, 'fileUid': 65534, 'context': self.context()}

    def test_unauthorized_success_never_passes(self):
        before = {'projectId': 12, 'inherit': True}
        for after in (before, {'projectId': 0, 'inherit': True}, {'projectId': 12, 'inherit': False}):
            with self.subTest(after=after), self.assertRaises(RuntimeError):
                module.validate_mutation(self.mutation(None), before, after)

    def test_correctly_rejected_owner_mutation(self):
        module.validate_mutation(self.mutation(), {'projectId': 12}, {'projectId': 12})

    def test_unexpected_command_errors_never_pass(self):
        for number in (errno.ENOENT, errno.EACCES, errno.EINVAL, errno.ENOSYS, True):
            with self.subTest(number=number), self.assertRaises(RuntimeError):
                module.validate_mutation(self.mutation(number), {}, {})

    def test_missing_or_malformed_mutation_output(self):
        for value in (None, {}, {'errno': 1}, {'errno': 1, 'operation': 'ioctl', 'context': None, 'fileUid': 65534}):
            with self.subTest(value=value), self.assertRaises(RuntimeError):
                module.validate_mutation(value, {}, {})

    def test_ownership_identity_capabilities_and_policy_must_be_verified(self):
        for key, value in [('uid', 0), ('euid', 0), ('gid', 0), ('capabilities', {'effective': 1}), ('seccompMode', 0), ('landlockAbi', 2), ('noNewPrivileges', 0)]:
            result = self.mutation(); result['context'][key] = value
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                module.validate_mutation(result, {}, {})
        result = self.mutation(); result['fileUid'] = 0
        with self.assertRaisesRegex(RuntimeError, 'FILE_OWNER'):
            module.validate_mutation(result, {}, {})
        for namespace in ('initial', 'non-initial'):
            result = self.mutation(); result['context']['userNamespace'] = namespace
            module.validate_mutation(result, {}, {})  # Actual policy, not namespace label, supplies this boundary.

    def bpf(self, number, arch=0xc000003e):
        program = module.seccomp_program(); pc = 0; value = 0
        while pc < len(program):
            code, yes, no, argument = program[pc]
            if code == 0x20:
                value = arch if argument == 4 else number
            elif code == 0x15:
                pc += yes if value == argument else no
            elif code == 0x06:
                return argument
            else:
                self.fail('Unknown BPF instruction')
            pc += 1
        self.fail('Missing terminal action')

    def test_filter_allows_filesystem_work_but_denies_control_surfaces(self):
        for number in (0, 1, 3, 9, 74, 257, 262):
            self.assertEqual(self.bpf(number), 0x7fff0000)
        for number in (16, 41, 56, 57, 58, 59, 89, 90, 91, 101, 267, 268, 425, 426, 427, 133, 155, 161, 165, 166, 179, 246, 272, 298, 304, 308, 321, 435, 444, 445, 446, 0x40000001, 9999):
            with self.subTest(syscall=number):
                self.assertEqual(self.bpf(number), 0x50000 | errno.EPERM)
        self.assertEqual(self.bpf(1, arch=0x40000003), 0x80000000)

    def test_unsupported_namespace_or_landlock_abi_cannot_fall_back(self):
        for abi in (-1, 0, 1, 2, None, True):
            with self.subTest(abi=abi), self.assertRaisesRegex(RuntimeError, 'LANDLOCK_UNSUPPORTED'):
                module.landlock_rights(abi)
        handled, allowed = module.landlock_rights(3)
        self.assertTrue(handled & (1 << 14))
        self.assertTrue(allowed & (1 << 13))
        self.assertFalse(allowed & (1 << 0))  # No execution.
        self.assertFalse(allowed & (1 << 10))  # No block-device creation.

    def test_unsupported_architecture_is_fail_closed(self):
        with patch.object(module.platform, 'machine', return_value='aarch64'):
            with self.assertRaisesRegex(RuntimeError, 'UNSUPPORTED_SANDBOX_ARCH'):
                module.install_boundary(Path('/not-used'))

    def test_project_change_failure_preserves_evidence_before_rejection(self):
        test = module.QuotaTest(); test.mount = Path('/synthetic-mount')
        test.accounting = Mock(return_value={})
        test.identity = Mock(side_effect=[{'projectId': test.project}, {'projectId': test.project}, {'projectId': test.project}, {'projectId': 0}])
        write = {'acceptedBytes': 6 * module.MIB, 'errno': None, 'fsyncErrno': None}
        attempt = self.mutation(None)
        with patch.object(module, 'write_bytes', return_value=write), patch.object(module, 'mutation_attempt', return_value=attempt), patch.object(module, 'emit') as emit:
            with self.assertRaisesRegex(RuntimeError, 'PROJECT_ID_OR_INHERITANCE_CHANGED'):
                test.tests()
            emit.assert_any_call('unprivilegedProjectChange', {'attempt': attempt, 'before': {'projectId': test.project}, 'after': {'projectId': 0}})

    def test_raw_write_evidence_is_emitted_even_for_unexpected_errno(self):
        result = {'errno': errno.EIO, 'acceptedBytes': 0}
        with patch.object(module, 'dropped', return_value=result), patch.object(module, 'emit') as emit:
            self.assertEqual(module.write_bytes(Path('/synthetic/file'), 64), result)
            emit.assert_called_once_with('boundedWrite', {'name': 'file', 'append': False, 'write': result})

    def test_main_always_cleans_after_test_failure(self):
        fake = Mock(); fake.tests.side_effect = RuntimeError('synthetic'); fake.cleanup.return_value = True
        with patch.object(module, 'QuotaTest', return_value=fake), patch.object(module.signal, 'signal'), patch.object(module.signal, 'alarm', create=True), patch.object(module.signal, 'SIGALRM', 14, create=True), patch.object(module, 'emit') as emit:
            with self.assertRaises(SystemExit):
                module.main()
            fake.cleanup.assert_called_once()
            emit.assert_any_call('quotaChecksPassed', False)

    def test_cleanup_failure_never_produces_pass(self):
        fake = Mock(); fake.cleanup.return_value = False
        with patch.object(module, 'QuotaTest', return_value=fake), patch.object(module.signal, 'signal'), patch.object(module.signal, 'alarm', create=True), patch.object(module.signal, 'SIGALRM', 14, create=True), patch.object(module, 'emit') as emit:
            with self.assertRaises(SystemExit):
                module.main()
            emit.assert_any_call('quotaChecksPassed', False)

    def test_interruption_still_cleans(self):
        fake = Mock(); fake.tests.side_effect = KeyboardInterrupt()
        with patch.object(module, 'QuotaTest', return_value=fake), patch.object(module.signal, 'signal'), patch.object(module.signal, 'alarm', create=True), patch.object(module.signal, 'SIGALRM', 14, create=True), patch.object(module, 'emit'):
            with self.assertRaises(KeyboardInterrupt):
                module.main()
            fake.cleanup.assert_called_once()

    def test_evidence_checkpoint_requires_matching_ack(self):
        token = 'a' * 32
        for text in ('', 'ACK:wrong\n'):
            with patch.object(module.sys, 'stdin', io.StringIO(text)), patch.object(module, 'emit'), self.assertRaises(RuntimeError):
                module.evidence_checkpoint(token)
        with patch.object(module.sys, 'stdin', io.StringIO('ACK:' + token + '\n')), patch.object(module, 'emit') as emit:
            module.evidence_checkpoint(token)
            emit.assert_any_call('evidenceAcknowledged', True)

    def test_residue_inventory_does_not_delete_unknown_paths(self):
        unknown = Mock()
        unknown.name = 'clipforge-p3-unknown'
        unknown.lstat.return_value.st_uid = 0
        unknown.is_symlink.return_value = False
        with patch.object(module.platform, 'system', return_value='Linux'), patch.object(module.os, 'geteuid', return_value=0, create=True), patch.object(module.Path, 'glob', return_value=[unknown]), patch.object(module.Path, 'read_text', return_value=''), patch.object(module, 'command', return_value='{"loopdevices": []}'), patch.object(module, 'emit'), patch.object(module, 'mapping_hashes', return_value={}):
            with self.assertRaisesRegex(RuntimeError, 'UNKNOWN_PREVIOUS_RESIDUE_STOP'):
                module.inspect_residue()
        unknown.unlink.assert_not_called()

    def test_empty_residue_is_positive_read_only_evidence(self):
        with patch.object(module.platform, 'system', return_value='Linux'), patch.object(module.os, 'geteuid', return_value=0, create=True), patch.object(module.Path, 'glob', return_value=[]), patch.object(module.Path, 'read_text', return_value=''), patch.object(module, 'command', return_value='{"loopdevices": []}'), patch.object(module, 'emit') as emit, patch.object(module, 'mapping_hashes', return_value={}):
            module.inspect_residue()
            emit.assert_any_call('residueSafe', True)

    def test_numeric_quota_report(self):
        value = module.parse_report('#12 8192 0 8192 00 [------]\n#13 10 0 20', 12)
        self.assertEqual(value, {'used': 8192, 'soft': 0, 'hard': 8192})

    def test_report_rejects_missing_duplicate_nonnumeric(self):
        for text in ('', '#13 0 0 8', '#12 1 0 8\n#12 1 0 8', '#12 8M 0 8M'):
            with self.subTest(text=text), self.assertRaises(RuntimeError):
                module.parse_report(text, 12)

    def test_stat_requires_independent_id_and_inherit(self):
        self.assertEqual(module.project_stat('fsxattr.projid = 12\nfsxattr.xflags = 0x80000200'), {'projectId': 12, 'inherit': True})
        self.assertFalse(module.project_stat('fsxattr.projid = 12\nfsxattr.xflags = 0x80000000')['inherit'])
        with self.assertRaises(RuntimeError):
            module.project_stat('projid=12')

    def test_disk_full_is_not_quota_proof(self):
        for number in (None, errno.ENOSPC, errno.EACCES, errno.EINVAL):
            with self.subTest(errno=number), self.assertRaises(RuntimeError):
                module.validate_exhaustion({'errno': number}, {'used': 8192, 'hard': 8192}, 256 * module.MIB)

    def test_xfs_project_enospc_needs_independent_capacity_and_accounting(self):
        result = {'errno': errno.ENOSPC, 'allocatedBytes': 8 * module.MIB, 'acceptedBytes': 0, 'attemptedBytes': module.MIB}
        module.validate_exhaustion(result, {'used': 8192, 'hard': 8192}, 256 * module.MIB, True)
        for counter, free, control in [({'used': 8192, 'hard': 8192}, 0, True), ({'used': 8192, 'hard': 8192}, 256 * module.MIB, False), ({'used': 0, 'hard': 8192}, 256 * module.MIB, True), ({'used': 9000, 'hard': 8192}, 256 * module.MIB, True)]:
            with self.subTest(counter=counter, free=free, control=control), self.assertRaises(RuntimeError):
                module.validate_exhaustion(result, counter, free, control)
        result['allocatedBytes'] = 9 * module.MIB
        with self.assertRaises(RuntimeError):
            module.validate_exhaustion(result, {'used': 8192, 'hard': 8192}, 256 * module.MIB, True)

    def test_allocated_over_limit_never_passes(self):
        with self.assertRaises(RuntimeError):
            module.validate_exhaustion({'errno': errno.EDQUOT}, {'used': 12288, 'hard': 8192}, 256 * module.MIB)

    def test_fsync_error_is_positive_proof_only_with_accounting_and_free_space(self):
        module.validate_exhaustion({'fsyncErrno': errno.EDQUOT, 'allocatedBytes': 8 * module.MIB, 'acceptedBytes': 12 * module.MIB, 'attemptedBytes': 12 * module.MIB}, {'used': 8192, 'hard': 8192}, 256 * module.MIB)
        with self.assertRaises(RuntimeError):
            module.validate_exhaustion({'errno': errno.EDQUOT}, {'used': 8192, 'hard': 8192}, 1)

    def image(self, size=module.IMAGE_BYTES, mode=0o100600):
        root = Mock()
        root.is_absolute.return_value = True
        root.parent = Path('/var/tmp')
        root.name = 'clipforge-p3-unit'
        root.resolve.return_value = root
        root.is_symlink.return_value = False
        image = Mock()
        root.__truediv__ = Mock(return_value=image)
        image.is_symlink.return_value = False
        image.stat.return_value = SimpleNamespace(st_mode=mode, st_nlink=1, st_uid=0, st_size=size)
        return root, image

    def test_only_safe_regular_new_image_can_be_formatted(self):
        root, image = self.image()
        module.image_guard(image, root)
        image.stat.return_value.st_mode = 0o060600
        with self.assertRaises(RuntimeError):
            module.image_guard(image, root)

    def test_image_rejects_symlink_wrong_size_or_parent(self):
        root, image = self.image(size=1)
        with self.assertRaises(RuntimeError):
            module.image_guard(image, root)
        module.image_guard(image, root, allow_partial=True)
        image.is_symlink.return_value = True
        with self.assertRaises(RuntimeError):
            module.image_guard(image, root, allow_partial=True)
        root.parent = Path('/')
        with self.assertRaises(RuntimeError):
            module.image_guard(image, root)

    def test_no_filesystem_operations_at_import(self):
        with patch.object(module, 'command') as command:
            self.assertEqual(module.IMAGE_BYTES, 512 * module.MIB)
            command.assert_not_called()


if __name__ == '__main__':
    unittest.main()

