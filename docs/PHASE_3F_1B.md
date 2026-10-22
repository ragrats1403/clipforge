# Phase 3F.1B — Docker stability and billing-enabled acceptance

## Latest closure — Phase 3F.1B.1, 2026-10-19

- **STAGING STRIPE RECONCILIATION: PASS.** Genuine Stripe TEST events delivered
  through the HTTPS container ingress and normal BillingService; canonical
  STARTER entitlement, exact period/customer mapping and one 100,000-unit grant.
- **AUTOMATIC CREDIT SETTLEMENT: PASS.** Two real browser/container media journeys
  prove automatic dispatch settlement, downstream failure, user retry, duplicate
  retry rejection, valid output, persisted balance and cross-workspace denial.
- **DOCKER/WSL STABILITY: PARTIAL.** Bounded checks passed without a new service
  failure. The previously reproduced Windows forwarding fault remains a known
  local-platform limitation with a scoped recovery procedure, not a resolved
  Docker Desktop root cause. It is nonblocking for these container billing gates;
  it is not evidence of reliability on a future external Linux staging host.
- **Phase 3F.1B: READY for its scoped billing/accounting acceptance**, with that
  local-platform limitation explicitly retained. Overall **Phase 3F.1 remains
  PARTIAL**: no real-AI acceptance, public deployment or Phase 3F.1C was started.

### Provider evidence and approval boundaries

Read-only audit first found six existing subscriptions. Four nonprotected
disposable candidates referenced different, nonstaging workspace identities;
none was reassigned. User explicitly authorized one new TEST subscription and,
later, one additional USD 12.99 TEST invoice on that same disposable subscription.
Official `pm_card_visa` was attached through Stripe's TEST API; no PAN/CVC was
handled by ClipForge. Account: `acct_1UPgBuB3qGhJjnlw`. Price verified remotely:
`price_1UPgd9B3qGhJjnlw4abBSBLf`, USD 12.99/month, non-live.

Disposable resources, retained active for user-controlled cleanup:

| Resource | Identifier |
|---|---|
| Workspace | `92f701cf-e6ed-4cf6-890f-5683aeda0c5f` |
| Customer | `cus_VT3Qsh8W5LSt7g` |
| Subscription | `sub_1US7JUB3qGhJjnlwNYKZro5f` |
| Initial paid invoice | `in_1US7JUB3qGhJjnlwZBFhycXK` |
| Approved additional paid invoice | `in_1US7RPB3qGhJjnlwNy8Pc9pS` |
| Signed invoice event | `evt_1US7ShB3qGhJjnlwUYa4RQLi` |
| Later signed reconciliation event | `evt_1US7UgB3qGhJjnlwiRHq4PIY` |

The initial purchase test failed after payment because it expected the obsolete
invoice `paid` boolean; actual API evidence was `status=paid`, `amount_paid=1299`.
The test listener exited before that initial invoice event was forwarded. No
grant was invented to hide this. The same subscription was resumed, never replaced.
Stripe's current update API requires `billing_cycle_anchor: {type:'now'}`;
the flexible-mode reset changed the period but issued no invoice. With the user's
separate additional-invoice approval, one manually issued Stripe invoice linked
to that subscription was paid for the verified catalog amount. This is **real
provider API billing, not hosted Checkout and not automatic renewal evidence**.
The expired original period had no processing, consumption or grant; its missed
local-listener event was not reconstructed. The current period has one grant.

The listener used the same TEST key/account as the API and forwarded to
`https://localhost:8443/api/billing/webhooks/stripe`. Its self-signed local TLS
certificate was accepted only by the CLI forwarding client. Actual Stripe
signatures remained mandatory. The API loaded the captured signing secret through
ignored `provider.env`; no signing key was printed. `invoice.paid` returned **201**
and PostgreSQL persisted that exact event identity at `2026-10-19T03:42:11.340Z`.
The subsequent real subscription update returned **201** and was persisted at
`2026-10-19T03:44:14.034Z`; repeated reconciliation still left exactly one grant.
The canonical customer and period boundaries were independently compared to Stripe:
`2026-10-19T03:37:57Z` through `2026-11-19T03:37:57Z` for the current period.

