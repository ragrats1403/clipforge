import type { loadConfig } from '@clip/config';
import type { DerivedMediaPolicy } from './media-operation-plan.js';

export function derivedMediaPolicy(config: ReturnType<typeof loadConfig>): DerivedMediaPolicy {
  return { sampleIntervalMs: config.REFRAME_SAMPLE_INTERVAL_MS, maxFrames: config.REFRAME_MAX_FRAMES,
    profile: { width: 1080, height: 1920, videoCodec: 'libx264', crf: config.FINAL_COMPOSITION_CRF,
      preset: config.FINAL_COMPOSITION_PRESET, pixelFormat: 'yuv420p', audioCodec: 'aac',
      audioBitrate: config.FINAL_COMPOSITION_AUDIO_BITRATE, audioSampleRate: 48000,
      durationToleranceMs: config.FINAL_COMPOSITION_DURATION_TOLERANCE_MS, maxOutputBytes: config.FINAL_COMPOSITION_MAX_OUTPUT_BYTES,
      fontName: config.FINAL_COMPOSITION_FONT_NAME, fontSize: config.FINAL_COMPOSITION_FONT_SIZE, maxLineCharacters: config.FINAL_COMPOSITION_MAX_LINE_CHARACTERS } };
}
