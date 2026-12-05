"""Read-only observer in a separate cgroup; never changes the executor's limits.

The diagnostic container uses the Docker Linux host cgroup namespace, no caps,
no network and readonly root. Only the exact created target ID is inspected.
"""
import json
from pathlib import Path
import re
import sys
import time

identity, case = sys.argv[1:]
assert re.fullmatch('[a-f0-9]{64}', identity) and re.fullmatch('[a-z0-9-]{1,64}', case)
out = Path('/evidence')
(out/('ready-'+case)).write_text('ready')
root, samples, errors = None, [], []
started = time.monotonic()
while time.monotonic()-started < 100:
    if (out/('stop-'+case)).exists(): break
    if root is None:
        root = next((p for p in Path('/sys/fs/cgroup').rglob('*')
                     if p.name in (identity, 'docker-'+identity+'.scope') and p.is_dir()), None)
    if root is not None:
        try:
            point = {'at': time.monotonic()-started}
            for name in ('memory.current', 'memory.peak', 'memory.max', 'pids.current', 'pids.max'):
                raw = (root/name).read_text().strip()
                point[name] = int(raw) if raw.isdigit() else raw
            for name in ('memory.events', 'pids.events'):
                words = (root/name).read_text().split()
                point[name] = {words[i]: int(words[i+1]) for i in range(0, len(words), 2)}
            samples.append(point)
        except OSError as error:
            if root.exists(): errors.append({'errno': error.errno})
            else: break
    time.sleep(.01)
proof = {'samples': samples, 'errors': errors, 'source': 'readonly-host-cgroup',
         'targetId': identity, 'cgroupPath': str(root), 'observerSeparateCgroup': True}
(out/(case+'.metrics.json')).write_text(json.dumps(proof))
