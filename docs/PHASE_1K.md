# Phase 1K — Dynamic Caption Presentation

## Outcome and architecture

Phase 1K is an optional enhanced composition path. Phase 1J remains the unchanged baseline renderer and its READY rows retain their original meaning. The enhanced path consumes the clean Phase 1G `RenderedClip`, a READY Phase 1H `CaptionSet`, canonical Phase 1C `TranscriptWord` rows, a READY Phase 1I `ReframePlanSet`, and one server-defined presentation profile. It never transcodes a Phase 1J result.

The durable flow is API → PostgreSQL `EnhancedCompositionSet` plus job/outbox → BullMQ → leased worker → deterministic presentation/ASS → one FFmpeg crop, scale, caption, and encode process → FFprobe/SHA-256 validation → private MinIO object → atomic `EnhancedRenderedVideo` and READY finalization. PostgreSQL remains authoritative; Redis only delivers work.

## Durable model and job

`EnhancedCompositionSet` records immutable upstream lineage, profile and algorithm versions, fingerprint, lifecycle, cue/word/keyframe diagnostics, and render failure state. `EnhancedRenderedVideo` is the unique verified result and points to the canonical `FINAL_ENHANCED_SOCIAL_VIDEO` artifact. A distinct `ENHANCED_VIDEO_COMPOSITION` job prevents Phase 1J jobs from acquiring a second meaning.

Stages are `VALIDATE_INPUTS`, `PREPARE_SOURCE`, `BUILD_CAPTION_PRESENTATION`, `BUILD_COMPOSITION_PLAN`, `RENDER_ENHANCED_VIDEO`, `VERIFY_ENHANCED_VIDEO`, `PERSIST_ENHANCED_ARTIFACT`, and `FINALIZE_ENHANCED_COMPOSITION`. Existing claim, heartbeat, cancellation, bounded recovery, and attempt fencing rules apply. The final transaction rechecks the current attempt and atomically creates canonical artifact/video lineage, marks the set READY, and completes the job and attempt.

## Word timing and fallback

Canonical Phase 1C words are associated with each cue by its stored first/last source word IDs and indexes. For a clip starting at `clipStartMs`, overlapping source words use `max(0, startMs - clipStartMs)` and `min(clipDurationMs, endMs - clipStartMs)`; invalid empty intervals are omitted. Source rows are never changed. The joined canonical words must exactly reproduce the canonical cue text. If lineage is absent, incomplete, or text does not match, that cue is rendered safely at cue level and contributes to `fallbackCueCount`; no word intervals are estimated or evenly distributed.

At time `t`, an interval is active when `startMs <= t < endMs`. If genuine intervals overlap, the containing word with the latest start wins, with token order as the deterministic tie-breaker. During genuine gaps no word is active. The whole cue remains visible throughout its cue interval.

## Profiles, layout, and ASS

Profiles and behavior are independently versioned as `caption-presentation-v1`, `caption-layout-v1`, and `word-highlight-v1`.

- `CLEAN`: bold white Arial, dark outline, stable centered bottom region, and no active-word color.
- `BOLD_HIGHLIGHT`: the same stable presentation with the active word yellow and all other words white.

Both use a 72 px base size, 54 px minimum, 96 px horizontal margins, an 888 px safe text width, at most two balanced lines where a legal break exists, and a 300 px bottom margin. Layout preserves word order and source association. A deterministic glyph-width approximation evaluates bounded split candidates and reduces font size when necessary; libass applies the same margins as a final renderer bound. One unbreakable token may still depend on font fallback/renderer clipping at the minimum size.

ASS uses centisecond timing, deterministically rounded from immutable millisecond intervals. Separate timed events partition each cue at its real word boundaries, so highlighting changes only at canonical boundaries and silence partitions contain no active word. Karaoke sweep tags are not used. Literal transcript backslashes, braces, and newlines are escaped before any trusted profile override is added, preventing transcript text such as `{\\pos(0,0)}HACK` from injecting ASS commands. UTF-8 is preserved; actual glyph coverage depends on fonts installed in the deployment image. Entry animation was intentionally omitted.

## Composition, validation, and storage

