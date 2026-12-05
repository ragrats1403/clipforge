"""Real FFmpeg/FFprobe in existing local Docker, with synthetic media only.

Exercises the production fixed command compiler, NOT Landlock/seccomp/XFS or the
production host broker. run_thread_compatibility separately checks the real image
entrypoint/Landlock/seccomp/cgroups with synthetic read-only fixtures, not XFS.
"""
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import tempfile
import time

REPO = Path(__file__).resolve().parents[2]


def run_thread_compatibility(receipt_path, artifact, image):
    artifact, receipt_path = Path(artifact), Path(receipt_path)
    manifest = json.loads((artifact/'manifest.json').read_text())
    record = next(row for row in manifest['images'] if row['role'] == 'executor')
    def docker(*args, timeout=30):
        return subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
    inspected = json.loads(docker('image', 'inspect', image).stdout)[0]
    if inspected['Id'] != record['sourceStoreId']: raise RuntimeError('THREAD_TEST_IMAGE_MISMATCH')
    sources = ['workers/media-isolation/executor.py', 'prototypes/native-xfs/verify.py',
               'tests/native/executor_thread_checks.py', 'tests/native/run_executor_operation.py']
    proof = {'passed': False, 'cleanupPassed': False, 'imageId': inspected['Id'], 'executorImage': record['id'],
             'imageArchiveSha256': manifest['imageArchive']['sha256'], 'cloudOperations': 0,
             'sourceFiles': {name: hashlib.sha256((REPO/name).read_bytes()).hexdigest() for name in sources},
             'scope': 'real local image/Landlock/seccomp/cgroups; native XFS/broker/watchdog not claimed', 'cases': {}}
    try:
        with tempfile.TemporaryDirectory(prefix='thread-fixture-', dir=receipt_path.parent) as temp:
            directory = Path(temp)
            with __import__('tarfile').open(artifact/'acceptance.tar.gz') as archive:
                media = archive.extractfile('media').read()
            if hashlib.sha256(media).hexdigest() != manifest['fixtureSha256']: raise RuntimeError('FIXTURE_HASH_MISMATCH')
            for case, script, arguments in [('proxy', 'run_executor_operation.py', []),
                ('kernel', 'executor_thread_checks.py', []), ('probe', 'executor_thread_checks.py', ['probe-negative']),
                ('corrupt', 'run_executor_operation.py', [])]:
                fixture = directory/case; fixture.mkdir(); (fixture/'media').write_bytes(b'not-media' if case == 'corrupt' else media)
                (fixture/'operation.json').write_text(json.dumps({'version': 's2d-media-operations-v2', 'operation': 'proxy', 'maxOutputBytes': 2097152}))
                name = 'cf-thread-check-'+secrets.token_hex(8)
                args = ['create', '--pull', 'never', '--name', name, '--label', 'clipforge.thread-compat='+receipt_path.parent.name,
                    '--user', '65534:65534', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
                    '--security-opt', 'no-new-privileges:true', '--memory', '268435456', '--memory-swap', '268435456',
                    '--pids-limit', '16', '--cpus', '1', '--ulimit', 'nofile=1024:1024', '--ulimit', 'core=0:0',
                    '--restart', 'no', '--ipc', 'none', '--log-driver', 'none',
                    '--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=33554432,mode=1777',
                    '--mount', 'type=bind,src='+str(fixture)+',dst=/input,readonly',
                    '--mount', 'type=bind,src='+str(REPO/'tests/native')+',dst=/diagnostics,readonly',
                    '--entrypoint', 'python3', inspected['Id'], '-B', '/diagnostics/'+script, *arguments]
                created = docker(*args)
                if created.returncode: raise RuntimeError('THREAD_CONTAINER_CREATE_FAILED')
                try:
                    result = docker('start', '-a', name, timeout=45)
                    state = json.loads(docker('container', 'inspect', name).stdout)[0]['State']
                    if result.returncode or state['ExitCode'] or state['OOMKilled']: raise RuntimeError('THREAD_CASE_FAILED_'+case.upper())
                    proof['cases'][case] = json.loads(result.stdout)
                finally:
                    docker('rm', '-f', name); until = time.monotonic()+8
                    while True:
                        missing = docker('container', 'inspect', name)
                        if missing.returncode and b'No such container:' in missing.stderr: break
                        if time.monotonic() >= until: raise RuntimeError('THREAD_CONTAINER_ABSENCE_UNPROVEN')
                        time.sleep(.1)
            cases = proof['cases']
            if not (cases['proxy']['executorExitCode'] == 0 and cases['proxy']['artifactBytes'] > 0 and
                    cases['kernel']['pidExhaustionVerified'] is True and cases['kernel']['finalPids'] == 1 and
                    cases['probe']['ffprobeThreadCreationDenied'] is True and
                    cases['corrupt']['executorExitCode'] != 0 and not cases['corrupt']['artifactBytes']):
                raise RuntimeError('THREAD_COMPATIBILITY_ASSERTION_FAILED')
            proof.update(passed=True, cleanupPassed=True)
    finally:
        receipt_path.write_text(json.dumps(proof, indent=2))
    return proof


