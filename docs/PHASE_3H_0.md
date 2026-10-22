# Phase 3H.0 — hybrid deployment feasibility: CI/CD addendum

Architecture audit dated **2026-10-22**. Design only: no workflow, cloud resource,
registry, IAM binding, secret, deployment or benchmark is created/executed here.
This document did not previously exist. It records the requested CI/CD extension;
it does **not** claim the broader Google Cloud hosting/GPU feasibility audit is done.
Earlier Oracle decisions in `PHASE_3F.md` and `DEPLOYMENT.md` remain historical, not
authorization to provision a Google Cloud replacement.

## 1. Decision and prerequisites

Use ordinary GitHub-hosted Linux runners, GitHub Actions validation and, subject to
registry approval, **private GHCR** application images. Publish validated main-branch
releases without deploying them. Deployment and real-AI benchmarking are separate,
explicitly authorized manual operations against an already-running staging VM.
No self-hosted runner, Kubernetes, Cloud Build service or paid CI vendor is needed.

There is currently no `.github/workflows` directory and no configured Git remote.
Repository owner/ID, visibility, plan, permitted actors, default branch protection,
registry approval and Google project/VM identifiers are therefore **unverified**.
`main` below is the requested policy branch, not a discovered remote configuration.
These facts must be resolved before enabling publication or cloud credentials.

## 2. Repository evidence and implementation gaps

| Inspected surface | Actual paths / commands | CI/CD implication |
|---|---|---|
| Workspace | `pnpm-workspace.yaml`: `apps/*`, `workers/*`, `packages/*` | Root build context; shared package changes affect multiple runtimes |
| Toolchain | Root `package.json`: Node `>=24 <25`, `packageManager: pnpm@11.19.0` | Pin Node 24 patch and pnpm 11.19.0; frozen lockfile, no arbitrary upgrades |
| Validation | `pnpm lint`, `pnpm typecheck`, `pnpm db:validate`, `pnpm test`, `pnpm build` | Existing lint, TypeScript, Prisma, unit and recursive production build commands |
| Prisma | `pnpm db:generate`; `@clip/database` has `prisma:migrate = prisma migrate deploy` | Generate before checks; migrations only against disposable CI data or separately guarded staging |
| Integration | `pnpm test:integration` → `scripts/run-integration.ps1` | Calls Windows `powershell`, not portable Linux `pwsh`; needs a portable runner |
| Isolation | `scripts/assert-disposable-database.mjs`, `tests/integration-resource-setup.ts`, `vitest.config.ts` | Allowlisted names; migrated template cloned per file; `fileParallelism:false` |
| Queue | `packages/queue/src/index.ts` | Queue name uses `QUEUE_NAMESPACE`; not sufficient to isolate databases/storage by itself |
| Test infrastructure | `infrastructure/docker-compose.yml` | Defaults to `clip_platform`, development credentials/volumes and broadly bound ports; do not use unchanged in CI |
| Browser | `playwright.config.ts`, `scripts/e2e-stack.mjs`, `tests/e2e/mfa.ts` | One worker, real email/MFA, supervised API/Web/worker; local 3100/3101; currently Windows-oriented launch/preparation helpers |
| Creator groups | `scripts/run-creator-mfa-acceptance.ps1` | Automatic, Retry, URL groups and separate `-Suite UI`; preserve fail-once and URL-worker environment differences |
| Security groups | `scripts/run-admin-acceptance.ps1` | Four admin, three management, four anchored session scenarios; real trusted fixture provisioning |
| HTTPS rehearsal | `playwright.production.config.ts`, `playwright.local-staging.config.ts` | Fixed local origins and local certificate exceptions; not cloud smoke configurations |
| Real-AI evidence | `tests/e2e/staging-real-ai.spec.ts`, `staging-long-asr.spec.ts`, `local-staging-operator.ts` | Hardcoded local container/workspace/session and operator assumptions; cannot point unchanged at Google staging |
| Production topology | `infrastructure/compose.production.yml` | Local image tags/build sections; named data volumes; one-shot migration dependency; only proxy publicly published |
| Existing deploy helper | `scripts/deploy-oracle-server.sh` | ARM64 checkout/build, model pull, broad Compose up and image prune; **not** the proposed Google digest deployment path |
| Backup helper | `scripts/backup-create.ps1` | Targets normal local development infrastructure; do not run it as a staging backup command |

