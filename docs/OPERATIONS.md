# Operations Runbook

## Diagnose service health

Use `/health/live` for process life and `/health/ready` for serving readiness. A live-but-unready API during PostgreSQL/Redis/MinIO outage is expected. Worker readiness additionally requires FFmpeg, FFprobe, and the pinned model. SMTP and AI-provider availability are not readiness dependencies.

Correlate an HTTP failure with `X-Request-Id`; correlate durable work using processing job and attempt IDs in structured JSON logs. Never paste cookies, token URLs, credentials, or signed URLs into tickets.

## Restart

Restart API behind the proxy only after another ready instance exists where available. Stop workers gracefully; they stop new claims, drain until the configured deadline, then terminate tracked media processes. If a worker dies, wait for its lease to expire and run/observe reconciliation. PostgreSQL ownership and attempt fencing—not Redis—prevent stale finalization.

The forced worker path intentionally exits immediately after the shutdown deadline aborts tracked media. It must not translate operator shutdown into a terminal business failure; the still-RUNNING durable attempt is recovered after lease expiry. Validate this boundary locally with `pnpm test:disruption`, which uses short test-only timing without changing normal lease defaults.

## Backlog and failed work

Inspect the Grafana operations dashboard or internal metrics for `clip_outbox_oldest_pending_age_seconds`, `clip_queue_jobs`, `clip_processing_jobs`, and `clip_workflow_runs`. Diagnose the first authoritative failed stage in PostgreSQL before retrying. Do not delete queue entries as a repair for canonical state.

## Redis outage

Keep PostgreSQL/API state intact. Restore Redis, then confirm the outbox/reconciler republishes pending work and queue depth drains. Never reconstruct canonical status from Redis.

## MinIO/S3 outage

Mark media service degraded, restore storage, and retry through existing job rules. A job must not become READY before object existence/hash validation and atomic database finalization. If metadata/storage diverge, stop cleanup and investigate; never delete speculatively.

Composition retries publish only the versioned canonical queue fields. Persisted render/presentation profile metadata is not copied wholesale into strict queue messages.

## SMTP outage

Account token state and `EmailDelivery` remain durable. Restore SMTP and allow bounded delivery retries. Watch email status metrics and logs by delivery identifier; never log recipients as metric labels or expose raw token URLs.

The worker exports bounded `clip_email_delivery_events_total` results (`attempt`, `failure`, `retry`, `success`) by email purpose. These are operational events, not proof of recipient inbox delivery.

## Maintenance

Always preview first:

```powershell
pnpm maintenance:dry-run
pnpm maintenance:run
```

The execute command is destructive. Review structured candidate counts, dependency health, prefix, grace periods, and batch limit. If PostgreSQL or object storage cannot establish truth, stop; the command is designed to retain data on uncertainty.

## Backup and restore drill

```powershell
powershell -ExecutionPolicy Bypass -File scripts/backup-create.ps1 -WorkspaceId <uuid>
powershell -ExecutionPolicy Bypass -File scripts/backup-restore-verify.ps1 -BackupPath .backups\<timestamp>
```

Store production backups encrypted in a private account separate from the application failure domain. Coordinate PostgreSQL and object snapshots, record their restore point, and regularly restore into an isolated environment. A backup is not verified merely because a dump file exists.

On Oracle staging, `bash scripts/backup-oracle.sh` writes a PostgreSQL custom-format dump, a private MinIO mirror, and a manifest below `/opt/clip-app/backups`. It retains seven days locally. Move backups to encrypted storage outside the VM and continue to use an isolated restore verification; a local mirror alone is not disaster recovery.

## Secret rotation

Rotate database, Redis/storage, SMTP/provider, metrics, session/action-signing, and proxy credentials through the deployment secret manager. Use overlap/key-versioning where the protocol supports it. Rotation of session/action signing material can invalidate active sessions or links; schedule and communicate it. Rebuild only for public build-time values, never to embed secrets.

## Incident priorities

1. Prevent new unsafe mutations by removing readiness/traffic.
2. Preserve PostgreSQL and object evidence.
3. Identify affected workspace/job via bounded identifiers.
4. Restore the failed dependency.
5. Reconcile from PostgreSQL, verify exactly one canonical artifact, and confirm usage state.
6. Record timeline, impact, recovery, and follow-up without customer content.