def run_media_operations(receipt_path, image='clipforge-s2d-executor:sprint-20261109'):
    name = 'cf-media-commands-'+secrets.token_hex(8)
    receipt = {'passed': False, 'cleanupPassed': False, 'cloudOperations': 0,
               'executorBudget': {'memoryBytes': 268435456, 'pids': 16},
               'proofScope': 'REAL_DOCKER_MEDIA_COMMANDS_NOT_NATIVE_ISOLATION',
               'sourceFiles': {file: hashlib.sha256((REPO/file).read_bytes()).hexdigest() for file in (
                   'workers/media-isolation/media_operations.py', 'workers/media-isolation/executor.py', 'prototypes/native-xfs/verify.py', 'workers/media-isolation/fonts.conf')}}
    script = r'''
import sys,json,subprocess,pathlib,hashlib,os
sys.path.insert(0,'/opt/executor');import media_operations as ops
def run(args):
 p=subprocess.run(args,capture_output=True,timeout=40,env={**os.environ,'FONTCONFIG_FILE':'/opt/executor/fonts/fonts.conf'})
 if p.returncode:raise RuntimeError('COMMAND_FAILED:'+str(p.returncode)+':'+p.stderr.decode(errors='replace')[-1000:])
 return p.stdout
run(['/usr/bin/ffmpeg','-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=64x64:rate=25:duration=2','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2','-c:v','libx264','-threads','1','-c:a','aac','-shortest','-f','mp4','/input/media'])
original=pathlib.Path('/input/media').read_bytes();audio=None;results=[]
for operation in ('audio','audio-window','clip','proxy','thumbnail','reframe-frame','composition','enhanced-composition','clip-edit'):
 pathlib.Path('/input/media').write_bytes(audio if operation=='audio-window' else original)
 plan={'version':ops.VERSION,'operation':operation,'maxOutputBytes':1048576}
 if operation=='thumbnail':plan['timestampMs']=100
 if operation=='audio-window':plan.update(startMs=250,endMs=1250)
 if operation=='clip':plan.update(startMs=250,endMs=1250,hasAudio=True,crf=22,preset='fast',audioBitrate='160k',audioSampleRate=48000,maxDimension=1920)
 if operation=='reframe-frame':plan.update(frameIndex=1,sampleIntervalMs=500)
 if operation in ('composition','enhanced-composition','clip-edit'):
  plan.update(startMs=0,endMs=1000 if operation=='clip-edit' else 2000,hasAudio=True,crf=22,preset='fast',audioBitrate='160k',audioSampleRate=48000,
    sourceWidth=64,sourceHeight=64,width=1080,height=1920,keyframes=[dict(timestampMs=0,cropX=0,cropY=0,cropWidth=36,cropHeight=64)],
    captions='[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,DejaVu Sans,72,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,96,96,300,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Caption test\n')
  pathlib.Path('/input/captions.ass').write_text(plan['captions'])
 command=ops.compile_command(plan);run(command);path=pathlib.Path(command[-1]);pathlib.Path('/input/media').write_bytes(path.read_bytes())
 raw=run(['/usr/bin/ffprobe','-v','error','-threads','1','-protocol_whitelist','file','-format_whitelist','mov,flac,jpeg_pipe,ppm_pipe','-show_format','-show_streams','-of','json','/input/media']).decode();value=json.loads(raw)
 assert path.stat().st_size<=plan['maxOutputBytes'];assert int(value['format']['size'])==path.stat().st_size
 if operation in ('audio','audio-window'):
  assert len(value['streams'])==1 and value['streams'][0]['codec_name']=='flac' and value['streams'][0]['sample_rate']=='16000' and value['streams'][0]['channels']==1
  if operation=='audio':audio=path.read_bytes()
  else:assert abs(float(value['format']['duration'])-1)<.01
 elif operation=='thumbnail':assert value['streams'][0]['codec_name']=='mjpeg'
 elif operation=='reframe-frame':assert value['streams'][0]['codec_name']=='ppm' and value['streams'][0]['width']==320 and value['streams'][0]['height']==240
 else:
  assert value['streams'][0]['codec_name']=='h264' and value['streams'][0]['pix_fmt']=='yuv420p'
  if operation=='clip':assert abs(float(value['format']['duration'])-1)<.1
  if operation in ('composition','enhanced-composition','clip-edit'):assert value['streams'][0]['width']==1080 and value['streams'][0]['height']==1920
 if operation=='clip-edit':
  captioned=path.read_bytes()
  pixels=run(['/usr/bin/ffmpeg','-v','error','-threads','1','-i',str(path),'-frames:v','1','-f','framemd5','-'])
  plan['captions']=None;pathlib.Path('/input/media').write_bytes(original);run(ops.compile_command(plan))
  plain=run(['/usr/bin/ffmpeg','-v','error','-threads','1','-i',str(path),'-frames:v','1','-f','framemd5','-'])
  assert pixels!=plain,'CAPTIONS_NOT_VISIBLE'
  path.write_bytes(captioned)
 results.append({'operation':operation,'bytes':path.stat().st_size,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'probe':raw})
 path.unlink()
print(json.dumps({'results':results,'version':ops.VERSION,'captionPixelsDiffer':True,'imageSources':{name:hashlib.sha256(pathlib.Path('/opt/executor/'+name).read_bytes()).hexdigest() for name in ('media_operations.py','executor.py','p3.py','fonts/fonts.conf')}}))
'''
    def docker(*args, check=True, timeout=120):
        result = subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
        if check and result.returncode: raise RuntimeError('LOCAL_MEDIA_COMMAND_FAILED:'+result.stderr.decode(errors='replace')[-1800:])
        return result
    try:
        actual = json.loads(docker('image', 'inspect', image).stdout)[0]
        if actual['Os']+'/'+actual['Architecture'] != 'linux/amd64': raise RuntimeError('LOCAL_CAPABILITY_UNAVAILABLE')
        receipt['imageId'] = actual['Id']
        result = docker('run', '--pull', 'never', '--name', name, '--network', 'none', '--read-only',
            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--memory', '268435456',
            '--memory-swap', '268435456', '--pids-limit', '16', '--cpus', '1', '--restart', 'no', '--user', '0:0',
            '--tmpfs', '/input:rw,noexec,nosuid,nodev,size=8388608,mode=1777',
            '--tmpfs', '/scratch:rw,noexec,nosuid,nodev,size=8388608,mode=1777',
            '--entrypoint', '/usr/bin/python3', actual['Id'], '-B', '-c', script)
        proof = json.loads(result.stdout)
        for source, installed in (('workers/media-isolation/media_operations.py', 'media_operations.py'),
                                  ('workers/media-isolation/executor.py', 'executor.py'), ('prototypes/native-xfs/verify.py', 'p3.py'), ('workers/media-isolation/fonts.conf', 'fonts/fonts.conf')):
            if proof['imageSources'][installed] != receipt['sourceFiles'][source]:
                raise RuntimeError('IMAGE_EXECUTOR_SOURCE_MISMATCH')
        receipt.update(proof); receipt['passed'] = True
    finally:
        docker('rm', '-f', '-v', name, check=False, timeout=15)
        after = docker('container', 'inspect', name, check=False, timeout=10)
        receipt['cleanupPassed'] = after.returncode != 0 and b'No such' in after.stderr
        Path(receipt_path).write_text(json.dumps(receipt, indent=2))
        if not receipt['cleanupPassed']: raise RuntimeError('LOCAL_MEDIA_CLEANUP_FAILED')
    return receipt


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(); parser.add_argument('--receipt', required=True); parser.add_argument('--image', default='clipforge-s2d-executor:sprint-20261109')
    args = parser.parse_args(); result = run_media_operations(args.receipt, args.image)
    print(json.dumps({'passed': result['passed'], 'cleanupPassed': result['cleanupPassed'], 'operations': len(result['results'])}))