An independently registered/email-verified/MFA-enrolled observer received **404**
when requesting the paid workspace's billing summary. Invalid signature: **400**.
Live-event rejection and duplicate invoice identities are deterministic integration
evidence, not attempts to create live resources or fabricate valid signatures.

The Stripe CLI credential is account-scoped and equals the existing local TEST
listener credential; it is **not a newly rotated or independently isolated staging
webhook credential**. This remains acceptable only for this loopback rehearsal.
External staging must use its own registered TEST endpoint/signing credential.
The listener is stopped after each bounded run. No public endpoint was provisioned.
Provider replay of an old event to the ephemeral CLI listener remains unavailable;
integration duplicate/out-of-order coverage is not represented as provider replay.

### Automatic workflow accounting evidence

`compose.staging-media-acceptance.yml` adds a private, unexposed HTTP fixture service.
The production worker retains `whisper-http` and `openai-compatible` adapters and
their normal response validation. Production's prohibition on built-in deterministic
providers remains unchanged. The fixture returns explicitly deterministic transcript,
ranking and boundary responses, and can return a controlled transcription HTTP 503.
FFmpeg/FFprobe, ingestion, all durable application stages, outbox/BullMQ, rendering,
private storage and final downloads remain real. This is not Whisper/Qwen quality
or GPU acceptance. The fixture is not included in production images.

Both ordinary disposable users registered, verified email, enrolled TOTP and had
`MFA_VERIFIED` OWNER sessions. Separate finite 100,000-unit application grants were
used before the provider-backed workspace became funded; they are clearly labeled
fixtures, not fake Stripe invoices/events or payments.

Latest successful workflow: `bff88c66-f7df-4934-8f62-363655eac35c`.
Latest failure/retry workflow: `f20ebd4b-dcd9-4e6c-984a-690691667b06`.
Both are durable **COMPLETED**. Each used a real 60-second uploaded source, generated
a valid downloadable video, and ended with:

| Accounting field | Value per workspace |
|---|---:|
| Granted | 100,000 units |
| Consumed | 1,000 units |
| Available | 99,000 units |
| Active reservations | 0 |
| Settled source reservations | 1 |
| Consumption ledger entries | 1 |
| Workflow runs | 1 |

The suspected missing retry reservation was **not an accounting defect in this
tested path**: `settleWorkflow` charges verified source processing at dispatch,
before transcription. A downstream failure retains the settled source charge;
release only affects still-active reservations. Retrying the same run reuses that
already-paid source operation, without restoring spent credits or charging twice.
The browser verified FAILED, clicked Retry failed work, submitted another retry
request (rejected/transition-safe), and observed COMPLETED. Both journeys restarted
API/worker after completion, refreshed the authenticated page and retained one
ledger entry. Usage displayed **99 AI credits available**. Foreign-workspace access
returned 404. No test driver called CreditService.settle/release for these workflows.

Crash-window coverage is explicitly **integration fault injection**: connection
loss before a settlement transaction and lost response after its actual commit.
Retry/repeated delivery leaves one consumption and zero active reservations.
It is not a claim of a timed physical worker crash at the credit commit. Settlement
belongs to API orchestration, before media-worker pickup. Existing durable job
tests also cover stale-worker fencing, lease recovery and bounded retry.

### Acceptance matrix

| Scenario | Evidence type | Executed | Result | Remaining limitation |
|---|---|---|---|---|
| Genuine Stripe signed webhook | Real provider + HTTPS + persisted event | Yes | PASS | CLI-local endpoint, not public staging |
| Provider-backed entitlement reconciliation | Real provider + PostgreSQL | Yes | PASS | API-level purchase, not hosted Checkout |
| Paid-period grant idempotency | Real provider state + PostgreSQL; duplicate integration | Yes | PASS | Old-event signed provider replay unavailable |
| Billing-enabled automatic workflow | Container/browser + deterministic HTTP AI fixtures | Yes | PASS | Not real inference quality |
| Successful credit settlement | Container + PostgreSQL | Yes | PASS | Dispatch charging policy, not success-only charging |
| Failed-job credit handling | Container + PostgreSQL | Yes | PASS | Settled source charge retained by current policy |
| Retry without double deduction | Container/browser + PostgreSQL | Yes | PASS | Tested same-run retry; no new grant |
| Cross-workspace denial | Container/API, actual authenticated users | Yes | PASS | None for tested routes |
| Docker/HTTPS stability | Observed runtime | Yes | PASS for bounded window | Windows stale-forward root cause remains unconfirmed |

