"""Trusted test supervisor for the real image entrypoint; tmpfs survives until receipt.

Only synthetic acceptance fixtures are used. The metadata checker is a test-side
parser in the outer restricted container, not a claim of native broker acceptance.
"""
import hashlib
import json
from pathlib import Path
import subprocess


def main():
    result = subprocess.run(['python3', '-B', '/opt/executor/executor.py', '--media-operation-file'],
                            capture_output=True, timeout=20)
    artifact = Path('/scratch/result.mp4')
    metadata = None
    if result.returncode == 0:
        checked = subprocess.run(['/usr/bin/ffprobe', '-v', 'error', '-show_streams', '-show_format',
                                  '-of', 'json', str(artifact)], capture_output=True, timeout=5)
        assert checked.returncode == 0
        parsed = json.loads(checked.stdout)
        video = next(x for x in parsed['streams'] if x['codec_type'] == 'video')
        metadata = {'width': video['width'], 'height': video['height'],
                    'durationSeconds': float(parsed['format']['duration'])}
        assert metadata['width'] == metadata['height'] == 64 and metadata['durationSeconds'] > 0
    stderr = result.stderr[:4096].lower()
    print(json.dumps({'executorExitCode': result.returncode, 'metadata': metadata,
        'artifactBytes': artifact.stat().st_size if artifact.exists() else None,
        'artifactSha256': hashlib.sha256(artifact.read_bytes()).hexdigest() if artifact.exists() else None,
        'stderrBytes': len(result.stderr), 'stderrSha256': hashlib.sha256(result.stderr).hexdigest(),
        'stderrCategories': [term for term in ('pthread_create', 'resource temporarily unavailable',
            'invalid data', 'permission denied', 'operation not permitted') if term.encode() in stderr],
        'nativeXfsAcceptance': False}), flush=True)


if __name__ == '__main__': main()