Production image inventory (all `build.context: ..` relative to the Compose file,
therefore repository root; direct Buildx context is `.`):

| Image | Dockerfile | Actual package/build behavior |
|---|---|---|
| API | `infrastructure/Dockerfile.api` | `@clip/api`; install, generate Prisma, full `pnpm build`, runtime-package preparation, `pnpm --filter @clip/api deploy --prod` |
| Web | `infrastructure/Dockerfile.web` | `@clip/web`; filtered Next build and Linux standalone output; build args `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_AUTH_MODE=session` |
| Worker | `infrastructure/Dockerfile.worker` | `@clip/jobs-worker`; full recursive build, runtime-package preparation and filtered deploy; FFmpeg/libass/ONNX runtime, non-root, tini |
| Migration | `infrastructure/Dockerfile.migrate` | `@clip/database`; generated Prisma and deploy package; runtime `node node_modules/prisma/build/index.js migrate deploy` |

`scripts/prepare-runtime-packages.mjs` rewrites package exports for deployment; run
it only inside image builds/disposable packaging directories, not on a checkout
later reused for tests. API/worker builds currently rebuild all apps. No models or
weights should enter images: `.dockerignore` excludes models, tests, local evidence,
backups, environment files and credentials. Base Node and several infrastructure
tags still float; approve digest pins in 3H.1 before treating builds as reproducible.

## 3. Workflow dependency and trigger design

| Proposed file | Trigger | Jobs / dependencies | Privileges |
|---|---|---|---|
| `.github/workflows/ci.yml` | `pull_request`, `push` to `main` | validate → isolated integration → production build; trusted main also runs bounded browser groups → final aggregate status | `contents:read`; no cloud OIDC, package write or application secrets |
| `.github/workflows/docker-publish.yml` | Successful main **push** CI completion; optional approved main manual rerun | verify CI/source → affected-image builds → digest manifest | `contents:read`, `actions:read` for run verification, `packages:write` only in publish job |
| `.github/workflows/deploy-staging.yml` | `workflow_dispatch` only, initially disabled | authorize/digest verification → WIF/read VM → host preflight/backup/migration → app replacement → smoke → record | `contents:read`, `actions:read`, `packages:read`, `id-token:write` only where needed |
| `.github/workflows/benchmark-ai.yml` | `workflow_dispatch` only, initially disabled | authorize → running-host/provider/fixture/credit checks → one bounded job → measurements | Separate benchmark WIF identity; no publish/deploy/provision privilege |

Use per-PR CI concurrency with superseded runs cancelled. Deploy and benchmark share
one staging mutation concurrency group with **cancel-in-progress:false** plus a
host-side lock. Never cancel a running migration to make room for a newer release.
Do not add a source-commit deployment trigger or a deployment `workflow_run` chain.

### `ci.yml`

1. Start on `ubuntu-24.04` x64; no OS matrix initially. Install exact package manager,
   `pnpm install --frozen-lockfile`, `pnpm db:generate`; install host FFmpeg/FFprobe,
   required fonts/OpenSSL and browser OS dependencies. Record versions. Pin approved
   action revisions and test-service image digests.
2. Run `pnpm lint`, `pnpm typecheck`, `pnpm db:validate`, then `pnpm test`. Use the
   standard unit exclusion rules; do not accidentally execute Playwright via Vitest.
3. Run the **entire isolated integration suite** through the planned portable runner.
   It must retain existing migrated-template/per-file clone behavior. No raw
   `vitest tests/integration` invocation bypasses the safety setup.
4. Run `pnpm build` after resource-sensitive tests, never alongside video integration.
   Do not parallelize expensive suites within one small runner. Container builds
   belong in publish; Dockerfile changes also get a no-push smoke build in CI.
5. On trusted main, run deterministic creator, retry, URL/provider, MFA/admin/session
   and UI browser groups sequentially with the existing MFA-aware helpers. Initially
   use a Chrome channel with H.264 support on Linux and prove actual playback, rather
   than assuming bundled Chromium decodes the output. Do not require local Edge.
   PR browser smoke may be added after minute measurement; privileged credentials
   are never added to PR tests.
6. Emit machine-readable test totals, failures and skips plus a Markdown summary.
   Do not freeze today's totals into permanent workflow expectations. Compare skips
   against an explicit reviewed allowlist and fail unexpected skips.

