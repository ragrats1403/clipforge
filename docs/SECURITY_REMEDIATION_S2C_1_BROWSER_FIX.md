# S2C-1 browser coverage correction

Date: 2026-10-29. Local verification only; no push or cloud action authorized.
Original S2C-1 commit: `4ddea2681d97a57210d490cc0f16752723a2e1ba` (unchanged).
Public beta remains **NOT READY** independently of this browser gate.

## Confirmed cause and correction

The preserved 435,963-byte H.264 High Level 4.0 / AAC-LC MP4 passed earlier
FFprobe and bounded FFmpeg decoding. Bundled Chromium 140.0.7339.186 rejects
both codecs. Installed Chrome 156.0.8078.48 played those exact bytes in the
previous offline diagnosis. No renderer, transport, range, encoding, preview,
authentication, MFA, dependency or production source was changed here.

`playwright.browser-gate.config.ts` explicitly chooses Playwright's installed
`chrome` channel for standard (19), retry (1), URL (4), and supplementary
Strict Mode reset (1) profiles. The bundled profile explicitly covers admin
(4), security management (3), and creator UI (1). All profiles are serial,
zero-retry, bounded, and stop on the first failed scenario. No browser download,
fallback, playback skip, or relaxed assertion is implemented.

`tests/e2e/browser-media.ts` inspects the actual launched browser version and
executable via CDP, H.264 `avc1.640028`, AAC `mp4a.40.2`, combined MP4 MIME
support, and MediaCapabilities decoding results. Every required codec must
pass both APIs. The creator journey invokes this before upload/processing and
attaches sanitized evidence. Its actual playback progression, download/hash,
signed access, authorization and persistence assertions are unchanged.

Preflight command (existing dependencies only):

```powershell
pnpm exec tsx scripts/browser-codec-preflight.ts
$env:GATE_PROFILE='standard'
pnpm exec playwright test --config playwright.browser-gate.config.ts --list
```

Preflight launched `C:/Program Files/Google/Chrome/Application/chrome.exe`,
version 156.0.8078.48: all three MIME queries `probably`, all three decoding
capabilities supported. Bundled headless shell 140.0.7339.186: all MIME queries
empty, all decoding capabilities unsupported. It is used only for compatible
non-media duplicate coverage. These capability inspections are not functional
scenario passes.

## Execution environment and scope

The local ignored orchestration driver reuses the prior production-built Next
application and isolated compiled API/Worker runtimes (not development TS
entry points), existing guarded operator commands, legitimate disposable MFA
identities and deterministic AI providers. Backend NODE_ENV=test permits the
existing local provider/Mailpit fixtures; session/MFA guards remain enforced.
URL tests use the existing test-only local provider fixture worker. This is
HTTP loopback testing, not public HTTPS/Secure-cookie acceptance.

A job-owned `clip-s2c1-browser-gate` Compose project uses only ephemeral CI
PostgreSQL/Redis/Silo/Mailpit and `clip_e2e`, Redis DB1, isolated queue namespace,
and test bucket. Canonical and staging containers/volumes are not touched.
The previous failure report/results/trace and all 19 pre-existing dirty paths
are hash-inventoried and preserved. Raw disposable-account traces stay ignored.

The explicit catalogue contains nine maintained spec files, 24 distinct primary
scenarios. Ten legacy HTTPS, staging, real-provider or Stripe-mutating specs
remain excluded under the previous explicit approval. A regression test accounts
for every spec, so a future spec cannot silently disappear from this catalogue.
Eight bundled and one Strict Mode executions are duplicates, not nine new
functional scenarios. Planned total: 33 executions / 24 distinct scenarios.

## Coverage catalogue

| Primary spec | Distinct scenarios | Browser |
|---|---:|---|
| admin-mfa.spec.ts | 4 | Chrome |
| mfa-security-management.spec.ts | 3 | Chrome |
| session-auth.spec.ts | 4 | Chrome |
| creator-journey.spec.ts | 1 | Chrome |
| creator-ui.spec.ts | 1 | Chrome |
| security-notifications.spec.ts | 6 | Chrome |
| retry-journey.spec.ts | 1 | Chrome, deterministic fail-once profile |
| url-import.spec.ts / social-url-providers.spec.ts | 4 combined | Chrome, existing local URL/provider fixtures |

