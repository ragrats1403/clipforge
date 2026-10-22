# Phase 3H.1A — remote GitHub CI and GHCR verification

## Approved repair push: successful hosted CI — 2026-10-23

This section supersedes prior remote-CI-pending / failed-run-only classifications.

Pre-push checks: local `main` exactly
`888009506c619f1255d051c6b9bca95cce7e663d`, clean working tree, origin exactly
`https://github.com/ragrats1403/clipforge.git`. Authenticated GitHub browser verified
the repository owner and explicit **Private** visibility before pushing. The commit
contained only these five reviewed paths:

1. `docs/PHASE_3H_1A.md`
2. `infrastructure/compose.ci.yml`
3. `tests/integration/storage-compatibility.test.ts`
4. `tests/integration/url-import.test.ts`
5. `tests/unit/ci-safety.test.ts`

Executed normal `git push origin main`: **PASS**, fast-forward `f6778ce..8880095`.
No force push, amend, rebase, additional commit, manual workflow dispatch or rerun.
`git ls-remote origin refs/heads/main` confirmed the exact full approved SHA.

### Actual GitHub-hosted execution

- Run: https://github.com/ragrats1403/clipforge/actions/runs/39824096763
- Job: https://github.com/ragrats1403/clipforge/actions/runs/39824096763/job/119982668387
- Workflow: `CI`, run **#2**, attempt **1**, event **push**, branch **main**.
- Source SHA: `888009506c619f1255d051c6b9bca95cce7e663d`.
- Trigger shown: **2026-10-23 01:35 Asia/Shanghai**.
- Final conclusion: **SUCCESS**. Total run **6m 4s**; validate job **5m 59s**.

| Hosted check | Actual result |
|---|---|
| Checkout, pinned toolchain setup, media prerequisites | PASS |
| Frozen dependency installation | PASS |
| Prisma generation and validation | PASS |
| TypeScript | PASS (30s step) |
| ESLint | PASS (6s step) |
| Entire unit suite | PASS — 234 tests, 34 files, zero failures/skips; Vitest 12.69s |
| Fresh disposable PostgreSQL/Redis/Silo/Mailpit startup | PASS (17s step) |
| Full isolated Linux integration | PASS — 168 tests, zero failures, 10 intentional skips; 29 passed / four skipped files, 33 files total; Vitest 159.93s, step 2m 44s |
| Production application/shared-package builds (`pnpm build`) | PASS (47s step), including Next standalone/static output |
| Provider-exclusion summary and runner-owned Compose teardown | Executed successfully |
| GHCR publishing, cloud deployment, AI benchmark | NOT TRIGGERED |

The hosted run passed the four new storage-compatibility cases against the pulled
Silo image. This is real hosted Docker/S3 integration, not inference from the local
rehearsal. Production builds here mean the existing workspace build, not registry
publication or GitHub-hosted production Docker image builds. The previous four
local production Docker builds remain separate supporting evidence.

Ten provider skips are intentional: four external vision cases, two real semantic
provider cases, two real transcription cases, one real final-selection case and
one provider-opt-in case within reframe coverage. Deterministic storage, database,
auth, billing and queue suites were not excluded. No Stripe credentials, model
service or canonical/staging database URL was supplied to the hosted job.

Evidence was read from the authenticated browser's actual job logs, including both
Vitest summaries and the final workflow conclusion. Local screenshot retained in
ignored `.deploy-test-git-audit/ci-repair-remote.png`. GitHub reported one nonfatal
Node-20 action-runtime deprecation warning for the existing pinned actions, which
the runner executed under Node 24. No action reference was changed in this task.

### Classification and remaining boundaries

- **REMOTE GITHUB CI: READY / PASS** — approved source revision passed actual
  hosted Prisma/typecheck/lint/unit/integration/production-build gates and cleanup.
- **INITIAL PRIVATE REPOSITORY / PUSH VERIFICATION: PASS**.
- **GHCR PUBLISHING: NOT STARTED**, intentionally outside this approval.
- **GOOGLE CLOUD DEPLOYMENT: DISABLED**; no infrastructure provisioned.
- **Overall Phase 3H.1A: PARTIAL** under its original remote-CI-and-GHCR scope:
  registry publishing/private-package/digest-pull verification remains separately
  unauthorized and unexecuted. This is not a remaining CI failure and does not
  authorize triggering publishing automatically.

Existing documented cancellation-at-EOF risk and cold-pull Quay references in
persistent deployment/backup configuration are not resolved by a green CI run.
No application/auth/billing change, Stripe request, canonical database operation,
staging-container/volume change, public deployment or further push occurred.

Only `docs/PHASE_3H_1A.md` is modified locally after the approved push to record this
evidence. It remains uncommitted/unpushed; local and remote main still identify the
approved repair SHA. Any future source or documentation commit/push needs separate
approval. No additional test suite was rerun locally for this documentation update.

