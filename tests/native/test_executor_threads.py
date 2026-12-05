"""Portable BPF behavioral checks; actual kernel/image tests are separate."""
import ast
import errno
import importlib.util
from pathlib import Path
import random
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('p3_thread_tests', ROOT/'prototypes/native-xfs/verify.py')
p3 = importlib.util.module_from_spec(spec); spec.loader.exec_module(p3)
tree = ast.parse((ROOT/'workers/media-isolation/executor.py').read_text())
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'thread_seccomp_program')
scope = {'p3': p3, 'errno': errno}
exec(compile(ast.Module(body=[function], type_ignores=[]), '<production-thread-policy>', 'exec'), scope)


def evaluate(number, flags, arch=0xc000003e, program=None):
    fields = {0: number, 4: arch, 16: flags & 0xffffffff, 20: flags >> 32}
    instructions = program or scope['thread_seccomp_program']()
    position, accumulator = 0, 0
    for _ in range(1000):
        code, yes, no, value = instructions[position]
        if code == 0x20: accumulator = fields[value]; position += 1
        elif code == 0x15: position += 1+(yes if accumulator == value else no)
        elif code == 0x06: return value
        else: raise AssertionError('UNEXPECTED_BPF_INSTRUCTION')
    raise AssertionError('BPF_DID_NOT_TERMINATE')


class ThreadPolicyTests(unittest.TestCase):
    def test_only_measured_pthread_clone_flags_are_allowed(self):
        self.assertEqual(evaluate(56, 0x7d0f00), 0x7fff0000)
        for bit in range(64):
            self.assertEqual(evaluate(56, 0x7d0f00 ^ (1 << bit)), 0x50000 | errno.EPERM, bit)
        generator = random.Random(44)
        for _ in range(500):
            self.assertEqual(evaluate(56, generator.getrandbits(64)), 0x50000 | errno.EPERM)

    def test_namespaces_process_creation_clone3_and_privileged_operations_stay_denied(self):
        for flag in (0x80, 0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000):
            self.assertEqual(evaluate(56, 0x7d0f00 | flag), 0x50000 | errno.EPERM)
        for syscall in (57, 58, 435, 101, 165, 166, 272, 308, 41, 42, 16):
            self.assertEqual(evaluate(syscall, 0), 0x50000 | errno.EPERM, syscall)

    def test_other_syscall_and_architecture_policy_is_unchanged(self):
        for syscall in range(512):
            if syscall != 56:
                self.assertEqual(evaluate(syscall, 0), evaluate(syscall, 0, program=p3.seccomp_program()), syscall)
        self.assertEqual(evaluate(56, 0x7d0f00, arch=0x40000003), 0x80000000)
        self.assertEqual(evaluate(0x40000038, 0x7d0f00), 0x50000 | errno.EPERM)
        self.assertEqual(evaluate(56, 0x7d0f00, program=p3.seccomp_program()), 0x50000 | errno.EPERM)


if __name__ == '__main__': unittest.main()
