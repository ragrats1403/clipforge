# Phase 3F.1 — local production-stack acceptance

## Latest local milestone closure — Phase 3F.1E

**LOCAL PRODUCTION-STACK MILESTONE: READY.** See [Phase 3F.1E](PHASE_3F_1E.md)
for final evidence and the original-requirements closure matrix. The formerly
failing nine-minute source completed real Whisper recovery, Qwen selection,
FFmpeg/caption output, authorized browser download/playback and one correct
9,133-unit charge. Final regression: 216 unit tests; 161 integration tests with
10 intentional provider-opt-in skips; typecheck, lint, Prisma validation and
production builds passed. Canonical development data remained unchanged.

Historical partial results below remain as execution history, not the latest ASR
status. Windows/WSL host forwarding remains a separate local-platform limitation.
A long BOLD-caption line clips horizontally in one inspected output; this visible
layout limitation is documented in 3F.1E and remains unfixed. READY here means the
original local technical acceptance, not polished public-release output, completed
public staging deployment or production readiness. No Phase 3G work is authorized.

## Boundary and commands

This rehearsal uses the real Windows host's Docker Desktop Linux x86-64 engine
(12 CPUs; 12,455,649,280 bytes RAM). It is not ARM64 or public staging evidence.
Compose project: `clip-local-staging-3f1`. Its volumes/network are independent of
the existing `infrastructure` development project and `clip_platform` database.
No Stripe operations are authorized or needed in this rehearsal.

```powershell
node scripts/prepare-local-staging.mjs
$composeArgs = @('--env-file', '.deploy-test-3f1/staging.env', '-f', 'infrastructure/compose.production.yml', '-f', 'infrastructure/compose.local-staging.yml')
docker compose @composeArgs config --quiet
docker compose @composeArgs build api worker migrate web
docker compose @composeArgs up -d --wait
$env:NEXT_PUBLIC_API_URL = 'https://localhost:8443/api'
$env:MAILPIT_API_URL = 'http://127.0.0.1:18025'
pnpm exec playwright test --config playwright.local-staging.config.ts
```

The initializer refuses to overwrite existing configuration; it does not copy
development secrets. Its ignored environment file contains fresh database,
storage, action-signing and MFA keys. Session identifiers are opaque, not signed
client tokens; session cookie name is isolated. Production mode, Secure cookies,
mandatory MFA and Origin checks remain enabled. Caddy's local CA certificate is
accepted only by the acceptance browser's TLS setting; public-CA trust remains
an external deployment prerequisite. No system trust store is modified.

Only loopback 8443 (HTTPS ingress) and 18025 (isolated Mailpit viewer) are published.
PostgreSQL, Redis, MinIO, API and worker ports stay inside the Compose network.
`local-smtp` is the dedicated mail-sink service name, not an external recipient.

Billing is initially disabled, no Stripe secrets copied, and actual ASR/semantic
endpoints are not yet configured. Do not claim billing or creator acceptance from
this initial configuration. Production's deterministic-provider prohibition stays
intact; any fixture provider must be explicitly documented as a fixture endpoint,
not real inference. No production security override was added.

## Build-context correction

## Targeted runtime corrections

- Runtime package preparation must retain `@clip/config/load-repository-env`;
  otherwise compiled API and worker abort before startup.
- The provider metadata service's optional HTTP test seam is explicitly optional
  in Nest dependency injection, including emitted production constructor metadata.
- Container-private `S3_ENDPOINT` remains the server transport. Optional
  `S3_PUBLIC_ENDPOINT` selects only the presigning client, preserving existing
  URL shape/contracts and the internal transport. In production it must be HTTPS.
  Caddy forwards only `/<configured-bucket>/*`, preserving Host/path/query for
  SigV4 verification. MinIO remains private and requires signatures; no anonymous
  bucket policy is introduced. This corrects browser-unreachable `minio:9000`
  upload/download URLs without exposing MinIO administration or other buckets.

## Build-context correction (details)