Known optional-provider exclusions: `transcription-real-provider.test.ts` requires
`REAL_ASR_FIXTURE_VIDEO`, `REAL_ASR_ENDPOINT`, `REAL_ASR_MODEL`;
`semantic-ranking-real-provider.test.ts` requires `RUN_REAL_SEMANTIC_TESTS` and
configured provider; `final-selection-real-provider.test.ts` requires
`RUN_REAL_FINAL_SELECTION_TESTS`; `reframe-provider-real.test.ts` requires
`RUN_REAL_REFRAME_TESTS` and external model/fixture files. Prior full-suite evidence
reported ten opt-in skips; CI must report actual discovered cases/reasons, not
silently filter files or claim those external cases passed.

**Required test portability work:** add `scripts/run-integration.mjs` and a common
test-infrastructure helper; preserve the Windows entry point or forward it to the
portable implementation. `tests/integration-resource-setup.ts` currently hardcodes
`-f infrastructure/docker-compose.yml`; changing only a CI environment variable would
not replace that file. Teach setup and preparation to use the same explicitly
allowlisted CI Compose arguments. Add `infrastructure/compose.ci.yml` with disposable
PostgreSQL/Redis/MinIO/Mailpit, loopback ports, unique project/run names and bounded
temporary volumes. No `clip_platform` database is initialized or accepted.

Provide unique `clip_integration_<run>_<attempt>` and `clip_e2e_<run>_<attempt>` names,
queue namespaces, bucket/prefixes and test-only MFA/action keys. Check Docker project
ownership and database host/name **before** destructive commands. Fixtures that
hardcode `clip_e2e` must either remain in a fully isolated runner job or be updated
consistently, not half-renamed. Integration and E2E must never run concurrent consumers
over the same resource namespace. Cleanup in an `always` block targets only that
run's ephemeral project; never generic prune or unqualified volume removal.

Set `NODE_ENV=test`, session/MFA mode, `BILLING_ENABLED=false`, deterministic AI and
local SMTP. Remove all real Stripe/provider secrets and real-provider opt-ins from
CI. CI has no private tunnel to development/staging and no canonical backup. Even
malicious PR code can reach only disposable services and a read-only workflow token.
Do not use `pull_request_target` to execute PR code, privileged follow-up artifacts,
or deployment credentials. Cache publication from untrusted PRs must not feed a
trusted image build. [GitHub secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use)

### `docker-publish.yml`

Recommend `ghcr.io/<approved-owner>/clip-{api,web,worker,migrate}` as private packages,
but registry/owner approval is still required before first publication. No Google
registry resource is created to implement this design.

For `workflow_run`, explicitly require success, original event **push**, source
repository equal to this repository, branch `main`, and a verified `head_sha` on
approved main history. A CI run for a fork PR targeting main does not qualify.
Check out that exact verified SHA, not a moving branch or an artifact-supplied ref.
Manual publication has the same authorization/CI-success checks.

Use an audited affected-path mapper: web-only → Web; API-only → API; worker-only →
worker; migration/database changes → migration plus compatible API/worker (and Web
if its dependency graph changes). Root manifests/lockfile/workspace configuration,
shared packages, runtime packaging, unknown build inputs or uncertain graph → rebuild
all four. Dockerfile changes rebuild their image. Documentation-only changes do not
publish images. Verify the graph against actual workspace manifests in 3H.1.

Use Buildx and per-image trusted-main cache scopes. Layer cache is justified by the
shared install/full-build steps. A `RUN --mount=type=cache` pnpm store is **not**
automatically persisted by exporting ordinary layers; do not promise that benefit
without validating cache-mount export. Start with native `linux/amd64` if the approved
VM matches the tested x64 stack; no costly emulated multi-architecture matrix until
the hosting decision requires it. Never switch AI models to fit a runner.

Tag each built image `sha-<full-git-sha>` and label source revision/platform. Tags are
not inherently immutable: refuse an existing SHA tag with a different digest and
deploy only `name@sha256:<64hex>`. Record registry-returned digest, source SHA, build
run ID, platform, Web public configuration and migration manifest/checksums in a
release manifest. Carry forward explicit verified digests/source revisions for
unchanged components; do not relabel old images as newly built from this commit.
Keep current and previous compatible releases locally and in GHCR.