### Executed regression and safety

- Automatic accounting Playwright: **2/2 passed**; final repeat 1.3 min
  (34.4 s success, 40.6 s failure/retry).
- Provider acceptance resume: **1 passed, 1 intentionally skipped** creation case
  to prevent another subscription; final 13.6 s. Original failed attempts above
  remain documented, not counted as passing hosted browser evidence.
- Existing staging billing browser suite: **5/5 passed**, 38.1 s, after provider setup.
- Focused integration: **39/39 passed**, seven files, 30.61 s, fresh disposable
  `clip_integration_20261019034424_34652` plus per-file isolation. This replaces the
  earlier 35-test focused run; the four new cases cover live-event rejection,
  distinct duplicate paid notifications and settlement connection-loss boundaries.
- Focused unit/security/database/queue boundary: **26/26 passed**, six files, 6.11 s.
- Final typecheck, ESLint and Prisma validation: **PASS**.
- No application runtime source, migrations, pricing or dependencies changed.
  Production build was not unnecessarily rerun; previous 3F.1B build evidence is
  retained, not claimed as a new execution. Full integration/provider matrices were
  not rerun. Existing MFA/admin/media smoke 3/3 is previous-continuation evidence.
- Observation `observation-1792381124140.json`: 63 s, five samples, no engine loss,
  OOM, HTTPS failure or Mailpit failure. No global Docker/WSL reset or forwarding
  repair was needed in this phase. The earlier user WSL shutdown remains intentional.
- After restoring the original worker provider configuration and stopping only the
  owned HTTP fixture container, `observation-1792381630907.json` ran 62 s/five samples
  with zero engine/OOM/HTTPS/Mailpit failures. Eight normal staging services remain
  running; available Docker health checks are healthy. Final worker metrics:
  up=1, active media processes=0, queue waiting=0, active=0, delayed=0. The five
  retained failed BullMQ entries are earlier SMTP-failure attempts: all five map
  to canonical recovery-code notifications now **SENT**, attemptCount=2. They were
  retained as history, not purged or mislabeled pending delivery failures.
- Protected canonical PRO was read only: PRO/ACTIVE,
  `sub_1UQ4H9B3qGhJjnlwOqAuTx20`, exactly one 900,000-unit grant. Neither protected
  subscription received a mutation. No `clip_platform` reset or fixture write.
- Current staging backup: `.backups/phase3f1b1-after-acceptance-20261019-114631/staging.dump`.
  `pg_dump -Fc` succeeded, `pg_restore --list` reads 517 lines; SHA-256
  `281585A434FB95F93D5F8A6A9E858C0B81D1C959E59D93A28DF41777BE8F9F3E`.
  Ignored, sensitive; no restore over canonical data. This backup was catalog-checked,
  not a new full restore-verification claim.

### Repeat commands and fixture lifecycle

```powershell
# Reuses the recorded subscription; do not delete provider-resource.json to retry.
node scripts/audit-staging-stripe.mjs --staging-fixture
node scripts/run-staging-stripe.mjs --one-approved-test-subscription
# The additional-invoice flag required separate explicit approval and was already used.
# Never cancel/delete the recorded subscription automatically.

# Explicit deterministic HTTP provider rehearsal, not real AI:
docker compose --env-file .deploy-test-3f1/provider.env -f infrastructure/compose.production.yml -f infrastructure/compose.local-staging.yml -f infrastructure/compose.staging-media-acceptance.yml up -d --no-build --no-deps acceptance-media-provider worker
$env:NEXT_PUBLIC_API_URL='https://localhost:8443/api'
$env:MAILPIT_API_URL='http://127.0.0.1:18025'
pnpm exec playwright test --config playwright.staging-accounting.config.ts
pnpm exec playwright test --config playwright.local-staging-billing.config.ts
pnpm test:integration tests/integration/billing-credits.test.ts tests/integration/billing-reconciliation.test.ts tests/integration/project-workflow.test.ts tests/integration/usage.test.ts tests/integration/synthetic-pipeline.test.ts tests/integration/mfa.test.ts tests/integration/owner-provisioning.test.ts
```

