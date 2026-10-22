# Phase 1A Implementation Notes

## Implemented boundary

Phase 1A implements only the synthetic durability proof. The modular monolith consists of a NestJS API, a jobs worker process, shared TypeScript packages, PostgreSQL/Prisma, Redis/BullMQ, and private S3-compatible storage. The small Next.js page is a development console, not the product dashboard.

## Clarifications to Phase 0

- `JobAttempt` is the implemented name for the retry-history entity described as `JobStageAttempt`. Phase 1A attempts cover the whole four-stage synthetic pipeline. Per-stage attempts can replace or extend this when real independently dispatched stages arrive in Phase 1B; no Phase 0 architectural behavior is contradicted.
- A job is initially persisted as `QUEUED` rather than briefly storing `CREATED`, because job creation and the pending outbox event are one atomic command. `CREATED` remains a legal prequeue state for future workflows.
- Stage modules are executed sequentially within one worker claim in Phase 1A. Stage state is durable, and the boundaries are suitable for future queue separation without deploying premature services.
- Local header authentication is deliberately isolated, requires a real user membership, and cannot start in production. A production identity provider remains a later decision.

## Idempotency and recovery

- PostgreSQL compare-and-set permits only one worker to claim a queued logical job.
- Unique constraints elect one stage row, attempt sequence, artifact type, and storage key.
- The result object and key are deterministic; artifact content is SHA-256 identified.
- Outbox publishing is at-least-once. A deterministic BullMQ ID suppresses replay while a queue record exists; database constraints and worker claims remain the final protection.
- Reconciliation resets stale `PUBLISHING` events and, for a queued job, returns a `PUBLISHED` event to `PENDING` if its BullMQ record is missing.
- Previous failed attempts remain immutable history. Explicit retry requeues the same logical job, resets only failed stages, increments a bounded retry counter, and writes a new outbox event.

## Phase 1A.1 worker leases

Every successful `QUEUED → RUNNING` claim creates a `RUNNING` `JobAttempt` in the same PostgreSQL transaction and assigns its ID to `ProcessingJob.currentAttemptId`. The attempt records `workerId`, `startedAt`, `heartbeatAt`, and `leaseExpiresAt`. The current attempt ID is the fencing token; Redis ownership is not authoritative.

`WORKER_LEASE_DURATION_MS` defaults to 30 seconds and `WORKER_HEARTBEAT_INTERVAL_MS` defaults to 10 seconds. Configuration requires the heartbeat interval to be at most half the lease duration. A heartbeat updates only a running attempt matching job ID, attempt ID, worker ID, current fencing token, and running job status.

Worker mutations are fenced. Stage start/completion, progress, artifact metadata, failure, cancellation, and final success use the current attempt ID in their database conditions. Before object storage writes, the worker checks that its lease is unexpired and that it remains current. A stale worker may repeat the deterministic object write after a long pause, but it cannot create a second canonical artifact or commit authoritative PostgreSQL state.

Running reconciliation is distinct from queued-message reconciliation. It finds a running or cancel-requested job whose current attempt lease has expired, then atomically:

- marks the expired attempt terminal with `WORKER_LEASE_EXPIRED`;
- clears the fencing token;
- resets only a running stage to pending and requeues through a new outbox event when recovery remains available;
- marks the job terminally failed when the configured retry limit is exhausted; or
- completes cancellation without creating a new outbox event when cancellation was already requested.

Phase 1A uses the existing `retryCount/maxRetries` budget for both explicit retry and lease-expiration recovery. This deliberately keeps one bounded policy: the initial attempt plus at most `MAX_JOB_RETRIES` requeues.

### Cancellation ordering

If cancellation changes `RUNNING` to `CANCEL_REQUESTED` first, stale recovery converges directly to `CANCELLED`. If recovery atomically changes `RUNNING` to `QUEUED` first, the API's compare-and-set cancellation reloads the job and cancels the queued state. In neither ordering can the stale attempt finalize because it no longer matches `currentAttemptId`.

### Verification status — 2026-10-03

Docker Desktop 4.91.0 provided a Docker 29.8.0 Linux/amd64 engine through the `desktop-linux` context. The Compose environment started real PostgreSQL 17, Redis 8, and MinIO services; all three container health checks passed, PostgreSQL accepted connections, Redis returned `PONG`, and the MinIO live endpoint returned HTTP 200.

Both Phase 1A migrations applied successfully to a fresh PostgreSQL volume. The real-infrastructure integration suite executed against PostgreSQL, Redis/BullMQ, and MinIO with 12 passed, 0 failed, and 0 skipped tests. This includes transactional job/outbox creation, queue delivery and replay, Redis-loss reconciliation, duplicate delivery, workspace isolation, cancellation, retry history, heartbeat ownership, expired-lease recovery, stale-worker fencing, cancellation versus recovery, bounded recovery, and canonical artifact uniqueness.

The first integration run exposed one cancellation-boundary defect: after an object-store write, the worker performed its generic claim check before consuming `CANCEL_REQUESTED`, leaving the job pending until lease reconciliation. The worker now checks and completes cancellation immediately after that side effect and before the fencing check. The targeted regression and the complete integration suite passed after the fix.

Final verification also passed six unit tests with no skips, strict TypeScript checking across all workspace projects, ESLint with zero warnings, Prisma migration deployment with no pending migrations, Prisma schema validation, and production builds for web, API, worker, and packages.

The former Docker Hub MinIO image references no longer resolved during verification. Compose now uses the official Quay image already present locally, does not force a registry refresh, and relies on the application's existing idempotent bucket creation instead of the unavailable `mc` initialization sidecar. A clean machine without that image still depends on obtaining an accessible S3-compatible development image; this is an infrastructure-distribution limitation, not a mocked test path.

## Cancellation

Queued jobs become `CANCELLED` immediately and pending stages are cancelled. Running jobs become `CANCEL_REQUESTED`; the worker checks at stage boundaries, including immediately after the object-store side effect, and transitions to `CANCELLED`. Final success uses a conditional update requiring `RUNNING` and no cancellation request, preventing a racing worker from overwriting cancellation.

## Known Phase 1A boundaries

- The S3 object write and PostgreSQL artifact row cannot be one transaction. Deterministic overwrite-safe keys and reconciliation-friendly metadata limit duplicates; orphan sweeping is deferred until uploads/media artifacts exist.
- Local auth is not production authentication.
- Outbox polling is intentionally small and single-batch; PostgreSQL locking can be strengthened with `SKIP LOCKED` if measured publisher contention requires it.
