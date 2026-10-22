# Phase 1C — Durable Word-Timed Transcription

## Implemented boundary

Phase 1C adds durable transcription for a `READY` Phase 1B media asset. The verified flow is:

`READY VideoAsset → ProcessingJob/outbox → BullMQ → fenced worker attempt → mono 16 kHz FLAC → TranscriptionProvider → validation/normalization → Transcript/segments/words → READY`

This phase does not implement highlight detection, clip selection, captions, transcript editing/search, diarization, forced alignment, billing, publishing, or production authentication.

## Domain model and lifecycle

- `Transcript` is the versioned canonical interpretation of one exact source and transcription configuration. It stores workspace/asset lineage, source and audio hashes, provider/model/version, normalization version, language, duration, timestamp provenance, canonical text, counts, failure state, and finalization time.
- `TranscriptSegment` stores ordered provider-independent timed phrases. `(transcriptId, index)` is unique.
- `TranscriptWord` stores ordered genuine timed tokens and optional confidence/speaker fields. `(transcriptId, index)` is unique; confidence is never fabricated.
- `ProcessingJob`, `JobStage`, and `JobAttempt` remain the execution history. A separate provider-run hierarchy was deliberately not added.
- `TRANSCRIPTION_AUDIO` reuses `Artifact` for the private canonical provider input.

Transcript lifecycle is `BUILDING → READY | FAILED | CANCELLED`. Only `READY` transcripts expose word or segment pages. Persistence of segments, words, and transcript metadata is transactional while the transcript remains `BUILDING`; finalization atomically succeeds the job and advances the transcript to `READY`. A finalized transcript is never updated by the normal processing path.

## Identity and idempotency

The SHA-256 transcript fingerprint covers workspace, asset identity, source SHA-256, provider, model, normalization version, and the `flac-mono-16k-v1` audio profile. Source SHA plus a versioned deterministic extraction profile identifies the expected canonical audio before extraction; the actual extracted-audio SHA-256 is computed from bytes and persisted on the transcript and artifact. Changing source, provider, model, material normalization, or extraction profile therefore creates a new lineage.

The fingerprint is unique. Repeated identical requests return the same transcript and active/completed job. Duplicate queue deliveries lose the database claim compare-and-set. `TRANSCRIPTION_AUDIO` also uses deterministic storage keys and the existing `(videoAssetId, artifactType)` uniqueness boundary, so retry/recovery elects one canonical artifact.

## Request eligibility and API

`POST /media/:assetId/transcriptions` requires workspace write access, a workspace-owned `READY` asset, a source hash, `ffprobe-v1` metadata, and at least one audio stream. No-audio input is rejected synchronously with `USER_MEDIA_UNSUPPORTED` (HTTP 422) and no impossible job is enqueued.

Other endpoints are:

- `GET /media/:assetId/transcriptions`
- `GET /transcripts/:transcriptId`
- `GET /transcripts/:transcriptId/segments?after=<index>&limit=<n>`
- `GET /transcripts/:transcriptId/words?after=<index>&limit=<n>`

All reads are workspace-scoped. Word and segment pages use a stable increasing index cursor, cap the requested limit at `TRANSCRIPT_PAGE_MAX`, and reject non-`READY` transcripts with `TRANSCRIPT_NOT_READY`; partial `BUILDING` data is never presented as canonical output.

## Durable job and canonical audio

`TRANSCRIPTION` uses the existing transactional job/outbox, queue, lease, heartbeat, reconciliation, retry, and cancellation machinery. Its stages are `VALIDATE_SOURCE`, `EXTRACT_AUDIO`, `TRANSCRIBE`, `NORMALIZE_TRANSCRIPT`, `PERSIST_TRANSCRIPT`, and `FINALIZE_TRANSCRIPT`.

FFmpeg extracts lossless FLAC, one channel, 16 kHz, compression level 8, with video discarded. Extraction streams through files rather than buffering whole media in memory. The worker calculates SHA-256 from the FLAC bytes and uploads it privately to a deterministic key tied to workspace, asset, source hash, and extraction version. Each attempt uses isolated scratch space and removes it in `finally`.

## Provider abstraction and implementations

`TranscriptionProvider` exposes provider/model identity, word-timestamp and language-detection capabilities, supported audio types, and an abort-aware `transcribe` operation. Vendor HTTP payloads do not leave the adapter.