Ignored manifests and provider configuration contain operationally sensitive data;
never commit them or print their secret fields. Subscription/customer IDs above are
cleanup references, **not authorization to cancel**. Original worker configuration
is restored after testing and the owned HTTP fixture container is stopped, not pruned.
API remains on isolated TEST provider configuration; CLI forwarding must be running
for future genuine provider events. Physical limits and secure sessions remain on.

### Files created/modified in Phase 3F.1B.1

Created: `scripts/audit-staging-stripe.mjs`, `scripts/run-staging-stripe.mjs`,
`playwright.staging-accounting.config.ts`, `playwright.staging-provider.config.ts`,
`infrastructure/compose.staging-media-acceptance.yml`,
`tests/e2e/staging-media-provider.mjs`, `tests/e2e/staging-accounting.spec.ts`,
`tests/e2e/staging-provider.spec.ts`.

Modified: `tests/integration/billing-credits.test.ts`,
`tests/integration/billing-reconciliation.test.ts`, `docs/PHASE_3F_1B.md`.
Ignored generated files: staging provider environment/resource/delivery records,
synthetic media, observation JSON, database backup and Playwright diagnostics.

## Historical Phase 3F.1B outcomes before final closure

- **DOCKER STABILITY: PARTIAL.** A reproducible stale host-forward fault was
  corrected, but the historical WSL engine exits remain unexplained. Bounded
  observations and controlled restarts passed; these do not prove indefinite stability.
- **BILLING-ENABLED ACCEPTANCE: PARTIAL.** Five container/browser/application-fixture
  scenarios pass. Genuine provider-signed reconciliation and automatic production
  media-workflow settlement/retry remain unverified. No new purchase was attempted.
- Overall Phase 3F.1 remains PARTIAL. Phase 3F.1C/full real-AI acceptance was not started.

## Environment and protection

Existing Compose project `clip-local-staging-3f1`, database `clip_staging_3f1`,
bucket `clip-local-staging-3f1`, Redis/queue namespace `local-staging-3f1` and
project-owned volumes were retained. HTTPS is loopback `https://localhost:8443`;
Mailpit is loopback `http://127.0.0.1:18025`. PostgreSQL, Redis, MinIO, API and worker
have no published host ports. Caddy's existing private CA/certificate volume is
retained; tests accept that certificate only in their local browser/probe context.
No system trust-store, driver, BIOS, Windows configuration or WSL setting was changed.

Docker Desktop **4.91.0.239619**, engine/client **29.8.0**, Linux x86-64,
12 CPUs, 12,455,645,184 bytes Docker memory. WSL **2.7.14.0**, kernel
**6.18.33.2-2**, distribution `docker-desktop`, WSL2. No user `.wslconfig` exists.
Host physical memory about 24 GB, available about 4.6 GB at inspection; C: about
83.5 GB free, D: about 211.6 GB free. Docker reports images 20.32 GB, volumes
4.89 GB, build cache 37.79 GB. No disk-exhaustion evidence or current OOM flags.
Current-boot kernel logs cannot rule out a historical OOM before that boot.

No canonical database reset, global prune, volume deletion, WSL unregister,
engine restart, host reboot, model relocation or unrelated process termination
was performed. Existing development/other-project containers and model storage
were preserved. Starting ordinary dependency containers did not reset their data.

Read-only normalized `clip_platform` pg_dump SHA-256 before/after focused regression
matches `8B3BBC9FF83AC6F4D0E861C9429D8F1AAC7046E28CD1E38C74F47DC57E1FF6B8`.
The protected Pro row remains PRO/ACTIVE with subscription
`sub_1UQ4H9B3qGhJjnlwOqAuTx20`. Neither protected subscription was contacted or changed.

## Diagnostic timeline (Asia/Shanghai, UTC+8)

