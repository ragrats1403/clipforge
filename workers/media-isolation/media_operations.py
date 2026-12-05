"""Closed v2 media commands. No caller paths, filters, codecs or argv accepted."""
import json
import re

VERSION = 's2d-media-operations-v2'
OUTPUTS = {'audio': ('result.flac', 'audio/flac'), 'proxy': ('result.mp4', 'video/mp4'),
           'audio-window': ('result.flac', 'audio/flac'),
           'thumbnail': ('result.jpg', 'image/jpeg'), 'clip': ('result.mp4', 'video/mp4'),
           'reframe-frame': ('result.ppm', 'image/x-portable-pixmap'),
           **{name: ('result.mp4', 'video/mp4') for name in ('composition', 'enhanced-composition', 'clip-edit')}}


def need(value):
    if not value: raise RuntimeError('MEDIA_OPERATION_INVALID')


def integer(value, low, high):
    need(type(value) is int and low <= value <= high)
    return value


def validate(value, maximum=4294967296):
    need(isinstance(value, dict) and value.get('version') == VERSION and value.get('operation') in OUTPUTS)
    extra = {'audio': set(), 'audio-window': {'startMs', 'endMs'}, 'proxy': set(), 'thumbnail': {'timestampMs'},
             'clip': {'startMs', 'endMs', 'hasAudio', 'crf', 'preset', 'audioBitrate', 'audioSampleRate', 'maxDimension'},
             'reframe-frame': {'frameIndex', 'sampleIntervalMs'},
             **{name: {'startMs', 'endMs', 'hasAudio', 'crf', 'preset', 'audioBitrate', 'audioSampleRate',
                      'sourceWidth', 'sourceHeight', 'width', 'height', 'keyframes', 'captions'}
                for name in ('composition', 'enhanced-composition', 'clip-edit')}}[value['operation']]
    need(set(value) == {'version', 'operation', 'maxOutputBytes'} | extra)
    integer(value['maxOutputBytes'], 1024, min(maximum, 4294967296))
    if value['operation'] == 'thumbnail': integer(value['timestampMs'], 0, 86400000)
    if value['operation'] == 'reframe-frame':
        integer(value['frameIndex'], 0, 1999); integer(value['sampleIntervalMs'], 100, 60000)
    if value['operation'] == 'audio-window':
        integer(value['startMs'], 0, 86400000); integer(value['endMs'], value['startMs']+1, min(86400000, value['startMs']+30000))
    if value['operation'] in ('clip', 'composition', 'enhanced-composition', 'clip-edit'):
        integer(value['startMs'], 0, 86400000); integer(value['endMs'], value['startMs']+1, 86400000)
        need(type(value['hasAudio']) is bool)
        integer(value['crf'], 0, 51)
        if value['operation'] == 'clip':
            integer(value['maxDimension'], 2, 3840); need(value['maxDimension'] % 2 == 0)
        need(value['preset'] in ('ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'))
        need(value['audioBitrate'] in ('64k', '96k', '128k', '160k', '192k', '256k', '320k'))
        need(value['audioSampleRate'] in (16000, 22050, 24000, 44100, 48000))
    if value['operation'] in ('composition', 'enhanced-composition', 'clip-edit'):
        need(value['width'] == 1080 and value['height'] == 1920)
        for dim in ('sourceWidth', 'sourceHeight'): integer(value[dim], 2, 3840)
        points = value['keyframes']; need(type(points) is list and 0 < len(points) <= 2000)
        for index, point in enumerate(points):
            need(type(point) is dict and set(point) == {'timestampMs', 'cropX', 'cropY', 'cropWidth', 'cropHeight'})
            integer(point['timestampMs'], 0, value['endMs']-value['startMs'])
            for axis, size, dim in (('cropX', 'cropWidth', 'sourceWidth'), ('cropY', 'cropHeight', 'sourceHeight')):
                integer(point[size], 2, value[dim]); integer(point[axis], 0, value[dim]-point[size])
                need(point[size] == points[0][size])
            need(index == 0 or point['timestampMs'] > points[index-1]['timestampMs'])
        text = value['captions']
        need(text is None or (type(text) is str and len(text.encode('utf-8')) <= 524288 and '\0' not in text and
                             text.startswith('[Script Info]\n') and '[Events]\n' in text and
                             re.search(r'^\[(?:Fonts|Graphics)\]\s*$', text, re.M) is None))
        need(value['operation'] == 'clip-edit' or text is not None)
    return value


def crop_expression(points, field, maximum, size):
    # Serialize the host-validated piecewise interpolation, matching video-engine.
    expression = str(points[-1][field])
    for index in range(len(points)-1, 0, -1):
        left, right = points[index-1], points[index]
        linear = f"{left[field]}+({right[field]-left[field]})*(t-{left['timestampMs']/1000:.6f})/{(right['timestampMs']-left['timestampMs'])/1000:.6f}"
        expression = f"if(lt(t,{right['timestampMs']/1000:.6f}),{linear},{expression})"
    expression = f"if(lt(t,{points[0]['timestampMs']/1000:.6f}),{points[0][field]},{expression})"
    return f'max(0,min({maximum-size},2*round(({expression})/2)))'.replace(',', '\\,')


