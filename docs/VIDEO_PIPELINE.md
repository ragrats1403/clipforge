# Video Pipeline

## Pipeline overview

```mermaid
flowchart LR
  A[Upload] --> B[Validate]
  B --> C[FFprobe]
  C --> D{Normalize?}
  D -->|yes| E[Normalize/proxy]
  D -->|no| F[Audio extraction]
  E --> F
  F --> G[Transcription]
  G --> H[Feature + AI analysis]
  H --> I[Candidate generation]
  I --> J[Clip project/version]
  J --> K[Clip extraction plan]
  K --> L[Reframe track]
  L --> M[Caption layout]
  M --> N[Render]
  N --> O[Verify + store]
```

All time ranges use half-open intervals `[startMs, endMs)`. Each stage consumes immutable, fingerprinted inputs and emits versioned database records and/or validated artifacts. Progress is persisted; BullMQ state is not user-facing truth.

## 1. Upload

**INPUT:** Authenticated workspace, declared filename/type/size, upload idempotency key, optional client checksum.

**OUTPUT:** `VideoAsset` in `UPLOADING`, multipart session, restricted signed part URLs; after completion, private source artifact and asset in `VALIDATING`.

**FAILURE MODES:** Unauthorized workspace, quota/plan exceeded, invalid declaration, expired session, missing/extra parts, size/checksum mismatch, storage error.

**RETRY POLICY:** Client retries parts using provider multipart semantics. Session initialization is idempotent. Completion may be retried with the same part manifest. Permanent quota/validation failures do not retry.

**IDEMPOTENCY:** Unique workspace upload idempotency key + request hash. Multipart upload ID is stable for the session. Completion is compare-and-swap and creates one source artifact.

**PROGRESS REPORTING:** Client-side byte progress during direct upload; server shows parts/bytes confirmed and then `validating`. Upload percentage is not conflated with processing percentage.

## 2. Validation and quarantine

**INPUT:** Completed private object, declared metadata, content-length/checksum.

**OUTPUT:** Validated object eligible for probing, or rejected/quarantined asset with stable reason.

**FAILURE MODES:** Magic-byte/MIME mismatch, polyglot/suspicious file, oversized object, unsupported container, malware signal, encrypted/DRM media, unsafe path/protocol reference, unreadable object.

**RETRY POLICY:** Storage/transient scanner failures retry with bounded backoff. Deterministic content rejection is permanent. Security ambiguity defaults to quarantine, not processing.

**IDEMPOTENCY:** Validation result fingerprint includes object checksum and validator/ruleset version.

**PROGRESS REPORTING:** Coarse `checking upload`, `validating type`, `security scan`, `accepted/rejected`; no fabricated byte precision unless scanner exposes it.

## 3. FFprobe inspection

**INPUT:** Validated source through a local bounded copy or controlled signed read; hardened FFprobe invocation.

**OUTPUT:** Versioned `MediaMetadata`: duration, streams, codecs, dimensions, frame rate/time base, rotation, color/HDR, audio layout/rate, warnings.

**FAILURE MODES:** Corrupt/truncated container, unsupported codec, excessive probe time/read, missing A/V stream, absurd metadata, decompression/resource bomb behavior.

**RETRY POLICY:** Retry only I/O/transient worker failures. A consistent FFprobe parse/limit failure is permanent and user-safe.

**IDEMPOTENCY:** `(asset checksum, inspector image/version, probe limits)` fingerprint.

**PROGRESS REPORTING:** `inspecting media`; stage completes atomically with metadata. Usually milestone-only.

## 4. Normalization and proxy generation

**INPUT:** Source plus metadata; normalization policy.

**OUTPUT:** Optional mezzanine/proxy with normalized rotation/timestamps/frame rate/audio format; original remains immutable. Generate only what downstream capabilities need.

**FAILURE MODES:** Decode failure, timestamp discontinuity, disk/memory exhaustion, encoder crash, output duration drift, HDR/color mishandling.

**RETRY POLICY:** Retry transient resource/node errors on a clean scratch directory. Deterministic decode failures stop. One optional fallback profile may be attempted and recorded.

