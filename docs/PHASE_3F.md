# Phase 3F — deployment and staging readiness

## Decision and scope

ClipForge is ready to be deployed to an isolated private staging environment, but no public staging deployment has been performed. The initial deployment remains the existing modular monolith plus durable worker: Caddy, Next.js Web, NestJS API/orchestrator, PostgreSQL, Redis/BullMQ, private S3-compatible storage, migration job, and one constrained media worker. Kubernetes is not justified.

The recommended first target is the already-prepared Oracle Always Free ARM64 single-host profile when A1 capacity is available. It is the lowest cash-cost option and exercises the actual ARM64 constraint. The acceptable paid alternative, after explicit approval, is an 8-vCPU/16-GB class VPS. Hetzner publicly lists CX42 at €16.40/month excluding VAT with 8 vCPU, 16 GB RAM, 160 GB disk and 20 TB traffic, although region-specific availability/pricing must be rechecked before purchase ([Hetzner](https://www.hetzner.com/pressroom/new-cx-plans/)). Oracle documents an Always Free aggregate allowance of 4 Ampere A1 OCPUs and 24 GB memory; ClipForge's existing Terraform profile remains capped at 2 OCPU/12 GB ([Oracle](https://www.oracle.com/oce/dc/assets/CONT73C8F4C021E647468F7FD9A28E4C24AD/native/marek-sokolowski-ekonomia.pdf)).

This is a staging recommendation, not a production HA design. A single host is a shared failure domain. Production should eventually move PostgreSQL and object storage to separately backed managed services after real usage/cost data justify it.

## Service and resource inventory

| Component | Public ingress | Persistent | Primary resource | Staging placement |
|---|---|---|---|---|
| Caddy | 80/443 | certificates/config | low CPU/RAM | staging host |
| Next.js Web | through Caddy | no | low CPU/RAM | staging host |
| NestJS API/orchestrator | through `/api` | PostgreSQL truth | CPU/I/O | staging host |
| PostgreSQL 17 | private only | required | RAM/disk/IOPS | named volume initially |
| Redis/BullMQ | private only | AOF useful; not canonical | RAM | named volume initially |
| MinIO/S3 | private only | required | disk/bandwidth | named volume initially; R2 later |
| Media worker | no inbound | scratch only | CPU/RAM/disk | staging host, concurrency 1 |
| FFmpeg/FFprobe/libass | worker-local | no | CPU-intensive | staging worker image |
| UltraFace ONNX | worker-local | model volume | CPU | staging worker; ARM64 acceptance required |
| Whisper-compatible ASR | private/outbound | provider-specific | preferably GPU | external/private GPU endpoint |
| Qwen semantic inference | private/outbound | model cache | GPU preferred; CPU slow | local GPU or on-demand GPU |
| Stripe | inbound signed webhook | PostgreSQL records | external API | TEST MODE registered staging endpoint |
| SMTP | outbound | durable delivery state in DB | external API/SMTP | staging-only domain/provider |

CPU-only staging can perform upload validation, FFprobe, proxy/audio extraction, candidate generation, final selection, FFmpeg rendering, captions, ONNX reframing, durable orchestration, and billing/auth flows. It can technically run quantized Qwen and some ASR, but performance on 2 shared ARM cores is not an acceptable basis for full-product latency claims. No deterministic/mock provider may be presented as real staging AI acceptance.

## GPU strategy

Use a hybrid capability pool initially:

1. Keep the durable API, database, queues, storage, and CPU rendering worker in staging.
2. Keep ASR/Qwen inference on the existing local GPU only when it can run as an authenticated outbound worker or private provider endpoint over WireGuard/Tailscale-style networking. Do not expose Ollama, Whisper, Redis, PostgreSQL, or worker health ports publicly.
3. For unattended staging, use an on-demand cloud GPU endpoint with scoped credentials and strict concurrency/timeouts. Do not keep a GPU running continuously before utilization justifies it.

Current Runpod list pricing illustrates the cost boundary: community Pods list RTX A5000 at $0.27/hour, RTX 3090 at $0.50/hour, L4/A6000 at $0.59/hour, and RTX 4090 at $0.89/hour; serverless 16-GB small-model workers are listed around $0.58/hour ([Runpod](https://www.runpod.io/pricing)). At 40 GPU-hours/month that is roughly $11–$36 before storage/network; 24/7 operation would be roughly $197–$650/month. These are estimates, not purchases or guaranteed availability.

## Hosting alternatives and estimated monthly baseline

| Option | Approximate baseline | Advantages | Limitations |
|---|---:|---|---|
| Oracle A1 Always Free + self-hosted data services | $0 infrastructure, plus domain/email/offsite backup | Existing IaC, ARM64 reality, lowest cost | host-capacity shortages; single failure domain; CPU AI slow |
| 8-vCPU/16-GB VPS + self-hosted PostgreSQL/Redis/MinIO | about €16–€25 plus VAT/backups | predictable, simple Compose, better CPU rendering | operator-managed durability; regional pricing varies |
| VPS + Cloudflare R2 | VPS plus about $0.015/GB-month above free tier | moves media outside VM; no R2 Internet egress fee | S3 adapter/CORS/lifecycle acceptance still required |
| Render managed services | compute plus database/storage; normally materially above a single VPS | managed deploys, private networking, managed PostgreSQL/Key Value | each API/worker/datastore is separately billed; media-heavy workers can become expensive |
| VPS + on-demand GPU | baseline VPS plus GPU active hours | real ASR/LLM without permanent GPU bill | secure provider boundary and cold starts |

Cloudflare R2 currently includes 10 GB-month, 1 million Class A and 10 million Class B operations, then lists Standard storage at $0.015/GB-month, Class A at $4.50/million, Class B at $0.36/million, with direct R2 egress free ([Cloudflare R2](https://developers.cloudflare.com/r2/pricing/)). Render offers Docker web/private/background services and managed Postgres/Key Value, but bills workspace, compute and storage separately; its current pricing and plan sizes must be calculated for the selected region at purchase time ([Render pricing](https://render.com/pricing), [Render compute](https://render.com/docs/compute-plans)). Resend's current free transactional tier lists 3,000 emails/month and 100/day; its Pro tier is $20/month for 50,000 emails ([Resend](https://resend.com/pricing)).

Recommended staging budget: Oracle free host + free/low-volume transactional email + encrypted off-machine backup, with GPU usage on the existing local machine or capped on-demand GPU hours. Do not put a paid managed database into staging until Oracle capacity or operational maintenance proves inadequate.

## Environment matrix and isolation

| Boundary | Development | Automated tests | Staging | Future production |
|---|---|---|---|---|
| Database | `clip_platform` | allowlisted `clip_integration*`, `clip_e2e*`, `clip_disruption*` | `clip_staging` | unique production DB |
| Compose project | local infra | test-owned | `clip-staging` | `clip-production` |
| Redis | local DB 0 | isolated DB/queue suffix | DB 1 + `QUEUE_NAMESPACE=staging` | dedicated/unique namespace |
| Object bucket | `clip-artifacts` | E2E-specific or synthetic prefixes | `clip-staging-artifacts` | distinct production bucket |
| Stripe | local TEST | fake or opt-in TEST fixtures | separate TEST webhook secret | live remains unsupported |
| Email | Mailpit | Mailpit/fake | staging SMTP/domain | production SMTP/domain |
| Sessions/signing | local secrets | generated fixtures | unique staging secrets | unique production secrets |

`infrastructure/staging.env.example` records the staging boundary without containing credentials. The Compose project name is configurable, so staging and production cannot silently share named volumes. Destructive database tools accept only disposable test/restore name families; `clip_staging` and production names are deliberately not accepted.

## Security findings

- Session authentication uses opaque HttpOnly cookies. Staging requires HTTPS, `SESSION_COOKIE_SECURE=true`, session mode, and development auth disabled.
- SameSite, Origin/CORS, CSRF-sensitive mutation checks, session expiry/revocation, email verification, reset-token hashing, workspace membership, and OWNER-only billing remain enabled.
- The reverse proxy is the only public application ingress. PostgreSQL, Redis, MinIO, Ollama, worker health, metrics, and Grafana must remain private. Compose observability ports now bind only to loopback.
- `TRUST_PROXY=true` is valid only behind the controlled Caddy hop; direct API ingress must remain blocked.
- URL imports retain DNS pinning, redirect revalidation, private-network denial, bounded streaming, timeouts, and proxy-env independence.
- Uploads and outputs remain private and workspace-authorized; downloads use short-lived signed URLs.
- Logs must retain request/job identifiers but redact cookies, action tokens, signed URLs, Stripe secrets and imported source credentials.
- Staging billing remains Stripe TEST MODE. The configuration parser rejects live Stripe keys. Use a registered HTTPS staging webhook endpoint and its own signing secret, never the local CLI listener secret.
- Administrative owner provisioning must not be part of public container startup. Run it only as an explicit operator procedure with an environment guard.

Remaining security prerequisites before external deployment: a real domain, DNS, public CA certificate, staging SMTP credentials/domain, registered Stripe TEST webhook, firewall confirmation, encrypted secret injection, and an approved ASR/semantic provider path.

## Build, deploy and rollback

Images are multi-stage Node 24 builds. API/Web/worker run as non-root; the worker image pins FFmpeg/FFprobe/libass and uses `tini`. The one-shot migration image runs `prisma migrate deploy` after PostgreSQL health and before API/worker. API and worker have dependency-aware readiness checks and bounded shutdown grace. PostgreSQL, Redis, MinIO, models, scratch, and Caddy data use named volumes.

Staging command shape after provisioning and secret injection:

```bash
export APP_ENV_FILE=/opt/clip-app/env/staging.env
export COMPOSE_PROJECT_NAME=clip-staging
docker compose --env-file "$APP_ENV_FILE" \
  -f infrastructure/compose.production.yml \
  -f infrastructure/compose.oracle-arm64.yml config
bash scripts/deploy-oracle-server.sh <immutable-commit-or-tag>
```

Deployment sequence: verify backup → validate rendered Compose → build/pull immutable revision → run the single migration job → update API/worker/Web → wait for readiness → run smoke tests → retain previous compatible images. Never use `down -v` during deployment.

Rollback application images only when schema-compatible. Migrations are forward-only. For incompatible failure, restore the coordinated PostgreSQL/object backup into an isolated environment, validate it, and perform a planned cutover; do not overwrite the live database as a diagnostic action.

## Backup and recovery evidence

A new current-schema backup was created at `.backups/20261013-201819`. It was restored into disposable database `clip_restore_verify_20528`, never over `clip_platform`. Restore verification confirmed the schema, 11 users, 10 workspaces, 8 billing accounts, 7 entitlements, 5 credit grants, and 110 webhook-event records. The temporary database was removed. No canonical media artifacts currently existed in this development snapshot, so media hash coverage was zero rather than fabricated.

Staging policy: daily PostgreSQL custom-format dump plus canonical object mirror; seven daily and four weekly recovery points; encrypted copy to a different provider/failure domain; weekly automated catalog verification; monthly isolated database/object restore drill. Initial targets: RPO 24 hours and RTO 4 hours for private staging. Reassess before production.

## Observability

Keep the existing low-cost Prometheus/Grafana profile optional and private. Required alerts/dashboards: service readiness, database/object dependency failure, pending outbox age, queue waiting/active/failed and oldest age, processing-stage latency/failure, lease recovery, worker restarts, disk utilization, PostgreSQL volume growth, webhook failures/reconciliation lag, email delivery failures, and host CPU/RAM/OOM. GPU workers additionally report VRAM/utilization, model-load time and inference latency. PostgreSQL remains truth; monitoring must never repair state automatically.

For the first staging VM, Docker health/status, structured logs, existing metrics and host disk/RAM alerts are sufficient. Do not add a hosted telemetry platform until retention/search requirements justify it.

## Local staging rehearsal and external acceptance boundary

Verified locally:

- Current PostgreSQL backup and isolated restore.
- Production images build and the repository production build succeeds.
- Forward migrations apply to fresh isolated databases.
- API/Web/worker restart with persisted canonical billing state.
- API and Web HTTP health/readiness.
- Session login/refresh/logout and protected-route tests.
- Mailpit account-action delivery in development/test only.
- Real media upload/FFprobe/FFmpeg/object persistence in isolated integration tests.
- Durable retries, lease recovery, stale-worker fencing and restart behavior.
- Stripe TEST mode provider lifecycle and canonical persistence.
- Full integration suite cannot modify the known-good development PRO workspace.

Pending external deployment:

- Actual VM/VPS provisioning and firewall validation.
- Public DNS/HTTPS and registered staging Stripe webhook.
- Staging SMTP delivery on a verified domain.
- Native ARM64 API/worker builds and ONNX inference if Oracle is used.
- Real Whisper endpoint and Qwen3:8B latency/quality under the selected GPU placement.
- Full creator and editor journey on the deployed host.
- Reboot, backup/off-machine copy, rollback and revision A→B drills on the host.
- External confirmation that only 22/80/443 are reachable.

## Launch blockers

There is no critical repository defect blocking a private staging deployment. Actual external acceptance still needs infrastructure authorization/provisioning, a domain, SMTP, registered Stripe TEST webhook, and a real ASR/semantic inference path. Public launch and live billing remain out of scope and unsupported.