Explicitly excluded under the earlier approved isolated-catalogue decision:
`deployment-readiness.spec.ts`, `local-session-auth.spec.ts`,
`local-staging-billing.spec.ts`, `local-staging.spec.ts`,
`production-https.spec.ts`, `staging-accounting.spec.ts`,
`staging-long-asr.spec.ts`, `staging-output-modes.spec.ts`,
`staging-provider.spec.ts`, `staging-real-ai.spec.ts`.
These require existing staging, external providers or real Stripe TEST activity,
or assert legacy pre-MFA contracts; they are not silently skipped passes.

## Results

Primary Chrome gate completed: **24 passed, 0 failed, 0 skipped, 0 retries**.
Standard profile 19/19 (513.874 seconds), retry profile 1/1 (35.572 seconds),
URL profile 4/4 (93.991 seconds). The retry scenario deliberately exercises an
application workflow retry; Playwright itself performs zero retries.
Bundled compatibility profile: **8/8 passed** (253.801 seconds).
Chrome development Strict Mode password reset: **1/1 passed** (29.807 seconds).
Total: **33 passed / 0 failed / 0 skipped / 0 flaky / 0 Playwright retries**.
Distinct functional scenarios: **24**. Additional duplicate executions: **9**.
Every JSON test result contains exactly one passed attempt; all five result
files have empty runner error lists. Logs contain no unhandled-rejection marker.
Actual production creator playback progressed successfully; no new media defect
was observed. The existing reset token capture, URL scrubbing, old-session
revocation and subsequent MFA requirements passed in both production and
supplementary development mode without changes to those assertions.
Local receipt directory: `.deploy-test-s2c1-browser-fix/` (ignored).
Original failure evidence remains `.deploy-test-s2c1-browser-gate/`.

Focused unit regressions: 10 passed (7 codec fail-closed checks, 3 catalogue /
configuration / retained-playback checks). Fourteen existing authentication/proxy/rate-limit unit tests also passed. Workspace TypeScript and targeted test-infrastructure TypeScript passed. ESLint
including new config and preflight script passed. No full unit/integration rerun
is required for this test-infrastructure-only correction; previous application
results remain historical evidence, not results executed in this task.

## Changed files

- `playwright.browser-gate.config.ts`
- `scripts/browser-codec-preflight.ts`
- `tests/e2e/browser-media.ts`
- `tests/e2e/creator-journey.spec.ts`
- `tests/unit/browser-media-capabilities.test.ts`
- `tests/unit/browser-gate-config.test.ts`
- `docs/SECURITY_REMEDIATION_S2C_1_BROWSER_FIX.md`

## Commands and safety receipt

Executed locally using the existing pnpm 11.19.0 / Node 24.10.0 toolchain:

```powershell
pnpm exec vitest run tests/unit/browser-media-capabilities.test.ts tests/unit/browser-gate-config.test.ts
pnpm exec vitest run tests/unit/auth-proxy.test.ts tests/unit/auth-security.test.ts tests/unit/auth-rate-limit.test.ts
pnpm typecheck
pnpm exec tsc --noEmit --module nodenext --target es2022 --skipLibCheck --types node scripts/browser-codec-preflight.ts playwright.browser-gate.config.ts tests/e2e/browser-media.ts
pnpm exec eslint apps workers packages tests vitest.config.ts playwright.browser-gate.config.ts scripts/browser-codec-preflight.ts --max-warnings=0
pnpm exec eslint playwright.browser-gate.config.ts scripts/browser-codec-preflight.ts tests/unit/browser-gate-config.test.ts --max-warnings=0
pnpm exec tsx scripts/browser-codec-preflight.ts
docker compose -p clip-s2c1-browser-gate -f infrastructure/compose.ci.yml up -d --wait
python .deploy-test-s2c1-browser-fix/run-gate.py
docker compose -p clip-s2c1-browser-gate -f infrastructure/compose.ci.yml down --volumes --remove-orphans
```

