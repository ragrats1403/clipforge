# Phase 1G — Durable final clip extraction

## Scope and result

Phase 1G turns a non-empty `READY` `FinalClipSelectionSet` into independently downloadable MP4 clips. It does not add captions, reframing, smart crop, vision, audio analysis, publishing, or a timeline editor.

**NO CAPTIONS YET. NO VERTICAL REFRAMING YET. NO SMART CROP YET.**

The durable flow is:

`POST render` → PostgreSQL `ClipRenderSet` + job + outbox → BullMQ → leased worker → verified source download → sequential FFmpeg extraction → FFprobe validation → private storage → atomic clip/artifact persistence → `READY`.

## Domain and lineage

- `ClipRenderSet` records the immutable selection input, source asset, render/profile/extraction versions, configuration fingerprint, counts, FFmpeg version, and lifecycle.
- `RenderedClip` records selection/artifact lineage, requested timestamps, observed media metadata, actual SHA-256, size, and encode duration.
- `Artifact.artifactKey` defaults to `canonical`. Existing jobs retain that key; render jobs use the selection ID so one job can safely own several `FINAL_CLIP_VIDEO` artifacts.
- The fingerprint includes selection fingerprint, source SHA-256, versions, and the complete profile. Identical requests reuse one set/job.

## Canonical rendering

Profile `clip-render-profile-v1` uses H.264 (`libx264`), CRF 22, `fast`, `yuv420p`, AAC 160k/48 kHz, MP4 fast-start, metadata removal, aspect-ratio preservation, even dimensions, and a configurable 1920-pixel ceiling.

Extraction `accurate-filter-trim-v1` uses `trim`/`atrim` and rebases timestamps to zero. It decodes and encodes rather than using keyframe-dependent stream copy. Audio-less sources remain valid video-only MP4s.

The frame policy is the first decoded frame whose presentation timestamp is at or after the requested semantic start. The semantic timestamps remain immutable; video frame cadence and audio encoder granularity mean the media duration is validated within 250 ms rather than promised at mathematically exact milliseconds. FFmpeg autorotation remains enabled, so display-matrix rotation is baked through the filter/output path; the stored rendered width and height are the observed post-render dimensions.

Primary video and primary audio are explicitly mapped. Subtitle, data, attachment, and secondary audio streams are excluded. Mono input is not deliberately expanded to stereo. Output container/video/audio start times must remain near zero, and observed audio/video stream durations must remain aligned within twice the normal duration tolerance.

## Validation and security

- Workspace authorization is enforced before requests and signed downloads.
- Source and selection must be `READY`; selection must be non-empty; ranges must be ordered and within inspected duration.
- The original is downloaded once per attempt and its SHA-256 is verified before FFmpeg.
- FFmpeg/FFprobe run without a shell, with fixed arguments, timeout, cancellation, and bounded logs.
- Every output is probed and must be a bounded MP4 with one H.264/yuv420p video stream, at most one AAC stream, even bounded dimensions, and duration within tolerance.
- FFmpeg receives the configured byte ceiling through `-fs`; FFprobe enforces the same bound before persistence.
- Objects are private; short-lived signed URLs are issued only for clips in a `READY` set.

## Durability and idempotency

The worker atomically claims work, creates an owning attempt, heartbeats its lease, and fences mutations by current attempt. Ownership is checked before every render and upload. A stale attempt can at worst overwrite the same deterministic object, but cannot persist metadata or finalize.

Cancellation is checked at stage boundaries. Reconciliation resets render stages and creates a durable outbox event, or fails the set when retry limits are exhausted. Manual retry also restores `BUILDING` and uses the outbox.

Object key: `workspaces/{workspaceId}/clip-renders/{renderSetId}/{selectionId}.mp4`.

The final transaction upserts artifacts/clips, completes the final stage, and marks the job/set successful together. Attempt scratch directories are always removed. Failed uploads may remain until future orphan cleanup; deterministic keys keep retry behavior safe.

## API and development UI

- `POST /final-selection-sets/:id/renders`
- `GET /final-selection-sets/:id/renders`
- `GET /clip-render-sets/:id`
- `GET /clip-render-sets/:id/clips/:clipId/download`

The development console can request, poll, and preview a rendered clip through an authorized signed URL.

## Verification

The rights-safe fixtures are generated locally with FFmpeg and stored in MinIO. Tests cover an audio/landscape source, a portrait video-only source, a non-keyframe start at 1.250 seconds, zero-based output timestamps, duration and A/V alignment, source-hash mismatch, malformed output, complete-set failure after a later encode fails, duplicate API/delivery behavior, real Redis/BullMQ delivery, signed access/isolation, lease recovery/fencing, and cancellation of an active real FFmpeg process.

Successful implementation checks before the final regression:

- `pnpm db:generate`; `pnpm db:validate`; `pnpm db:migrate`
- Targeted real integration: 11 passed
- Complete integration suite: 53 passed, 5 opt-in provider tests skipped
- Unit suite: 57 passed, including 6 render tests

## Development performance sample

On the local verification host, a 5,000 ms 640×360 H.264/AAC range encoded in 1,720 ms (about 2.9× real time) and produced a 630,196-byte MP4. This is a fixture-level observation, not a general benchmark; RenderedClip.encodeDurationMs, requested/actual duration, dimensions, and output bytes preserve the per-clip diagnostics.

## Known limitations

- Clips render sequentially per job to bound resource pressure.
- Aspect ratio is preserved; portrait reframing is later scope.
- Filter-accurate trimming may decode from the beginning of a long source. A measured coarse-seek optimization can be added later without changing canonical timestamps.
- Duration validation is container-level and allows encoder/frame granularity.
- Deterministic orphan objects from failed attempts require future lifecycle cleanup.