| Time | Evidence | Interpretation/confidence | Action |
|---|---|---|---|
| Oct 19 00:18 | Host boot and System 41/6008 | Unexpected host shutdown predates the acceptance interruptions; not proof of their cause | Read only |
| 05:50:33 | Docker backend: vpnkit bridge exits, `wsl-bootstrap` exit 1, engine running → stopping, daemon EOF | Engine-wide WSL/Docker failure, high confidence; underlying trigger unconfirmed | No speculative OS change |
| 05:56:15–23 | Bootstrap exit, engine shutdown/recovery, WSL data-disk detach error | Same failure family; not merely an API health-check failure | Record separately from application defects |
| 06:12:30 | Backend again records bootstrap exit 1 and engine shutdown; container starts cluster around 06:12:45 | Third historical interruption found in retained logs, high confidence | Retain diagnostics |
| Current 3F.1B run | Host HTTPS socket closes on both localhost and explicit IPv4, while Caddy's internal readiness returns 200; listener owned by `com.docker.backend.exe` | Stale Docker host forwarding, high confidence; exact Desktop/WSL implementation defect unconfirmed | Recreate only owned proxy/Mailpit; host HTTPS and Mailpit immediately return 200 |

Retained evidence is in `%LOCALAPPDATA%/Docker/log/host/com.docker.backend.exe.log.20261019-055628.720`
and later rotated backend logs. No Windows sleep/reboot/shutdown events were found
in the 05:40–06:20 System-event query. Current containers report `OOMKilled=false`;
oneshot migrate/init exit 0 normally. Earlier API package-export/Nest dependency
failures are already fixed in Phase 3F.1 and are distinct from engine loss.
The missing `componentsVersion.json` warning appears in bootstrap output but does
not establish a root cause. No unsupported memory/version diagnosis was invented.

Additional diagnosis would require correlated WSL/Windows tracing or a reproduced
engine crash; no upgrade/reinstall or global restart is justified by current evidence.

## Narrow corrective changes

- `repair-local-staging-ingress.ps1` verifies exact Compose ownership and internal
  readiness before considering a stale-forward repair. Healthy ingress is a no-op.
  Repair requires explicit `-RepairStaleForwards`, recreates only `proxy local-smtp`
  with `--no-deps`, and retains persistent volumes. It does not repair engine crashes.
- Added a dedicated Mailpit SQLite volume (`MP_DATABASE=/data/mailpit.db`), preserving
  delivered-mail evidence across targeted recreation. The initial recreation used
  the old disposable, nonpersistent inbox; subsequent testing uses the volume.
  Actual recreation verification retained the same **28 message IDs**.
- Corrected Windows PowerShell 5 native-argument quoting in the new recovery script:
  inspect JSON labels rather than passing a quoted Go-template map key. The exact
  `powershell -File` command now passes and performs no repair on healthy ingress.
- No authentication/billing implementation changed. A later controlled restart
  exposed and corrected the worker timer defect described below.

### Independent worker dependency-outage defect

The final PostgreSQL restart caused one worker exit (`RestartCount=1`, OOM=false).
Its log showed an unhandled Prisma `DatabaseNotReachable` rejection, followed by
Node exit and the configured automatic restart. This is a worker-process failure,
not another Docker engine failure. The outbox/email reconciliation timers discarded
async promises without catch handlers, so a transient PostgreSQL outage could end
the process even though restart policy eventually recovered it.

Added `periodicTask`: each scheduled operation is single-flight, catches synchronous
and asynchronous failures, reports only task/error-name (never error inputs or
connection details), and retries on the next normal tick. Reporting failure itself
cannot leak another rejected promise. Existing durable retries, fencing, processing
and startup readiness are unchanged. Startup reconciliation still fails closed if
required initial dependencies are unavailable.

New unit tests: **3/3 passed**, covering rejection/retry, non-overlap, synchronous
failure and reporter failure. The actual production worker image rebuilt successfully
(including full monorepo `pnpm build`) and was deployed healthy. The attempted
follow-up PostgreSQL-outage drill was rejected by the execution policy before
execution. It was not retried through a different mechanism and is **NOT VERIFIED**.
The independent post-deployment billing/MFA runs are recorded below; they do not
substitute for proving that the same process survives a database outage.