Phase 1I crop keyframes retain the Phase 1J piecewise-linear, even-pixel, bounded interpolation. Output remains 1080×1920 H.264/libx264 CRF 21, `fast`, yuv420p, with AAC 48 kHz/160 kbit/s only when source audio exists. Phase 1K limits x264 to two encoder threads by default because the real queued render exposed host memory exhaustion with unrestricted auto-threading; the setting is validated and fingerprinted. Phase 1J is not changed.

FFprobe must confirm MP4, one 1080×1920 H.264 yuv420p video stream, expected AAC presence, positive bounded size, and duration within 250 ms. SHA-256 is calculated from exact output bytes, never from an object-store ETag. Private output is stored at `workspaces/{workspaceId}/enhanced-compositions/{compositionSetId}/final.mp4` and delivered only through a short-lived signed URL.

The fingerprint covers rendered clip identity/hash, caption identity/fingerprint/hash, reframe identity/fingerprint, profile ID and every profile property, presentation/layout/highlight versions, crop interpolation, complete render/codec dimensions and settings, and encoder thread count. Identical requests reuse the set/job; deterministic object keys and database uniqueness preserve one canonical result under duplicate delivery or recovery.

## API and development UI

- `POST /rendered-clips/:clipId/enhanced-compositions` requires explicit `captionSetId`, `reframePlanSetId`, and `presentationProfile` (`CLEAN` or `BOLD_HIGHLIGHT`).
- `GET /rendered-clips/:clipId/enhanced-compositions`
- `GET /enhanced-compositions/:id`
- `GET /enhanced-compositions/:id/download`

Every lookup is workspace-scoped. Arbitrary fonts, filters, ASS, CSS, and animation code are not accepted. The development console can select either profile, start and refresh an enhanced render, inspect highlighting/fallback diagnostics, and play the signed result while preserving the separate Phase 1J baseline controls.

## Verification and performance

Unit coverage verifies lineage mapping, real clip-local/clamped timing, latest-start overlap precedence, silence gaps, cue fallback, balanced two-line layout, font fallback/safe bounds, ASS timing and injection escaping, CLEAN/BOLD serialization, Unicode/empty cues, profile validation, and fingerprint changes.

Real FFmpeg/libass tests render both profiles from a clean synthetic rights-safe source with two cues, canonical pauses, a long two-line Unicode cue, audio, and moving crop. Durable real-infrastructure tests cover PostgreSQL/outbox/BullMQ, MinIO, duplicate request/delivery, CLEAN/BOLD, zero captions, video-only output, active cancellation, expired-attempt recovery/stale-worker fencing, one canonical artifact, workspace isolation, signed download, byte SHA-256, and FFprobe validation.

A representative durable two-second BOLD_HIGHLIGHT fixture contained one cue, three highlightable words, no fallback, and three crop keyframes. It encoded in 3,502 ms (1.751× real time) to 798,036 bytes on this development host. This is diagnostic, not a production performance guarantee or release gate.

## Final verification record (2026-10-07)

- The existing development database upgraded to the Phase 1K migration; a fresh `clip_phase1k_fresh` database applied all 12 migrations from zero and was removed afterward.
- Unit suite: 97 passed, 0 failed. The focused caption-presentation file contributed 12 passing tests.
- Integration suite: 77 passed, 0 failed, 10 explicitly opt-in provider tests skipped. Phase 1K contributed four durable real-infrastructure tests and two real FFmpeg/libass media tests; none were skipped.
- Prisma generation, migration, schema validation, typecheck, lint, and all package/application builds passed.
- The first real BullMQ render exposed an x264 `Cannot allocate memory` failure under unrestricted automatic encoder threading. The smallest Phase 1K-only correction added a validated two-thread default to enhanced render configuration, request fingerprint/input, and worker arguments. The complete durability and regression suites then passed. Phase 1J code and configuration were not changed.

## Limitations and exclusions

ASS timing is centisecond-granular even though canonical word timing remains millisecond-granular. Fonts must be packaged for predictable Unicode coverage. Very long unbreakable tokens can exceed the approximation at minimum size. There is no cue-entry animation, subject-aware text movement, arbitrary styling, caption editing, or word-at-a-time display.

**NO AI CAPTION REWRITING. NO PUBLISHING. NO MANUAL EDITOR.**