## Phase 3H.1B — CI-only storage dependency repair (2026-10-22)

### Decision and provenance

The first hosted run's failure is confirmed in the preceding push evidence:
the `quay.io/minio/minio` pinned manifest cannot be pulled (401). A public
registry HEAD request and local manifest inspection reproduced that failure.
Only `infrastructure/compose.ci.yml` changes server image. Production/staging
Compose files, backup scripts, S3 runtime implementation and persisted data are
unchanged. This is a disposable test dependency decision, not a storage migration.

Selected publisher-maintained community fork:
`docker.io/pgsty/silo:RELEASE.2026-10-18T00-00-00Z@sha256:2636fc4155d9a7e41ff58cdb65ddd13ba9304e67184e13c25bc5cb34016269d7`.

- OCI index includes Linux amd64; corresponding platform manifest:
  `sha256:706e0d419d23bdab663486044165fb4de1ee6b82885a8637b2935216fb2286ec`.
- Actual downloaded image reports Linux amd64, release above, source repository
  `https://github.com/pgsty/silo`, source revision
  `0cd388c666f8211f552604ae73448a066e9c25ce`, AGPL-3.0-or-later license label.
- Anonymous Docker Hub token exchange (no account credentials) followed by a
  manifest HEAD returned **200** and the exact approved index digest. A full
  `docker pull --platform linux/amd64` by release plus digest succeeded.