## Bounded observations, workload and restart evidence

Ignored machine-readable evidence:

| File under `.deploy-test-3f1/` | Duration | Samples | Result |
|---|---:|---:|---|
| `observation-1792377082122.json` | 182 s | 12 | Engine available; no OOM samples |
| `observation-1792377407365.json` | 183 s | 12 | Engine available; no OOM samples during browser regression |
| `observation-1792377581579.json` | 122 s | 8 | Engine available; zero failed HTTPS or Mailpit probes; zero OOM samples |

Only the final observer version probes Windows-host HTTPS and Mailpit; earlier
observations measured engine/container state and must not be described as HTTP evidence.
The timers are bounded and record data, not an indefinite monitoring promise.

Workload included real MFA/email operations, private media ingestion, application
credit transactions, two actual synthetic queue jobs and controlled API/worker
restarts. Both synthetic jobs show FAILED → SUCCEEDED attempts, actual worker
`local-staging-3f1-worker`, one artifact per job, and one consumption entry per
successful retry. Synthetic processing is not real ASR/LLM work.

API/worker restart retained 99,000 available units after a 1,000-unit settlement
and retained the browser's MFA session across refresh. Separate controlled
PostgreSQL/Redis/MinIO restarts returned the complete stack to readiness. Exact
grant/ledger ID-and-unit digests matched before/after: 10 application-fixture grants,
1,000,000 total granted units; 7 ledger rows, -105,950 net units; 3 entitlements;
5 succeeded jobs. Zero duplicate workspace/period application grants were found.
These totals include fresh isolated identities from bounded failed/rerun tests,
not a single customer balance. No storage was deleted or balance reset.

Resource point sample MiB: API 188, worker 193.7, Web 89.01, Caddy 42.82,
MinIO 194.2, PostgreSQL 84.24, Redis 13.17, Mailpit 11.12; total about **816 MiB**.
Each service's CPU sample was ≤0.37%. This is not peak-build or AI sizing evidence.

## Billing configuration and evidence categories

`prepare-local-staging-billing.mjs --application-fixtures` creates ignored
`.deploy-test-3f1/billing.env` using the existing staging database/MFA/session secrets,
without overwriting the original file or reading development Stripe credentials.
It requires explicit opt-in and verifies the exact staging project/database host/name.
API and worker actually run `NODE_ENV=production`, `BILLING_ENABLED=true`, session
authentication, mandatory MFA and Secure cookies.

**APPLICATION INTEGRATION:** The file deliberately uses a nonfunctional `sk_test_`
fixture key and fake, clearly named Price/Customer/Subscription references. These
are not real Stripe resources or valid provider credentials. Commercial grants
are explicitly labelled `application-fixture*` and confined to disposable stage
workspaces. No simulated invoice or successful Stripe webhook is inserted.
Fixtures use the existing plan catalog and CreditService; no parallel billing
engine, public grant endpoint, forged session or developer identity header was added.

**REAL STRIPE PROVIDER:** None executed in this workstream. Earlier Phase 3E.1
provider evidence remains valid historical evidence, not container evidence.
The existing disposable Stripe evidence is not a stage-owned mapping that can be
blindly reassigned. No fresh Checkout was necessary for the application tests and
none was purchased. Genuine stage webhook/reconciliation remains **PENDING**, not
blocked by a proven Stripe limitation. It needs correctly scoped TEST configuration
and a safely owned provider fixture; a fresh purchase would require user approval.

**SIMULATED:** The synthetic queue fixture intentionally fails once. It validates
worker/outbox/queue behavior, not AI quality or a Stripe payment.

## Executed billing browser/application matrix

File: `tests/e2e/local-staging-billing.spec.ts` — **5/5 passed together, 42.6 s**.

