"""Portable allowlist/compiler tests, not native confinement evidence."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('media_ops', Path(__file__).resolve().parents[2]/'workers/media-isolation/media_operations.py')
ops = importlib.util.module_from_spec(spec); spec.loader.exec_module(ops)


class MediaOperationTests(unittest.TestCase):
    def plan(self, operation='audio'):
        value = {'version': ops.VERSION, 'operation': operation, 'maxOutputBytes': 1048576}
        if operation == 'thumbnail': value['timestampMs'] = 100
        if operation == 'audio-window': value.update(startMs=0, endMs=1000)
        if operation == 'clip': value.update(startMs=0, endMs=1000, hasAudio=True, crf=22, preset='fast',
            audioBitrate='160k', audioSampleRate=48000, maxDimension=1920)
        if operation == 'reframe-frame': value.update(frameIndex=0, sampleIntervalMs=500)
        if operation in ('composition', 'enhanced-composition', 'clip-edit'):
            value.update(startMs=0, endMs=1000, hasAudio=True, crf=22, preset='fast', audioBitrate='160k', audioSampleRate=48000,
                sourceWidth=64, sourceHeight=64, width=1080, height=1920, captions='[Script Info]\n[Events]\n',
                keyframes=[dict(timestampMs=0,cropX=0,cropY=0,cropWidth=36,cropHeight=64)])
        return value

    def test_all_commands_use_fixed_paths_protocol_and_resource_bounds(self):
        for name in ops.OUTPUTS:
            with self.subTest(operation=name):
                args = ops.compile_command(self.plan(name))
                self.assertEqual(args[0], '/usr/bin/ffmpeg')
                self.assertEqual(args[args.index('-protocol_whitelist')+1], 'file')
                self.assertEqual(args[args.index('-i')+1], '/input/media')
                self.assertEqual(args[-1], '/scratch/'+ops.OUTPUTS[name][0])
                self.assertIn('-nostdin', args); self.assertEqual(args[args.index('-fs')+1], '1048576')
                self.assertEqual(args[args.index('-filter_threads')+1], '1')

    def test_unknown_operations_and_fields_are_rejected(self):
        for change in ({'operation': 'exec'}, {'path': '/etc/passwd'}, {'filters': 'movie=/etc/passwd'},
                       {'version': 'v1'}, {'maxOutputBytes': True}, {'maxOutputBytes': 0}):
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'):
                ops.validate({**self.plan(), **change})

    def test_portrait_lookahead_is_host_bounded_without_changing_quality_contract(self):
        for operation in ('composition', 'enhanced-composition', 'clip-edit'):
            plan = self.plan(operation)
            args = ops.compile_command(plan)
            self.assertEqual(args[args.index('-rc-lookahead')+1], '8')
            self.assertEqual(args[args.index('-crf')+1], str(plan['crf']))
            self.assertEqual(args[args.index('-preset')+1], plan['preset'])
            self.assertEqual(args[args.index('-filter_complex_threads')+1], '1')
            self.assertIn('scale=1080:1920:flags=lanczos', args[args.index('-filter_complex')+1])
            self.assertNotIn('-tune', args)
            with self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'):
                ops.validate({**plan, 'rcLookahead': 30})

    def test_render_parameters_never_accept_filter_or_argv_injection(self):
        for change in ({'startMs': -1}, {'endMs': 0}, {'hasAudio': 'true'}, {'crf': 52}, {'preset': 'fast;sh'},
                       {'maxDimension': 1921}, {'audioBitrate': '160k;movie=/etc/passwd'}, {'audioSampleRate': 0}):
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'):
                ops.validate({**self.plan('clip'), **change})

    def test_plan_cannot_exceed_native_scratch_policy(self):
        with self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'): ops.validate(self.plan(), 4096)

    def test_clip_without_audio_uses_an_and_no_audio_filter(self):
        args = ops.compile_command({**self.plan('clip'), 'hasAudio': False})
        self.assertIn('-an', args); self.assertNotIn('[0:a:0]', args[args.index('-filter_complex')+1])

    def test_derived_operations_reject_injected_or_malformed_plans(self):
        for change in ({'captions': '[Fonts]\nunsafe'}, {'captions':'[Script Info]\n[Fonts]\n[Events]\n'}, {'width': 16}, {'sourceWidth': True}, {'startMs': -1},
                       {'keyframes': [{'timestampMs': 0, 'cropX': 'movie=/etc/passwd', 'cropY': 0, 'cropWidth': 36, 'cropHeight': 64}]},
                       {'fontPath': '/etc/passwd'}, {'filters': 'movie=/etc/passwd'}, {'output': '/tmp/escape'}):
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'):
                ops.validate({**self.plan('clip-edit'), **change})
        for change in ({'frameIndex': -1}, {'frameIndex': 2000}, {'sampleIntervalMs': 0}, {'timestampMs': 1}):
            with self.subTest(change=change), self.assertRaisesRegex(RuntimeError, 'MEDIA_OPERATION_INVALID'):
                ops.validate({**self.plan('reframe-frame'), **change})

    def test_literal_font_section_names_in_caption_text_are_data_not_attachment_sections(self):
        plan=self.plan('composition'); plan['captions']='[Script Info]\n[Events]\nDialogue: literal [Fonts] text\n'
        self.assertEqual(ops.validate(plan)['captions'],plan['captions'])


if __name__ == '__main__': unittest.main()