Two providers exist:

- `DeterministicTranscriptionProvider` supplies repeatable word-timed fixture data for development and automated orchestration tests. Configuration validation rejects it in production.
- `WhisperHttpTranscriptionProvider` sends the canonical FLAC to a server-controlled Whisper-compatible HTTP endpoint, requests verbose JSON word timestamps, applies an outbound timeout, recognizes rate limiting, bounds responses to 5 MB, validates JSON with a strict schema, and never logs the API key or request/response body.

The HTTP adapter is implemented but no local or external ASR runtime was configured during Phase 1C verification. Real semantic ASR accuracy and endpoint compatibility are therefore **not verified**. Automated success proves orchestration and canonical data handling only.

## Word timestamps and normalization

Canonical timestamps are integer milliseconds. Provider seconds are rounded to the nearest millisecond. Both words and segments must be nonempty, ordered by start time, nonnegative, have `endMs > startMs`, and remain within source duration plus an explicit 500 ms provider-rounding tolerance. Confidence, when present, must be finite and between zero and one. Invalid results fail with `PROVIDER_RESPONSE_INVALID`.

Word timing provenance is `PROVIDER_WORD_TIMESTAMPS`. Segment-only output is rejected; Phase 1C never distributes segment duration across words and does not implement forced alignment. Provider token text is normalized to Unicode NFC with internal whitespace collapsed. Apostrophes, hyphens, punctuation, currency/percentage characters, and non-ASCII scripts are retained. Canonical text is built from normalized segment text; timed segment/word rows remain authoritative.

Language tags normalize underscore to hyphen and valid simple BCP-47-like tags to lowercase. Missing or malformed language is represented as `und`; English is not assumed.

## Failure classification

The implemented stable transcription codes are `USER_MEDIA_UNSUPPORTED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_RATE_LIMITED`, `PROVIDER_RESPONSE_INVALID`, `TRANSCRIPTION_FAILED`, and `CANCELLED`. User-visible/persisted messages are bounded. Credentials, signed URLs, complete transcripts, local paths, and raw provider payloads are not logged.

## Leasing, fencing, cancellation, and recovery

The current attempt ID is the PostgreSQL fencing token. Claiming, heartbeats, stage transitions, artifact metadata, transcript persistence, finalization, and terminal job state are conditional on the current running attempt and ownership. Heartbeat timers continue while FFmpeg or provider work is awaited. A recovered stale worker may finish local or external work, but it cannot upload authoritatively, replace canonical rows, advance a stage, or mark the transcript/job successful.

Cancellation polling aborts active FFmpeg/provider work where supported. Cancellation intent is consumed transactionally into cancelled job, pending/running stages, attempt, and transcript. If a provider ignores abort, fencing still prevents its late response from becoming canonical.

An expired attempt is retained as `FAILED` with `WORKER_LEASE_EXPIRED`. Reconciliation either consumes pending cancellation or requeues through the durable outbox, subject to the existing bounded `maxRetries`. A replacement worker reconstructs input from PostgreSQL and private object storage; prior scratch data is never required. Successful earlier stages may be skipped, while required provider/normalization state is reconstructed safely.

## Configuration and limits

Required settings are centralized in `@clip/config`: `TRANSCRIPTION_PROVIDER`, `TRANSCRIPTION_MODEL`, `TRANSCRIPTION_TIMEOUT_MS`, and `TRANSCRIPT_PAGE_MAX`; the HTTP adapter additionally uses server-controlled `TRANSCRIPTION_ENDPOINT` and optional `TRANSCRIPTION_API_KEY`. Lease interval validation remains shared with other jobs.

Phase 1C does not implement chunking. The provider capability contract can advertise a duration limit, but this version relies on the configured endpoint's accepted input duration/size and the Phase 1B source-duration limit. Multi-hour behavior must not be claimed until a provider-specific limit or a separately tested chunking design is added.

## Verification performed

Verification on 2026-10-03 used Docker Desktop's Linux engine with real PostgreSQL 17, Redis 8/BullMQ, and MinIO, plus installed FFmpeg/FFprobe 9.0.2. The complete integration suite passed 25/25 tests across Phase 1A, Phase 1B, and Phase 1C. Phase 1C contributed seven consolidated real-infrastructure tests covering all required cases: eligibility/authorization, no-audio rejection, FLAC characteristics and SHA-256, deterministic provider execution, transcript/segment/word persistence, Unicode/punctuation, bounded reads, duplicate request/delivery, cancellation, provider errors, segment-only and malformed timing rejection, stale recovery/fencing, and one canonical result.

