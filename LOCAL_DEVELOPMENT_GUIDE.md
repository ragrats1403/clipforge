# Local ClipForge Development (Windows)

This guide starts the repository's local development API, worker, frontend, and the four services in `infrastructure/docker-compose.yml`. It does not reset databases, remove Docker volumes, create accounts, or enable production authentication.

## Prerequisites

- Windows 11, PowerShell, Git, Node.js 24, pnpm 11.19.0, and Docker Desktop with Linux containers enabled.
- FFmpeg and FFprobe on `PATH`.
- Install dependencies once from the repository root with `pnpm install`.
- Optional: Ollama for experiments. The current application has no Ollama semantic-provider adapter; its semantic providers are `deterministic-test` and `openai-compatible`. Whisper support uses the configured HTTP adapter.

## First-time setup

1. Copy `.env.example` to `.env` and review it. Do not put production credentials in this local file. The example selects deterministic test transcription and ranking, not real AI inference.
2. Start Docker Desktop and wait until `docker info` succeeds.
3. Run `pnpm install` and `pnpm db:generate` from the repository root.
4. Start infrastructure with `pnpm infra:up`. It starts PostgreSQL, Redis, MinIO, and Mailpit using `infrastructure/docker-compose.yml`; named volumes persist between runs.
5. Create the MinIO bucket configured by `S3_BUCKET` if it is not present, using MinIO's local console at http://localhost:9001 and the development credentials in `.env.example` (change them in `.env` if desired).
6. Apply existing Prisma migrations with `pnpm db:migrate`. This does not reset the database. Never point this development `.env` at production data.

## Normal startup

Double-click `start-clipforge.bat` from Explorer, or run it from any working directory. It validates Node/pnpm/Docker/FFmpeg, checks `.env`, starts only the repository infrastructure, generates Prisma client, applies pending migrations without resetting data, starts or safely reuses the API/worker/frontend, checks API and worker dependency readiness plus the frontend HTTP response, then opens the browser. A busy port is reused only when its listener belongs to this repository's matching service and passes readiness; unknown listeners are left untouched and reported as a blocker.

- Frontend: http://localhost:3000
- API readiness: http://localhost:3001/health/ready
- Worker readiness: http://localhost:3002/health/ready
- MinIO console: http://localhost:9001
- Mailpit: http://localhost:8025

The `.env.example` auth defaults are session-based. No default account is created. Use the repository's explicit account registration/provisioning process when needed; do not assume credentials.

## AI and video prerequisites

The checked-in default providers are fixtures (`deterministic-test`), so successful processing under those defaults is not real transcription or Qwen ranking. For real Whisper, use the previously supported Faster-Whisper HTTP service described in `docs/PHASE_1C.md`, configure `TRANSCRIPTION_PROVIDER=whisper-http`, its model/endpoint, and ensure the service is available. For semantic inference, the application currently supports `openai-compatible`; Ollama is not directly integrated. Do not change provider settings without reviewing `packages/config` validation and the provider contract. FFmpeg/FFprobe must be installed locally. The launcher does not download model weights or run a video workload.

## Shutdown

Double-click `stop-clipforge.bat`. It stops only processes recorded by the launcher and checks each PID's command line before terminating it. It stops worker, API, and frontend; it leaves Docker infrastructure, PostgreSQL data, Redis, MinIO objects, Mailpit, Docker Desktop, and Ollama running. It never runs `docker compose down -v`.

To stop infrastructure manually, use `pnpm infra:down` only after checking that no other local workflow depends on those containers. This command preserves named volumes; do not add `-v`.

## Troubleshooting / manual commands

- Docker not ready: start Docker Desktop and retry.
- Port 3000, 3001, or 3002 busy: a healthy matching ClipForge service is reused. An unknown or unhealthy listener is not terminated; inspect its owning PID and resolve it before retrying.
- Infrastructure health failure: inspect `docker compose -f infrastructure/docker-compose.yml ps` and `docker compose -f infrastructure/docker-compose.yml logs --tail=100`.
- API not ready: inspect `.clipforge-runtime/logs/api.*.log`; `/health/ready` checks PostgreSQL, Redis, and object storage.
- Migration failure: inspect output and database connectivity; the launcher does not reset or drop data.
- Manual app commands from root: `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:web`; migrations: `pnpm db:migrate`.
- Runtime state and logs: `.clipforge-runtime/`. Remove stale PID files only after verifying the referenced processes are gone. The launcher never performs automated database, object, or volume cleanup.

## Limitations

This is a local development launcher, not a production deployment tool. It does not start Ollama, Whisper, or the native S2D broker because the local compose and package contracts do not define a complete supported one-click host setup for them. API and frontend health checks prove reachability, not full video E2E acceptance. Persistent infrastructure remains running by design.
