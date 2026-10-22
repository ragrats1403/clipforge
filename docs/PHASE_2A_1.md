# Phase 2A.1 — Creator Journey Browser E2E Acceptance Closure

## Scope and result

Phase 2A.1 adds a browser-driven acceptance path for the Phase 2A product workflow. It adds no media phase, job system, production authentication, billing, or publishing. The deterministic run uses existing durable jobs with real PostgreSQL, Redis/BullMQ, MinIO, FFmpeg, FFprobe, and libass.

The canonical command is `pnpm test:e2e`. It verifies Docker Compose infrastructure, recreates only the dedicated `clip_e2e` database, applies all migrations, creates an isolated development identity/workspace, generates a six-second rights-safe audiovisual fixture, starts API/worker/web processes, runs Playwright Chromium, and terminates child processes. It never resets the ordinary `clip_platform` database. Traces, screenshots, and video are retained on failure.

## Browser journey

The `/projects` route lists durable workspace projects and creates projects. `/projects/:projectId` reconstructs its source, latest run, progress, and clips from the API. Upload uses normal signed PUT/finalize endpoints and attaches the resulting `VideoAsset`. The user invokes `Process Video` once; the browser calls no Phase 1 stage endpoint.

The primary verified journey creates a project, uploads/finalizes a generated MP4, waits for ingestion, starts `project-workflow-v1`, observes automatic orchestration, reviews a READY clip, previews through a fresh signed URL, and downloads the enhanced MP4. FFprobe verifies H.264, 1080×1920, and positive duration. Database postconditions verify READY lineage, artifact SHA-256, exact downloaded hash, and size. Reload verifies durable reconstruction.

A second browser journey enables a test-only deterministic transcription provider failure. The workflow reaches FAILED through the real worker path, the UI exposes Retry, and the existing authoritative job is retried before orchestration proceeds to a READY enhanced clip. The failure switch is rejected in production configuration and does not alter normal provider behavior.

The ordinary E2E uses deterministic transcription/semantic providers and center-fallback focus because it tests product workflow correctness, not AI quality. It selects one final clip for runtime; multi-clip fan-out remains integration-tested.

## Additional acceptance

- Concurrent duplicate starts reuse one fingerprinted workflow run.
- Concurrent reconciliation produces one canonical next resource/job.
- A coordinator replacement test leaves a canonical transcript READY, creates a new coordinator, reconciles active runs, and verifies candidate generation resumes without an in-memory wakeup.
- Cancellation, failed media-ingestion restoration, and workspace isolation remain covered by database-backed Phase 2A integration tests. Retry is additionally exercised through the browser with a real deterministic provider failure.
- PostgreSQL remains authoritative; BullMQ/Redis remains delivery only.

## Defects found

1. Project/workflow identity existed only in React memory. Minimal project routes now reload state from the API and expose accessible workflow controls.
2. Source readiness was not polled before a run existed. Attached sources now refresh until terminal ingestion state.
3. The `tsx` runtime did not reliably supply implicit Nest constructor metadata at the new Phase 2A boundary. Phase 2A injection is explicit.
4. Phase 1I generated one-based reframe keyframe sequences while Phase 1J/1K validators required zero-based sequences. Composition validators now accept any contiguous base while retaining timing, bounds, ordering, and lineage validation.
5. Consecutive Windows Playwright stacks could overlap asynchronous process-tree teardown. The E2E supervisor now waits for child-tree termination, and runs API/worker entry points without development file watchers.

## Known limitations

- The browser fixture renders one clip; repeated multi-clip media rendering is intentionally avoided.
- Ollama and face-model quality remain opt-in and are not part of deterministic product E2E.
- Development identity/query parameters are not production authentication.
- The deterministic failure injection is intentionally process-local and suitable only for single-worker development acceptance.

No Phase 2A.1 migration is required.

## Verification record — 2026-10-07

- `pnpm test:e2e`: 2/2 Chromium tests passed in isolated sequential stacks. The primary journey completed in 48.5 seconds; the retry journey completed in 35.4 seconds.
- `pnpm test`: 100/100 unit tests passed.
- `pnpm test:integration`: 84/84 executed tests passed; 10 explicitly opt-in real-provider tests were skipped.
- Focused Phase 2A integration: 7/7 passed.
- `pnpm db:generate`, `pnpm db:migrate`, and `pnpm db:validate`: passed; the normal database had no pending migrations.
- The isolated E2E database migrated successfully from zero through all 13 migrations.
- `pnpm typecheck`, `pnpm lint`, and `pnpm build`: passed.
- No E2E API, web, worker, Playwright, or FFmpeg listener remained after completion.
