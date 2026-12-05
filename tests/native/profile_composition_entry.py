"""Synthetic diagnostics only: keep the image executor's real sandbox and execve."""
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, '/opt/executor')
spec = importlib.util.spec_from_file_location('profiled_executor', '/opt/executor/executor.py')
executor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(executor)
variant = sys.argv[1]
controls = {key: int(Path('/sys/fs/cgroup/'+key).read_text()) for key in ('memory.max', 'pids.max')}
assert controls == {'memory.max': int(sys.argv[2])*1024**2, 'pids.max': 16}
print(json.dumps({'kind': 'compositionDiagnosticControls', **controls}), file=sys.stderr, flush=True)
if variant == 'candidate':
    candidate_spec = importlib.util.spec_from_file_location('candidate_operations', '/candidate/media_operations.py')
    candidate = importlib.util.module_from_spec(candidate_spec)
    candidate_spec.loader.exec_module(candidate)
    executor.media_operations = candidate
original = executor.media_operations.compile_command


def command(plan):
    args = original(plan)
    if variant.startswith('lookahead'):
        count = int(variant.removeprefix('lookahead'))
        assert count in (0, 4, 8, 12, 16)
        args[-1:-1] = ['-rc-lookahead', str(count)]
    elif variant == 'filter4':
        args[1:1] = ['-filter_buffered_frames', '4']
    else:
        assert variant in ('baseline', 'info', 'candidate')
    if variant == 'info': args[args.index('-v')+1] = 'info'
    print(json.dumps({'kind': 'compositionDiagnosticCommand', 'argv': args}), file=sys.stderr, flush=True)
    return args


executor.media_operations.compile_command = command
sys.argv = ['/opt/executor/executor.py', '--media-operation-file']
executor.main()