- [Publisher repository](https://github.com/pgsty/silo) identifies an independent
  fork, not an endorsed MinIO distribution; release documentation covers S3 APIs,
  existing `MINIO_ROOT_*` variables and amd64/arm64 images.
- [Security policy](https://github.com/pgsty/silo/blob/main/SECURITY.md) supports the
  current release line and links a security-advisory ledger. This is an active
  maintainer security process, not a vulnerability-free guarantee or long-term SLA.
  Review advisories and test a new pinned digest deliberately when updating.
- [Image build recipe](https://github.com/pgsty/silo/blob/0cd388c666f8211f552604ae73448a066e9c25ce/Dockerfile.goreleaser)
  includes server, curl, license/notice and `mcli` client (with `mc` compatibility
  link). The test server runs as a separate unmodified AGPL container; ClipForge
  does not vendor or link fork source. Preserve its license/notice when distributing
  images; this CI choice does not authorize a production fork rollout.
- A custom upstream source build was not selected: it adds an owned build/security
  supply chain without benefit over a documented, versioned publisher release for
  ephemeral tests. No unverified mirror or `latest` reference was introduced.

### Existing storage assumptions and deferred references

CI has no `quay.io/minio/mc` dependency and no MinIO CLI bucket bootstrap. The
application `S3ObjectStorage.ensureBucket()` uses HeadBucket/CreateBucket. Its
client also uses PutObject/GetObject/HeadObject/ListObjectsV2/DeleteObject and
SigV4 presigned PUT/GET. Existing media and durable worker tests use those APIs.
The unchanged curl health probe `/minio/health/live` works with the selected image.

Remaining Quay references were identified in `infrastructure/compose.production.yml`
(server and `minio-init`, which invokes bundled `mc`), `infrastructure/docker-compose.yml`
(development `latest`) and `scripts/backup-{create,restore-verify}.ps1` (bundled
`mc` alias/mirror/bucket operations). They are intentionally unchanged: cold pulls
for those separate operations may remain blocked and need a separately approved
deployment/storage decision. Existing running/cached staging storage is not evidence
that Quay can be pulled afresh. No existing data volume is attached to Silo.

### Disposable acceptance and commands

Project `clip-ci-repair-3h1b` uses the existing `compose.ci-linux.yml` override:
runner-owned network namespace, no published host ports, tmpfs PostgreSQL and S3
data, existing fixture credentials, independent Redis and Mailpit. No `.env`,
staging config or external volume is used. The existing integration runner creates
fresh allowlisted template/per-file databases, applies all 24 migrations and drops
only its owned databases. The final new test file was copied into the runner after
image construction so the executed source exactly matches the reviewed test.

```powershell
docker pull --platform linux/amd64 docker.io/pgsty/silo:RELEASE.2026-10-18T00-00-00Z@sha256:2636fc4155d9a7e41ff58cdb65ddd13ba9304e67184e13c25bc5cb34016269d7
docker compose -p clip-ci-repair-3h1b -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml build runner
docker compose -p clip-ci-repair-3h1b -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml up -d --no-build --wait --wait-timeout 120
docker compose -p clip-ci-repair-3h1b -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml exec -T runner pnpm test:integration tests/integration/storage-compatibility.test.ts
docker compose -p clip-ci-repair-3h1b -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml exec -T runner pnpm test:integration
```

New four-test storage matrix: **4/4 PASS** (597ms total Vitest run). A new unique
private bucket exercises creation rather than merely finding another test's bucket.
Tests cover readiness, bucket recheck, file/in-memory uploads, head metadata, list,
download byte equality, delete, signed upload/download, anonymous 403 and tampered
signature 403. Keys are removed after tests; the entire bucket disappears with
disposable tmpfs teardown. Existing media/worker integration coverage is additional
evidence, not replaced by these direct storage checks.

Focused Git/CI safety tests: **10/10 PASS**, two files. ESLint of the two changed
test files passed. The new CI guard asserts release+digest pinning, temporary data,
health contract and absence of Silo in production Compose.

Full integration / production build / teardown / commit results are recorded below
after execution completes. **REMOTE GITHUB CI: PENDING** until an approved fix push
and successful hosted run. **GHCR PUBLISHING: NOT STARTED**. **GOOGLE CLOUD
DEPLOYMENT: DISABLED**. No new push is authorized by this repair task.

Source change selection: `infrastructure/compose.ci.yml`,
`tests/unit/ci-safety.test.ts`, new `tests/integration/storage-compatibility.test.ts`,
`tests/integration/url-import.test.ts` and `docs/PHASE_3H_1A.md` (including preserved
prior uncommitted hosted-run evidence).

### URL fixture timing finding (not a storage API incompatibility)

The first complete Linux run executed all 178 scenarios: **166 passed, 2 failed,
10 optional-provider skips**, 139.88s. Both failures were in `url-import.test.ts`:
active-transfer cancellation timed out; the following stale-recovery assertion
counted two jobs rather than one. A fresh, isolated rerun reproduced both failures
(one passed/two failed, 37.86s), so they were not hidden behind a passing retry.

The fixture streamed encoder-dependent bytes at 256 bytes/50ms, while the test
waited 650ms to assert heartbeat renewal and production cancellation polled every
500ms. Its observed Linux MP4 was only 4,801 bytes: EOF could race cancellation
polling. A supposed active-download test therefore entered a stage boundary rather
than guaranteeing an active transfer. The failed cancellation left state that
contaminated the subsequent recovery assertion in the same file.

The minimal test-only fix holds the final chunk until explicitly released by the
recovery scenario; cancellation must terminate the still-open connection normally.
All heartbeat, revocation/fencing, scratch cleanup, reservation release and unique
asset assertions remain intact. The targeted corrected file passed **3/3** (5.60s).
No production worker behavior, timeouts or S3 authorization was weakened.

Follow-up risk, deliberately not fixed in this CI-only phase: the existing worker
returns immediately for `StaleClaimError`, including a potential cancellation race
at a stage boundary. The initial failures are consistent with that path leaving
cancellation pending, but the exact production race needs a separate focused
reproduction/fix. The fixture synchronization proves the intended active-transfer
contract; it does **not** establish that every cancellation-at-EOF interleaving is
correct. Do not use this dependency acceptance as blanket application-readiness
evidence or describe this potential runtime defect as repaired.

### Final local integration and cleanup evidence

Complete unfiltered `pnpm test:integration` rerun: **168 PASS, 0 FAIL, 10 intentional
opt-in provider skips**; **29 files passed, four files skipped**, total 33 files /
178 tests, **99.44s**. The skipped cases are real Whisper, semantic/final-selection
provider and external vision/reframe cases (including one skipped case within the
otherwise passing reframe suite), not storage or deterministic test exclusions.
This includes existing media ingestion, FFmpeg rendering, durable worker artifacts,
URL import, billing, auth/MFA, queues, database safety and the four new S3 tests.

Before teardown, querying the disposable Postgres catalog found **zero remaining
`clip_integration*` databases**, confirming runner-owned database cleanup. Verified
exact five-container project ownership, then executed only:

```powershell
docker compose -p clip-ci-repair-3h1b -f infrastructure/compose.ci.yml -f infrastructure/compose.ci-linux.yml down --volumes --remove-orphans
```

All test containers and their isolated network were removed, including ephemeral
database/object-store contents. These are disposable test fixtures, not recoverable
customer data; local ignored test logs are retained. Independently compared staging
container IDs/image tags and all eight staging volume names with the pre-test
snapshot: **identical**. No staging container was restarted or volume replaced.
No canonical database command, Stripe API request or real inference was performed.

Final ESLint on all three changed test files and `git diff --check`: **PASS**.

### Production build and final repair status

All four unchanged production Dockerfiles built successfully, sequentially after
integration tests completed. Command pattern:

```powershell
docker build --progress=plain --build-arg NEXT_PUBLIC_API_URL=/api --build-arg NEXT_PUBLIC_AUTH_MODE=session -f infrastructure/Dockerfile.api -t clip-api:ci-repair-3h1b .
# Repeat for web, worker and migrate with the matching Dockerfile and image name.
```

Local validation image indexes (not GHCR publication or deployment):

| Image tag | Local image/index ID |
|---|---|
| `clip-api:ci-repair-3h1b` | `sha256:4e6a0626eb80f010f6f160919181c40460ebb5e637d52632bd9c5d84e31077c0` |
| `clip-web:ci-repair-3h1b` | `sha256:29063bd46d0a3f878403c99bde07df388328d8ceeee87977b9fb4c6eb8566974` |
| `clip-worker:ci-repair-3h1b` | `sha256:4ff4488e1d3a2203bf279f67b8a3e3d86cf9cfc8fdfdd11568216beacf489847` |
| `clip-migrate:ci-repair-3h1b` | `sha256:acb07612e2eeb030a71164246447b194ef657190b7247122b5b1193564e6b366` |

API/worker builds execute the existing full workspace production build and package
the runtime; Web standalone and migration packaging also completed. No new image
was started as an application, pushed, or substituted for a staging tag. Production
Dockerfiles and persistent-storage configuration are unchanged. Build/test logs
are retained under ignored `.deploy-test-3h1b/`.

Final plain CI Compose configuration validation: **PASS**. Final staged selection
contains exactly the five source paths listed above. Gitleaks **8.30.1** scans the
exact staged file bodies with existing narrow fixture rules, full redaction and
inline suppression disabled: **PASS, zero findings**. Staged whitespace review:
**PASS**. No credential or private artifact is selected. The local fix commit SHA
is returned in the handoff report; no self-referential commit hash is embedded here.

- **LOCAL CI DEPENDENCY REPAIR: PASS** — anonymous registry access, actual pinned
  download, live S3 authorization/API matrix, full disposable Linux integration
  and all four production Docker builds passed.
- **REMOTE GITHUB CI: PENDING** — the prior run remains failed; this repair has not
  been pushed, so there is no successful new hosted run to claim.
- **GHCR PUBLISHING: NOT STARTED** — separate approval still required.
- **GOOGLE CLOUD DEPLOYMENT: DISABLED** — no infrastructure or credential changes.

Remaining limitations: CI runs on a fresh Ubuntu host whereas the local rehearsal
uses the existing pinned Debian Node runner image; actual hosted confirmation is
still required. Persistent deployments/backup tools retain their original Quay
references and may fail on a cold pull. The cancellation boundary risk above remains
outside this repair. None of these is silently classified as fixed or as evidence
of public deployment/overall production readiness. Only a reviewed local fix commit
is authorized now; obtain explicit user approval before the next push.

## Approved initial push and hosted CI — 2026-10-22

This section supersedes earlier push-pending and remote-CI-not-run statements.

- User explicitly approved only source commit `0cb470a` and receipt `f6778ce`.
- Before push: browser verified PRIVATE repository `ragrats1403/clipforge`; remote
  exactly `https://github.com/ragrats1403/clipforge.git`; branch `main`; clean tree;
  HEAD `f6778cebde7ae133e6fecc2e5c8bf3ca290b9033`.
- Executed normal `git push -u origin main`: PASS, new remote branch created.
  No force, amend, rebase, extra commit or manual workflow dispatch.
- `git ls-remote origin refs/heads/main` independently matched that full SHA.
- Authenticated GitHub browser verified both commits in the two-commit history:
  https://github.com/ragrats1403/clipforge/commits/main/
- Private visibility was also reconfirmed after push. All four workflows detected;
  only the automatic push-triggered CI ran. No publishing/deployment gates changed.

### Actual hosted results

Run: https://github.com/ragrats1403/clipforge/actions/runs/39728620639

Job: https://github.com/ragrats1403/clipforge/actions/runs/39728620639/job/119658246512

Revision: `f6778cebde7ae133e6fecc2e5c8bf3ca290b9033`; event: push; attempt: 1.
Result: **FAILURE**. Total duration **2m 29s**; validate job **2m 24s**.

| Hosted stage | Actual result |
|---|---|
| Checkout, pnpm/Node setup, media prerequisites | PASS |
| Frozen-lockfile dependency installation | PASS |
| Prisma generation and validation | PASS |
| TypeScript | PASS |
| ESLint | PASS |
| Unit tests | PASS — 233 tests, 34 files, 0 failed; Vitest duration 10.21s |
| Disposable dependency startup | FAIL — MinIO registry pull unauthorized, exit 1 |
| Full integration suite | NOT RUN — blocked by dependency startup |
| Production builds | NOT RUN — blocked by dependency startup |
| Provider exclusion summary / Compose teardown | Executed |
| GHCR publishing / cloud deployment / AI benchmark | NOT TRIGGERED |

### Failure diagnosis (read-only)

Failing command: `docker compose -f infrastructure/compose.ci.yml up -d --wait --wait-timeout 120`.
Logs show `minio Error unauthorized: access to the requested resource is not authorized`.
The configured MinIO image is:
`quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`.

A local read-only `docker buildx imagetools inspect` of the same exact reference
independently returned HTTP **401 Unauthorized** for the Quay manifest HEAD request.
Therefore the immediate blocker is registry accessibility of the pinned MinIO
manifest on a fresh runner, not a failing application test. Cached local images
do not establish that the fresh hosted runner can pull it. Whether Quay requires
credentials or this particular manifest is no longer publicly accessible is not
established; no registry settings, credentials or image references were changed.
Next corrective work must validate an approved accessible image/digest and its
compatibility, then obtain approval for an additional source commit/push and rerun.

GitHub also reported a nonfatal warning: pinned checkout/setup-node/pnpm actions
target deprecated Node 20 action runtimes and are being forced to Node 24. This
was not the failing step. No action upgrades were made.

Connected GitHub app API returned 404 for this private run, while the authenticated
browser successfully exposed its actual results; this does not mean the run is
missing. Evidence was obtained through the browser, not inferred from local tests.
Screenshot retained locally in ignored `.deploy-test-git-audit/ci-first-run.png`.

Only this documentation file was changed after the approved push. It is deliberately
left uncommitted/unpushed so `main` still points to exactly the approved SHA. No
application/workflow fix, rerun, Stripe operation, canonical database change,
cloud provisioning or registry publishing occurred. **Remote CI acceptance remains
PARTIAL / blocked on the MinIO dependency pull.**

## Initial commit receipt — 2026-10-22

- Initial source commit: `0cb470a30da92c087b0a350c3b4dad6770104ff9`.
- Message: `chore: initialize ClipForge repository and CI/CD foundation`.
- Branch: `main`; remote: `https://github.com/ragrats1403/clipforge.git`.
- Committed selection: **454 text files, 2,808,145 bytes** in the initial index.
- Final exact-index Gitleaks scan: **PASS — zero remaining findings**.
- `git diff --cached --check`: **PASS**; focused tests **9/9 PASS**;
  ESLint of the new Git-boundary regression test: **PASS**.
- This receipt is recorded in a separate local documentation-only commit, so the
  initial source commit SHA remains accurate without a self-referential hash.
- **No push performed. Explicit user approval is required before first push.**
- GitHub CI: **NOT RUN**. GHCR: **NOT RUN**. Cloud deployment: **NOT RUN**.
- Audit tooling/report copies are ignored; source snapshots are moved outside the
  checkout to prevent duplicate test discovery. Local private data is preserved.

## Completed initial source audit — 2026-10-22

This section supersedes the historical blocked/incomplete findings below.

- Local root verified: `C:\Users\lolme\OneDrive\Documents\ChatGPT\AI Project`.
- Existing unborn Git repository retained; branch aligned to `main`, with no history overwritten.
- Authenticated browser reconfirmed owner `ragrats1403`, empty repository and explicit
  **Private** visibility at https://github.com/ragrats1403/clipforge.
- `origin` configured as `https://github.com/ragrats1403/clipforge.git`.
- Approved source selection: **454 files, approximately 2.8 MB**, all text, no
  unexpected binary files. Full per-file paths and byte sizes are retained locally
  in ignored `.deploy-test-git-audit/manifest.json`.
- Source includes Web/API/worker/shared packages, 24 Prisma SQL migrations, schema,
  manifests/lockfile, Docker/Compose, four workflows, deployment scripts, examples
  and documentation. No application, authentication or billing behavior was changed.

### Exclusions and verification

`.gitignore` now covers all `.clip-platform-*` runtime directories at any depth,
generic backup/dump/database files, local credentials and private keys, model
weights, generated video/audio, editor configuration and local logs/caches.
Existing exclusions retain actual env files, dependencies, build outputs, browser
reports/traces, provisioning state and ignored acceptance/session configuration.
No excluded local data was deleted.

`git check-ignore -v` verified the actual previously discovered worker `source.media`
path, `.env`, `.backups/`, `.models/`, generated E2E media and nested composition
cache paths. Regression tests also verify examples, migrations, Dockerfiles,
lockfiles and workflows remain eligible. The complete Git-aware inventory contains
no media, model, database, backup, report, session-state or unexpected binary files.

### Secret scanning

Gitleaks **8.30.1**, obtained from the official GitHub release, verified against
the release SHA-256 checksum manifest. Scans use full redaction, default detection
rules and decoding, and ignore inline suppression comments. Scan copies contain
only the exact Git-selected source files, not ignored local secrets.

The unfiltered default scan reported seven reviewed false positives: a deliberately
public development MFA constant (explicitly rejected by production validation),
its rejection check, and deterministic unit-test keys. `.gitleaks.toml` extends
the default rules with exact-value AND path-constrained exceptions for those
fixtures only. No broad directory or generic-key exception was added.

Reviewed scan: **PASS, zero remaining findings**. Supplemental checks covered
Stripe/GitHub tokens, signing secrets, private keys, Google service-account JSON,
webhook URLs, TOTP-looking strings, credential-bearing URLs and exact long secret
values from ignored local `.env`, without displaying those values. Matches were
public local/test passwords, runtime interpolation, a deliberately invalid URL
fixture, Base32 alphabets and the already-public development signing constant.
No private credential was identified; no rotation was performed or warranted by
these findings. The public development constants must never be deployment secrets.
Static scanning is risk reduction, not proof that every possible secret format
can be detected. No online credential validation or credential transmission occurred.

The four workflows were reviewed for secret injection/output: CI uses disposable
services; publishing stays manual and gated; cloud deployment and AI benchmark
jobs remain disabled. No actual deployment secret is embedded.

### Local validation and commit boundary

Executed `pnpm exec vitest run tests/unit/git-audit-safety.test.ts tests/unit/ci-safety.test.ts --exclude '**/.deploy-test-*/**'`:
**9 passed, two files, zero failed/skipped**. Three new regression tests cover Git
source boundaries. An earlier invocation also discovered six duplicated CI tests
inside the ignored scan copy; those duplicate passes are not counted. Audit copies
are moved out of the checkout after scanning to avoid future test discovery.

The final index is scanned again before commit; `git diff --cached --check` must
succeed. Only explicit paths from the reviewed NUL-delimited manifest are staged,
never `git add .`. Initial commit message:
`chore: initialize ClipForge repository and CI/CD foundation`.
Commit identity uses the verified owner login and GitHub noreply address, not a
personal email or global Git configuration change.

The local initial commit identifier is recorded in the subsequent receipt section
and final report (a commit cannot contain its own final SHA). No push is authorized.
Remote CI remains **NOT RUN**; GHCR/cloud/Stripe/databases remain untouched.
Before any first push, obtain explicit approval for the final audited local HEAD.

Files created/modified by this audit: `.gitignore`, `.gitleaks.toml`,
`tests/unit/git-audit-safety.test.ts`, `docs/PHASE_3H_1A.md`. Local scan tools,
reports, manifests and temporary scripts remain ignored, outside the source commit.

The initial index whitespace check exposed existing trailing whitespace / extra EOF
blank lines. Mechanical whitespace-only cleanup was applied to these 18 files:
`AGENTS.md`, `README.md`, `apps/web/app/components/product-ui.tsx`,
`docs/ACCEPTANCE_TESTS.md`, `docs/AI_PIPELINE.md`, `docs/ARCHITECTURE.md`,
`docs/COMPETITIVE_ANALYSIS.md`, `docs/DATABASE.md`, `docs/DECISIONS.md`,
`docs/PHASE_1A.md`, `docs/PHASE_2C.md`, `docs/PRODUCT_SPEC.md`, `docs/ROADMAP.md`,
`docs/SECURITY.md`, `docs/VIDEO_PIPELINE.md`, `scripts/run-e2e.ps1`,
`tests/e2e/security-notifications.spec.ts`, `tests/integration/security-notifications.test.ts`.
No assertions, implementation logic or account data were changed by that cleanup.

## Private repository initialization — 2026-10-22

This section supersedes the earlier repository-availability findings below.

- Signed-in GitHub owner verified through the authenticated browser: `ragrats1403`.
- Repository: https://github.com/ragrats1403/clipforge
- Browser verified the repository is **Private**, owned by that account, and empty.
- Created without README, gitignore or license initialization. No source uploaded.
- Intended remote: `https://github.com/ragrats1403/clipforge.git` (not yet configured locally).
- GitHub displayed an account two-factor-enrollment deadline of October 28, 2026;
  the account owner should complete that independently before GitHub restricts actions.

### Audit stop: generated media was not excluded

The initial Git-aware candidate inventory contained 453 files totaling 4,152,027
bytes. It included a worker-generated `source.media` artifact beneath
`workers/jobs/.clip-platform-media/`. This runtime cache was not covered by the
existing ignore rules. Its contents were not opened or uploaded.

Following the explicit instruction to stop upon discovering a sensitive artifact,
commit preparation was stopped. `.gitignore` now excludes `.clip-platform-media/`
at every depth. The local artifact is preserved, not deleted. Prisma migration SQL
files are legitimate source, not database dumps, and remain eligible for review.

Secret-scan result: **NOT COMPLETE — no security clearance claimed**. No credential
rotation is justified by the media-path finding alone. The remaining candidate
contents still require a redacted secret scan and review before staging.

Initial commit SHA: none. Staged files: none. Push: not attempted. GitHub CI:
not triggered; workflows have not been uploaded. No registry publication, cloud,
Stripe or database operation occurred.

Next: complete the remaining source/secret audit, show the reviewed file manifest,
count and size, prepare the local initial commit, then obtain explicit approval
before the first push. Finding and excluding this artifact does not constitute a
passed secret scan or approval to publish.

Files modified during this initialization attempt: `.gitignore` and
`docs/PHASE_3H_1A.md`.

## Outcome (2026-10-22)

| Area | Result | Evidence / limitation |
|---|---|---|
| REMOTE GITHUB CI | BLOCKED | No Git remote, commit or approved repository identity exists in this checkout |
| GHCR PUBLISHING | BLOCKED / publication approval PENDING | Remote CI prerequisite unavailable; no packages published or publication settings enabled |
| DEPLOYMENT SAFETY | PASS — inspected local configuration | Both cloud execution jobs remain unconditionally disabled, with no credentials or deployment commands |

**Phase 3H.1A is not READY.** No remote run, registry push/pull, cloud operation,
Stripe operation, database migration/reset, staging restart, or Git commit/push was
performed in this phase. Prior Phase 3H.1 local results are not remote CI evidence.

## Repository and authentication findings

- Actual Windows checkout: `C:\Users\lolme\OneDrive\Documents\ChatGPT\AI Project`.
- `git remote -v`: no configured remotes. `remote.origin.url` is unset.
- `git symbolic-ref HEAD`: `refs/heads/master`, an unborn initial branch.
- `git rev-parse --verify HEAD`: fails; there is no commit SHA to test or publish.
- `git ls-files`: zero tracked files. `git status --porcelain` lists 32 untracked
  top-level entries, including the source/workflow directories. This is not a clean
  committed baseline with a small isolated patch; initial source publication needs
  review, not `git add .` followed by an automatic push.
- Remote default branch, repository visibility, Actions enablement, branch protection,
  pushed workflow files and repository-specific permissions: UNVERIFIED.
- `Get-Command gh -All` and `where.exe gh`: CLI unavailable. Common Program Files
  and per-user GitHub CLI installation paths were also absent. CLI authentication
  could not be checked; this does not imply the connected GitHub app is unauthenticated.
- The connected GitHub profile lookup succeeded (profile nickname `ragrats1403`).
  Repository listing returned an empty accessible list. This is not proof that the
  user owns no repositories; the intended private repository may need app access.
  No repository was guessed, created, selected or connected automatically.

## Existing workflows inspected without changes

| Workflow | Trigger / security boundary |
|---|---|
| `ci.yml` / CI | PRs to main, pushes to main, manual dispatch; contents read only; ubuntu-24.04; bounded sequential validation |
| `docker-publish.yml` / Publish approved application images | Manual dispatch only; main ref, explicit enable/private-confirmed variables, numeric actor allowlist, successful trusted-main CI for the exact SHA; package write only in publishing job |
| `deploy-staging.yml` / Staging deployment (disabled) | Manual placeholder; `if: ${{ false }}`, `permissions: {}`, only an exit step |
| `benchmark-ai.yml` / Real AI benchmark (disabled) | Manual placeholder; unconditional false job, empty permissions, no inference/remote steps |

All executable third-party action references are pinned to full commit SHAs.
Checkout does not persist Git credentials. No `pull_request_target`, cloud auth,
service-account key, deployment token or production application secret is supplied
to PR validation. Publication uses job-scoped `GITHUB_TOKEN` through the registry
login action; it is not passed as a Docker build argument. Registry artifacts are
small release JSON records retained seven days; implicit Buildx record upload is off.

CI services use the isolated `compose.ci.yml` project with ephemeral PostgreSQL,
Redis, MinIO and Mailpit resources. No canonical/staging volumes or .env files are
referenced. The portable runner requires a fresh allowlisted `clip_integration_*`
database; an existing target is refused. Per-file clones and cleanup are scoped to
the successfully created run database/prefix. `clip_platform` is not allowlisted.
No local service startup or destructive cleanup was needed for this inspection.

## Checks actually executed in this phase

1. Read `docs/PHASE_3H_0.md`, `docs/PHASE_3H_1.md`, four workflow files, isolation
   runner/allowlist, disposable Compose and Docker/Git ignore rules.
2. actionlint 1.7.12: PASS across all four workflows, using the previously verified
   local binary. The sole ignored diagnostic is the intentional constant-false
   condition in disabled scaffolds. ShellCheck remains unavailable/not executed.

   ```powershell
   .deploy-test-3h1/tools/actionlint.exe -shellcheck= -ignore 'constant expression "false" in condition' .github/workflows/ci.yml .github/workflows/docker-publish.yml .github/workflows/deploy-staging.yml .github/workflows/benchmark-ai.yml
   ```

3. `pnpm exec vitest run tests/unit/ci-safety.test.ts tests/unit/queue-isolation.test.ts`:
   **12 passed, two files, zero failed/skipped**, 3.66 seconds. These are local unit
   checks for workflow gates, immutable action references, disposal and queue
   boundaries, not evidence of GitHub execution or effective remote IAM.

No full unit/integration suite or production image rebuild was repeated unnecessarily.
No passing workflow implementation was modified.

## Remote acceptance evidence

| Required evidence | Current observation |
|---|---|
| Authorized owner/repository and remote default branch | Not supplied/configured |
| Commit SHA tested | None; unborn local HEAD |
| GitHub Actions run ID and URL | None; no run triggered |
| Actual hosted runner / Node / dependency installation | Not executed; YAML specifies ubuntu-24.04 and Node 24.10.0 with repository pnpm 11.19.0 |
| Hosted Prisma/typecheck/lint/unit/integration/build/teardown | NOT RUN |
| Actual hosted duration | Unavailable |
| Monthly account Actions usage, artifacts, plan and stop-spending settings | Unverified; no account-level billing evidence available |
| Dependency / Docker cache | Workflow uses pnpm cache and per-image Buildx gha cache; effective remote size/hit rate unverified |
| Comparison with 1,102 minutes/month estimate | Cannot validate without hosted measurements; remains a planning estimate |

No paid runners, plan changes, spending-limit changes or self-hosted runners were enabled.

## GHCR findings and missing evidence

The existing workflow derives its namespace from the **actual GitHub repository**,
lowercased. Until that repository is confirmed, the expected identities are templates,
not verified packages:

- `ghcr.io/<owner>/<repository>/clip-web:<full-commit-sha>`
- `ghcr.io/<owner>/<repository>/clip-api:<full-commit-sha>`
- `ghcr.io/<owner>/<repository>/clip-worker:<full-commit-sha>`
- `ghcr.io/<owner>/<repository>/clip-migrate:<full-commit-sha>`

Build contexts are the root with existing `infrastructure/Dockerfile.{web,api,worker,migrate}`.
Only public Web configuration is supplied as build arguments. Docker ignore rules
exclude local .env, session/acceptance state, models, videos, backups and credentials;
this is source configuration inspection, not a new published-layer forensic scan.

The workflow refuses an existing SHA tag and records the registry-returned digest
plus source SHA in summary/JSON output. Tags themselves are not immutable; future
deployment must select digests. It requests provenance/SBOM and Linux amd64 builds.
Private visibility confirmation is an explicit operator gate, not proof that a
package is private. Effective package-write permission, actual visibility/access,
digest availability, metadata and authenticated pull all remain NOT VERIFIED.

The workflow currently records digests but has no dedicated registry compressed-size
report. Measure manifest/layer sizes after an approved real publish; do not substitute
the prior local image sizes (Web about 411 MB, API 1.38 GB, worker 2.44 GB, migration
823 MB, local uncompressed accounting) for actual registry storage/transfer evidence.

## Exact next actions requiring user input/approval

1. Supply the intended existing **private GitHub repository URL** and confirm it is
   the authorized destination. If it does not exist, create it manually; this task
   explicitly does not authorize automatic repository creation.
2. Grant the connected GitHub app access to that specific repository, or install
   GitHub CLI locally and authenticate through its browser flow. Do not paste tokens.
   CLI installation is optional if the connector provides the required operations.

   ```powershell
   # After installing GitHub CLI from its official distribution and reopening the shell:
   gh auth login --hostname github.com --git-protocol https --web
   gh auth setup-git
   gh auth status --hostname github.com
   ```

   [Official authentication command](https://cli.github.com/manual/gh_auth_login).
   Do not use `gh auth token` in shared logs.
3. Authorize the initial reviewed source commit/push and branch alignment. Before
   staging files, audit the complete untracked source set for secrets, private keys,
   generated media, model files and oversized artifacts. Do not automatically stage
   everything. Existing remote history must be inspected before deciding whether an
   initial main commit is appropriate; no force push or unrelated-history overwrite.

   Proposed remote setup/read-only inspection after the exact URL is confirmed:

   ```powershell
   git remote add origin https://github.com/OWNER/REPOSITORY.git
   git ls-remote --symref origin HEAD
   ```

   Commit, staging and push commands must be finalized against that actual repository
   and reviewed file set, not executed using guessed placeholders.
4. After the approved revision is committed/pushed and the main workflows exist:

   ```powershell
   gh workflow run ci.yml --repo OWNER/REPOSITORY --ref main
   gh run list --repo OWNER/REPOSITORY --workflow ci.yml --limit 5
   gh run watch RUN_ID --repo OWNER/REPOSITORY --exit-status
   ```

   [Official workflow dispatch command](https://cli.github.com/manual/gh_workflow_run).
   Inspect actual hosted checks, teardown, billing usage and budgets before proceeding.
5. **Only after remote CI succeeds and a separate explicit registry approval**:
   verify the private namespace/package permissions, set the existing publication
   gates to the approved actor, and dispatch one bounded `image=all` acceptance.
   No publication variables were changed here. Record all four digests, inspect actual
   visibility and manifest sizes, and perform one authenticated digest pull. Never
   print a token or deploy the pulled image to cloud infrastructure.

## Files changed

Only `docs/PHASE_3H_1A.md` was created. Application code, workflows, Git configuration,
ignored environment files, databases, Docker images/volumes and subscriptions were
not modified. The next turn needs the authorized repository identity and initial
source-publication permission, not another full local acceptance rerun.