Inspection found nested local media and nested dependency directories were not
excluded by the root-only patterns. The interrupted diagnostic build transferred
266.78 MB. Added recursive dependency/environment/media exclusions, backups,
Stripe acceptance artifacts and local logs. This reduces exposure and rebuild
noise; no local diagnostic images are approved for distribution.

## Initial execution evidence (superseded by final results below)

- Compose rendered configuration validates successfully (without printing it).
- PostgreSQL, Redis, MinIO and isolated Mailpit start and report healthy.
- No data-service host ports are published.
- Boundary regression: `pnpm exec vitest run tests/unit/local-staging-boundary.test.ts`:
  initially **3 passed**; after the packaging regression was added, **4 passed**.
- ESLint for the new browser/config files: passed before the final scenario edits.
- Initializer `node --check`: passed.
- Playwright discovery: two production-ingress scenarios; discovery is **not** execution.
- Initial data-service sample: PostgreSQL data 46.1 MB, Redis used memory 1.38 MiB.
  These are empty-stack measurements, not processing capacity.

The initial checks did not establish application acceptance. Final image/browser,
notification, ingestion, restart and restore evidence follows below. Previous
development-suite results are not counted as container acceptance.

## Files in this workstream

- `.dockerignore`
- `infrastructure/compose.local-staging.yml`
- `scripts/prepare-local-staging.mjs`
- `playwright.local-staging.config.ts`
- `tests/e2e/local-staging.spec.ts`
- `tests/unit/local-staging-boundary.test.ts`
- `docs/PHASE_3F_1.md`
- `scripts/prepare-runtime-packages.mjs`
- `apps/api/src/media-url-providers.service.ts`
- `tests/unit/provider-startup.test.ts`
- `packages/config/src/index.ts`
- `packages/storage/src/index.ts`
- `apps/api/src/module.ts`
- `infrastructure/Caddyfile`
- `infrastructure/compose.production.yml`
- `infrastructure/staging.env.example`
- `tests/unit/storage-signing.test.ts`

Generated `.deploy-test-3f1/staging.env` is ignored and must never be committed.
Other generated local artifacts: the two timestamped `.backups` dumps identified
below, `tests/e2e/.generated/local-staging-source.mp4`, and ignored Playwright
`test-results` diagnostics. Do not distribute secret-bearing test diagnostics.

## 2026-10-19 execution evidence

- Compiled-image startup exposed the missing config subpath export and required
  Function injection described above. Both fixed; API and worker subsequently
  reported healthy, with API ingress dependency readiness HTTP 200.
- Production-ingress browser run before storage changes: **2/2 passed in 1.2 min**.
  Actual browser registration/email verification/enrollment, restricted session
  rejection, MFA login, refresh, secure cookies, Origin rejection, logout,
  trusted disposable admin, admin assurance/metrics and ordinary-owner denial.
- Actual Mailpit enrollment and recovery-code regeneration deliveries verified.
  SMTP was stopped, committed notification remained authoritative, failed delivery
  persisted, worker restarted, then notification became SENT on attempt 2 with
  exactly one matching delivered Mailpit message. This is not synthetic email.
- One test assertion initially assumed restricted `/auth/me` exposed workspaces;
  it correctly does not. Test now retains the workspace ID from the earlier full
  session rather than weakening the endpoint.
- Final source unit run: **189 passed / 27 files / 28.35 s**, including optional
  injection startup and public/private signing regression. Earlier 187-test run
  preceded the two storage signing tests; do not add these totals together.
- Dedicated public signing tests: **2/2 passed**. Production image acceptance of
  the new signing route is recorded separately after execution.
- Non-root API/worker run as uid/gid 999. MinIO write/read probe persisted 34 bytes
  at `acceptance/persistence.txt`; no bucket policy made objects public.
- FFmpeg 5.1.9: 300 synthetic 640x360 frames, H.264 veryfast, two threads, null
  output: 279 fps / 9.23x. Not GPU, AI, 1080p export or cloud performance evidence.
- Idle container sample MiB: API 184.1, worker 276, Caddy 14.49, Web 51.61,
  MinIO 77.54, Mailpit 21.4, Redis 10.21, PostgreSQL 49.83; total about 685 MiB.
  CPU sample each below 0.6%. Point-in-time measurements, not memory limits.