**IDEMPOTENCY:** Fingerprint of source checksum + exact FFmpeg build + canonical command/profile. Write temp, validate, then promote under unique canonical result.

**PROGRESS REPORTING:** FFmpeg parsed processed-time / known duration, clamped below 100 until validation succeeds.

## 5. Audio extraction

**INPUT:** Preferred audio stream from source/mezzanine and policy (mono PCM/Opus, sample rate).

**OUTPUT:** Transcription-ready audio artifact with checksum/duration/channel metadata.

**FAILURE MODES:** No audio, wrong stream, decode failure, duration mismatch, silence/no usable signal.

**RETRY POLICY:** Transient I/O/resource failures retry. Alternate audio stream may be a deliberate fallback, never silent automatic guessing after billing starts.

**IDEMPOTENCY:** Source checksum + stream ID + extraction profile + FFmpeg version.

**PROGRESS REPORTING:** Media-time progress; terminal `no audio` is distinct from `no speech`.

## 6. Transcription

**INPUT:** Audio artifact, language/diarization request, selected provider policy, prior reservation.

**OUTPUT:** Provider-neutral normalized transcript, segments, words, language, timing quality, provider usage/cost metadata.

**FAILURE MODES:** Provider timeout/rate limit/outage, unsupported language, no speech, invalid/nonmonotonic timestamps, partial result, local GPU OOM.

**RETRY POLICY:** Bounded provider-aware retries for rate limit/timeouts; optional explicit fallback provider if policy permits and request fingerprint records it. Invalid content may retry once if provider marks transient; no-speech is permanent.

**IDEMPOTENCY:** Transcript fingerprint includes audio checksum, provider/model/adapter, language/diarization/settings. Unique persistence prevents duplicates. Provider request ID retained when available.

**PROGRESS REPORTING:** Chunk count/audio seconds when supported; otherwise truthful `submitted/transcribing/normalizing/validating` milestones.

## 7. Transcript and signal normalization

**INPUT:** Raw normalized-provider response plus media duration; optional audio/visual analyses.

**OUTPUT:** Clean word/segment stream, sentence/pause boundaries, speaker turns, punctuation decisions, audio events, scenes/motion/faces/saliency signals in a versioned feature bundle.

**FAILURE MODES:** Overlap/gaps, word outside bounds, malformed speaker mapping, bad scene timestamps, signal sampling mismatch.

**RETRY POLICY:** Deterministic transforms do not repeatedly retry; correct adapter or mark stage failed. Independent optional signal extractor may fail degraded if profile allows and degradation is visible.

**IDEMPOTENCY:** Input fingerprints + feature extractor/version/config.

**PROGRESS REPORTING:** Per extractor and processed media duration. Feature availability matrix is stored.

## 8. AI analysis

**INPUT:** Bounded transcript windows, feature summaries, content profile, duration policy, structured output schema/version.

**OUTPUT:** Validated raw proposals with ranges, categories, explanations, heuristic components, confidence, and cited source signals.

**FAILURE MODES:** Provider error, context overflow, invalid JSON/schema, hallucinated timestamps, unsafe text, low-confidence/no proposals.

**RETRY POLICY:** Retry transient provider errors; invalid structured output gets at most one repair/re-generation with validation feedback. Deterministic local candidate fallback may run if configured. Empty valid output is a successful `no candidates` result, not infrastructure failure.

**IDEMPOTENCY:** Feature bundle + analysis profile + provider/model + prompt/contract/schema versions + deterministic parameter fingerprint.

**PROGRESS REPORTING:** Windows completed/total, then validating/ranking. Do not expose token-by-token progress as pipeline completion.

## 9. Candidate validation, scoring, and ranking

**INPUT:** AI proposals, deterministic candidates, transcript/signal bundle.

**OUTPUT:** CandidateSet and ranked ClipCandidates with overlap suppression/diversity and explanations.

**FAILURE MODES:** Invalid boundaries, too short/long, incomplete thought, excessive overlap, missing score evidence, all candidates filtered.

**RETRY POLICY:** Deterministic; no queue retry for the same inputs. A new algorithm version is a new candidate set.

**IDEMPOTENCY:** Unique analysis fingerprint; candidates have stable derived identifiers within a set.