| Scenario | Result and evidence |
|---|---|
| Commercial identity/plan | Real browser registration, email, TOTP; OWNER; STARTER/ACTIVE; 100,000 integer units; no Unlimited UI |
| MFA/CSRF/roles | Secure HttpOnly cookie; untrusted Origin 403; VIEWER Checkout 404; OWNER reaches existing-subscription/portal-required 409 without calling Stripe; password-only billing 403; ordinary admin API 403 |
| Admin exemption isolation | Trusted controlled fixture grants global admin role temporarily: commercial workspace still rejects overspending. Separate internal-policy workspace is exempt and has zero grants. Role restored afterward. Original container admin browser also verifies Unlimited display |
| Insufficient credits | Actual six-second upload/FFprobe/worker ingestion; controlled prior-use fixture leaves 50 units; creator Process Video returns 402 and displays the creator-friendly message. Zero workflow runs, transcription jobs and credit reservations are created |
| Reservation/settlement | 100,000-unit fixture reserves 60,000; competing 60,000 rejected; failed-work reservation released; new 1,000 reservation settles concurrently once; balance 99,000; one ledger entry |
| Worker failure/retry | Existing JobsService queues synthetic failure through real outbox/BullMQ/worker; test driver uses existing CreditService to release/re-reserve and settle after worker succeeds; one consumption/one artifact |
| Signature negative test | Actual webhook route rejects invalid signature with 400; processed-event count remains unchanged (zero) |

Important limit: the worker fixture's release/re-reservation/settlement calls are
explicit test-driver calls, **not proof of automatic media-workflow billing**.
The source `ProjectsService.retry` does not explicitly re-reserve credits after a
released failure; its actual credit/preflight continuity requires a focused test
before PASS. No claim is made that this unexecuted production path is safe or broken.
Successful automatic AI workflow settlement is not inferred from the fixture.

The original `local-staging.spec.ts` also ran with billing enabled:
**3/3 passed, 1.4 min** (MFA/session/notification retry, ordinary media ingestion,
trusted administrator assurance and dashboard). Real SMTP delivery and worker
restart were observed; persisted notification state becomes SENT.

Initial failures were retained as evidence: stale host forwarding caused three
connection failures; a fixture initially used `create` for registration-owned
billing rows and hit a unique constraint. Fixed fixture initialization uses
transactional upserts for the freshly registered disposable workspace. Operator
errors are now reduced to safe error codes, not full Prisma input dumps.

## Backup, isolation and regression

Before configuration/fixture changes, backup:
`.backups/phase3f1b-before-billing-20261019-103042/staging.dump`.
`pg_dump -Fc` succeeded; `pg_restore --list` reads 517 catalog lines.
SHA-256 `0439B8050FAFBE012FAF0872C935B03D68F8F6D9CC8A9CB04A4C52CEC016AE58`.
No canonical restore/reset or migration was needed. Backup remains ignored/sensitive.

- Focused unit/billing/auth/database-queue-boundary checks: **23/23 passed**.
- Billing credits/reconciliation/owner/MFA integration: **11/11 passed**, 4 files,
  15.92 s, using disposable `clip_integration_20261019023812_32128` and per-file clones.
- Billing-enabled browser/application suite: **5/5 passed**, 42.6 s.
- Existing production-container browser smoke/MFA/admin: **3/3 passed**, 1.4 min.
- Typecheck: PASS. Root ESLint (zero warnings): PASS. Prisma validation: PASS.
- Node syntax checks and the PowerShell healthy-ingress command: PASS.
- Production build: **PASS**, actual worker image rebuild including full `pnpm build`
  after the timer correction. It was not run alongside resource-sensitive browser
  or integration acceptance. New worker deployed healthy.
- No intentional test skips in the focused suites. The full external-provider matrix
  was not rerun. Additional post-timer-fix unit/worker integration results follow.

The operator helper checks the exact container Compose project, PostgreSQL host/name,
bucket, queue namespace and enabled billing before creating a Prisma client. It
cannot target `clip_platform`. New safety tests assert these fail-closed boundaries;
they do not perform destructive negative tests against canonical resources.

## Safe commands
## Completed post-fix regression and user restart

