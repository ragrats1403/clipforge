# Phase 1H — Caption Timeline Foundation

## Scope and architecture

Phase 1H derives an immutable caption timeline from a READY Phase 1G `RenderedClip` and its canonical word-timed `Transcript`. It does not alter the transcript, final selection, or MP4. Requests use the existing PostgreSQL job/outbox, BullMQ delivery, leased worker, MinIO storage, and transactional finalization path.

The stages are `VALIDATE_CAPTION_SOURCE`, `BUILD_CAPTION_TIMELINE`, `VALIDATE_CAPTION_TIMELINE`, `SERIALIZE_CAPTIONS`, `PERSIST_CAPTION_ARTIFACT`, and `FINALIZE_CAPTION_SET`.

## Timeline and boundary policy

Source words overlap the clip when `word.endMs > clipStartMs` and `word.startMs < clipEndMs`. Local timestamps are derived as `max(0, word.startMs - clipStartMs)` and `min(actualClipDurationMs, word.endMs - clipStartMs)`. Thus words crossing either boundary are retained and clamped. Zero-length results are discarded. Canonical source timestamps are never changed. Cues are positive, monotonic, non-overlapping, and bounded by the verified rendered duration (validation also accepts the configured 250 ms tolerance, though generation clamps exactly).

No overlapping words produces a valid header-only WebVTT with zero persisted cues.

## Grouping policy

`caption-grouping-v1` consumes words in canonical order and closes a cue at punctuation, a pause of at least 600 ms, a projected duration above 4,000 ms, or projected text above 84 characters. Text joins punctuation without a preceding space and normalizes Unicode to NFC. These thresholds are configurable and fingerprinted. Word-by-word animation and styling are out of scope.

## Fingerprint and lineage

The SHA-256 configuration fingerprint includes rendered clip identity and SHA-256, transcript identity/fingerprint/normalization version, semantic boundaries, language, grouping thresholds, generation version, grouping version, WebVTT serialization version, timing policy version, and format. A unique fingerprint plus the one-to-one job relation makes duplicate requests reuse the canonical `CaptionSet` and job.

Lineage is `CaptionSet -> RenderedClip -> FinalClipSelection -> FinalClipSelectionSet -> Transcript -> VideoAsset`. Each `CaptionCue` also records its first and last source word IDs and indexes.

## Artifact and validation

Canonical output is private WebVTT at `workspaces/{workspaceId}/caption-sets/{captionSetId}/captions.vtt`. SHA-256 is computed from the exact UTF-8 bytes, never an object-store ETag. Validation checks the header, cue syntax, cue count, exact serialized text/timestamps, ordering, positive ranges, duration bounds, object existence metadata, non-empty size, and size agreement.

`CaptionSet` becomes `READY` only in one PostgreSQL transaction that creates all cues, links the artifact metadata, completes the final stage/job/attempt, and stores the hash/count. Malformed output becomes `FAILED` and exposes no canonical cues or artifact metadata as READY.

## Durability and failures

Heartbeats and claims are tied to job, attempt, worker, type, workspace, and caption set. Every side effect and final commit checks ownership. Lease recovery preserves the expired attempt, resets caption stages, and publishes a new durable outbox event within configured attempt limits. A stale worker cannot finalize. Cancellation transitions both job and caption set to `CANCELLED`; cancellation wins expired-lease recovery.

Domain failures include `CAPTION_SOURCE_NOT_READY`, `TRANSCRIPTION_NOT_AVAILABLE`, `CAPTION_TIMELINE_INVALID`, `CAPTION_ARTIFACT_INVALID`, and `CAPTION_GENERATION_FAILED`.

## API and UI

- `POST /clip-render-sets/:renderSetId/clips/:clipId/captions`
- `GET /clip-render-sets/:renderSetId/clips/:clipId/captions`
- `GET /caption-sets/:id`
- `GET /caption-sets/:id/cues`
- `GET /caption-sets/:id/download`

All routes enforce workspace membership; mutation additionally requires an operating role. Downloads are temporary signed URLs. The development console displays caption state, language, cue count, duration, grouping version, and a VTT download action.

## Known limitations

Only WebVTT is canonical. There is no SRT, editor, styling, translation, caption burn-in, word highlighting, speaker layout, or automatic language correction. The baseline grouping uses transcript punctuation and pauses and does not attempt linguistic re-segmentation.

## Verification (2026-10-06)

- Focused Phase 1H: 13 passed (8 unit, 5 real-infrastructure integration).
- Full unit suite: 65 passed across 9 files.
- Full integration suite: 58 passed and 5 opt-in real-provider tests skipped across 11 files. PostgreSQL, Redis/BullMQ, and MinIO were real Docker services; the Phase 1H suite includes actual outbox-to-BullMQ delivery.
- Existing development database: all 9 migrations applied; no pending migrations.
- Fresh database: all 9 migrations applied from zero, including `20261006000100_phase_1h_caption_timeline`.
- `db:generate`, `db:validate`, typecheck, lint, and production build passed.

The skipped tests are the pre-existing opt-in real transcription/semantic/final-selection provider checks and are not Phase 1H caption tests.