No secrets as build arguments or copied `.env` files. Web needs the approved public
staging API URL at build time: `NEXT_PUBLIC_API_URL` and session mode are its only
public configuration inputs. Do not claim one Web digest can be retargeted at runtime
without testing an intentional same-origin URL design. Base image updates require
reviewed new commits rather than overwriting a previously published SHA release.

## 4. Manual deployment and rollback safety

Initially leave the deployment workflow disabled and its cloud execution job with
an unconditional false gate in the future implementation. Do not create a usable
deployment federation binding until separate authorization. A mutable convenience
flag is not the sole approval boundary. Enabling requires a reviewed change plus
approved cloud/registry identities and an operator-owned runbook.

Required dispatch inputs: approved release commit/run and explicit full image
digests for API/Web/worker/migrate (or a verified manifest containing all four),
expected migration state, target environment confirmation and rollback mode when
applicable. No arbitrary host, shell command, branch, Compose path or database URL.
Validate digest syntax and registry/package allowlist; verify the manifest through
the authenticated GitHub run API and corresponding registry metadata before SSH.

Deployment sequence:

1. Require approved numeric actor IDs, `refs/heads/main`, the exact repository and
   workflow; deny reruns (`run_attempt != 1`) and require a fresh authorized dispatch.
   Check both initiating and triggering actors. Keep cloud jobs separate from
   checkout/test jobs; never execute untrusted release scripts with cloud credentials.
2. Obtain short-lived Google credentials through OIDC/WIF. Read the fixed VM in its
   approved project/zone; require `status=RUNNING`. Stop on TERMINATED, SUSPENDED,
   missing/mismatched VM or unavailable GPU provider. **Never start, resize or create**
   a VM, disk, network, registry, snapshot or other chargeable resource.
3. Connect over IAP TCP/SSH with OS Login. Match immutable instance ID, staging labels,
   architecture, trusted SSH host identity and a root-owned staging identity file.
   Require exact Compose project, PostgreSQL database **not** `clip_platform`, Redis
   namespace, bucket, secure session/MFA configuration, approved provider endpoints
   and Stripe TEST configuration. Refuse any mismatch; do not silently rewrite env.
4. Acquire host deployment/benchmark lock. Check free disk, current image manifest,
   health and active jobs. Drain/pause new creator submissions through a planned
   controlled maintenance path; wait a bounded interval for existing jobs or abort.
   A worker restart must not race unreviewed schema changes or lose durable ownership.
5. Verify a recent consistent staging backup and restore evidence. Run a staging-only
   encrypted backup to existing approved storage if required; do not call the local
   development backup helper, provision backup infrastructure or create snapshots.
   Insufficient pre-existing backup capacity is a blocker, not permission to buy it.
6. Compare `_prisma_migrations`, failed/pending state and checksums to the release
   migration manifest. A status/diff check alone cannot prove application rollback
   compatibility. Require reviewed expand/contract compatibility for current and
   previous images; destructive/incompatible migrations abort unattended execution.
   Rehearse migrations and previous-image compatibility on disposable CI data.
7. Pull approved digests, record the previous complete release manifest, then run one
   guarded migration container using `prisma migrate deploy`. Never reset, seed,
   truncate or resolve/roll back migrations automatically. Stop on migration failure.
8. Use a planned `infrastructure/compose.staging-images.yml` override with digest-only
   application images and **no local build**. Preserve the already-approved project
   name and exact named volume mounts (`postgres-data`, `redis-data`, `minio-data`,
   model/scratch/Caddy volumes). Replace only application containers with explicit
   `--no-build --no-deps`; migrations have already run separately. Never `down -v`,
   broad `up`, `--remove-orphans`, model pulls or image pruning during deployment.
   Keep PostgreSQL/Redis/MinIO running and unchanged.
9. Check API `/api/health/live`, `/api/health/ready`, `/api/health/version`, internal
   worker readiness, DB/storage connectivity and expected release identities. Add a
   parameterized cloud Playwright smoke configuration: real trusted HTTPS validation,
   dedicated disposable MFA account, protected-route rejection and bounded project/
   upload access. No reset of the deployed DB or deterministic AI substituted into
   a production-mode stack. Keep public metrics and data-service ports closed.
10. Record digest manifest, migration outcome, health/smoke results and audit IDs.
    On smoke failure report unhealthy staging; application-only rollback may use the
    saved digests **only if** schema compatibility was prevalidated. Otherwise stop
    for an operator. Database restore is a separately approved coordinated recovery,
    never an automatic migration rollback or restore over the current database.

