# Oracle ARM64 staging runbook

## Scope and status

This runbook reuses the Phase 2D single-host topology for an Oracle `VM.Standard.A1.Flex` Ubuntu 24.04 ARM64 staging host. It adds no product behavior. PostgreSQL, Redis, MinIO, Caddy, and Ollama retain named volumes. Only Caddy publishes public ports; Ollama is additionally bound to host loopback for local evaluation.

Repository preparation was validated on Windows with `docker compose config`, shell syntax checks in a Linux container, and a real emulated `linux/arm64` migration image. The migration image reported `aarch64`, Node 24.21.0, Prisma 7.10.0, and the native `linux-arm64-openssl-3.0.x` schema engine. A full API ARM64 build was attempted twice; the migration image succeeded, while the longer API build was interrupted in local emulation and therefore remains a native-host acceptance item.

No Oracle address, SSH user/key, DNS name, SMTP service, Whisper-compatible ASR endpoint, or Git remote is configured in the current workspace. Consequently the VM, network, reboot, qwen3:4b quality, full workflow, backup, maintenance, performance, and revision-transition results are **not yet verified**.

## One-time bootstrap

On the VM, copy or clone the repository to `/opt/clip-app/repo`, then run:

```bash
bash /opt/clip-app/repo/scripts/bootstrap-oracle-arm64.sh
```

Log out and back in after Docker group membership changes. Keep SSH key authentication, `PasswordAuthentication no`, `PermitRootLogin no`, and Oracle Security List/NSG ingress limited to TCP 22, 80, and 443. Confirm the cloud firewall as well as UFW; Docker port publication alone is not a cloud firewall.

Create `/opt/clip-app/env/staging.env` from `infrastructure/oracle-staging.env.example`, replace every placeholder, set mode `0600`, and never copy it into Git. A real domain is required for public Caddy HTTPS acceptance. `STAGING_SITE_ADDRESS`, `APP_PUBLIC_URL`, `WEB_ORIGIN`, and `NEXT_PUBLIC_API_URL` must use that domain.

The current application requires a genuine Whisper-compatible word-timestamp ASR endpoint. The staging topology deliberately does not invent a new ASR service; configure a private or approved external endpoint before attempting the creator workflow.

## Deploy

The checkout must have an `origin` remote containing the requested revision. On the server:

```bash
bash /opt/clip-app/repo/scripts/deploy-oracle-server.sh <commit-or-tag>
```

From Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/deploy-oracle.ps1 -HostName <host> -SshUser ubuntu -PrivateKeyPath <path> -Revision <commit-or-tag>
```

The deploy takes a nonblocking file lock, rejects a dirty checkout, validates Compose/environment interpolation, records previous/current commits, builds native ARM64 application images, runs forward migrations, pulls `qwen3:4b`, updates services without deleting volumes, waits for health, checks API live/ready, and prunes only images older than seven days. It never runs `down -v`.

## Resource policy

- `WORKER_CONCURRENCY=1`
- `OLLAMA_NUM_PARALLEL=1`
- `OLLAMA_MAX_LOADED_MODELS=1`
- `OLLAMA_CONTEXT_LENGTH=4096`
- `OLLAMA_KEEP_ALIVE=5m`
- `ENHANCED_COMPOSITION_ENCODER_THREADS=2`

Start without swap. During acceptance inspect `free -h`, `docker stats --no-stream`, `docker events`, `journalctl -k | grep -i -E 'oom|killed process'`, and `df -h`. Add a small encrypted/permission-restricted 2–4 GiB emergency swapfile only if an observed OOM justifies it; record the before/after evidence.

## Native acceptance commands

```bash
uname -a
uname -m
cat /etc/os-release
nproc
free -h
df -h
lsblk
docker version
docker compose version
docker info
cd /opt/clip-app/repo
export APP_ENV_FILE=/opt/clip-app/env/staging.env
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml ps
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T api uname -m
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T worker uname -m
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T worker ffmpeg -version
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T worker ffprobe -version
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T worker ffmpeg -hide_banner -filters | grep subtitles
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T ollama ollama --version
docker compose --env-file "$APP_ENV_FILE" -f infrastructure/compose.production.yml -f infrastructure/compose.oracle-arm64.yml exec -T ollama ollama list
```

Run the existing real reframe test against the mounted UltraFace model and the existing semantic/boundary evaluations with `SEMANTIC_MODEL=qwen3:4b`. Do not change fixtures or thresholds. Record all five-run results, structured-output failures, durations, token counts, CPU, and RAM. The qwen3:8b Windows results remain the comparison baseline; 4B is not accepted merely because it returns JSON.

## Security verification

From a machine outside Oracle, test 22, 80, 443 and explicitly test that 5432, 6379, 9000, 9001, 11434, 3001, 3002, 9090, and 3003 are unreachable. On the VM, `ss -lntp` should show Ollama only through `127.0.0.1:11434` publication and no public application dependency ports.

## Reboot, workflows, and transition

After the first healthy deployment, run `sudo reboot`, reconnect, and verify Docker, all Compose services, Ollama, API live/ready, worker readiness, and web HTTPS without manually starting a process. Then execute the authenticated creator workflow and the complete Phase 3A editor workflow, download the edited MP4, verify SHA-256 and FFprobe properties, and record wall-clock/resource data.

Deploy revision A and then a harmless revision B with the same command. Confirm database rows, MinIO objects, and the Ollama model remain present. Run `bash scripts/backup-oracle.sh`, inspect its manifest, perform the existing isolated restore drill from a secure operator workstation, and run maintenance in dry-run mode before any destructive maintenance.

Oracle staging may be marked READY only after every result above is attached factually. Repository preparation alone is not staging acceptance.