Unit tests cover lifecycle transitions, fingerprints, timestamp conversion/validation, ordering, canonical text, Unicode/punctuation, and rejection of fabricated word timing. The full non-integration suite passed 17/17 tests. Typecheck, lint, Prisma generation/validation, all package builds, existing-database migration, and a zero-to-current migration of all four migrations into a fresh temporary PostgreSQL database passed.

`INFRASTRUCTURE VERIFIED` and the tested real-provider boundary are both true for the implementation described below. This is a compatibility smoke test, not an ASR benchmark or a claim about other providers.

## Real-provider compatibility verification

On 2026-10-03 the existing `WhisperHttpTranscriptionProvider` was exercised against `fedirz/faster-whisper-server:latest-cpu` (image digest `sha256:760e5e43d427dc6cfbbc4731934b908b7de9c7e6d5309c6a1f0c8c923a5b6030`). The service uses Faster-Whisper behind an OpenAI-compatible API. It ran locally in Docker on port 8000 with its Hugging Face cache in an external Docker volume; neither model weights nor fixture binaries were added to the repository.

The successful model was `Systran/faster-whisper-base.en`. The external prerequisites are Docker, access to pull the service image and model on first use, and configuration equivalent to:

```text
TRANSCRIPTION_PROVIDER=whisper-http
TRANSCRIPTION_ENDPOINT=http://127.0.0.1:8000/v1/audio/transcriptions
TRANSCRIPTION_MODEL=Systran/faster-whisper-base.en
```

The verified request was multipart `POST /v1/audio/transcriptions` with `file`, `model`, `response_format=verbose_json`, and `timestamp_granularities[]=word`. Authentication was omitted because this local service does not require it; the adapter continues to send a bearer token when configured. The response contained `language`, `text`, top-level `segments`, and top-level `words`; timestamps were floating-point seconds and were normalized to integer milliseconds. Unknown response properties remained confined to the adapter boundary.

The rights-safe fixture was locally synthesized speech in an approximately 14-second MP4: “Today we are testing a real speech recognition service. The quick brown fox jumps over the lazy dog. Word timestamps should follow the spoken sentence.” The normal worker extracted the canonical mono 16 kHz FLAC and sent it through the existing adapter. The resulting transcript was `READY` with language `en`, three segments, and 26 words. Canonical text was recognizably correct and retained sentence punctuation; the only benign wording variation was splitting “timestamps” into “time stamps.” Word times covered 0–10.56 seconds in chronological order and roughly followed the spoken phrases and pauses.

The smaller `Systran/faster-whisper-tiny.en` model was also inspected directly. It returned genuine words, but one word had zero duration. The canonical validator correctly rejected that timing shape; validation was not weakened to accommodate it. `base.en` returned positive-duration timings throughout.

No production adapter compatibility change was required. An opt-in real-provider integration test was added and runs only when `REAL_ASR_FIXTURE_VIDEO`, `REAL_ASR_ENDPOINT`, and `REAL_ASR_MODEL` are supplied. It verifies the complete durable path, canonical FLAC properties, persisted timing invariants, readable text, and workspace isolation. A real service request with an unsupported model returned HTTP 500 and was mapped to bounded `TRANSCRIPTION_FAILED` without persisting or exposing the provider response body.

## Known limitations

- Compatibility is verified only for the pinned Faster-Whisper Server image and `Systran/faster-whisper-base.en`; other OpenAI-compatible servers may vary in optional fields, authentication, or error status behavior.
- The smoke test establishes recognizable output and plausible timing, not benchmark-grade accuracy or word-error-rate performance.
- Transcription is synchronous at the provider-adapter boundary and does not persist external provider operation IDs.
- Chunking, forced alignment, diarization, language override, and user transcript correction are deferred.
- The 5 MB HTTP response bound is fixed in the adapter rather than separately configurable.
- One canonical `TRANSCRIPTION_AUDIO` artifact currently exists per asset for extraction profile v1. Supporting simultaneous extraction profiles will require evolving that uniqueness key.
- Development requires valid absolute FFmpeg/FFprobe configuration when the binaries are not on `PATH`.