`compose.production.yml` currently uses `https://localhost` with internal Caddy TLS;
the Google overlay must supply approved hostname/public CA and proxy configuration.
Do not reuse local `ignoreHTTPSErrors:true` to make a cloud smoke pass. Only HTTPS
application ingress is public; IAP SSH is narrowly firewalled. PostgreSQL, Redis,
MinIO console/API administration, Ollama and Whisper stay private. The existing
signed-media proxy route is limited to the intended bucket, not general MinIO ingress.

## 5. OIDC, IAM and credential boundaries

Trust issuer `https://token.actions.githubusercontent.com` and the exact WIF audience.
Map numeric `repository_id`, `repository_owner_id`, `actor_id`, plus `ref`,
`event_name`, `workflow_ref`, `run_attempt` and subject. Enforce expected numeric
owner/repository/actor, main branch, `workflow_dispatch`, the exact deployment
workflow path and first attempt in the provider condition, not only YAML `if`.
Benchmark uses its own workflow identity/condition and narrower host command.
Do not copy an example subject blindly: GitHub's subject formats differ for newer
repositories and environment-bound jobs. Inspect the actual claims without logging
tokens before enabling access. [GitHub OIDC claims](https://docs.github.com/en/actions/reference/security/oidc)

Federate to a dedicated staging deploy service account with scoped
`roles/iam.workloadIdentityUser`, not downloaded service-account JSON. Limit IAM to
instance-read permissions (such as `compute.instances.get`, required project lookup),
OS Login on the target VM and IAP tunnel access to that instance/SSH port. If OS Login
requires `iam.serviceAccounts.actAs`, grant it only on the VM's narrowly privileged
attached account, never all service accounts. Do not use Owner, Editor, Compute Admin
or `osAdminLogin` as a shortcut. Validate the exact minimal CLI permissions during
authorized rehearsal. [Google WIF setup](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines),
[OS Login roles](https://docs.cloud.google.com/compute/docs/oslogin/set-up-oslogin),
[IAP forwarding](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding)

The workflow identity gets no start/stop/resize/create/delete, firewall, IAM-policy
write or resource-provision permission. The VM's own service account must likewise
lack provisioning privileges: SSH access can otherwise inherit metadata credentials.
The OS Login user is not in the Docker group. A separately installed root-owned
wrapper accepts only validated release manifests and fixed operations; it owns
Compose/env/volume definitions and permits no arbitrary sudo, scripts, mounts or
shell fragments. Access to that wrapper is powerful staging application deployment
authority, not a claim of isolation from a malicious **approved** release.

Cloud application secrets remain on the VM/approved Secret Manager resources, with
per-secret access for its runtime identity. CI needs neither DB credentials nor
Stripe/MFA secrets. For private GHCR pulls, prefer a short-lived workflow
`GITHUB_TOKEN` with explicit package-read access; transmit securely to a temporary
host Docker credential directory through stdin, never command-line/log output.
Delete it after pulls; do not persist a broad PAT on the VM. Confirm private package
access before approval; registry authentication is not supplied by Google WIF.

GitHub Free private repositories cannot be assumed to offer environments or required
reviewers. Even Pro/Team private environments do not automatically include reviewer
protection. Plan/visibility must be checked. If unavailable, use approved-actor/cloud
claim restrictions and explicit operator dispatch; if independent two-person approval
is required, remain manual/disabled until a supported protection model is approved.
Do not present a free-tier actor allowlist as an independent reviewer gate.
[Environment availability](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

## 6. `benchmark-ai.yml` — bounded hybrid inference evidence

Disabled until cloud deployment and benchmark execution are separately authorized.
GitHub-hosted runner only orchestrates the approved host; do not install a runner on
the VM or expose inference/database ports to make it reachable. Use the restricted
IAP path/host wrapper or an approved authenticated private provider route. The old
`host.docker.internal` GPU endpoint in `compose.staging-real-ai.yml` does not reach
the user's PC from Google Cloud. Local-GPU connectivity/availability/authentication
must be established by the broader hybrid audit first; missing reachability blocks
the benchmark instead of opening Ollama to the Internet or renting a GPU automatically.

Inputs identify deployed digest manifest, approved source SHA-256/duration/byte bound,
disposable staging workspace and maximum credit/runtime budget. Verify ownership,
MFA assurance, normal finite entitlement, available credits, concurrent reservations,
disk headroom and empty benchmark workload before starting. Exclude all protected
reference subscriptions/workspaces, including prior local staging fixtures. Do not
copy hardcoded workspace IDs or `stagingOperation` database execution into cloud CI.

Use a pre-provisioned disposable normal account with legitimate email verification
and TOTP enrollment. A narrowly scoped fixture secret is available only to the trusted
benchmark/smoke host procedure; never store real-user/admin factors in CI or bypass
MFA/session assurance. Complete the normal session flow and keep temporary cookies
private. If no funded, approved finite-credit fixture exists, stop for authorization;
never create a purchase/invoice, grant credits or inherit an admin exemption.

Run one approved source/workflow with `WORKER_CONCURRENCY=1`, one benchmark at a time
and one bounded set of existing pipeline retries, not an uncontrolled purchase/job
loop. Keep real Whisper, Qwen3:8B and FFmpeg identities/configuration in evidence;
do not relabel deterministic results as real AI. Initial proposed runner/remote
deadline: 45/40 minutes, with an independent host watchdog if the runner disconnects.
On timeout cancel via the canonical application path and observe worker cleanup/
reservation settlement; runner cancellation alone does not stop a remote media job.

Measure stage/provider/end-to-end wall time, CPU, sampled memory/VRAM where available,
disk/scratch growth, artifact hashes and credit reservation/settlement. Distinguish
sampled maxima from guaranteed peaks and cloud CPU work from local-GPU inference.
Collect redacted JSON summaries only; no source media, model weights, account factors,
signed URLs or raw transcript dumps in Actions artifacts. No cloud machine is started
or resized and no provider/model resource is provisioned by this workflow.

## 7. Estimated cost and financial guardrails

Provider facts checked on the audit date, not guaranteed future pricing:

- GitHub Free includes 2,000 private-repository runner minutes/month and 500 MB of
  Actions artifact storage; other account usage shares the allowance. Standard public
  repository usage differs, but do not make proprietary source public to cut cost.
  Current standard Linux 2-core list rate is $0.006/minute beyond included usage;
  per-job rounding applies. [Included usage](https://docs.github.com/en/billing/reference/product-usage-included),
  [runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)
- Cache has a separate default 10 GB/repository allowance; increasing its configured
  storage can incur charges. Keep the default ceiling, separate trusted cache scopes
  and measure eviction rather than enabling paid cache expansion.
  [Cache limits](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)
- GHCR container storage/bandwidth are **currently free**, a distinct policy from
  ordinary GitHub Packages storage/transfer quotas. Prefer private GHCR over creating
  Google Artifact Registry for this low-cost stage; recheck policy before activation.
  [GHCR billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)
- Google Artifact Registry is an alternative only after approval: its documented
  free storage is 0.5 GiB-month/account, with regional/Internet transfer rules. That
  small free allowance must not be assumed sufficient for these four images.
  [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing)

Planning model, **not measured GitHub runner performance**:

| Monthly operation assumption | Runs × summed job minutes | Minutes |
|---|---:|---:|
| PR checks + full isolated integration/build | 30 × 18 | 540 |
| Main validation | 10 × 20 | 200 |
| Trusted-main browser job | 10 × 12 | 120 |
| Affected-image publication | 10 × 15 | 150 |
| Manual staging deploy/smoke | 4 × 8 | 32 |
| Authorized real-AI benchmark orchestration | 2 × 30 | 60 |
| **Illustrative total** | | **1,102** |

Headroom against 2,000 minutes is 898 **only if the account has no other usage**.
Cold multi-image builds/browser runs could double this estimate; measure the first
few runs and stop at the budget rather than promising $0 forever. VM uptime,
storage, IAP/network egress and any external inference costs are separate; an
already-running VM is not free merely because Actions did not start it.

Start with 3-day failure-summary retention and 7-day tiny release manifests. A
target of 25 MB × four daily runs × three days is 300 MB active artifacts before
other usage; enforced upload-size caps matter. Do not upload raw MFA Playwright
traces/screenshots/HTML reports: they can contain passwords, factors, cookies and
action links. Sanitize summaries and allow only reviewed non-sensitive captures.
Fork PRs upload no sensitive diagnostics. Never cache `.env`, session state, backups,
models, media, PostgreSQL volumes or Docker registry credentials.

Keep only a bounded number of application releases plus all current/rollback image
references; model data stays outside images. Actual compressed registry layer sizes
must be measured in the first publish. Build cache and release images have separate
retention policies; do not delete a rollback digest during cache cleanup.

The account owner must configure Actions/Packages/cache budgets with **Stop usage
when budget limit is reached**, zero approved overage where supported, and low
usage alerts before enabling workflows. Verify that the UI actually blocks additional
billable usage; notification-only budgets are not a hard cap. Do not increase limits
automatically. GitHub controls do not cap Google Cloud spending; keep cloud IAM
non-provisioning and record separate cloud billing alerts/quotas in the hosting audit.
[GitHub budget controls](https://docs.github.com/en/billing/how-tos/set-up-budgets)

## 8. Expected configuration and Phase 3H.1 changes

| Configuration | Storage / permission boundary |
|---|---|
| Repository/owner numeric IDs, allowed actor IDs, main ref | Reviewed workflow + WIF conditions; not secrets |
| Approved registry/package names, public Web API URL | Repository configuration/release manifest; no registry enabled yet |
| Google project number/ID, zone, instance immutable ID, WIF provider and deploy SA | Non-secret approved configuration; no service-account private key |
| Cloud deploy/benchmark activation | Initially disabled jobs + no active federation grant; separate explicit approval |
| GHCR publication/pull | Job-scoped `GITHUB_TOKEN`, package access granted only to this repository |
| Staging DB/Redis/storage, SMTP, session/action signing, MFA key ring | VM/approved secret store only; never PR validation or image layers |
| Stripe secret/webhook/Price mapping | Separate staging TEST secrets only; absent from standard CI; never live keys |
| Smoke/benchmark fixture identity and factors | Dedicated disposable staging account; tightly scoped host secret access; no admin/real account factors |
| Test infrastructure credentials | Ephemeral test-only values in disposable jobs; no access to real services |

Planned implementation, **not performed by this addendum**:

1. Add the four `.github/workflows/*.yml` files after repository/registry approval;
   keep both cloud-execution workflows disabled. Pin checkout, Node/pnpm setup,
   Buildx/build-push/login, artifact and Google auth actions to verified full commit
   SHAs; record audited upstream versions. No fabricated SHA placeholders in runnable YAML.
2. Add portable integration/E2E runners, CI Compose and shared ownership/isolation
   helpers. Update root package commands and setup coherently, preserving Windows
   behavior. Add Linux process-tree shutdown tests: current non-Windows supervisor
   sends SIGTERM only to the direct pnpm child, unlike Windows tree termination.
3. Add reviewed affected-image mapping, release/digest/migration manifest generation
   and validation; pin base/test images; verify Buildx cache behavior and image sizes.
4. Add digest-only staging Compose/proxy overrides and a fixed root-owned host release
   procedure with locks, backup requirements, identity/volume checks, migration
   compatibility review and application-only rollback. Do not reuse Oracle build/
   model-pull/prune deployment logic or local canonical backup commands.
5. Add parameterized cloud HTTPS smoke and real-AI benchmark harnesses. Remove local
   container/fixture/session assumptions without introducing public recovery, role,
   MFA, billing or worker bypasses. Add remote watchdog/cancellation measurements.
6. Add regression tests for unsafe DB/host/namespace refusal, actor/ref/manifest
   mismatch, stopped VM refusal, no provisioning commands/permissions, digest-only
   selection, volume preservation, incompatible migration rejection and conditional
   app-only rollback. Test with mocked cloud APIs/disposable resources first; do not
   represent those tests as a deployed cloud acceptance.

## Audit outcome

**CI/CD DESIGN DOCUMENTED — IMPLEMENTATION AND CLOUD EXECUTION NOT AUTHORIZED HERE.**
Feasible low-cost path, with Linux harness portability, registry/repository governance,
Google target/private GPU connectivity and deployment-wrapper safeguards still to be
implemented/approved. Current account budgets, IAM and environment protection have
not been configured or verified remotely. No application tests were rerun for this
documentation-only task; prior Phase 3G results are not new CI execution evidence.

Only file created/modified for this addendum: `docs/PHASE_3H_0.md`.

Documentation validation: verified 20 referenced existing repository paths and
confirmed that no workflow directory was created. Proposed paths are explicitly
identified as Phase 3H.1 deliverables, not existing commands or deployed safeguards.
