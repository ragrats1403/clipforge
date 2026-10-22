import { describe, expect, it } from 'vitest';
import { assertMediaTransition, derivedStorageKey, sanitizeDisplayFileName, sourceStorageKey, thumbnailTimestampSeconds, validateUploadDeclaration } from '@clip/shared';
import { MediaValidationError, parseFfprobeJson, validateMedia } from '@clip/video-engine';

const probeJson = JSON.stringify({ format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '5.000', size: '1000', bit_rate: '1600' }, streams: [
  { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, display_aspect_ratio: '16:9', avg_frame_rate: '30/1', pix_fmt: 'yuv420p', duration: '5.000', tags: { rotate: '0' } },
  { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: '5.000' }
] });

describe('media domain', () => {
  it('enforces explicit states and upload declaration rules', () => {
    expect(() => assertMediaTransition('PENDING_UPLOAD','UPLOADED')).not.toThrow();
    expect(() => assertMediaTransition('READY','INSPECTING')).toThrow('Cannot transition media');
    expect(validateUploadDeclaration({ fileName: 'x.mp4', contentType: 'video/mp4', sizeBytes: 10 }, 10).sizeBytes).toBe(10);
    expect(() => validateUploadDeclaration({ fileName: 'x.mp4', contentType: 'video/mp4', sizeBytes: 11 }, 10)).toThrow('size limit');
    expect(() => validateUploadDeclaration({ fileName: 'x.exe', contentType: 'application/octet-stream' as 'video/mp4', sizeBytes: 1 }, 10)).toThrow();
  });
  it('sanitizes display names and creates deterministic internal keys', () => {
    expect(sanitizeDisplayFileName('..\\folder\\evil\u0000.mp4')).toBe('evil.mp4');
    expect(sourceStorageKey('workspace','asset')).toBe('workspaces/workspace/media/asset/source');
    expect(derivedStorageKey('w','a','hash','proxy','mp4')).toBe(derivedStorageKey('w','a','hash','proxy','mp4'));
  });
  it('clamps deterministic thumbnail times for short media', () => { expect(thumbnailTimestampSeconds(10)).toBe(1); expect(thumbnailTimestampSeconds(0.2)).toBeCloseTo(0.02); expect(() => thumbnailTimestampSeconds(0)).toThrow(); });
});
describe('FFprobe normalization and validation', () => {
  it('parses canonical typed metadata', () => { const parsed = parseFfprobeJson(probeJson); expect(parsed).toMatchObject({ durationMs: 5000, videoCodec: 'h264', audioCodec: 'aac', width: 1280, height: 720, sampleRate: 48000,videoDurationMs:5000,audioDurationMs:5000 }); validateMedia(parsed, { maxBytes: 2000, maxDurationSeconds: 10 }); });
  it('rejects missing video, invalid JSON, duration, and dimensions', () => {
    expect(() => parseFfprobeJson('{')).toThrow(MediaValidationError);
    expect(() => parseFfprobeJson(JSON.stringify({ format: { format_name: 'x', duration: '1', size: '1' }, streams: [{ codec_type: 'audio' }] }))).toThrow('video stream');
    const parsed = parseFfprobeJson(probeJson); expect(() => validateMedia({ ...parsed, durationMs: 20_000 }, { maxBytes: 2000, maxDurationSeconds: 10 })).toThrow('duration');
    expect(() => validateMedia({ ...parsed, width: 1 }, { maxBytes: 2000, maxDurationSeconds: 10 })).toThrow('dimensions');
  });
});