The ignored driver validates collection counts for every profile, invokes
`pnpm exec playwright test --config playwright.browser-gate.config.ts` under
GATE_PROFILE standard/retry/url/bundled/strict-dev, and stops only its own child
processes between profiles. It reuses the previously prepared isolated compiled
runtime; a fresh machine must prepare equivalent production builds/runtimes and
the synthetic fixture before executing this configuration. No claim of a
standalone zero-setup harness or remote CI execution is made.

Configuration collection, preflight, 24 focused unit tests, workspace and targeted
TypeScript, and ESLint all passed. Gitleaks content and final staged scans found no leaks; staged diff and scope
review passed before the local commit. No additional full
unit/integration suite, production rebuild, remote CI, dependency audit, browser
download, cloud operation or application source fix was performed in this phase.
The earlier Web dependency audit and remaining non-Web risks remain unchanged.

All 19 prior uncommitted paths (including the later diagnosis report) and original
failed-gate evidence retain their inventoried SHA-256 hashes. Next development
regenerated only its disposable types/instructions; the tracked type file was
restored byte-for-byte from the unchanged approved HEAD and the newly generated
untracked instructions preserved in the ignored receipt directory and removed
from source. No unexpected application/dependency changes remain.

The four owned disposable containers and network were removed. Test app ports
3100/3101/3215 have no remaining listeners. Existing development/staging services,
volumes and canonical databases were not stopped, reset or modified. No Stripe,
image publication, cloud or push operation occurred.

**Browser gate: PASS. S2C-1 is ready for separate push review; public beta remains
NOT READY.** The original S2C-1 commit is unchanged. One additional local commit
will contain only the seven files listed above; its complete SHA is recorded in
the final response and ignored `commit-receipt.json` after creation (a commit
cannot embed its own hash). No push is permitted without separate approval.


## Approved two-commit push and hosted CI receipt — 2026-10-29

This section supersedes the earlier local-only/pending-push status; historical
failure and local test receipts above remain preserved.

Pushed only the approved sequential commits `4ddea2681d97a57210d490cc0f16752723a2e1ba`
and `73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`, normally/non-force from approved
remote base `5e92e7cd065fe11bdc1c87f9cfd75f90975eafd3`. Repository
`ragrats1403/clipforge` was verified PRIVATE through authenticated GitHub metadata.
Local and remote main match **`73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`**.
The first commit has exactly six reviewed files, the second exactly seven;
13-path union, no intervening commits. Final two-commit Gitleaks scan and diff
checks passed. All 19 pre-existing uncommitted files and original failed-browser
artifacts retain their inventoried SHA-256 hashes. No additional commit was made.