- Images: API 1.91 GB, worker 2.44 GB, Web 407 MB, migration 819 MB.
- All four image configurations contain zero embedded sensitive runtime ENV
  entries (database/password, Stripe secrets, MFA key, action-signing key and S3
  secret checked by name without printing values). Recursive build exclusions
  prevent the ignored local secret files and backup/acceptance directories from
  entering build context. This is not a general third-party image secret scanner.
- Data service/API ports remain unpublished. Public metrics return 404 and
  unauthenticated Checkout requests return 401. MinIO data directory is 2.1 MB
  after the media scenario. No anonymous bucket policy or live credentials added.

### Backup drill

Ignored backup: `.backups/phase3f1-20261019-055734/staging.dump`.
Custom-format catalog has 517 lines; restore completed with `--exit-on-error`
into separate `clip_restore_verify_3f1_25364`, never over staging/development.
SHA-256: `F43B7A5CEEACA6EEF2B39FB8970ECD1EAAF097CAB0103FD6176821AF9D81B83D`.
Source/restore match: 23 applied migrations, 6 users, 6 workspaces, 5 MFA credentials,
6 notifications, zero credit grants, projects, jobs and product entitlements at
that snapshot. Billing schema is present, but no paid billing data exists in this
isolated rehearsal. Object bytes are separate; a PostgreSQL dump is not their backup.
The local dump contains sensitive account/security data, is ignored, and must be
encrypted before any off-machine transfer.

### Host reliability limitation

Docker Desktop's WSL bootstrap exited twice during image export/packaging. Docker
reported `DockerDesktop/Wsl/ExecError`, daemon EOF/502 and automatic engine recovery.
No WSL shutdown, global Docker restart, prune or volume deletion was performed.
Read-only checks found about 66 GB free on C:, 900 GB free inside Docker's virtual
disk and no observed OOM/EXT4 error in the current boot's kernel log. These checks
do not establish the crash's root cause. After automatic recovery, the Mailpit
host-port forward returned socket closure despite internal SMTP working; recreating
only isolated `local-smtp` restored HTTP 200. Fresh fixtures were used afterward.
This unresolved host instability prevents claiming a clean reproducible rehearsal.

### Final container scenarios and persistence

`NEXT_PUBLIC_API_URL=https://localhost:8443/api` and
`MAILPIT_API_URL=http://127.0.0.1:18025`, then
`pnpm exec playwright test --config playwright.local-staging.config.ts`:
**3/3 passed together in 1.5 min** after the storage correction.

The added ordinary-user browser scenario creates a project, uploads a generated
six-second H.264/AAC video through the signed HTTPS URL, waits for real worker
ingestion READY/SUCCEEDED, checks persisted artifacts, retrieves media through the
signed route, rejects unsigned object access (403), rejects unauthenticated media
API access (401), and reconstructs its source after page refresh. This exercises
FFprobe/FFmpeg/storage and durable ingestion, **not** a completed AI clip workflow.
No fake VideoAsset or session assurance was seeded.

Controlled `docker restart` of the exact owned Web, API, worker, PostgreSQL, Redis
and MinIO containers completed. Compose `up --no-build --wait --wait-timeout 90`
returned healthy. Counts before/after match: 12 users, 1 project, 1 succeeded job,
2 artifacts, zero credit grants. Separate post-restart reads verified the source
plus both artifact SHA-256 hashes: **3 objects / 1,752,343 bytes**, all match.
The extra 34-byte persistence probe also remained present. No volumes were deleted.

Post-media backup: `.backups/phase3f1-media-20261019-060304/staging.dump`, SHA-256
`EB3468C555F357C0AFB1DFE2A84D02E9C2929A9298BD00E9C2938295B257AF9B`.
Restored with `pg_restore --no-owner --exit-on-error` into
`clip_restore_verify_3f1_media_25588`. Source/restore match: 23 migrations, 12 users,
12 workspaces, 9 MFA credentials, 1 project, 1 job, 2 artifacts, 11 notifications,
zero commercial entitlements and credit grants. Verification databases and source
volumes are retained; never restore this dump over `clip_platform`.

