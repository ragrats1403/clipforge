import { describe, expect, it } from "vitest";
import {
  buildFinalCompositionArgs,
  finalCompositionFingerprint,
  interpolateCompositionCrop,
  serializeAssCaptions,
  validateFinalComposition,
  type FinalCompositionProfile
} from "@clip/video-engine";
const profile: FinalCompositionProfile = {
  width: 1080,
  height: 1920,
  videoCodec: "libx264",
  crf: 21,
  preset: "fast",
  pixelFormat: "yuv420p",
  audioCodec: "aac",
  audioBitrate: "160k",
  audioSampleRate: 48000,
  durationToleranceMs: 250,
  maxOutputBytes: 1_000_000,
  fontName: "Arial",
  fontSize: 72,
  maxLineCharacters: 20
};
describe("Phase 1J composition engine", () => {
  it("interpolates, rounds even, clamps, and holds endpoints", () => {
    const frames = [
      {
        timestampMs: 1000,
        cropX: 1,
        cropY: 3,
        cropWidth: 360,
        cropHeight: 640
      },
      {
        timestampMs: 3000,
        cropX: 101,
        cropY: 43,
        cropWidth: 360,
        cropHeight: 640
      }
    ];
    expect(interpolateCompositionCrop(frames, 0, 640, 720)).toMatchObject({
      cropX: 2,
      cropY: 4
    });
    expect(interpolateCompositionCrop(frames, 2000, 640, 720)).toMatchObject({
      cropX: 52,
      cropY: 24
    });
    expect(interpolateCompositionCrop(frames, 5000, 640, 720)).toMatchObject({
      cropX: 102,
      cropY: 44
    });
  });
  it("serializes escaped Unicode captions and empty tracks as valid ASS", () => {
    const text = serializeAssCaptions(
      [
        {
          sequence: 0,
          startMs: 250,
          endMs: 1550,
          text: "Hello {world} 👋 punctuation!"
        }
      ],
      profile
    );
    expect(text).toContain("[Events]");
    expect(text).toContain("0:00:00.25");
    expect(text).toContain("\\{world\\}");
    expect(serializeAssCaptions([], profile)).toContain("Format: Layer");
  });
  it("builds one numeric dynamic crop and subtitle filter without injecting caption text", () => {
    const args = buildFinalCompositionArgs(
        "in.mp4",
        "C:\\tmp\\captions.ass",
        "out.mp4",
        false,
        640,
        360,
        [
          {
            timestampMs: 0,
            cropX: 200,
            cropY: 0,
            cropWidth: 202,
            cropHeight: 360
          },
          {
            timestampMs: 1000,
            cropX: 220,
            cropY: 0,
            cropWidth: 202,
            cropHeight: 360
          }
        ],
        profile
      ),
      filter = args[args.indexOf("-filter_complex") + 1]!;
    expect(filter).toContain("crop=w=202:h=360");
    expect(filter).toContain("subtitles=filename=");
    expect(filter).toContain("scale=1080:1920");
    expect(args).toContain("-an");
  });
  it("validates the canonical output profile and audio contract", () => {
    expect(() =>
      validateFinalComposition(
        {
          containerFormat: "mov,mp4",
          durationMs: 5000,
          sizeBytes: 100,
          videoStreamCount: 1,
          audioStreamCount: 1,
          videoCodec: "h264",
          audioCodec: "aac",
          width: 1080,
          height: 1920,
          frameRate: "30/1",
          pixelFormat: "yuv420p",
          rotationDegrees: 0
        },
        5000,
        true,
        profile
      )
    ).not.toThrow();
    expect(() =>
      validateFinalComposition(
        {
          containerFormat: "mov,mp4",
          durationMs: 5000,
          sizeBytes: 100,
          videoStreamCount: 1,
          audioStreamCount: 0,
          videoCodec: "h264",
          width: 1920,
          height: 1080,
          frameRate: "30/1",
          pixelFormat: "yuv420p",
          rotationDegrees: 0
        },
        5000,
        false,
        profile
      )
    ).toThrow(/dimensions/);
  });
  it("fingerprints every immutable input", () => {
    const base = {
      renderedClipId: "c",
      renderedClipSha256: "a".repeat(64),
      captionSetId: "s",
      captionFingerprint: "b".repeat(64),
      captionSha256: "c".repeat(64),
      reframePlanSetId: "r",
      reframeFingerprint: "d".repeat(64),
      profile
    };
    expect(finalCompositionFingerprint(base)).not.toBe(
      finalCompositionFingerprint({ ...base, captionSha256: "e".repeat(64) })
    );
  });
});