After the periodic-task correction, the completed sequential regression was:
`pnpm test`: **196 passed**, 29 files, 28.10 s; worker synthetic-pipeline and
security-notification integration: **17 passed**, two files, 10.20 s. Together
with the earlier 11 billing/auth integration tests, this is 28 focused integration
tests across two runs, not a full integration-suite run. Post-fix billing browser:
**5 passed, 43.9 s**; container smoke/MFA/admin: **3 passed, 1.4 min**.
Typecheck, lint and Prisma validation all passed after the fix. Production worker
image build, including the full monorepo build, passed separately.

Post-fix observation `observation-1792378446488.json`: 63 seconds, five samples,
zero engine-unavailable, OOM, HTTPS-failure or Mailpit-failure samples.

The user subsequently intentionally ran `wsl --shutdown` to reclaim PC resources,
then manually restarted Docker. That shutdown is **not** an unexplained failure.
On resumption all eight staging service containers were running, with available
health checks healthy, but host HTTPS forwarding was stale while internal readiness
passed. The guarded repair recreated only staging proxy/Mailpit, preserving volumes.
The billing browser suite then passed **5/5 in 34.7 s**. No new Stripe operations,
canonical database reset, or global Docker restart was performed.

Restart-run observation `observation-1792379729295.json`: 62 seconds, five samples,
zero engine-unavailable/OOM/HTTPS-failure samples. One Mailpit probe failed during
the smoke suite's deliberate SMTP-stop/retry scenario; it is not classified as an
unexplained outage. The notification test subsequently passed with the restarted
mail sink and worker healthy.
The complete restart-run smoke suite passed **3/3 in 1.1 min**, covering actual
MFA/session/logout, SMTP failure/retry, worker restart, media ingestion/private
artifact access and administrator assurance/dashboard. Both browser suites ran
sequentially, with no skipped tests: **8 passed, zero failed**. Only this report
was edited during the restart continuation; no application logic changed.

## Repeat commands

```powershell
# Once only: refuses overwriting an existing billing.env.
node scripts/prepare-local-staging-billing.mjs --application-fixtures
$composeArgs = @('--env-file','.deploy-test-3f1/billing.env','-f','infrastructure/compose.production.yml','-f','infrastructure/compose.local-staging.yml')
docker compose @composeArgs up -d --no-build --wait --wait-timeout 90
powershell -ExecutionPolicy Bypass -File scripts/repair-local-staging-ingress.ps1
# Only after the script confirms internal readiness + failed host forwarding:
powershell -ExecutionPolicy Bypass -File scripts/repair-local-staging-ingress.ps1 -RepairStaleForwards
$env:NEXT_PUBLIC_API_URL='https://localhost:8443/api'
$env:MAILPIT_API_URL='http://127.0.0.1:18025'
pnpm exec playwright test --config playwright.local-staging-billing.config.ts
pnpm exec playwright test --config playwright.local-staging.config.ts
node scripts/observe-local-staging.mjs 120
pnpm exec vitest run tests/unit/local-staging-billing-safety.test.ts tests/unit/local-staging-boundary.test.ts tests/unit/billing.test.ts tests/unit/queue-isolation.test.ts tests/unit/auth-security.test.ts
pnpm test:integration tests/integration/billing-credits.test.ts tests/integration/billing-reconciliation.test.ts tests/integration/owner-provisioning.test.ts tests/integration/mfa.test.ts
pnpm typecheck
pnpm lint
pnpm db:validate
```

## Files created/modified

Created: `scripts/prepare-local-staging-billing.mjs`,
`scripts/repair-local-staging-ingress.ps1`, `scripts/observe-local-staging.mjs`,
`playwright.local-staging-billing.config.ts`, `tests/e2e/local-staging-operator.ts`,
`tests/e2e/local-staging-billing.spec.ts`, `tests/unit/local-staging-billing-safety.test.ts`,
`docs/PHASE_3F_1B.md`.

Modified: `infrastructure/compose.local-staging.yml`.

Additional runtime correction: `workers/jobs/src/main.ts` modified;
`workers/jobs/src/periodic-task.ts` and `tests/unit/worker-periodic-task.test.ts` created.

Ignored generated files: `.deploy-test-3f1/billing.env`, the observation JSON
files above, the timestamped backup and Playwright test diagnostics. No real secret,
password, OTP, recovery code or cookie is included in this report.
