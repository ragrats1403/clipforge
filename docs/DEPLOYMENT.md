# Deployment

## Initial topology

```mermaid
flowchart TB
  U[Browser] -->|HTTPS| P[Caddy / load balancer]
  P --> W[Next.js web]
  P --> A[NestJS API]
  A --> DB[(PostgreSQL)]
  A --> R[(Redis / BullMQ)]
  A --> S[(Private S3 / MinIO)]
  J[Job worker] --> DB
  J --> R
  J --> S
  J --> F[FFmpeg / FFprobe / libass]
  J --> V[Local ONNX model]
  J --> AI[Configured ASR / semantic provider]
  J --> SMTP[SMTP]
```

This is reproducible staging and an initial single-host MVP shape, not HA. A host, database, Redis, or storage failure can interrupt service. Managed durable services and independent worker scaling should replace Compose when production requirements justify them.

## Configuration and secrets

Copy `.env.production.example` outside version control, replace every placeholder through the deployment secret facility, and never build secrets into image layers. Production validation rejects development auth, insecure cookies/public URLs, Mailpit/local SMTP, weak signing/metrics secrets, deterministic providers, fault injection, and known development database/storage credentials.

Only `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_AUTH_MODE` enter the browser build. Do not place credentials in `NEXT_PUBLIC_*`.

## Build and start

```powershell
pnpm prod:build
pnpm prod:up
pnpm observability:up
```

The migration container runs once after PostgreSQL is healthy and before API/worker startup. Deployment order is: create a backup, run the single forward migration job, deploy compatible API/worker/web images, then check readiness. Do not make every API replica run migrations.

Check:

```powershell
curl.exe -k https://localhost/api/health/live
curl.exe -k https://localhost/api/health/ready
curl.exe -k https://localhost/api/health/version
docker compose --env-file .env.production -f infrastructure/compose.production.yml ps
```

Metrics are internal and require a bearer token. Caddy deliberately does not proxy `/api/metrics`. HSTS is enabled only on the HTTPS production-like proxy; ordinary local development remains HTTP.

Stop with `pnpm observability:down` and `pnpm prod:down`. Container stop grace exceeds application shutdown grace so the worker can drain or terminate media children before Docker kills it.

## Image/runtime properties

- API: multi-stage Node 24 slim build, production dependencies, non-root user, native Argon2.
- Web: Next.js standalone output, production browser API URL fixed at build time, no browser source maps.
- Worker: Node 24 slim plus FFmpeg/FFprobe/libass, native ONNX runtime, checksum-gated model entrypoint, non-root user.
- Migrate: isolated Prisma migration image.

Pin deployment image digests in the release environment. The local Compose file pins MinIO by digest; other upstream tags must be promoted through a controlled image registry before a true production release.

## Rollback

Database migrations are forward-only. Roll back application images only when they remain compatible with the migrated schema. Otherwise restore the coordinated database/object backup into an isolated environment, validate it, and perform a planned cutover. Never edit prior migrations or restore directly over the live database without a tested runbook.

## Oracle ARM64 staging

The Oracle Ubuntu 24.04 ARM64 staging overlay is `infrastructure/compose.oracle-arm64.yml`. It preserves the Phase 2D topology, adds private Ollama `qwen3:4b`, binds Ollama's host access to loopback only, publishes Caddy on 80/443, and sets one-model/one-worker resource defaults through the external staging environment. Use the locked server and Windows helpers documented in `ORACLE_ARM64_STAGING.md`; never place `/opt/clip-app/env/staging.env` in the repository or remove named volumes during ordinary deployment.

The underlying Always Free VM and network can be created separately from authenticated OCI Cloud Shell with `infrastructure/oracle-provision`. That Terraform package is intentionally limited to one `VM.Standard.A1.Flex` host (maximum 2 OCPUs/12 GB), a 50 GB boot volume, and a minimal public VCN in the tenancy home region. Host provisioning ends after Ubuntu ARM64, SSH, Docker, and firewall verification; it does not run application deployment.