def compile_command(value):
    plan = validate(value); operation = plan['operation']
    output = '/scratch/'+OUTPUTS[operation][0]
    args = ['/usr/bin/ffmpeg', '-nostdin', '-y', '-v', 'error', '-threads', '1',
            '-filter_threads', '1', '-filter_complex_threads', '1',
            '-protocol_whitelist', 'file', '-format_whitelist', 'flac' if operation == 'audio-window' else 'mov,matroska,webm,flac']
    if operation == 'thumbnail': args += ['-ss', format(plan['timestampMs']/1000, '.3f')]
    args += ['-i', '/input/media']
    if operation in ('audio', 'audio-window'):
        if operation == 'audio-window':
            args += ['-af', f"aresample=16000,atrim=start_sample={plan['startMs']*16}:end_sample={plan['endMs']*16},asetpts=PTS-STARTPTS"]
        args += ['-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'flac', '-compression_level', '8']
    elif operation == 'reframe-frame':
        fps = format(1000/plan['sampleIntervalMs'], '.8f')
        scale = "scale=w='trunc(min(320/iw,240/ih)*iw/2)*2':h='trunc(min(320/iw,240/ih)*ih/2)*2'"
        args += ['-map', '0:v:0', '-vf', f"fps=fps={fps}:start_time=0,{scale},pad=320:240:(ow-iw)/2:(oh-ih)/2:black,select=eq(n\\,{plan['frameIndex']})",
                 '-frames:v', '1', '-c:v', 'ppm']
    elif operation in ('composition', 'enhanced-composition', 'clip-edit'):
        point = plan['keyframes'][0]
        x = crop_expression(plan['keyframes'], 'cropX', plan['sourceWidth'], point['cropWidth'])
        y = crop_expression(plan['keyframes'], 'cropY', plan['sourceHeight'], point['cropHeight'])
        start, end = format(plan['startMs']/1000, '.3f'), format(plan['endMs']/1000, '.3f')
        trim = f'trim=start={start}:end={end},' if operation == 'clip-edit' else ''
        subtitles = ",subtitles=filename='/input/captions.ass':fontsdir='/opt/executor/fonts'" if plan['captions'] is not None else ''
        graph = f"[0:v:0]{trim}setpts=PTS-STARTPTS,crop=w={point['cropWidth']}:h={point['cropHeight']}:x='{x}':y='{y}',scale=1080:1920:flags=lanczos,setsar=1{subtitles}[v]"
        if operation == 'clip-edit' and plan['hasAudio']:
            graph += f";[0:a:0]atrim=start={start}:end={end},asetpts=PTS-STARTPTS,aresample={plan['audioSampleRate']}:async=1:first_pts=0[a]"
        args += ['-filter_complex', graph, '-map', '[v]']
        if plan['hasAudio']: args += ['-map', '[a]' if operation == 'clip-edit' else '0:a:0?']
        # Bound the retained 1080x1920 frame window. Keep CRF, preset, B-frames,
        # reference frames and caption/crop semantics unchanged.
        args += ['-c:v', 'libx264', '-preset', plan['preset'], '-crf', str(plan['crf']),
                 '-rc-lookahead', '8', '-pix_fmt', 'yuv420p']
        args += ['-c:a', 'aac', '-b:a', plan['audioBitrate'], '-ar', str(plan['audioSampleRate'])] if plan['hasAudio'] else ['-an']
        args += ['-movflags', '+faststart']
    elif operation == 'thumbnail':
        args += ['-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=w=640:h=-2:force_original_aspect_ratio=decrease', '-q:v', '3']
    elif operation == 'proxy':
        args += ['-map', '0:v:0', '-map', '0:a:0?', '-vf',
                 "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                 '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
                 '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']
    else:
        start, end = format(plan['startMs']/1000, '.3f'), format(plan['endMs']/1000, '.3f')
        dimension = plan['maxDimension']
        scale = f"scale=w='min({dimension},iw)':h='min({dimension},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
        filters = f'[0:v:0]setpts=PTS-STARTPTS,trim=start={start}:end={end},setpts=PTS-STARTPTS,{scale},setsar=1[v]'
        if plan['hasAudio']:
            filters += f";[0:a:0]asetpts=PTS-STARTPTS,atrim=start={start}:end={end},asetpts=PTS-STARTPTS,aresample={plan['audioSampleRate']}:async=1:first_pts=0[a]"
        args += ['-filter_complex', filters, '-map', '[v]']
        args += ['-map', '[a]'] if plan['hasAudio'] else []
        args += ['-c:v', 'libx264', '-preset', plan['preset'], '-crf', str(plan['crf']), '-pix_fmt', 'yuv420p']
        args += ['-c:a', 'aac', '-b:a', plan['audioBitrate'], '-ar', str(plan['audioSampleRate'])] if plan['hasAudio'] else ['-an']
        args += ['-movflags', '+faststart']
    args += ['-threads', '1', '-map_metadata', '-1', '-map_chapters', '-1', '-fs', str(plan['maxOutputBytes']), output]
    return args


if __name__ == '__main__':
    import sys
    print(json.dumps(compile_command(json.load(sys.stdin))))