[Hosted CI run 40800443071](https://github.com/ragrats1403/clipforge/actions/runs/40800443071): **SUCCESS**, push event,
Ubuntu 24.04 / Node 24.10.0. Run: 01:26:29–01:33:43 UTC, **7m14s**;
validate job: 01:26:33–01:33:43 UTC, **7m10s**. Attempt 1, no rerun.

| Hosted validation | Actual result |
|---|---|
| Frozen-lockfile installation / Prisma generation / validation | PASS |
| Workspace TypeScript / ESLint | PASS / PASS |
| Maintained unit suite | **691 passed, 0 failed, 0 skipped; 52 files; 20.12s** |
| Complete isolated integration suite | **198 passed, 0 failed, 10 intentional skips; 32 passed + 4 wholly skipped files; 233.02s** |
| Browser catalogue/configuration / codec fail-closed units | **3 + 7 passed**, included in 691 |
| Security concurrency / auth-abuse / finalized-upload integration | **22 / 9 / 15 passed**, included in 198 |
| Authentication / MFA / MFA-key-rotation integration | **7 / 2 / 3 passed**, included in 198 |
| URL-import / media-process-security integration | **3 / 5 passed**, included in 198 |
| Security-notification / account-email integration | **5 / 3 passed**, included in 198 |
| Private-staging mail / GHCR release-policy / registry-transfer units | **28 / 44 / 18 passed**, included in 691 |
| Production build | **PASS: Next Web, Nest API, Worker and all shared packages** |
| Unhandled promise rejections / unexpected skips | **0 / 0** |

Intentional integration skips: real semantic provider 2, real transcription 2,
real reframe provider 4, real final selection 1, optional reframe case 1.
These are declared provider opt-ins, not hidden security-test exclusions. Unit
count increases by ten versus the prior 681 baseline; integration counts remain
198 passed / 10 intentional skips. CI cleanup of its own ephemeral Compose project
passed. No canonical/staging credentials or live billing were supplied.

### Browser evidence boundary

`.github/workflows/ci.yml` runs no Playwright E2E command or actual browser codec
probe. The **33/33 local browser executions** remain separate evidence: Chrome
primary **24/24**, bundled Chromium compatible **8/8**, Chrome development-mode
password-reset replay **1/1**; **24 distinct scenarios**, nine duplicate browser/
mode executions, zero failures/skips/retries. Real creator playback progression,
download/hash, signed media/workspace authorization assertions remained enabled.
Bundled Chromium 140 lacks H.264/AAC and is deliberately restricted to compatible
non-media coverage; installed Chrome 156 passed codec APIs and actual playback.
Password-reset initialization, URL scrubbing and mandatory MFA passed locally in
production and development mode; no hosted client/browser coverage is claimed.
The config/CLI-specific targeted TypeScript/ESLint results are local evidence;
normal CI lints/typechecks its existing maintained paths, not a new browser job.
No media pipeline was rerun during this push/CI task.

### Dependency and release-impact verification

Direct local Web resolution and the unchanged approved lock confirm Next **16.4.1**,
React/React DOM **19.2.0**, PostCSS **8.5.23**, Sharp **0.35.5**, Web source-map-js
**1.2.2**. Hosted frozen installation passed and Next build explicitly reports
16.4.1; no additional hosted runtime-version-dump step was added. All 51 ledger
GHSA IDs exactly match the preserved before/after audit difference and are absent
from that after-audit. This was ledger/graph verification, not a new advisory scan.
The **61 remaining non-Web IDs (1 critical, 24 high, 31 moderate, 5 low)** remain
open. The critical preserved finding is fast-xml-parser GHSA-m7jm-9gc2-mpf2.
No extra dependency update or whole-repository security clearance is claimed.

| Image | Required next release action | Verified reason |
|---|---|---|
| clip-web | Rebuild | Next dependency graph and reset-page client correction since existing Web source |
| clip-api | Rebuild | S1 auth/MFA abuse controls and S2A/S2B shared storage/media/security code since existing API source |
| clip-worker | Rebuild | S1 URL defenses, S2A storage integrity and S2B parser/process supervision since existing Worker source |
| clip-migrate | Retain existing verified digest | No database manifest/schema/migration, migration Dockerfile, workspace config or runtime-packaging change since its locked source |

Dockerfiles deploy only the selected application/database dependency closures.
All **12 non-Web importers and 724 reachable snapshots/package metadata entries**
match the existing migration image source `7d39f98d19874dc97a133ab2e5c0190950d74e04`.
Whole-context COPY/lock changes could invalidate build caches, but do not require
replacing the unchanged database-only migration runtime. No new migration is
introduced. Actual new Docker image builds, publication, digest verification,
transfer and deployment remain separately authorized future work. Existing mixed
GHCR/GAR locks, image digests, transfer receipts and rollback evidence are unchanged.
Security corrections are in source; existing staging images remain unpatched.

Read-only Google Console list/detail check confirmed `clipforge-staging`,
`us-central1-a`, **Stopped (required Compute TERMINATED state)**, with the same
100 GB standard boot disk and Keep disk policy. No VM start, Cloud Shell
reconnection, disk/IAM/network change or cloud operation was performed beyond
viewing those pages. No Stripe operation, registry workflow or staging mutation.

**S2C-1 push/standard CI: PASS. Public beta: NOT READY.** Next recommended bounded
milestone is S2C-2: critical/high non-Web dependency reachability/compatibility
triage and approved minimal fixes (AWS XML parsing first, then shared mail,
validation and request-facing dependencies), followed by a separately reviewed
media-parser isolation architecture. No implementation is authorized here.

Only this remediation report and its companion S2C-1 browser-correction report
were modified in this task. Sanitized local receipts/logs are under ignored
`.deploy-test-s2c1-remote/`. Documentation updates remain uncommitted and unpushed;
no publication, transfer, deployment or further source change was initiated.
