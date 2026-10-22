# Phase 3H.1 — CI/CD foundation and local deployment readiness

## Scope and architecture decision

This implements the CI/CD portion of `PHASE_3H_0.md`, not cloud provisioning.
The broader hosting/GPU placement, secure local-GPU connectivity, approved Google
project/VM, and hosting cost feasibility decisions are still pending. The prior
document is a CI/CD audit, not evidence those decisions were completed.

No authentication, billing, pricing, model, or public application API contract changes.
No Stripe operations, invoices, purchases or subscription mutations are needed.
There is no configured Git remote in this checkout. Remote Actions execution,
account plan, package permissions, budgets and private package visibility cannot be
claimed verified from local runs. No commit or push was performed automatically.

## Implemented workflows

| File | Trigger and dependency | Permissions / boundary |
|---|---|---|
| `.github/workflows/ci.yml` | PR to main, push main, manual; one sequential validation job | contents read only; no repository/cloud/provider secrets |
| `.github/workflows/docker-publish.yml` | manual main only; explicit enable/private-confirmed variables, approved numeric actor, successful trusted-main CI for exact SHA | approval job actions read; publishing job packages write, contents read |
| `.github/workflows/deploy-staging.yml` | manual placeholder, unconditional false job | no permissions, checkout, OIDC, SDK, SSH or deployment code |
| `.github/workflows/benchmark-ai.yml` | manual placeholder, unconditional false job | no permissions, credentials, inference, payments or cloud commands |

CI uses Node 24.10.0 and repository `packageManager` pnpm 11.19.0, frozen lockfile,
pnpm dependency cache, Prisma generation/validation, typecheck, lint, entire unit
suite, entire isolated integration suite, then `pnpm build`. FFmpeg/libass and
DejaVu fonts are installed for deterministic real-media tests. No Whisper, Qwen,
vision-model or external paid-provider opt-ins are enabled. Vitest reports those
intentional provider skips; deterministic tests are not excluded. Superseded PR
runs are canceled. Jobs have bounded timeouts; no paid runner type or self-hosted runner.

