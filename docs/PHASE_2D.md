# Phase 2D — Production Runtime and Operations

## Outcome

Phase 2D adds a production-like deployment and operating boundary without changing product or media contracts. PostgreSQL remains canonical; Redis/BullMQ is delivery, S3-compatible storage holds private bytes, and SMTP remains an external at-least-once side effect.

## Runtime topology

`infrastructure/compose.production.yml` builds separate non-root API, web, worker, and migration images behind Caddy HTTPS. PostgreSQL, persistent Redis, and private MinIO are local production-like dependencies. Prometheus and Grafana are optional profile services. Ollama/ASR remain externally configured and are not embedded in the worker.

The worker image contains Debian FFmpeg/FFprobe with libass and `onnxruntime-node`. UltraFace is provisioned into a controlled model volume and verified against its pinned SHA-256 before worker startup. No model weights are committed.

## Health and shutdown

- API `/health/live` is process liveness. `/health/ready` checks configuration, PostgreSQL, Redis, and object storage. `/health/version` exposes only version, commit, and build timestamp.
- Worker port 3002 exposes liveness/readiness. Readiness additionally checks FFmpeg, FFprobe, and the configured model file. It does not call SMTP, ASR, or an LLM.
- API stops accepting traffic and closes dependencies within `SHUTDOWN_GRACE_PERIOD_MS` (default 30 seconds).
- Worker stops BullMQ intake first. It allows active work to finish inside the grace window, then terminates tracked media subprocesses and closes dependencies. Durable leases and fencing remain the recovery authority.

## Logging and metrics

Inbound requests receive a validated or generated `X-Request-Id`. Production request logs are JSON and redact authorization, cookies, credentials, tokens, and signed query strings. Route metrics use bounded templates, never raw UUID paths.

Protected Prometheus endpoints expose HTTP count/duration/status, processing-job/workflow state, queue depth, outbox backlog and age, email/quota state, worker readiness, and active media process count. Labels are bounded categories; user, workspace, project, workflow, job, email, filename, and error-message labels are forbidden. Prometheus and the single provisioned Grafana dashboard are optional.

## Maintenance

`pnpm maintenance:dry-run` is the default-safe inspection. `pnpm maintenance:run` enables deletion. Both are bounded by `MAINTENANCE_BATCH_SIZE` (default 500).

- Scratch: only the configured application scratch root is scanned. Symlinks, escaping paths, active attempts, and recent/unknown directories are retained. Default age is 24 hours.
- Orphans: only managed `workspaces/` object keys older than 72 hours are candidates. Canonical `VideoAsset` and `Artifact` references retain objects. Any database/storage error, or an active running attempt in the conservative command path, prevents deletion.
- Database retention: expired/revoked sessions and action tokens, terminal email deliveries and usage reservations, and published outbox rows are removed in bounded batches after typed retention periods. `UsageEvent`, projects, workflows, processing history, and canonical media are never deleted by this command.
- Orphan deletion does not change `STORAGE_BYTES`: by definition those bytes were absent from canonical accounting.

## Backup and restore

`scripts/backup-create.ps1` uses PostgreSQL `pg_dump` custom format and copies only canonical objects for an optional UUID workspace scope. It writes a manifest below ignored `.backups/`; no secret is persisted in source. `scripts/backup-restore-verify.ps1` restores to isolated PostgreSQL/MinIO state and verifies user/workspace/project/usage/artifact records and exact artifact SHA-256.

The executed scoped drill restored database `clip_restore_verify`, verified counts `4|4|2|1|1`, and verified one artifact hash. Backups are unencrypted locally; production backups require provider encryption, restricted IAM, retention, and coordinated database/object snapshots. Initial operational targets are daily backups, RPO 24 hours, and RTO 4 hours; these are targets, not SLAs.

## Verification evidence

- Production images built and the HTTPS stack reached healthy state.
- API readiness/version and protected metrics passed; Prometheus scraped API and worker; Grafana provisioned the dashboard.
- Worker container reported FFmpeg/FFprobe 5.1.9, libass filter availability, and completed real UltraFace ONNX inference on ten generated frames.
- API container loaded native Argon2 successfully.
- Actual Caddy HTTPS browser flow passed registration, Secure/HttpOnly/SameSite=Lax cookie, authenticated project access, logout, and login. Public `/api/metrics` was blocked.
- Unit: 111 passed. Integration: 97 passed, 10 explicitly opt-in provider tests skipped. Browser E2E: 6 passed. HTTPS E2E: 1 passed.

## Phase 2D.1 disruption and container acceptance

`pnpm test:disruption` executed all four drills against real PostgreSQL, Redis/BullMQ, MinIO, Mailpit, FFmpeg, and the production API/worker images:

- A worker received an actual container SIGTERM while FFmpeg was active. The grace deadline terminated media work, left the durable attempt recoverable, and a replacement worker completed exactly one canonical enhanced video/artifact through lease expiry, reconciliation, outbox, and BullMQ.
- MinIO was physically stopped during enhanced composition. API readiness became unhealthy, no false canonical READY state was committed, and after storage restoration an explicit bounded workflow retry completed with one canonical result.
- The API container restarted while a real enhanced-composition FFmpeg process was active. The worker continued from PostgreSQL state and the restarted API reconstructed the completed workflow and canonical clip.
- Mailpit was physically stopped before registration. `EmailDelivery` reached FAILED after bounded attempts, failure/retry metrics were observed, and after restoration the existing delivery became SENT with a success metric and one message in Mailpit.

The drills exposed and fixed three concrete defects. Forced shutdown previously allowed an interrupted FFmpeg processor to mark its job FAILED instead of leaving the attempt for lease recovery. Enhanced/final composition retry previously spread persisted profile metadata into a strict queue message, causing the outbox publisher to reject recovery delivery. The optimized migration image relied on undeclared/unsymlinked Prisma configuration dependencies. Regression coverage now validates email retry events and strict enhanced-composition retry payloads.

Runtime images now contain deployed production packages rather than the complete monorepo. Measured local image sizes changed as follows:

| Image | Before | Phase 2D.1 | Change |
|---|---:|---:|---:|
| API | 2,311,063,551 B | 1,881,114,498 B | -18.6% |
| Worker | 2,947,634,679 B | 2,437,239,826 B | -17.3% |
| Migration | 3,041,677,323 B | 816,074,137 B | -73.2% |
| Web | 405,124,171 B | 405,124,171 B | unchanged |

The remaining large worker footprint is principally FFmpeg/libass and ONNX Runtime/native binaries. The API still carries the full transitive production graph of the current monorepo packages. Further reduction should be measured and treated separately from correctness.

## Known limitations and readiness

Phase 2D/2D.1 is READY for the current single-host MVP boundary. Docker Compose is a staging topology, not high availability; provider services remain external, local backups are not encrypted, orphaned object bytes can remain after a hard failure before canonical finalization, and production recovery objectives remain targets rather than measured SLAs.
