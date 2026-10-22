# Phase 1B — Durable Media Ingestion

## Implemented boundary

Phase 1B adds direct private upload, source verification, streamed SHA-256 hashing, FFprobe inspection, media validation, one browser proxy, one thumbnail, and authorized signed delivery. It does not add transcription, AI analysis, captions, reframing, imports, publishing, billing, or production authentication.

The verified Phase 1A PostgreSQL job/outbox, BullMQ delivery, lease/heartbeat, reconciliation, fencing, cancellation, and bounded-recovery model remains authoritative. `MEDIA_INGESTION` is another job type on the existing queue and sequential worker profile.

## Media domain model

- `VideoAsset` is the durable source identity, independent of jobs. It owns the opaque source key, declared and observed size, display filename, content type, SHA-256, lifecycle, rejection/failure reason, creator, and workspace.
- `MediaMetadata` is immutable canonical normalized probe data for `(videoAssetId, inspectionVersion)`. Phase 1B uses `ffprobe-v1` and binds it to the source SHA-256.
- Existing `Artifact` rows represent `MEDIA_PROXY` and `MEDIA_THUMBNAIL`. They include workspace, source asset, producer job, source hash, output hash, storage key, and `media-v1` processing version.
- `ProcessingJob.videoAssetId` is unique in Phase 1B, making one canonical ingestion job per source asset. Retry/recovery creates attempts, not duplicate ingestion jobs.

Asset transitions are explicit: `PENDING_UPLOAD → UPLOADED → INSPECTING → READY | REJECTED | FAILED`. Cancellation during inspection records `FAILED` with `INGESTION_CANCELLED`, because Phase 1B intentionally did not introduce a separate asset cancellation state.

## Upload lifecycle and storage

1. An authorized writer calls `POST /media/uploads` with filename, allowlisted content type, and byte size.
2. The API validates size/type, sanitizes the filename for display only, creates a `PENDING_UPLOAD` asset, and signs a short-lived PUT for `workspaces/{workspaceId}/media/{assetId}/source`.
3. The browser uploads directly to private S3-compatible storage with the required content type.
4. `POST /media/{assetId}/finalize` heads the expected object and requires exact declared size, configured size limit, matching content type, current authorization, and pending state.
5. One transaction advances through `UPLOADED`, creates the queued ingestion job and seven stages, advances the asset to `INSPECTING`, and creates `media.ingestion.queued.v1` in the outbox.
6. Repeated finalize calls return the same asset/job and create no additional outbox events.

Signed URLs are capabilities minted only after workspace-scoped authorization. URLs are never persisted. User filenames never influence object keys.

## Worker pipeline

Stages are `VALIDATE_OBJECT`, `HASH_SOURCE`, `INSPECT_MEDIA`, `VALIDATE_MEDIA`, `GENERATE_PROXY`, `GENERATE_THUMBNAIL`, and `FINALIZE_MEDIA`.

The worker creates a unique per-attempt directory below `MEDIA_TEMP_DIR`, downloads the source as a stream, hashes the local file as a stream, and removes the complete directory in `finally` on success, rejection, cancellation, or technical failure. Recovery never depends on a prior worker's local files.

FFmpeg and FFprobe availability is checked before the worker reports startup. Processes use explicit executable/argument arrays with `shell: false`, hidden windows, no stdin, bounded captured output, configured timeouts, and abort-driven termination. Full probe payloads and local paths are not logged.

## Inspection and validation

FFprobe output is parsed through a bounded typed contract; raw output is not canonical data. Persisted fields include container, duration, bitrate, size, stream counts, primary codecs, dimensions, aspect ratio, rational frame rate, pixel format, sample rate, channel count, rotation, and stream duration.

Permanent user-media rejection includes unreadable/malformed probe output, no video stream, nonpositive or excessive duration, excessive size, invalid frame rate, and dimensions below 16 pixels or above 16384 pixels. These produce `VideoAsset.REJECTED` with a bounded stable code and a failed job/stage without crashing the worker. Tool/storage/resource failures produce `VideoAsset.FAILED`.

S3 ETags are never treated as content hashes. The source SHA-256 is computed from streamed bytes and bound to metadata plus derived artifact lineage.

## Proxy and thumbnail

The proxy is MP4 with H.264 video, optional AAC audio, `yuv420p`, CRF 28, `veryfast`, fast-start metadata, and maximum 1280×720 dimensions while preserving aspect ratio and never upscaling. FFmpeg's normal autorotation behavior preserves orientation.

The JPEG thumbnail is scaled within 640 pixels wide and is taken deterministically at 10% of duration, clamped below the media end. Derived keys are deterministic under the source hash and processing version:

`workspaces/{workspaceId}/media/{assetId}/{sourceSha256}/v1/{proxy.mp4|thumbnail.jpg}`

Database uniqueness on `(videoAssetId, artifactType)` and storage-key uniqueness elect one canonical artifact.

## Fencing, cancellation, and recovery

Media attempts use the same durable `currentAttemptId` fencing token. Object validation, source-hash persistence, metadata, uploads, artifact rows, stage/progress changes, `READY`, and final job success require the current running attempt. A stale worker may finish local computation, but cannot upload authoritatively, persist artifacts, or finalize the asset/job.

Heartbeats run on timers while child processes execute. A separate cancellation poll aborts active FFmpeg/FFprobe work. Cancellation intent is consumed transactionally into job/stage/attempt cancellation, marks the asset with `INGESTION_CANCELLED`, and scratch cleanup still executes. Final success requires `RUNNING`, the current attempt, and no cancellation request.

Expired media attempts use existing reconciliation. The expired attempt remains failed with `WORKER_LEASE_EXPIRED`; the running stage resets; the job requeues through a new durable outbox event; the next worker reconstructs from storage/database. Existing bounded `retryCount/maxRetries` applies.

## API and development UI

- `POST /media/uploads`
- `POST /media/:assetId/finalize`
- `GET /media/:assetId`
- `GET /media/:assetId/source-url`
- `GET /media/:assetId/artifacts`
- `GET /media/:assetId/artifacts/:artifactId/download-url`

The development UI can select a supported video, upload directly, finalize, refresh metadata/job state, play the proxy, and display the thumbnail. It remains a proof console, not the product dashboard.

## Verification and known limitations

Automated fixtures are generated at test time with FFmpeg and are not committed. Real integration tests use PostgreSQL, Redis/BullMQ, MinIO, FFmpeg, and FFprobe. They cover successful ingestion, authorization, hashing, normalized metadata, proxy/thumbnail persistence, signed URLs, fake-MP4 rejection, duplicate finalize/delivery, worker loss during proxy generation, stale-worker fencing, cancellation, and uniqueness.

- Upload is a single signed PUT, not multipart/resumable; multipart is deferred until source sizes require it.
- Phase 1B allowlists declared content types but relies on FFprobe for actual media validation; dedicated magic-byte and malware scanning remain future hardening.
- Output media verification currently relies on successful FFmpeg completion plus deterministic generation; a separate post-encode FFprobe validation stage is deferred.
- Scratch cleanup after an ungraceful process death relies on external/operational cleanup; no sweeper is added yet.
- The local MinIO server still uses a cached official Quay image because forced registry refresh returned authorization failures on this host.