**PROGRESS REPORTING:** Validated/filtered/ranked counts. Overall progress reaches analysis completion even when zero candidates are valid.

## 10. Clip extraction plan

**INPUT:** Immutable ClipVersion range/settings and source keyframe metadata.

**OUTPUT:** RenderPlan defining accurate seek, optional handles, audio fades, output timeline, and artifact dependencies. Preview may use keyframe-aligned fast extraction; final render must be frame-accurate.

**FAILURE MODES:** Range outside bounds, too little context, keyframe/timestamp anomaly, incompatible stream settings.

**RETRY POLICY:** Deterministic plan failures require user/settings change. Transient metadata read retries.

**IDEMPOTENCY:** ClipVersion + render-plan version.

**PROGRESS REPORTING:** Milestone-only; plan validation result.

## 11. Smart reframing

**INPUT:** Clip range, source geometry, face/object/saliency tracks, speaker turns, scene boundaries, target aspect, safe zones, optional manual override.

**OUTPUT:** ReframeTrack of time-keyed crop rectangles/confidence/reason/interpolation, validated against frame bounds and motion constraints.

**FAILURE MODES:** No subject, multiple competing speakers, tracker loss/identity switch, sudden scene change, crop cuts a face, unstable movement, incompatible manual crop.

**RETRY POLICY:** Model/runtime transient failures retry. Low-confidence analysis degrades deterministically to stable center/saliency crop or letterbox; degradation is exposed. Manual override has precedence.

**IDEMPOTENCY:** Source/clip + detector/tracker/config versions + target geometry + overrides.

**PROGRESS REPORTING:** Frames/seconds analyzed, subjects/tracks detected, fallback indicator.

**Design:** Detect at sampled frames, associate subjects, select target using active speaker/saliency, apply scene-aware smoothing with speed/acceleration limits, use hysteresis before switching, interpolate within shots, and cut/reinitialize at hard scenes. Enforce face/headroom and caption/UI safe zones. For multiple speakers, choose stable single focus or a supported split layout later; avoid frantic ping-pong.

## 12. Caption preparation and layout

**INPUT:** Transcript words within clip, caption normalization policy, phrase grouper, CaptionStyle snapshot, output safe areas.

**OUTPUT:** CaptionTrack phrases/tokens plus deterministic frame-level layout/animation instructions.

**FAILURE MODES:** Missing word times, overlapping cues, too many characters/lines, missing glyph/font, unsafe positioning, offensive/incorrect normalization.

**RETRY POLICY:** Deterministic layout does not retry unchanged input. Fallback font/wrapping rules are explicit and tested. User correction creates a new CaptionTrack/version.

**IDEMPOTENCY:** Word data + grouping/cleanup versions + style snapshot + output geometry.

**PROGRESS REPORTING:** Cues grouped/laid out/validated, with warnings surfaced.

Caption data is never encoded as renderer-specific JSX. It contains words, phrase membership, time ranges, emphasis, optional speaker, and semantic style roles. Renderer maps roles to visuals.

## 13. Rendering

**INPUT:** Validated RenderPlan, source/mezzanine, ReframeTrack, CaptionTrack/style, renderer image.

**OUTPUT:** Temporary encoded output plus render metrics.

**FAILURE MODES:** Missing artifact, FFmpeg/Remotion crash, browser crash, OOM/disk exhaustion, font failure, A/V drift, cancellation, node eviction.

**RETRY POLICY:** Clean-scratch retry for transient node/runtime errors with bounded attempts. Invalid plan/content errors are permanent. Cooperative cancellation terminates process group and cleans temp files. Never consider process exit alone sufficient.

**IDEMPOTENCY:** Unique render fingerprint; distributed lock is advisory, database unique constraint elects canonical result. Duplicate workers may compute but only one output becomes canonical/charged.

**PROGRESS REPORTING:** Rendered frames/media time over total; remain below 100 until verification/storage commit.

## 14. Output verification and storage

**INPUT:** Temporary output and target profile.

**OUTPUT:** Verified RenderedAsset in private object storage, thumbnail/proxy if requested, short-lived authorized delivery capability.

**FAILURE MODES:** Wrong dimensions/codecs/duration, missing audio/video, corrupt tail, black/frozen output, caption geometry violation from test instrumentation, upload/checksum failure.

