# AI Video Clipping Platform

This repository currently implements Phase 1A: a synthetic, durable background-job path used to validate the platform foundation before any real video processing is added.

Implemented flow:

`API → PostgreSQL job/outbox → BullMQ → worker stages → private S3-compatible JSON artifact → PostgreSQL completion`

No video upload, FFmpeg, transcription, AI analysis, captioning, reframing, publishing, billing, or production identity is implemented yet.

## Prerequisites

- Node.js 24 LTS
- pnpm 11.19 or compatible 11.x
- Docker with Linux containers and Docker Compose

## Setup

```powershell
Copy-Item .env.example .env
pnpm install
pnpm infra:up
pnpm db:generate
pnpm db:migrate
pnpm db:seed
```

The checked-in credentials are intentionally local-development values. Never reuse them outside local/test environments and never commit `.env`.

### Provision a real local/staging owner account

The administrative provisioner creates or reconciles one normal authenticated user, a personal workspace with an `OWNER` membership, verified-email state, and a versioned high development quota policy. It uses the production Argon2id password path and creates no authentication or quota bypass.

```powershell
$env:CLIPFORGE_OWNER_EMAIL="you@example.com"
$env:CLIPFORGE_OWNER_PASSWORD="<enter a strong password locally>"
$env:CLIPFORGE_OWNER_DISPLAY_NAME="Your Name"
pnpm account:provision-owner
Remove-Item Env:CLIPFORGE_OWNER_PASSWORD
```

The command is idempotent. Re-running it reconciles the same user, earliest existing owner workspace, membership, and quota policy. Supplying a different password replaces its Argon2id hash and revokes active sessions. Never store these values in committed environment files. Under `NODE_ENV=production`, an administrator must explicitly set `CLIPFORGE_ALLOW_PRODUCTION_PROVISIONING=true`; this is a controlled staging/admin command, not a public endpoint.

The seed creates `dev-user-a` and `dev-user-b` with separate workspaces. Query workspace IDs with Prisma Studio or PostgreSQL, then use them in the development console. Development header authentication is rejected when `NODE_ENV=production`.

## Run

In separate terminals:

```powershell
pnpm dev:api
pnpm dev:worker
pnpm dev:web
```

- Web console: `http://localhost:3000`
- API: `http://localhost:3001`
- OpenAPI UI: `http://localhost:3001/openapi`
- MinIO console: `http://localhost:9001`

The development API requires `x-dev-user-id` and `x-workspace-id`. The workspace ID is treated only as a requested context; every operation verifies that the authenticated user is an active member.

## API

- `POST /jobs/synthetic`
- `GET /jobs/:jobId`
- `GET /jobs/:jobId/stages`
- `POST /jobs/:jobId/cancel`
- `POST /jobs/:jobId/retry`
- `GET /jobs/:jobId/artifacts`
- `GET /jobs/:jobId/artifacts/:artifactId/download-url`
- `GET /health`
- `GET /ready`

Example request:

```powershell
$headers = @{ 'x-dev-user-id' = 'dev-user-a'; 'x-workspace-id' = '<workspace-uuid>' }
$body = @{ message = 'hello'; repeat = 3 } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:3001/jobs/synthetic -Headers $headers -ContentType application/json -Body $body
```

Set `failOnce: true` to exercise a failed first attempt followed by explicit retry.

## Verification commands

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm db:validate
```

Integration tests intentionally use real local PostgreSQL, Redis, and MinIO. Start infrastructure and apply migrations first. They cover job/outbox creation, real queue delivery, artifacts, duplicate logical delivery, failure/retry, queued/running cancellation, cross-workspace denial, outbox replay, and Redis-message loss/reconciliation.

## Durability model

- Job, stages, attempts, artifacts, and outbox are authoritative in PostgreSQL.
- Job creation and its initial outbox event commit in one transaction.
- The publisher claims outbox records with compare-and-set, publishes ID-only messages, and safely returns failed publications to pending.
- Reconciliation resets stale publisher claims and republishes missing BullMQ messages for queued jobs.
- Worker processing begins only after an atomic `QUEUED → RUNNING` claim.
- The claim transaction creates a running attempt, records its worker, and installs its ID as the job's fencing token.
- Healthy workers refresh a configurable durable lease. The heartbeat interval must be no more than half the lease duration.
- Reconciliation fences expired attempts and either requeues through the outbox, cancels a pending cancellation, or terminally fails an exhausted job.
- Unique `(jobId, stageKey)`, `(jobId, attemptNumber)`, and `(jobId, artifactType)` constraints prevent duplicate business results.
- Artifact keys derive from workspace, job, and SHA-256 content hash.
- Cancellation intent is durable and checked at every stage boundary. Finalization requires the job still be `RUNNING` with no cancellation request.

Lease defaults are `WORKER_LEASE_DURATION_MS=30000` and `WORKER_HEARTBEAT_INTERVAL_MS=10000`. `MAX_JOB_RETRIES` bounds both explicit retries and automatic expired-lease recoveries in Phase 1A.

## Troubleshooting

- `docker ... pipe ... not found`: start Docker Desktop and wait for the Linux engine, then run `pnpm infra:up` again.
- Port collision: stop the conflicting PostgreSQL/Redis/MinIO instance or change Compose and matching environment URLs together.
- Prisma cannot connect: confirm `docker compose -f infrastructure/docker-compose.yml ps` reports PostgreSQL healthy and `.env` matches `.env.example`.
- Readiness fails while liveness succeeds: inspect PostgreSQL, Redis, and MinIO health; `/ready` checks all three without mutating them.
- A queued job is not delivered: ensure the worker is running. Its reconciliation loop republishes a missing Redis delivery from the PostgreSQL outbox.

Stop local infrastructure with `pnpm infra:down`. Persistent development volumes are retained.

## Local semantic-model verification

Install official Ollama, then run `pnpm semantic:ollama:verify`. The script keeps Ollama on loopback, pulls only `qwen3:8b` if missing, warms the model, starts the real PostgreSQL/Redis/MinIO services, applies migrations, and runs the opt-in Phase 1E.1 provider test. It uses no paid API or persisted credential. The separate `pnpm semantic:openrouter:verify` workflow remains available for an explicitly supplied OpenRouter key.

Run `pnpm semantic:ollama:evaluate` for five sequential, development-only quality/stability measurements without creating production ranking records. It uses the same 12-candidate fixture, prompt, rubric, schema, and local model configuration on every run.
