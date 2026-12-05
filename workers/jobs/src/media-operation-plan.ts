import { MEDIA_OPERATIONS_VERSION, type MediaOperationRequest } from '@clip/video-engine/isolated-media';
import type { ClipRenderProfile, CompositionKeyframe, FinalCompositionProfile } from '@clip/video-engine';

export const MAX_MEDIA_AUXILIARY_BYTES = 1048576 + 524288;

export type MediaExecutionPlan = { version: typeof MEDIA_OPERATIONS_VERSION; operation: MediaOperationRequest['operation']; maxOutputBytes: number } &
  Partial<{ timestampMs: number; startMs: number; endMs: number; hasAudio: boolean; crf: number;
    preset: ClipRenderProfile['preset']; audioBitrate: string; audioSampleRate: number; maxDimension: number;
    frameIndex: number; sampleIntervalMs: number; sourceWidth: number; sourceHeight: number;
    keyframes: CompositionKeyframe[]; captions: string | null; width: number; height: number }>;

export interface DerivedMediaPolicy { profile: FinalCompositionProfile; sampleIntervalMs: number; maxFrames: number; }

export const operationOutput = {
  audio: { extension: 'flac', contentType: 'audio/flac' }, proxy: { extension: 'mp4', contentType: 'video/mp4' },
  'audio-window': { extension: 'flac', contentType: 'audio/flac' },
  thumbnail: { extension: 'jpg', contentType: 'image/jpeg' }, clip: { extension: 'mp4', contentType: 'video/mp4' },
  'reframe-frame': { extension: 'ppm', contentType: 'image/x-portable-pixmap' },
  composition: { extension: 'mp4', contentType: 'video/mp4' }, 'enhanced-composition': { extension: 'mp4', contentType: 'video/mp4' },
  'clip-edit': { extension: 'mp4', contentType: 'video/mp4' },
} as const;

export function assertIsolatedRenderProfile(profile: ClipRenderProfile) {
  if (profile.videoCodec !== 'libx264' || profile.pixelFormat !== 'yuv420p' || profile.audioCodec !== 'aac' ||
      !Number.isInteger(profile.crf) || profile.crf < 0 || profile.crf > 51 ||
      !['ultrafast','superfast','veryfast','faster','fast','medium','slow'].includes(profile.preset) ||
      !['64k','96k','128k','160k','192k','256k','320k'].includes(profile.audioBitrate) ||
      ![16000,22050,24000,44100,48000].includes(profile.audioSampleRate) ||
      !Number.isInteger(profile.maxDimension) || profile.maxDimension < 16 || profile.maxDimension > 3840 || profile.maxDimension % 2 ||
      !Number.isSafeInteger(profile.maxOutputBytes) || profile.maxOutputBytes < 1024 || profile.maxOutputBytes > 4294967296 ||
      !Number.isSafeInteger(profile.durationToleranceMs) || profile.durationToleranceMs < 0 || profile.durationToleranceMs > 10000)
    throw new Error('ISOLATED_RENDER_PROFILE_UNSUPPORTED');
}