**RETRY POLICY:** Storage transient retry. Validation failure may trigger one full rerender if classified environmental; deterministic mismatch fails and preserves diagnostic metadata, not an untrusted deliverable.

**IDEMPOTENCY:** Output checksum and render fingerprint; temp-key upload then validation and transactional canonical association.

**PROGRESS REPORTING:** `verifying`, `storing`, `ready`; overall 100 only after persisted verified asset and finalized/released credit entries.

## Cancellation and recovery

Cancellation is a durable request. Queued stages cancel immediately; running workers check between chunks/frames and terminate child processes. Already-completed reusable artifacts remain per retention policy. A reconciler detects expired leases, missing outbox delivery, orphan temp objects, inconsistent stage/job state, and reserved credits without active work.


## Final clip extraction (Phase 1G)

A READY final range is not stream-copied. The worker verifies the original source hash, uses FFmpeg filter trimming with timestamp rebasing, encodes the canonical H.264/AAC MP4 profile, and FFprobes each output. Duration, codec, pixel format, stream count, dimensions, and size must validate before the final atomic persistence transaction. See `PHASE_1G.md` for retry, fencing, and cancellation semantics.
# Phase 1H caption derivation

After Phase 1G verifies a canonical clip, Phase 1H reads the immutable source word timestamps, intersects and clamps them to the clip range, shifts them to a zero-based clip timeline, groups them deterministically, validates and serializes WebVTT, stores the private artifact, and atomically publishes the `CaptionSet` as READY. This is an asynchronous derived-artifact stage and never modifies or burns captions into the Phase 1G MP4.

# Phase 1I reframe planning

After Phase 1G, Phase 1I samples bounded temporary frames from the clean MP4, normalizes provider focus observations, tracks/smooths focus, calculates exact bounded 9:16 source-pixel crops, compresses them into piecewise-linear keyframes, and atomically publishes a `ReframePlanSet`. Analysis images remain attempt-local. No final vertical media is generated.

# Phase 1J final composition

READY RenderedClip + READY CaptionSet + READY ReframePlanSet → validate lineage → verify source SHA → materialize ASS and numeric crop plan → one FFmpeg crop/scale/burn/encode process → FFprobe and SHA-256 verification → private object storage → atomic FinalRenderedVideo/READY finalization. See `PHASE_1J.md` for the exact interpolation and output profile.

# Phase 1K optional enhanced composition

READY Phase 1G RenderedClip + READY CaptionSet/canonical TranscriptWord lineage + READY ReframePlanSet + server profile → validate lineage → project genuine words to clip-local time → deterministic layout and injection-safe ASS event spans → one FFmpeg crop/scale/burn/encode process → FFprobe and SHA-256 → private enhanced object → atomic EnhancedRenderedVideo/READY finalization. Missing trustworthy cue-word mapping uses cue-level presentation and never fabricated timing. Phase 1J output is not an input and remains the independent baseline.

# Phase 2A workflow orchestration

The product coordinator advances upload ingestion → transcription → candidates → semantic ranking → final selection → clean clip rendering using existing jobs. Every READY rendered clip fans out caption generation and reframe planning concurrently; their exact READY results join into enhanced composition. Workflow state is observational/product-facing and never substitutes for job, lease, attempt, artifact, or domain-result state.

# Phase 3A edit derivation

A saved edit derives from the clean Phase 1G clip rather than a previously composed output. The worker projects canonical captions and reframe keyframes into the bounded trim interval, optionally applies text overrides or disables captions, renders a new 1080×1920 H.264/AAC derivative, validates it with FFprobe, and stores it as a private `EDITED_SOCIAL_VIDEO`. Canonical Phase 1 timestamps and artifacts remain unchanged.

# Phase 3D provider resolution

Pasted links first pass through a side-effect-free provider resolver. Recognized direct-media URLs may proceed to Phase 3C. YouTube and TikTok URLs produce canonical provider identity, supported official preview information, and an upload-original action; they never create a `MediaImport`. Consequently every imported source still enters the pipeline as the ordinary canonical `VideoAsset` created by Phase 3C or upload.