## Remaining acceptance boundary

- No full containerized transcription/semantic/render workflow completed: ASR and
  semantic endpoints are deliberately unconfigured. The successful ingestion test
  is not a substitute for deterministic-provider or real-AI workflow completion.
- Billing is disabled in this isolated configuration. Test/live guards and OWNER
  rules have unit/integration evidence only until a separate test-only staging
  configuration and signed webhook acceptance are executed. No Stripe purchase,
  subscription mutation or paid-credit grant occurred.
- Idle restarts were verified, not forced active-job lease expiry inside this
  staging stack. Durable lease/fencing integration evidence is separate.
- Native ARM64 builds/ONNX and real Qwen/Whisper latency remain untested. Measured
  x86 idle memory suggests a small CPU-only private staging runtime is plausible,
  but image builds and AI/render peaks need additional headroom. Oracle A1 capacity
  and ARM compatibility are not established by this rehearsal. Hybrid private GPU
  inference remains the documented initial strategy; no cloud resource purchased.
- Public CA/DNS/firewall/SMTP, registered Stripe staging webhook and off-machine
  encrypted backup remain external deployment prerequisites.

**Classification: PARTIAL — LOCAL STAGING ACCEPTANCE INCOMPLETE.**
Do not interpret successful local MFA/media tests as public deployment or
production readiness. Required remaining flows and host instability prevent READY.

## Final regression and data isolation

- `pnpm test`: **189 passed**, 27 files, 28.35 seconds.
- `pnpm test:integration`: **148 passed, 10 intentionally skipped**, 26 passing
  files and 4 provider-opt-in skipped files, 260.04 seconds. Includes authentication,
  billing/credits, notification durability, key rotation and 22 concurrency cases.
  The additional single skipped test inside reframe coverage is one of the 10;
  there are no hidden exclusions or omitted failing files.
- Integration ran against new `clip_integration_20261018220129_9656` and per-file
  disposable clones, while staging remained present on its own PostgreSQL/Redis.
- Normal `clip_platform` normalized read-only pg_dump SHA-256 before/after the
  integration run: **identical**,
  `8B3BBC9FF83AC6F4D0E861C9429D8F1AAC7046E28CD1E38C74F47DC57E1FF6B8`.
  Staging counts also remained unchanged. Protected development billing references
  were not modified; no Stripe API operations were performed.
- `pnpm typecheck`: passed.
- `pnpm lint`: passed, zero warnings permitted.
- `pnpm db:validate`: passed. No new migration was introduced.
- `pnpm build`: **passed** for Web/API/worker/shared packages, run after integration
  completed. Existing baseline-browser-mapping freshness warning remains; no
  dependency update was made merely to suppress it.

Repeat commands (run sequentially, not alongside an image build):

```powershell
pnpm test
pnpm test:integration
pnpm typecheck
pnpm lint
pnpm db:validate
pnpm build
```

Safe restore command shape for this isolated project (choose a fresh allowlisted
verification name; an existing database makes `createdb` fail instead of overwriting):

```powershell
docker exec clip-local-staging-3f1-postgres-1 pg_dump -U clip_staging -d clip_staging_3f1 -Fc -f /tmp/new-staging-backup.dump
# Copy the dump into a NEW timestamped ignored .backups directory before continuing.
docker exec clip-local-staging-3f1-postgres-1 pg_restore --list /tmp/new-staging-backup.dump
docker exec clip-local-staging-3f1-postgres-1 createdb -U clip_staging clip_restore_verify_3f1_repeat
docker exec clip-local-staging-3f1-postgres-1 pg_restore -U clip_staging -d clip_restore_verify_3f1_repeat --no-owner --exit-on-error /tmp/new-staging-backup.dump
```

Do not use `down -v`, prune, reset `clip_platform`, or overwrite the retained
restore evidence. Startup duration for a fully cold stack was not instrumented;
the observed Web process reported ready in 189 ms, which is not total stack time.