Action commit references were resolved against upstream GitHub tag APIs on
2026-10-22 (pnpm's annotated tag was dereferenced to its commit): checkout v4.2.2,
setup-node v4.4.0, pnpm/action-setup v4.1.0, setup-buildx v3.11.1, login v3.5.0,
build-push v6.18.0, upload-artifact v4.6.2. Full SHAs are in workflow files.
These are immutable references, not a claim of a fresh independent source security audit.
Review dependency/action and pinned base-image updates routinely.

## Linux compatibility and disposable test resources

- `pnpm test:integration` now runs Node `scripts/run-integration.mjs`, not PowerShell.
  The old PowerShell file delegates to it for operator compatibility.
- PostgreSQL creates a fresh allowlisted `clip_integration_*` database. Existing
  targets are refused. Prisma deploys the 24 existing forward migrations there.
  Each Vitest integration file creates its own pristine template clone through
  PostgreSQL, without Docker CLI or Windows path assumptions. Runner cleanup
  removes only the successfully created run's exact database and clone prefix.
  Abrupt process termination can leave disposable databases; it never authorizes
  broad cleanup or reuse of an existing target.
- Unit exclusion globs are quoted: POSIX shell expansion had caused the first Linux
  attempt to collect Playwright/integration files. The fail-closed integration
  guard rejected that attempt before fixtures could run. Quoting fixes the cause.
- Queue namespace is unique per integration run; there is no acceptance email/media
  worker sharing this namespace. Integration files execute serially.
- `infrastructure/compose.ci.yml` supplies pinned PostgreSQL, Redis, MinIO and
  Mailpit, job-owned ephemeral data, loopback-only endpoints, no external volumes
  or networks. It must run on a fresh CI VM: port collisions fail startup rather
  than redirecting to an existing service.
- Optional `Dockerfile.ci` + `compose.ci-linux.yml` rehearse Linux locally without
  publishing host ports or mounting the Docker socket. Only this disposable
  project's services share the runner's private network namespace, preserving the
  deterministic fixtures' localhost endpoints. No staging/canonical volumes mount.
- CI skips ONNX's optional CUDA execution-provider download; the CPU runtime is
  bundled. Production image builds also skip those unused optional CUDA/TensorRT
  binaries: the current Linux `LocalOnnxFaceProvider` explicitly selects CPU (its
  other supported option is Windows DML), not CUDA. Whisper and Qwen are separate
  services and unchanged. This removes unnecessary optional native-provider
  downloads/image payload, not an AI-model/provider substitution. Actual image
  sizes are recorded separately, not assumed from compressed download sizes.
  Native CPU runtime availability is checked in the new worker image; this is not
  a claim of a new real face-model inference. No model files are needed for deterministic CI.
- Unix E2E supervisor now owns and terminates the pnpm process group with bounded
  TERM/KILL cleanup, rather than leaving API/Web grandchildren behind. Windows
  retains exact owned PID-tree teardown. This has source regression coverage;
  full Linux Playwright lifecycle acceptance remains a separate unexecuted gate.
  Existing PowerShell browser preparation entry points are not used by routine CI.

Linux rehearsal commands (fresh project; no database reset):

```sh
docker compose -p clip-ci-3h1-linux -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml build runner
docker compose -p clip-ci-3h1-linux -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml up -d --no-build --wait --wait-timeout 120
docker compose -p clip-ci-3h1-linux -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml exec -T runner pnpm test
docker compose -p clip-ci-3h1-linux -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml exec -T runner pnpm test:integration
docker compose -p clip-ci-3h1-linux -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml down --volumes
```

During initial local rehearsal, current source updates were copied into the owned
runner after its first image build; no host dependency directory, .env or secrets
were mounted. A clean build from final files includes those changes directly.

## Images, registry and release identity

Root build context and existing `infrastructure/Dockerfile.{web,api,worker,migrate}`
are used. Migrate is included because application releases need a compatible
migration image, not because migrations should run automatically on rollback.
Node base images are pinned to the same 24.10.0 digest as local CI. API/worker share
a cacheable compile/packaging step; only their final package deployment differs.
Both final packaging steps and the Web install retain the same pnpm store cache
mount, avoiding a second dependency download after splitting build layers.

Publication lets the operator choose one reviewed affected image or all four;
there is no automatic push/publish trigger. Images are Linux amd64 and named
`ghcr.io/<owner>/<repository>/clip-<component>:<full-commit-sha>`.
An existing SHA tag is refused, registry lookup errors fail closed, Buildx records
provenance/SBOM, and JSON release records plus job summaries record image digests.
GHCR tags themselves are not immutable security boundaries: future deployment must
use `image@sha256:...`, never a mutable tag. Cross-image publication is not atomic;
only approve a complete successful release set. A partial failed run must be reviewed,
not overwrite an already published SHA tag.

Use private GHCR only. New GHCR packages default private; inspect visibility and
repository package access before enabling any publication or using an existing
package. Workflow does not make packages public. Buildx cache uses per-image scopes
and mode=min; implicit Buildx build-record artifact upload is disabled and release
JSON retention is seven days. Raw browser traces, MFA pages,
cookies, videos, .env, models, database dumps and signed URLs are not CI artifacts.
The production and rehearsal Docker ignore rules exclude sensitive/generated files.

## Minimal GitHub-side setup (not performed)

First create/approve a private repository and push the reviewed source using your
normal trusted Git workflow. Do not add .env, ignored acceptance state or backups.
Then run CI on main and inspect the exact SHA result before activating publishing.

Using an already authenticated GitHub CLI in that approved repository:

```sh
gh workflow run ci.yml --ref main
gh run list --workflow ci.yml --limit 5
# Keep publication disabled until plan/budget/package visibility have been reviewed.
gh variable set GHCR_PUBLISH_ACTOR_IDS --body '<approved-numeric-actor-id>'
gh variable set GHCR_PRIVATE_CONFIRMED --body true
gh variable set GHCR_PUBLISH_ENABLED --body true
gh workflow run docker-publish.yml --ref main -f image=all
gh run list --workflow docker-publish.yml --limit 5
```

Multiple approved actor IDs are comma-separated. No PAT or service-account JSON key
is required: use job-scoped `GITHUB_TOKEN`. Ensure repository Actions policy permits
the pinned actions and explicitly grants this repository package access. Keep default
workflow token read-only; only the publishing job requests packages write. Review
the digest artifacts and private package settings. Do not dispatch either cloud
placeholder expecting deployment: both intentionally skip every execution job.

## Future cloud activation prerequisites

Separate approval is required for an existing Google project, zone, immutable VM
identity, staging hostname/TLS, storage and private inference connectivity. Define
non-secret configuration such as `GCP_PROJECT_ID`, `GCP_PROJECT_NUMBER`, `GCP_ZONE`,
`STAGING_INSTANCE_ID`, `STAGING_HOSTNAME`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT`
only after those targets are approved. No values or federation grants were created.

Future dispatch must validate numeric repository/owner/actor claims and main ref,
use OIDC/WIF with narrowly scoped instance-read/IAP/OS Login permissions, and reject
stopped or mismatched VMs. No start/resize/create permissions, Docker-group membership,
arbitrary SSH shell, or provisioning. A root-owned fixed host wrapper must enforce
staging identity, image digests, release locks, backup prerequisite, compatible
forward migrations, volume preservation and readiness/browser smoke checks.
Application rollback selects the recorded previous images only. Never automatically
down-migrate or restore a database. Until this wrapper and IAM are approved/tested,
the workflow has no executable cloud path and cannot be called deployment-ready.

Future benchmark needs a preapproved finite-credit disposable MFA identity and source
fixture, running worker, concurrency one, bounded runtime/credits/retries, resource
measurement and remote cancellation watchdog. No Stripe purchases/invoices or VM starts.
Runtime SMTP/session/MFA/Stripe TEST credentials stay on the approved host/secret store,
not in CI or image layers. Local CLI webhook secrets are not cloud destinations.

## Cost controls

The prior 1,102 minutes/month remains a planning model, not measured Actions usage.
This implementation omits the planned automatic browser/cloud jobs and makes
publishing manual-only; actual minutes must be measured after the first remote runs.
At 40 validation runs averaging 18–20 minutes plus up to ten manual four-image
publish sessions, allow roughly 900–1,400 minutes/month until measured. Four separate
image jobs may exceed the old optimistic 15-minute publishing assumption.

As checked 2026-10-22: GitHub Free includes 2,000 Actions minutes and 500 MB artifact
storage; standard Linux 2-core list overage is $0.006/minute. GHCR container storage
and transfer are currently free under a separate policy, not guaranteed forever.
[Included usage](https://docs.github.com/en/billing/reference/product-usage-included),
[runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing),
[GHCR policy](https://docs.github.com/en/billing/concepts/product-billing/github-packages).

Account plan, remaining included minutes, cache ceiling and stop-spending budgets
are not remotely verified/configured. Set a zero/unapproved-spend budget with stop
usage where supported; keep default cache allowance rather than enabling expansion.
Do not assume private Free environments offer required reviewers. No paid CI service,
larger runner, cloud runner or billing upgrade has been enabled.

## Local staging preparation and evidence

Target checked before changes: Compose `clip-local-staging-3f1`, database
`clip_staging_3f1`, private bucket `clip-local-staging-3f1`, queue namespace
`local-staging-3f1`, production session auth, developer auth disabled, MFA key present,
Stripe TEST with billing enabled. Canonical `clip_platform` is a different project.

Consistent pre-update backup `.backups/phase3h1-20261022/staging.dump`, 506 archive
entries, SHA-256 `91804f06edf5e110d80a7b955d646501a67ca6c829bf36ca1549c8822c497d35`.
Archive directory validation passed; this phase does not claim a new restore drill.
Previous application images retained as `clip-{api,web,worker,migrate}:rollback-3h1-20261022`.
PostgreSQL and MinIO volume names were recorded and must remain unchanged.

Before refresh, staging had 82 succeeded jobs, two historical failed jobs, and no
queued/running jobs. The existing approved disposable OWNER session returned 200
with `MFA_VERIFIED`; no password/factor recovery or fixture membership changes were
needed. The original ignored provider configuration must retain SHA-256
`849f6a6c55666dbfa4b1ede1025d9c197d45611b795d2565f46fc28720847f6f`.

Rollback image IDs recorded before rebuilding:

| Component | Previous local image ID |
|---|---|
| API | `sha256:d5fac4d197a76b4281dc94be3898688b2be7927c8a0a7d820513e2376e8ef7b2` |
| Web | `sha256:7efbd1c4d5bc07d946dc5233a3f47e96c7fae758b093c8cd7f51957412169da0` |
| Worker | `sha256:27d6cd98d926bbe08ad51cd3fe33f12fa425431dc2e717ad8ae653d081ee3cf7` |
| Migrate | `sha256:338282b027213197b7797d2ff4385e654ca085af19451b086431b60010a944e6` |

Validation results, updated image IDs, smoke results and final classifications are
recorded below after execution. No pending scenario is a PASS.

## Defect found by real Linux execution

The first complete isolated Linux integration run had 161 passes, 10 intentional
provider skips, and one failed concurrent workflow reconciliation. A focused repeat
captured `Transcript_fingerprint_key` uniqueness failure inside Prisma's empty-update
upsert; the orchestrator had converted that transient duplicate-create race into
`WORKFLOW_ORCHESTRATION_FAILED`. This was an application idempotency defect, not a
test timeout. `TranscriptionsService.create` now acquires a transaction-scoped advisory
lock for the canonical fingerprint before transcript/job/outbox creation, consistent
with the existing usage/credit locking approach. No authorization or public contract
changes. The existing regression now uses six concurrent coordinators and checks one
transcript, one processing job, one outbox event, and no failed run. Focused project
workflow/transcription rerun passed all 19 tests before the full-suite rerun.

New integration runner-safety tests actually exercise unsafe-target refusal without
credential output and existing-disposable-database refusal while preserving a sentinel.
They do not connect to or clean the canonical database.

Local Linux evidence is Debian Bookworm containers, not a GitHub-hosted Ubuntu run.
The latter remains unverified until this repository is configured and pushed.

## Validation evidence (2026-10-22)

| Executed check | Actual result |
|---|---|
| Windows `pnpm test` before new safety coverage | 224 passed |
| Linux `pnpm test` after portability correction | 230 passed, 33 files |
| Initial Linux full integration run | 161 passed, 1 failed, 10 skipped; fingerprint race captured |
| Focused corrected workflow/transcription integration | 19 passed |
| Final Linux full `pnpm test:integration` | 164 passed, 10 intentional skips; 28 passing files, 4 opt-in files skipped, 367.97 seconds |
| Typecheck after application correction | PASS, all workspace projects |
| ESLint after safety-regex correction | PASS |
| Prisma schema validation | PASS |
| Linux ESLint, Prisma validation and full workspace typecheck | PASS, executed sequentially after the integration suite |
| actionlint 1.7.12 across four workflows | PASS with only the intentional constant-false placeholder warning excluded |
| Compose CI syntax / isolation overlay | PASS, actual isolated services became ready |
| Read-only canonical backup comparison before staging refresh | All 55 tables identical, sequences equal |
| GitHub-hosted Actions / GHCR publication | NOT RUN; no Git remote/account configuration available |

The ten provider skips are final-selection real provider (1), visual-provider real
fixtures (4), semantic real provider (2), transcription real provider (2), and the
opt-in real visual-provider scenario inside reframe integration (1). They require
explicit models/endpoints/fixtures and are not silently replaced by real-AI claims.

Static validation command (the single excluded diagnostic is required by the
unconditionally disabled cloud scaffolds, not an executable workflow error):

```sh
actionlint -shellcheck= -ignore 'constant expression "false" in condition' .github/workflows/ci.yml .github/workflows/docker-publish.yml .github/workflows/deploy-staging.yml .github/workflows/benchmark-ai.yml
```

The downloaded actionlint release archive was checked against upstream release
SHA-256 checksums. ShellCheck is not installed locally; actionlint's ShellCheck
integration was explicitly disabled, not claimed passed.

After the successful full Linux run, PostgreSQL reported zero leftover integration
databases. Only the owned `clip-ci-3h1-linux` rehearsal containers/network/ephemeral
data were removed; development/staging services and volumes were not part of cleanup.

## Updated local production-stack results

All four existing production Dockerfiles built successfully, sequentially, including
the final API cache-mount adjustment. `pnpm build` ran inside the Linux API/worker
build stages, and Web's own production build passed. Build logs remain ignored at
`.deploy-test-3h1/build-{api,api-final,worker,web,migrate}.log`.
The refreshed images use local tag `phase3h1-20261022`, **not** a published Git SHA release.

| Component | Verified local image ID | Local image size |
|---|---|---:|
| API | `sha256:646dc814035c8e19a20845fb941f78532f78c9854e8d872736de2b84ec6b567f` | about 1.38 GB |
| Web | `sha256:4a624ff0a816d95115649cefc51eaa0e3387ec3e5842b602615c49c71d752382` | about 411 MB |
| Worker | `sha256:d5859e02b7224c348c55736469fcc8d86983b580749ef5ba9ef761c5b4b9392c` | about 2.44 GB |
| Migrate | `sha256:688c66c80b404932095e0a1522dedbe9f0b40d322b7e0081852e1da3f94f583f` | about 823 MB |

Sizes are Docker's local uncompressed accounting, not measured GHCR transfer sizes.
Shared layers reduce aggregate storage; still budget several GB per retained release
and measure actual registry/cache usage rather than assuming tiny free-tier images.

Read-only `prisma migrate status` in the new migration image confirmed all 24 staging
migrations are up to date. No migrations or database resets were performed. Only
API/Web/worker were recreated using `--no-deps --no-build --wait`; PostgreSQL, Redis,
MinIO, proxy, SMTP and Whisper containers were left running. Original PostgreSQL
`clip-local-staging-3f1_postgres-data` and MinIO `clip-local-staging-3f1_minio-data`
mounts remain identical. Provider configuration hash remains identical, preserving
MFA keys, secure session settings, Stripe TEST configuration and storage credentials.
The old exited acceptance-provider orphan was reported by Compose but not removed.

Actual refreshed-stack checks:

- HTTPS Web and API `/api/health/ready`: HTTP 200.
- Native ONNX import and supported CPU backend: PASS. CPU/WebGPU bundled;
  CUDA/TensorRT not bundled. No new AI inference or model substitution.
- Real FFmpeg caption regression inside the new worker: CLEAN and BOLD_HIGHLIGHT
  both PASS, painted X range 120–957 within the required 96–983 safe area, 25,370
  painted pixels; cue timing preserved. No customer render or compute charge.
- Two new actual Edge Playwright smoke scenarios: **2 passed in 45.5 seconds**.
  Legitimate registration/email verification/MFA, returning password+TOTP login,
  secure HttpOnly cookie, refresh, CSRF rejection, logout, Overview, Projects library,
  project creation, a two-second synthetic upload processed to READY, Security,
  ordinary-user admin rejection, existing paid Usage display and real stored clip
  playback all verified. No processing CTA or Whisper/Qwen rerun was used.
- Existing disposable paid fixture remained STARTER with grant 100,000 units,
  available 84,139 units, and identical before/after credit summary. No Stripe call
  was made to create a purchase/invoice or alter any subscription.
- After smoke, staging had 83 succeeded jobs (one new media inspection), the same
  two historical failed jobs, and 55 SENT security notifications.
- Separate existing disposable-admin Playwright scenario: **1 passed in 9.7 seconds**
  (scenario 5.1 seconds). Trusted guarded staging-only fixture provisioning, real
  password login/enrollment, password-only admin API denial, ADMIN_MFA_VERIFIED,
  database/Redis health, idle-worker unavailable state, Unlimited internal allowance,
  refresh and backend logout were verified. No existing administrator was modified.

After all three browser scenarios passed, the four existing mutable local aliases
`clip-{api,web,worker,migrate}:local-staging-3f1` were advanced to the validated images.
Each alias was first checked against its recorded rollback image to reject a
concurrent operator change. This prevents a later ordinary Compose invocation using
the unchanged provider file from silently reverting to pre-3G images. Rollback aliases
retain the old image IDs. This is local image tagging, not registry publishing.

Application-only rollback for this unchanged-schema local rehearsal:

```powershell
$env:BUILD_VERSION='rollback-3h1-20261022'
docker compose --env-file .deploy-test-3f1/provider.env -p clip-local-staging-3f1 -f infrastructure/compose.production.yml -f infrastructure/compose.local-staging.yml -f infrastructure/compose.staging-real-ai.yml up -d --no-deps --no-build --wait --wait-timeout 120 api worker web
Remove-Item Env:BUILD_VERSION
```

This rollback path is documented, not executed. Do not run `down --volumes`, change
MFA keys, or down-migrate/restore the database. Future schema changes require a new
compatibility review; this phase added none.

Safe smoke repeat (requires existing isolated staging and the ignored legitimate
disposable OWNER session; do not copy that session to GitHub):

```powershell
$env:NEXT_PUBLIC_API_URL='https://localhost:8443/api'
$env:MAILPIT_API_URL='http://127.0.0.1:18025'
pnpm exec playwright test --config playwright.deployment-readiness.config.ts
pnpm exec playwright test --config playwright.local-staging.config.ts --grep 'trusted disposable administrator'
Remove-Item Env:NEXT_PUBLIC_API_URL,Env:MAILPIT_API_URL
```

TLS certificate verification is relaxed only by these fixed loopback rehearsal
configs. Do not use that setting for future public staging acceptance.

## Final classification

| Area | Classification | Boundary |
|---|---|---|
| CI FOUNDATION | PARTIAL | Implemented and locally validated; actual GitHub runner execution unavailable without a remote/repository setup |
| LINUX TEST COMPATIBILITY | READY for deterministic CI | Linux full units/integration/lint/typecheck/Prisma pass; full Linux Playwright preparation/lifecycle remains unverified and is not included in routine CI |
| DOCKER IMAGE PUBLISHING | PARTIAL | Four Linux production images built; manual-only guarded GHCR workflow statically validated but not activated/executed |
| LOCAL UPDATED-IMAGE VERIFICATION | READY | Updated images deployed safely; 2 normal/paid smoke scenarios + 1 admin scenario passed, runtime caption regression passed |
| CLOUD DEPLOYMENT PREPARATION | READY as disabled scaffolding | Design and fail-closed placeholders only; actual cloud deployment/IAM/host-wrapper implementation intentionally unavailable |

**OVERALL: PARTIAL — critical remote GitHub/GHCR execution remains unverified.**
Final host unit rerun after all source corrections: 230 passed across 33 files
(82.75 seconds). Final ESLint and actionlint checks passed. Final canonical read-only
comparison again found all 55 tables identical and sequences equal. All 26 source
manifest paths were verified present. No source files beyond that manifest were
intentionally changed; generated local evidence remains ignored.

No claim of public staging deployment or production readiness. The exact optional
provider tests, Linux browser lifecycle, GitHub plan/package/budget settings, broader
hosting/GPU feasibility, and future cloud authorization remain explicit limitations.
No cloud resources, billing upgrades, Stripe invoices/purchases, protected subscription
changes, canonical database resets, public deployments or model replacements occurred.

## Exact source files created or modified in this phase

1. `.github/workflows/ci.yml` (new)
2. `.github/workflows/docker-publish.yml` (new)
3. `.github/workflows/deploy-staging.yml` (new, disabled)
4. `.github/workflows/benchmark-ai.yml` (new, disabled)
5. `package.json`
6. `scripts/run-integration.mjs` (new)
7. `scripts/run-integration.ps1`
8. `scripts/e2e-stack.mjs`
9. `tests/integration-resource-setup.ts`
10. `infrastructure/compose.ci.yml` (new)
11. `infrastructure/compose.ci-linux.yml` (new)
12. `infrastructure/Dockerfile.ci` (new)
13. `infrastructure/Dockerfile.ci.dockerignore` (new)
14. `infrastructure/Dockerfile.api`
15. `infrastructure/Dockerfile.worker`
16. `infrastructure/Dockerfile.web`
17. `infrastructure/Dockerfile.migrate`
18. `tests/unit/ci-safety.test.ts` (new)
19. `tests/unit/queue-isolation.test.ts`
20. `tests/integration/ci-runner-safety.test.ts` (new)
21. `tests/integration/project-workflow.test.ts`
22. `apps/api/src/transcriptions.service.ts`
23. `playwright.deployment-readiness.config.ts` (new)
24. `tests/e2e/deployment-readiness.spec.ts` (new)
25. `tests/e2e/local-staging.spec.ts` (isolated operator-fixture guard)
26. `docs/PHASE_3H_1.md` (new)

No lockfile, Prisma migration, existing deployment secret/configuration file or
protected billing record is part of the source change set. Ignored generated
backup/log/tool/media files are local evidence, not source deliverables.
