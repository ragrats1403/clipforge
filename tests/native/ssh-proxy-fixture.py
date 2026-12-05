"""Local stream proxy behind the exact gcloud IAP argv. No cloud/API access.

The container has --network none. Only its own loopback SSH server is reachable.
One armed fault drops the real encrypted stream after additional upload bytes.
"""
import json
import os
from pathlib import Path
import select
import socket
import sys
import time

root = Path(os.environ['CF_SSH_FIXTURE_ROOT'])
expected = json.loads((root / 'proxy-argv.json').read_text())
if sys.argv[1:] != expected:
    raise SystemExit('UNEXPECTED_CLOUD_COMMAND')


def record(value):
    with (root / 'proxy-events.jsonl').open('a') as output:
        output.write(json.dumps(value) + '\n')


connection = socket.create_connection(('127.0.0.1', 2222), timeout=5)
connection.settimeout(None)
record({'kind': 'proxy-open', 'pid': os.getpid()})
uploaded = 0
threshold = None
try:
    while True:
        ready, _, _ = select.select([sys.stdin.buffer, connection], [], [], .05)
        if threshold is None and (root / 'interrupt-once').exists():
            threshold = uploaded + 65536
            (root / 'interrupt-once').unlink()
        if sys.stdin.buffer in ready:
            data = os.read(sys.stdin.fileno(), 4096)
            if not data:
                break
            connection.sendall(data)
            uploaded += len(data)
            if (root / 'throttle-upload').exists():
                time.sleep(.005)
            if threshold is not None:
                # Slow only the armed fault, so the real server can write a
                # partial file before the stream is cut. Do not guess from byte
                # counts alone: SSH framing and concurrent channels add overhead.
                time.sleep(.002)
                destination = Path((root / 'remote-destination').read_text())
                chunk_bytes = int((root / 'chunk-bytes').read_text())
                partial = [p.stat().st_size for p in destination.glob('bundle.part*')
                           if 0 < p.stat().st_size < chunk_bytes]
                if uploaded >= threshold and partial:
                    record({'kind': 'proxy-interrupted', 'uploadedBytes': uploaded, 'partialBytes': partial})
                    break
        if connection in ready:
            data = connection.recv(65536)
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
except (BrokenPipeError, ConnectionError, OSError):
    pass
finally:
    connection.close()
    record({'kind': 'proxy-closed', 'pid': os.getpid(), 'uploadedBytes': uploaded})
