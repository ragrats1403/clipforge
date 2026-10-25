# Phase 3H.1C — Private GHCR publication preflight

## Second controlled publication — four-image release verified, 2026-10-25

Exactly one authorized `docker-publish.yml` dispatch (`image=all`, `main`) ran at
approved source `7d39f98d19874dc97a133ab2e5c0190950d74e04`:
[run 40123846920](https://github.com/ragrats1403/clipforge/actions/runs/40123846920).
Total elapsed **13m 51s**, 19:07:27–19:21:18 UTC October 24
(03:07:27–03:21:18 Asia/Shanghai October 25). No rerun or additional dispatch.

### Preflight and boundaries

GitHub REST confirmed the intended repository is Private, remote main equals the
approved SHA, the approved actor is `ragrats1403` / `91531302`, and CI run
40122940828 passed for that exact SHA. Repository variables were verified:
`GHCR_PUBLISH_ENABLED=true`, `GHCR_PRIVATE_CONFIRMED=true`,
`GHCR_PUBLISH_ACTOR_IDS=91531302`. Default workflow token permissions remain read;
the gate has contents/actions read and publishing has contents read/packages
write, using the temporary job `GITHUB_TOKEN`, not a new PAT.

Fresh authenticated browser inspection of account Budgets confirmed Actions and
Packages both **$0.00 / $0.00, Usage blocked**, included-usage alerts On. No budget
setting changed. The approved manual-only workflow retains actor/repository/main
and exact-green-CI gates, serial four-image matrix, SHA overwrite refusal,
linux/amd64, seven-day evidence artifacts, strict pre/post package privacy and
digest/source checks. It invokes no cloud/deployment workflow. Docker context
excludes actual environment files, local audit directories, models, backups,
test artifacts and build outputs. Runtime images use the existing Dockerfiles.
Existing uncommitted CI documentation was preserved. No source commit or push.

### Actual publication and automated evidence

All four build/push, temporary-token authenticated digest-pull, manifest-integrity,
source-identity and private-package checks **PASS**. Every image is linux/amd64,
with the exact full source SHA above as its only new tag; no `latest` tag was
introduced. OCI index digests are canonical; runnable child manifests are below.

| Component | OCI index digest | Linux AMD64 child digest | Job duration |
|---|---|---|---|
| Web | `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946` | `sha256:59010cff850164da1cb7df2973060138a9585965aa7ade8c3efc7bf8ff56a04f` | 2m 03s |
| API | `sha256:6a993a1990f9845885b6c6da63c1768adc89a89d8c090fd2304971a6f094b6d6` | `sha256:fc09c456e82bdb203084fceb6fb919167fa6905b1f44e11625e7b61faccfead4` | 4m 10s |
| Worker | `sha256:c92c98595d69312c8fbd360fb7fc28d504b83ac1dd7a8aa89d29c9440e131931` | `sha256:719962fa16184507ff422aa599158fa93120e9fdee206c3547628c1720e69798` | 4m 19s |
| Migrate | `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2` | `sha256:1d9b1ce0e74a2a793e270903250468ac2f262d9c562f8f0f361a1187c63e3149` | 3m 00s |

Every destination is `ghcr.io/ragrats1403/clipforge/clip-<component>`.
Package settings URLs are
`https://github.com/users/ragrats1403/packages/container/clipforge%2Fclip-<component>/settings`.
No application container was run or deployed and no database migration applied.
Linux AMD64 availability is verified; target-host runtime acceptance is not claimed.

| Component | Unique compressed layer bytes | Registry referenced bytes | Local unpacked bytes | Pull | Private |
|---|---:|---:|---:|---|---|
| Web | 96,823,344 | 99,684,870 | 288,091,343 | PASS | PASS |
| API | 317,562,439 | 321,700,807 | 980,989,392 | PASS | PASS |
| Worker | 476,661,089 | 481,899,460 | 1,373,422,803 | PASS | PASS |
| Migrate | 183,706,562 | 186,946,421 | 579,937,022 | PASS | PASS |

Sizes come from actual registry manifest descriptor metadata and Docker inspect
on the authenticated hosted runner. Registry referenced bytes additionally include
config/manifests/attestations; neither column represents billed account storage,
cross-package deduplication, network transfer, or unpacked size. Each layer's
digest and compressed byte count is preserved in the final manifest.

### REST versus actual package-settings review

For **each** package, temporary-token REST returned HTTP 200 and the intended
package identity/private visibility; `repository` was **absent** before and after
the pull. All four remain `API_ASSOCIATION_INCONCLUSIVE`, not a mismatch or an
automatic association PASS.

After each publication, actual authenticated GitHub Packages settings were
inspected in the owner's browser session. All four showed: owner ragrats1403,
private visibility, repository source linked to ragrats1403/clipforge, Actions
access for clipforge with Admin role, and the inherited-access checkbox enabled.
No access, visibility or inheritance setting was edited. This was browser-assisted
review authorized by the user, not an inference from OCI labels or a claim that
the user personally performed each click. The review identity records the
authenticated owner account; evidence refs identify the actual settings pages
and exact-digest artifacts.

| Component | Artifact ID | Review recorded (UTC Oct 24) | Manual association |
|---|---:|---|---|
| Web | 12572062892 | 19:10:17 | VERIFIED for exact digest above |
| API | 12572548068 | 19:13:54 | VERIFIED for exact digest above |
| Worker | 12572615613 | 19:18:13 | VERIFIED for exact digest above |
| Migrate | 12572399326 | 19:21:28 | VERIFIED for exact digest above |

Artifacts are available at the run URL plus `/artifacts/<ID>` and retained by
GitHub for seven days. Local copies preserve the evidence after expiry. The owner
package inventory page showed exactly four packages, all Private, with intended
names and repository linkage. A separate local package-inventory REST request
returned 403 with the existing Git credential; no credential scope was expanded
and no PAT created. Browser inventory/settings and the runner's successful
temporary-token package checks supply the actual evidence instead.

### Workflow result versus final release acceptance

The **GitHub workflow conclusion is Failure**, not green. All four publish jobs
passed build/push/verification/artifact upload, then exited 1 only at
`Require final per-image release acceptance` with `ASSOCIATION_REVIEW_PENDING`:
no post-run manual review record existed inside those jobs. This is the expected
fail-closed gate, not a failed push/pull/privacy/digest check. Logs for all four
jobs confirm that reason. Nothing was rerun or weakened to change the result.

After the genuine settings inspections, the existing `assembleReleaseManifest`
implementation was reused unchanged against all four saved runner artifacts and
their exact-digest review records. It returned **RELEASE_VERIFIED**, exit 0, for
each image and the complete release. Status progression is explicitly retained:
`PUBLISHED` → `AUTOMATED_CHECKS_PASSED` → `ASSOCIATION_REVIEW_PENDING` in hosted
artifacts → `RELEASE_VERIFIED` in the post-review local manifest. This does not
retroactively change the red workflow conclusion or establish deployment readiness.

Final machine-readable manifest:
`.deploy-test-git-audit/release-second/release-manifest.json` (ignored, local).
It contains source SHA, full image/tag/digest references, runnable child digests,
architecture, layer sizes, unpacked sizes, authenticated pull/privacy/integrity
outcomes, separate REST/manual association evidence, timestamps and final status.
Raw `release-{web,api,worker,migrate}.json`, `manual-reviews.json` and downloaded
artifact ZIPs are retained in the ignored local audit directory. Review records
were added only after inspecting each real package, never prepopulated.

Final manifest SHA-256 (file checksum, not an image digest):
`b283c358f6c5f2622cb06d9a05c39746194d04cb4a5de7c506c967fb5c716bb2`.
Documentation whitespace check and Gitleaks scan passed. The manifest scan
reported one `generic-api-key` finding at its API tagged-reference line (218):
the API registry image name joined by a colon to the approved full Git SHA.
Manual inspection confirms this is the approved immutable Git SHA tag, not a
credential. The raw scanner finding is retained as a documented false positive;
no scanner rule or allowlist was weakened and no clean raw manifest scan is
claimed. Its redacted report is `.deploy-test-git-audit/manifest-scan-redacted.json`.

**GHCR publication: PASS. Image verification: PASS. Repository/package security:
PASS for observed checks. Post-review four-image release: RELEASE_VERIFIED.
Cloud deployment: DISABLED / NOT PERFORMED.** Hosted publish workflow remains
Failure for the explicit manual gate; integrating a post-review handoff is future
workflow work, not changed or authorized here. The Web build logged a Prisma
OpenSSL-detection warning; its build and verifier succeeded. No application-runtime
or migration execution is claimed by these registry-only checks.

Only tracked modification in this task: this documentation (including preserved
prior local edits). Ignored local additions: `publish-second.mjs`,
`assemble-second.mjs`, dispatch receipt, four artifact ZIPs, four raw image JSON
records, manual reviews and generated final manifest. No additional commits,
pushes, publications, cloud resources, Stripe actions, MFA changes, canonical data
changes or staging volume changes occurred.

## Approved MFA test-fix push — remote standard CI PASS, 2026-10-25

Approved commit `7d39f98d19874dc97a133ab2e5c0190950d74e04` was pushed normally
to `origin/main` (`be66a00..7d39f98`). Before pushing, verified local `main`,
clean working tree, intended HTTPS remote, and exactly two committed paths:
`tests/integration/security-concurrency.test.ts` and this document. GitHub REST
confirmed `ragrats1403/clipforge` remains Private; post-push Git and REST checks
confirmed remote `main` matches the approved full SHA. No history rewrite or
additional source commit occurred.

[Standard CI](https://github.com/ragrats1403/clipforge/actions/runs/40122940828)
completed **SUCCESS** for that exact SHA. Total elapsed time: **4m 07s**
(created 18:55:36 UTC, completed/updated 18:59:43 UTC on October 24;
02:55:36–02:59:43 Asia/Shanghai on October 25). The
[validate job](https://github.com/ragrats1403/clipforge/actions/runs/40122940828/job/120958220187)
took **4m 04s**. Evidence was read from the completed GitHub job steps and log,
not inferred from earlier local runs.

| Hosted check | Actual result |
|---|---|
| Prisma generation / schema validation | PASS; validation confirms schema valid |
| TypeScript (`pnpm typecheck`) | PASS, 19s |
| ESLint (`pnpm lint`) | PASS, 4s |
| Entire unit suite (`pnpm test`) | 373 passed, 0 failed/skipped; 37 files; Vitest 8.42s |
| GHCR release-policy regression | 44 passed, 86ms; included in unit total |
| Full isolated integration suite | 168 passed, 0 failed, 10 intentional provider skips; 29 passed / 4 skipped files; Vitest 100.70s, step 1m 43s |
| Entire MFA concurrency file | 22 passed, 1407ms; included in integration total |
| Unhandled promise rejections / suite errors | None reported; integration process completed successfully |
| Production builds (`pnpm build`) | PASS, 32s; Web, API, jobs worker and shared packages all completed |
| Job-owned dependency cleanup | PASS |

The 10 provider-opt-in skips match the established baseline. No unexpected skips
or test-suite failures were reported. Deterministic integration tests were not
filtered. The former revoked-challenge rejection-observer failure did not recur.

**Standard CI and MFA test fix: PASS. Ready for a separately authorized GHCR
publication attempt from this verified revision.** This is not a GHCR publication
or release-verification PASS: actual image builds/pushes, immutable digest pulls,
privacy, sizes and repository-association evidence remain subject to the existing
fail-closed release policy and separate authorization. No association approval
record was created.

This receipt is a local-only, uncommitted documentation update. No publishing or
GHCR diagnostic workflow was dispatched; no images, package settings, cloud
resources, Stripe resources, MFA runtime behavior, canonical databases or staging
volumes were changed. Only the approved commit was pushed. The ignored local
helper `.deploy-test-git-audit/mfa-push-ci.mjs` used existing Git credentials in
memory for sanitized read-only GitHub API evidence; no PAT was created or logged.

## MFA concurrency rejection-observer correction — local verification, 2026-10-23

This follow-up supersedes the proposed-only fix in the historical CI failure
receipt below. The retained CI log identifies the expected `AUTHENTICATION_REQUIRED`
HTTP 401 from `MfaService` in
`never rotates a challenge revoked while TOTP verification is in flight`
(`tests/integration/security-concurrency.test.ts`). The promise was created before
the logout and transaction-blocker awaits, but its first rejection observer was
attached afterward. The denial was correct; the temporary unobserved rejection
was a test-harness defect, not an authentication bypass.

The test now immediately attaches both fulfillment and rejection handlers, before
any subsequent await. It explicitly rejects unexpected fulfillment, requires the
401/code, and verifies that the challenge remains revoked and MFA_REQUIRED, the
session-ID set is unchanged, the accepted-TOTP step is unchanged, no active admin
assurance exists, and the revoked token cannot authenticate. No application,
controller, service, workflow, verifier, or release-policy behavior changed. No
process-level rejection suppression was added.

Local commands used Node 24.10.0 / pnpm 11.19.0 and the existing guarded
`pnpm test:integration` runner. Each invocation creates a fresh allowlisted
`clip_integration_*` template, applies 24 migrations, clones per-file databases,
assigns a random queue namespace, and cleans up only its owned databases.

| Executed local check | Result |
|---|---|
| Focused affected test | PASS: 1 passed, 21 name-filter skips |
| Entire security-concurrency file | PASS: 22 passed, 0 skipped; 12.44s |
| Five additional focused runs, each fresh database | PASS: 5/5, each 1 passed / 21 name-filter skips; Vitest 33.58s, 13.03s, 13.30s, 10.20s, 7.71s |
| Related `mfa.test.ts`, `auth.test.ts`, `mfa-key-rotation.test.ts` | PASS: 12 tests in 3 files, 24.70s |
| Entire unit suite (`pnpm test`) | PASS: 373 tests in 37 files, 141.23s; includes GHCR policy/verifier regressions |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS, zero warnings |
| Full unfiltered isolated integration suite (`pnpm test:integration`) | PASS: 168 passed, 10 intentional provider skips; 29 passed / 4 skipped files; 464.40s; no unhandled rejection reported |

The initial local attempt could not reach PostgreSQL before tests ran. After the
Docker restart, an attempted concurrency-file run hit Redis connection refusal
during initial enrollment (1 failed / 21 passed), not the target assertion. The
restarted development containers had no published dependency host ports. Neither
environment failure is counted as a passing run. With task-owned dependencies
ready, the whole file and subsequent repeat runs passed without unhandled errors.
PostgreSQL used a separate ephemeral container on loopback port 55432; Redis and
CI MinIO/Mailpit were task-owned dependencies on the fixture-required ports.
No connection to `clip_platform` or staging PostgreSQL/MinIO persistence was used.

Completion resumed on 2026-10-25 after workstation shutdown. The retained full
integration log contains the completed Vitest success summary above; it does not
contain an unhandled-error summary or runner failure. The old shell exit status
is no longer available after reboot. No redundant full-suite rerun is claimed.
The six task-owned disposable containers (`clip-ci-mfarace-20261023-0930` services
and the two `clip-ci-mfarace-*-isolated` containers) were inspected: no persistent
mounts, with PostgreSQL/MinIO using tmpfs. They were removed after testing. Normal
development, staging, their volumes, and the unrelated Discord project were
preserved; no broad Docker prune was used. Discarded fixture data is disposable
and can be recreated from Compose, not recovered from these removed containers.

Final verification: both exact staged files passed Gitleaks with redacted output
and the existing configuration; staged whitespace/diff checks passed. Only these
two tracked files are included in the local correction commit. No build was
repeated for this test/documentation-only change.
Remote CI for this correction is NOT RUN: no push, publication, GHCR diagnostic,
package change, deployment, Stripe action, or canonical data change is authorized
or performed by this follow-up. Previous local documentation evidence is retained.

Modified tracked files: `tests/integration/security-concurrency.test.ts` and
`docs/PHASE_3H_1C.md` only.

## Approved release-policy push — standard CI FAILED, 2026-10-23

Approved commit `be66a00412fe6570a502e90c8dd6aebc77196318` was pushed normally
to origin/main (`07c2146..be66a00`). Preflight verified the Private repository,
exact local main SHA, clean working tree, correct origin and exactly the six
reviewed files listed in the policy section below. Post-push remote main matched
the approved full SHA. Privacy, digest verification, association review and final
fail-closed acceptance gates were inspected and retained. No history rewrite,
extra commit or extra push occurred.

Automatic [standard CI #6](https://github.com/ragrats1403/clipforge/actions/runs/39883356194)
finished **Failure**, total **3m 32s**;
[validate job](https://github.com/ragrats1403/clipforge/actions/runs/39883356194/job/120185696015)
duration **3m 28s**.

| Hosted check | Actual result |
|---|---|
| Prisma generation / validation | PASS, 2s / 5s |
| TypeScript | PASS, 17s |
| ESLint | PASS, 4s |
| Full unit suite | 373 passed, 0 failed/skipped; 37 files; Vitest 8.16s, step 9s |
| Release-policy regression | 44 passed, 78ms; included in unit total |
| Shared/publishing verifier regression | 64 passed, 53ms; included in unit total |
| Isolated integration assertions | 168 passed, 10 intentional provider skips; 29 passed / 4 skipped files |
| Integration process | **FAIL**, one unhandled rejection; Vitest 93.15s, step 1m 36s, exit 1 |
| Production builds | **SKIPPED** because integration failed; no new-revision build PASS claimed |

The provider skips remain intentional; no deterministic test was filtered. All
integration assertions passing does **not** make this suite PASS: Vitest correctly
failed on an unhandled error that can otherwise cause false-positive results.

### Exact failure and read-only diagnosis

Original job logs retrieved read-only show:

```text
Unhandled Rejection
DomainError: Authentication required
apps/api/src/mfa.service.ts:30:130
code: AUTHENTICATION_REQUIRED, status: 401
Errors: 1 error
```

Vitest identifies `tests/integration/security-concurrency.test.ts`, latest test
`never rotates a challenge revoked while TOTP verification is in flight`.
Read-only source inspection found that lines 26–28 create the verification promise,
then await logout and release/await the transaction blocker before attaching
`Promise.allSettled([verification])`. A rejected verification can therefore remain
temporarily unobserved. The service's atomic session revalidation at line 30 rejects
the deliberately revoked challenge with 401, as security policy requires.
This deferred-handler window explains the unhandled-rejection failure; no GHCR
release-policy assertion failed. The concurrency test and MFA runtime files were
not changed by the approved commit and have not been edited here.

Proposed targeted follow-up, **not implemented**: attach the rejection observation
immediately when starting verification (e.g. create the allSettled promise before
awaiting logout/blocker), then retain the same rejection and no-session-rotation
assertions. Run the focused race test and full isolated suite before proposing a
new reviewed commit. Do not ignore unhandled errors, suppress the assertion, change
MFA runtime behavior or rerun CI as a substitute for fixing handler timing.

**Publication readiness: PARTIAL / NOT READY for a publication attempt.** The
policy unit regressions passed, but this exact SHA lacks successful standard CI,
and its builds remain unverified. The publishing gate must continue refusing it.
No subsequent fix, retry, workflow dispatch, package/manual-approval record,
visibility/access setting, PAT, cloud/deployment, Stripe/MFA, canonical-data or
staging-volume change was made. Only this tracked evidence document was updated
locally, uncommitted/unpushed; an ignored log-reader helper and screenshot preserve
safe evidence. Per instruction, stop after reporting the failure before further
code changes or execution.

## Final two-lane verification policy — local implementation, 2026-10-23

This section supersedes the earlier requirement that missing optional REST
association data must prevent every other automated publishing check. The user
explicitly authorized separating automated image checks from manual association
review. **No publishing or diagnostic workflow was run in this change.**

### Root cause and security decision

The original verifier coupled mandatory image security to an optional metadata
object and treated its absence as an incorrect association. The authorized real
read-only run below demonstrated HTTP 200/private identity with `repository`
**absent**, alongside successful exact-digest authenticated pull, source SHA,
Linux AMD64 and size checks. Authenticated package settings separately display
the correct source link, inherited access and Actions access. Missing metadata is
not evidence of a wrong link, but neither does registry authorization or an OCI
source label prove that link. No unsupported API fallback, PAT, retries or new
diagnostic workflow is warranted.

The revised policy has two independent lanes:

1. **Mandatory automated image security:** exact approved repository/package/
   owner, explicit API private visibility, source SHA, tag-to-index binding,
   cryptographically validated manifests/digests, actual authenticated digest
   pull, Linux AMD64, source labels and complete compressed/local measurements.
   Canonical repository and package identity/privacy remain strict pre/post-pull
   checks. Explicit wrong/malformed association is still blocking.
2. **Association evidence:** complete correct REST full_name/private can verify
   association automatically. Absent/null/partial optional evidence remains
   `API_ASSOCIATION_INCONCLUSIVE`, never relabelled PASS. Release acceptance then
   requires a separately recorded trusted manual package-settings review. A
   visible mismatch/rejected review blocks; no review means pending.

`scripts/ghcr-release-policy.mjs` is the shared, dependency-free policy module and
local manifest assembler. It introduces no application/authentication endpoints.
Manual records are explicit trusted-operator attestations, **not cryptographic
proof or an authentication mechanism**. A reviewer name in JSON does not itself
establish who wrote it; protect/review these files through the repository's normal
operator/source-review process. Never accept a customer's untrusted review JSON.

### State and machine-readable evidence

Per-image JSON retains existing fields and adds manifest/source verification
facts, pre/post REST snapshots, and a structured `release` assessment:

| State | Meaning |
|---|---|
| `PUBLISHED` | Existing registry image was retrieved; publication alone is not acceptance |
| `AUTOMATED_CHECKS_PASSED` | All required automatic evidence passed; no manual association inference |
| `ASSOCIATION_REVIEW_PENDING` | Automatic evidence passes but neither complete REST nor approved manual association evidence exists |
| `RELEASE_VERIFIED` | All automatic evidence plus complete REST or exact-digest approved manual association evidence |
| `RELEASE_BLOCKED` | Automatic evidence fails, API association explicitly wrong/invalid, or manual review rejected/invalid |

The four-image `release-manifest.json` contains sourceCommit, exact repository,
all four image names, available immutable/platform digests, architecture, separate
size metrics, pull/privacy results, REST evidence, manual evidence (if supplied)
and recomputed final per-image acceptance. Missing images are `MISSING_EVIDENCE`,
not invented successes. Overall acceptance is `RELEASE_INCOMPLETE` unless all four
are `RELEASE_VERIFIED`. Wrong/duplicate image/source/review targets are refused.
Existing metadata schema fields are retained; `releaseSchemaVersion: 1` versions
the new aggregate contract.

### Manual-review record requirements

The trusted owner reviewer must personally inspect exact package settings and
the exact-digest automated artifact, confirm the source repository link and
private visibility, inspect inherited access and Actions access, then supply one
record per digest. No approval record is generated from successful pulls, source
labels or prior agent observations. **No real approval record was created here.**

Each record requires:

- `packageName`: exact `clipforge/clip-{web,api,worker,migrate}`; immutable `digest`.
- `repository`: `ragrats1403/clipforge`; `reviewer`: authorized owner `ragrats1403`.
- `reviewedAt`: actual UTC ISO timestamp (not future); `decision`: explicitly
  `APPROVED` or `REJECTED` after review, never a default approval.
- `settingsEvidenceRef`: exact GitHub personal-container package settings URL.
- `digestEvidenceRef`: intended repository's Actions run/artifact evidence URL
  establishing the digest reviewed. Retain screenshots/approved receipts in a
  protected durable evidence location before seven-day artifacts expire.
- Boolean `repositoryLinked`, `privateVisibilityConfirmed`,
  `inheritedAccessInspected`, `inheritedAccessEnabled`, `actionsAccessInspected`;
  `actionsRepository` exact expected repository and observed `actionsRole`
  (`read`, `write` or `admin`). Approval requires affirmative checks and inherited
  access enabled under this policy. Rejected/invalid records cannot be overridden
  by a correct REST association or by any other passing evidence.

Settings URL pattern (replace component only):
`https://github.com/users/ragrats1403/packages/container/clipforge%2Fclip-web/settings`.
The evidence reference must not contain credentials or signed download parameters.
Review is digest-bound, not reusable for another digest/package. Re-review after
visibility, linkage or permission changes; there is no claim that a dated manual
receipt continuously monitors access. Manual review cannot bypass failed image
security. Raw credentials, response headers and arbitrary metadata are excluded.

### Next approved four-image publication procedure (not executed)

1. Review/push the new policy revision only after explicit approval and obtain
   exact-SHA successful standard CI. Obtain a **new**, separately scoped publishing
   authorization for that revision. Existing consumed authorizations do not apply.
2. Use existing manual publishing workflow, `image=all`, approved main actor,
   current gates and private repository; four supported application images only.
   The gate now explicitly checks exact repository/actor ID and API private repo
   identity before any build. No source push automatically publishes or deploys.
3. The serial matrix keeps `max-parallel: 1`, but now uses `fail-fast: false`.
   Rationale: optional association review is expected, so it should not cancel
   three independent image reports. Each image still blocks its own security
   failure, and the overall workflow remains failed/incomplete if any per-image
   final acceptance gate fails. This is not a relaxation of privacy/ownership.
4. Each successful automated verifier writes `release-{component}.json`, including
   `API_ASSOCIATION_INCONCLUSIVE` where applicable. Upload that evidence **before**
   the final acceptance gate. The gate exits nonzero on review-pending/blocked
   images; a green build/push step never means a fully verified release. A security
   failure before evidence completion produces no successful release report.
5. Download the four authorized run artifacts to an ignored, protected local
   evidence directory. Independently perform the manual reviews if REST is
   inconclusive, store the records in a protected JSON array, then assemble the
   final machine-readable manifest locally. This operation makes no network call:

```powershell
# Replace placeholders with the same exact reviewed source SHA and local paths.
node scripts/ghcr-release-policy.mjs assemble <FULL_SOURCE_SHA> <EVIDENCE_DIRECTORY> <REVIEW_RECORDS_JSON>
```

The directory contains `release-web.json`, `release-api.json`,
`release-worker.json`, `release-migrate.json`. Review records are optional when
complete correct REST evidence exists; omit the final argument in that case.
The command writes `release-manifest.json` and exits nonzero if incomplete.
For the existing per-image gate:

```powershell
node scripts/ghcr-release-policy.mjs check-image <PER_IMAGE_REPORT_JSON>
```

It validates stored automatic evidence without a manual record, so missing REST
association intentionally remains pending. Manual approval is a separate offline
aggregate step, **not** a publishing rerun. Future runs must not overwrite the
existing Web SHA tag; no image was rebuilt, republished or modified here.

### Actual local validation and limitations

Focused tests: **146 passed**, zero failed/skipped, four files, **4.20s**:
64 publishing/shared-verifier, 31 read-only diagnostic, 44 release-policy and 7
CI-safety tests. The previous null-association rejection expectation was updated
to the explicitly authorized pending state; null/absent and wrong-association
coverage remains. Tests include approved/rejected/missing/misbound reviews,
public images, digest/pull failures, missing architecture/measurements, source
and duplicate guards, four-image completeness and actual local CLI exit/output
behavior using disposable synthetic evidence. No provider approval is fabricated.

ESLint, Node syntax checks and actionlint/YAML validation passed. ShellCheck is
unavailable; actionlint disables it explicitly and ignores only pre-existing
constant-false cloud jobs. Gitleaks 8.30.1 scanned all six exact staged file bodies
with zero findings; `git diff --cached --check` passed. The local commit SHA is
supplied in the handoff. No unrelated
application tests/builds or remote workflows were run.

Changed files: `.github/workflows/docker-publish.yml`,
`scripts/verify-ghcr-image.mjs`, new `scripts/ghcr-release-policy.mjs`,
`tests/unit/ghcr-verification.test.ts`, new `tests/unit/ghcr-release-policy.test.ts`,
and this document (preserving earlier local provider evidence).
The read-only workflow/helper remain unchanged. No dependency/action was added.

**Local policy implementation validated; remote policy execution NOT RUN.
Actual four-image publication remains PARTIAL.** Existing Web automatic checks
have real provider evidence below, but no owner manual approval record is supplied
and the other three images remain unpublished. No `RELEASE_VERIFIED` claim is made
for current real resources. Remaining risks are trusted-review integrity, dated
access evidence, artifact expiry and optional API omission—not a reason to invent
unsupported endpoints or widen token permissions. No GitHub setting/package,
cloud, Stripe, MFA, canonical-data or staging resource was changed.

## Authorized read-only execution — actual provider evidence, 2026-10-23

Exactly one manual [read-only run #1](https://github.com/ragrats1403/clipforge/actions/runs/39875060726)
executed at approved diagnostic revision
`07c21469ecc6f96c388479a1a8b0340ecb321713`, branch main. Fresh preflight confirmed
private repository visibility and remote main matched that SHA. The inspected
workflow remained manual-only with `contents: read` and `packages: read`, temporary
job token, no package-write/mutation/deployment steps or credentials. No additional
dispatch or retry occurred.

GitHub conclusion **Failure**, total **28s**, verify job **23s**. This is the
intended nonzero exit for a mandatory **INCONCLUSIVE** association result, not a
failed image pull. One sanitized evidence artifact was successfully uploaded.

| Requirement | Classification | Actual evidence |
|---|---|---|
| Package identity | PASS | Package REST HTTP 200; name `clipforge/clip-web`, type `container`, owner `ragrats1403` |
| Private visibility | PASS | Package REST HTTP 200, explicit visibility `private`; fresh UI settings also Private |
| Repository association | INCONCLUSIVE | Package REST **omits repository entirely** (`repositoryState: absent`), not null; no authoritative nested identity/private fields available to this token |
| Authenticated digest pull | PASS | GHCR login and registry authorization using temporary GITHUB_TOKEN; exact index digest content validation, Docker digest pull and RepoDigest/config inspection succeeded |
| Linux AMD64 | PASS | Selected manifest and pulled image match Linux AMD64; original source SHA and OCI source label verified |
| Compressed-size measurement | PASS | Nine unique selected-platform compressed layer descriptors validated; attestations excluded from selected-layer total |

### Sanitized actual API evidence

API version header: `2022-11-28`. The existing job token received:

- Canonical repository endpoint: **HTTP 200**, full_name
  `ragrats1403/clipforge`, private `true`.
- User-scoped container package endpoint: **HTTP 200**, correct identity/type/
  owner/private visibility above; `repository` property **ABSENT**. Thus there
  was no `repository.full_name`, owner/name or privacy value to compare. This is
  not HTTP unauthorized/forbidden/not-found, nor an explicit wrong repository.
- Package version endpoint for **1430569089**: **HTTP 200**, exact version ID,
  expected index digest and original SHA tag all matched.

Fresh browser settings separately identify `ragrats1403/clipforge` as source,
show inherited source access checked and Manage Actions access `clipforge` with
role Admin. These UI observations corroborate earlier linkage/access evidence,
but do not turn absent API association evidence into a workflow PASS. The
`registry.repository` report field represents checked OCI source identity, not
an invented GitHub package-association property.

**Diagnostic finding:** the original compound assertion necessarily fails on the
currently observed response because optional `repository` is omitted. This is
now a demonstrated API-evidence limitation for this read-only job token, not a
genuine observed wrong link or rejected HTTP request. The original publishing
token's historical JSON was not captured, so this run does not prove its exact
historical payload or establish why GitHub omits the property. No transient
propagation explanation, token-write/read equivalence or fallback is assumed.
Privacy/association policy remains unchanged; verifier code was not altered.

### Actual image identities and sizes

Existing image: `ghcr.io/ragrats1403/clipforge/clip-web`.
Original source SHA/tag: `a286668836dbcdb0f7b658e76fcf2a4799749894`.

```text
Verified index: sha256:8686c6f230a0b100b7a52b2176b269f423c568fbde2f7d2920121229889b410b
Linux AMD64:    sha256:d80060e0c68c1878472bbc17657b47d46332639ca652b29bc095ee9ad18604e8
```

| Measurement | Bytes | Meaning |
|---|---:|---|
| Selected compressed layers | 96,823,350 | Nine unique Linux AMD64 compressed layers; excludes attestations/other platforms |
| Registry referenced bytes | 99,684,875 | Includes manifest/config/attestation references, not billed physical storage |
| Docker local unpacked Size | 288,091,343 | Actual runner image inspection; not compressed transfer size |

Per-layer compressed byte counts, in report order:
28,228,321; 3,306; 51,783,182; 1,712,601; 444; 93; 1,138; 14,848,368; 245,897.
Full per-layer digests are retained in the JSON evidence. Actual network transfer
bytes were not measured; do not equate descriptor totals with wire traffic.

### Evidence preservation and stop boundary

Artifact: `ghcr-web-readonly-39875060726`, ID **12467866672**, seven-day retention.
The artifact ZIP was fetched read-only using the existing local Git helper
credential (no new token) and its SHA-256 independently matched GitHub's digest:

```text
sha256:499a449a8e5de919b86716839472261a86cd2d8b17c2a0bfe1be88229ac0a6aa
```

Ignored local evidence:
`.deploy-test-git-audit/ghcr-readonly-39875060726/ghcr-readonly-report.json` and its
ZIP. An ignored download helper `fetch-ghcr-report.mjs` contains no credentials;
credentials stayed in memory and signed download locations were not logged.

**Overall: INCONCLUSIVE. GHCR publication remains PARTIAL.** Five actual provider
checks passed; no mandatory association PASS is claimed. The single read-only
execution authorization is consumed. No rerun, verifier modification, source
commit/push, publishing/retagging/deletion, package access/visibility change, PAT,
cloud/deployment, Stripe, MFA, canonical-data or staging-volume operation occurred.
Only this tracked document was updated locally, uncommitted and unpushed; ignored
download/evidence files remain local. No unrelated tests/builds were rerun.

## Approved read-only workflow commit push — standard CI PASS, 2026-10-23

User-approved commit `07c21469ecc6f96c388479a1a8b0340ecb321713` was pushed
normally to `origin/main` (`7bef933..07c2146`). Fresh browser inspection confirmed
the repository remained **Private**. Local preflight verified exact approved HEAD,
branch `main`, a clean working tree, correct origin URL and exactly the six reviewed
files listed below. Post-push `git ls-remote origin refs/heads/main` matched the
approved full SHA. No force push, amend, history rewrite or additional commit.

Automatic [standard CI #5](https://github.com/ragrats1403/clipforge/actions/runs/39874067112)
completed **Success** in **5m 27s**; its
[validate job](https://github.com/ragrats1403/clipforge/actions/runs/39874067112/job/120155245688)
took **5m 23s** on a GitHub-hosted Linux runner.

| Hosted check | Actual result |
|---|---|
| Prisma generation / validation | PASS, 3s / 2s |
| TypeScript | PASS, 29s |
| ESLint | PASS, 7s |
| Full unit suite | 330 passed, 0 failed/skipped; 36 files; Vitest 13.10s, step 14s |
| New read-only diagnostic tests | 31 passed, 44ms; included in unit total, mocked providers/Docker |
| Shared/publishing GHCR verifier tests | 65 passed, 107ms; included in unit total |
| Full isolated integration suite | 168 passed, 0 failed, 10 intentional provider skips; 29 passed / 4 skipped files; Vitest 155.61s, step 2m 40s |
| Production application/shared-package builds | PASS, 46s |
| Disposable dependency teardown | PASS, 1s |

Real Whisper, Ollama/Qwen, vision-model and paid-provider opt-ins remained
intentionally disabled and reported as skips; deterministic integration tests
were not filtered. No Stripe credentials or canonical/staging database access
were supplied. One nonfatal annotation warns that pinned Node-20-targeting
actions are forced to Node 24. No failed tests or failed CI steps occurred.

**Workflow implementation / standard CI: PASS. Real read-only GHCR verification:
NOT RUN. GHCR publication: PARTIAL, unchanged.** Mocked tests on a hosted runner
do not prove actual package API association, authenticated pulls or registry size.
The historical association failure remains unresolved.

No `verify-ghcr-readonly.yml` or `docker-publish.yml` execution was triggered.
No package visibility/access, registry content, PAT, cloud infrastructure,
deployment, Stripe, MFA, canonical data or staging volume was modified. Only this
evidence document was updated locally after push, uncommitted and unpushed.

Next action requiring **separate approval**: execute one manual read-only workflow
from the reviewed main revision, exact default existing Web image and allowlisted
index digest. It uses only `contents: read` / `packages: read`, gathers sanitized
association fields plus digest-pull/size evidence, and cannot publish. This is
not authorization to dispatch or rerun any publishing workflow.

## Read-only GHCR workflow — local implementation, 2026-10-23

Implemented `.github/workflows/verify-ghcr-readonly.yml` and
`scripts/verify-ghcr-readonly.mjs`. **Not pushed or executed on GitHub.** This
section is implementation/mock-test evidence, not a registry acceptance result.
Earlier local CI evidence is preserved in this commit.

### Trust boundary and permissions

- Manual `workflow_dispatch` only; exact repository `ragrats1403/clipforge`, main
  branch, actor numeric ID `91531302`. The helper also validates actor login,
  dispatch/ref/repository and the exact allowlisted image/digest before requests.
- Required image/digest inputs default to the existing Web image/index below.
  Nonmatching inputs fail before checkout/login. Inputs enter shell via env, not
  interpolated executable commands. Checkout is the trusted manual-main revision,
  with `persist-credentials: false`; it does not accept arbitrary source refs.
- Only `contents: read` and `packages: read`, temporary `GITHUB_TOKEN`; no PAT,
  packages-write, OIDC, cloud credentials, build, push, retag, deletion, image run,
  dispatch API or invocation of the publishing workflow. Docker login is pinned
  and scoped to GHCR; credentials stay in the ephemeral runner, not reports.
- Standard Ubuntu 24.04 runner, Node 24.10.0, no dependency installation/AI models,
  20-minute timeout, serialized diagnostic concurrency. All actions SHA-pinned.
- JSON evidence artifact retained seven days, uploaded even when collection
  reports FAIL/INCONCLUSIVE. No artifact is claimed if an earlier guard/login
  prevents the diagnostic step. Overall non-PASS exits nonzero.

### Exact target and requests

Image: `ghcr.io/ragrats1403/clipforge/clip-web`.
Original image source SHA: `a286668836dbcdb0f7b658e76fcf2a4799749894`.
Expected immutable OCI index:

```text
sha256:8686c6f230a0b100b7a52b2176b269f423c568fbde2f7d2920121229889b410b
```

The diagnostic code revision is recorded separately from this original image SHA.
Read-only requests (no mutating HTTP verbs):

```text
GET https://api.github.com/repos/ragrats1403/clipforge
GET https://api.github.com/users/ragrats1403/packages/container/clipforge%2Fclip-web
GET https://api.github.com/users/ragrats1403/packages/container/clipforge%2Fclip-web/versions/1430569089
GET https://ghcr.io/token  (service=ghcr.io; repository pull scope only)
GET https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/<allowlisted digest>
GET https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/<original SHA tag>
GET selected platform and Buildx attestation manifests by verified descriptor digest
docker pull --platform linux/amd64 <exact image>@<allowlisted index digest>
docker image inspect <exact image>@<allowlisted index digest>
```

The SHA-tag lookup checks that tag binding agrees; the actual pull is **digest
only**, never mutable latest. Docker may fetch its requisite config/layer blobs
during pull; no container runs. OCI index/platform manifests are rehashed and
descriptor sizes checked. Nonempty compressed layers, RepoDigest/config identity,
Linux AMD64 and original source revision/source label remain verified.

### Independent evidence and failure behavior

Sanitized metadata records HTTP codes and distinct unauthorized (401), forbidden
(403), not-found (404), malformed/unavailable responses. Repository property
absent/null/malformed are distinct; full_name/private presence and values are
captured when available. Only constrained identity strings, booleans, numeric IDs,
digests and expected-tag matches are reported, never raw API responses, headers,
credentials, arbitrary provider fields or exception text. Requests have fixed
origins, redirect refusal, bounded timeouts and metadata-size limits; no automatic
propagation retries or sleeps.

Six required rows each classify PASS/FAIL/INCONCLUSIVE: package identity, private
visibility, repository association, authenticated digest pull, Linux AMD64,
compressed-size measurement. Missing association stays INCONCLUSIVE even if
registry verification succeeds; it is never proved by an OCI label. Explicit
wrong identity/public visibility fails. Canonical repository identity/privacy
must be confirmed before registry work. Package metadata unavailability does not
prevent collecting independent pull evidence against the fixed approved target.
Version metadata is supporting evidence; an unavailable version endpoint does not
replace any mandatory row or invalidate independently verified tag/digest binding.

`verify-ghcr-image.mjs` now shares its existing registry-only implementation with
the diagnostic. Publishing still unconditionally requires strict pre/post-pull
GitHub privacy/association checks; no dependency flag can disable them. The
registry-only result deliberately omits any private-visibility assertion. No
publishing workflow behavior or permissions changed.

The report includes per-layer digest/compressed bytes (unique selected-platform
layers), compressedLayerBytes excluding other platforms/attestations,
registryReferencedBytes separately including manifest/config/attestation
references, and localUnpackedBytes from Docker inspection. Descriptor size evidence
already collected is retained if the later pull fails. Registry-reference size is
not billed physical storage or actual transfer bytes. No local unpacked size is
substituted for compressed bytes.

Existing separately observed GitHub UI package settings/Actions access remain
supporting evidence only; the runner does not scrape settings, modify access or
claim that source labels alone prove package authorization. Real REST fields,
runtime read-token access, actual digest pull and sizes remain **NOT VERIFIED**.
The historical association failure remains inconclusive until an approved remote
diagnostic collects its current response; current evidence cannot reconstruct an
expired token's historical response.

### Validation and next action

Focused tests cover optional/null/partial metadata, wrong/public identities,
401/403/404/500, invalid context, redacted failures, missing sizes, independent
outcomes, immutable-target restrictions, action pins/read permissions, and no
publishing path. Existing strict publication tests remain. New shared-code tests
prove registry-only results omit privacy and publishing cannot opt out of checks.
Final focused command:
`pnpm exec vitest run tests/unit/ghcr-readonly.test.ts tests/unit/ghcr-verification.test.ts tests/unit/ci-safety.test.ts`
passed **103/103**, three files, zero failures/skips, **2.75s**: 31 new read-only
tests, 65 shared/publishing-verifier tests and 7 CI-safety tests. All provider/
Docker responses are mocked. Focused ESLint (`--max-warnings=0`) and Node syntax
checks passed for both helpers; actionlint 1.7.12 parsed/validated all five YAML
workflows successfully. ShellCheck is unavailable (`-shellcheck=`); only the
pre-existing constant-false cloud scaffolds are ignored. The initial unnecessary
regex escape lint failure was fixed before the final passing validation.
Exact staged-body Gitleaks 8.30.1 passed with zero findings for all six selected
files. `git diff --cached --check` passed. No credential or runtime artifact is
staged. The local commit SHA is supplied in the handoff; no push is authorized.
No full application suite or image build is warranted by this tooling-only scope.

Changed files:

1. `.github/workflows/verify-ghcr-readonly.yml` (new)
2. `scripts/verify-ghcr-readonly.mjs` (new)
3. `scripts/verify-ghcr-image.mjs` (shared registry evidence, strict publisher retained)
4. `tests/unit/ghcr-readonly.test.ts` (new)
5. `tests/unit/ghcr-verification.test.ts` (shared-code regressions)
6. `docs/PHASE_3H_1C.md` (this design plus preserved local CI evidence)

Next action: review this local commit, separately approve its push (standard CI
only), then explicitly approve **one read-only manual run** on the reviewed main
revision with the exact default image/digest. Do not dispatch, rerun or authorize
publishing as part of that step. No registry, cloud, billing, MFA, canonical data
or staging state was changed during this implementation.

## Approved diagnostic commit push — remote CI PASS, 2026-10-23

User-approved commit `7bef933e57bcde3dca6928a93c4fa7fe95ca403b` was pushed with
normal `git push origin main` (`a286668..7bef933`). Before push, the authenticated
repository page showed **Private**, origin was
`https://github.com/ragrats1403/clipforge.git`, local branch was `main`, HEAD was
the exact approved SHA, and the working tree was clean. Commit paths were exactly
the three reviewed files: `scripts/verify-ghcr-image.mjs`,
`tests/unit/ghcr-verification.test.ts`, and this document.
`git ls-remote origin refs/heads/main` matched the approved full SHA after push.
No amend, rebase, force push, extra commit or additional push was performed.

Automatic push-triggered [standard CI #4](https://github.com/ragrats1403/clipforge/actions/runs/39871888348)
completed **Success**, total **5m 41s**; the
[validate job](https://github.com/ragrats1403/clipforge/actions/runs/39871888348/job/120148029228)
took **5m 36s** on the GitHub-hosted Linux runner.

| Hosted check | Actual result |
|---|---|
| Prisma generation / validation | PASS, 4s / 2s |
| TypeScript | PASS, 29s |
| ESLint | PASS, 6s |
| Unit suite | 296 passed, 0 failed, 0 skipped; 35 files; Vitest 12.58s, step 14s |
| GHCR verifier regression | 62 passed in `tests/unit/ghcr-verification.test.ts`, 88ms; included in the unit total |
| Full isolated integration suite | 168 passed, 0 failed, 10 intentional provider skips; 29 passed / 4 skipped files; Vitest 156.75s, step 2m 41s |
| Production applications/shared packages | PASS, 46s |
| Disposable dependency teardown | PASS, 1s |

The ten reported provider opt-ins remain intentionally disabled (real Whisper,
Ollama/Qwen, vision-model and paid-provider cases); deterministic integration
tests were not filtered. System-prerequisite installation took 22s in this run.
There were no failed tests. One nonfatal warning reports pinned Node-20-targeting
actions being forced to Node 24; it did not fail CI.

**Diagnostic update: PASS — hosted standard CI. GHCR publication: PARTIAL,
unchanged. Actual association/digest-pull verification: unresolved.** The 62
verifier tests are mocked regression evidence, not proof of a real package API
response, authenticated pull, compressed size or resolved historical root cause.

Next proposed step remains the read-only manual job described below, requiring
separate implementation/push/execution approval: temporary `GITHUB_TOKEN` with
`contents: read` and `packages: read`; allowlist the existing Web package and
original source SHA/index digest; emit sanitized HTTP/association field evidence;
verify manifests, authenticated digest pull and distinct size metrics without
building, pushing, deleting or running an image. No new publishing authorization
is requested or implied by this CI result.

No publishing/deployment/benchmark workflow was triggered or rerun. No GHCR
package, access permission, visibility, PAT, cloud, billing, MFA, canonical data
or staging volume was changed. Only this local evidence document was modified
after the approved push; it remains uncommitted and unpushed for review.

## Association-verifier diagnosis — 2026-10-23 (no remote mutation)

### Evidence and limits

Retrieved the original Web job's logs through the GitHub job-log API using the
existing Git credential helper in memory. No token, signed download URL or raw
provider body was printed or persisted. The log endpoint returned HTTP 302 to
its HTTPS log download. The logs confirm `Contents: read`, `Packages: write`,
then at `2026-10-22T19:25:28Z` the association error and exit 1. The relevant
package API response body and HTTP status were not logged. Build provenance also
contains repository-shaped JSON; it is **not** the package REST response.

Exact verifier API requests, version header `2022-11-28`:

```text
GET https://api.github.com/repos/ragrats1403/clipforge
GET https://api.github.com/users/ragrats1403/packages/container/clipforge%2Fclip-web
```

Expected package shape: name `clipforge/clip-web`, package_type `container`,
owner.login `ragrats1403`, visibility `private`, repository.full_name
`ragrats1403/clipforge`, repository.private `true`.

Historical response characteristics: the verifier passed its HTTP-success and
JSON parsing checks and package name/type/owner/private checks, then failed the
compound repository assertion. Thus the response was successful (2xx), but its
**exact HTTP code, exhaustive field names, actual repository identity, and which
of full_name/private failed are unavailable**. The job token expired and cannot
be reused. No assertion that the historical status was exactly 200 is made.

Fresh read-only requests with the existing local Git helper credential returned
repository HTTP **200**, full_name `ragrats1403/clipforge`, private `true`, and
package HTTP **403**. This is a different credential, not proof of the publishing
token's privileges or its historical response. The package 403 provides no usable
association fields. No new PAT or other credential was created, and this
credential was not used for registry login/pulls.

### Official contract review

GitHub's official [Packages REST documentation](https://docs.github.com/en/rest/packages/packages#get-a-package-for-a-user)
shows the user-scoped endpoint and an example with repository.full_name.
The [versioned official OpenAPI schema](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.2022-11-28.json)
was inspected directly: package.required **does not include repository**;
package.repository references `nullable-minimal-repository`, which is nullable.
Within a non-null schema-conformant repository object, full_name and private
are required. Therefore a repository object is not guaranteed on every package
response; a missing object is not proof of a wrong repository. The response
schema is separate from the publishing job's unrecorded actual response.

[Container-registry guidance](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
and [package access documentation](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)
distinguish private visibility, source linkage and Actions access. Source labels
support linkage but alone do not establish access permissions. No documentation
reviewed guarantees bounded metadata-propagation latency or justifies assuming
that this particular error was transient; no retries/sleeps were introduced.

### Independent current package checks

Authenticated UI inspected the existing package and version **1430569089**:

| Check | Actual evidence |
|---|---|
| Package identity | UI `clipforge/clip-web`, owner ragrats1403 |
| Visibility | Package/version and settings explicitly Private |
| Repository association | Settings identifies `ragrats1403/clipforge` as source; version links to that repository |
| Permission inheritance | `Inherit access from source repository` checked |
| Actions access | Manage Actions access lists `clipforge`, role Admin; observed existing setting, not changed |
| Tag | Approved full SHA `a286668836dbcdb0f7b658e76fcf2a4799749894` |
| Index digest | Version UI confirms `sha256:8686c6f230a0b100b7a52b2176b269f423c568fbde2f7d2920121229889b410b` |
| Platform | UI Linux AMD64, child digest recorded below; unknown/unknown attestation remains distinct |
| Registry manifests / authenticated pull / sizes | NOT VERIFIED in this diagnosis; no authorized registry credential established |

**Historical root-cause classification: INCONCLUSIVE.** Optional/null association
metadata is possible, not demonstrated. A genuine wrong link, propagation delay,
or metadata redaction cannot be proved from the retained response-free error.
The endpoint is appropriate, not demonstrably wrong. The historical request was
not rejected for HTTP authorization; local HTTP 403 is a separate access limit.

### Minimal local correction and next evidence collection

Corrected only the association assertion's diagnostic classification. Missing/null
repository, missing full_name, and unknown privacy now fail with distinct
**inconclusive** messages; explicit wrong identity and public repository remain
failures. No alternate association source, fallback PASS, privacy relaxation,
retry, workflow permission, digest/pull/size behavior or matrix behavior changed.
This addresses the proven optional-schema diagnostic defect; it does **not** claim
to fix the unknown reason the original job lacked acceptable association evidence.

Proposed future **read-only** manual verification job (design only, not created or
triggered): reviewed-main checkout; exact approved original source SHA/package/
index digest inputs allowlisted above; pinned Docker login; temporary job token,
`contents: read`, `packages: read`, no packages-write, PAT or OIDC. Retrieve the
same package endpoint and report only HTTP status, field-presence/type booleans,
safe repository ID/full_name/private, never raw JSON/headers/tokens. Independently
query the canonical private repo identity, inspect digest manifests, perform a
digest-only pull and record compressed versus local sizes. Do not build, push,
delete or run images. Fail/inconclusive if authoritative API association evidence
is absent; do not substitute the OCI source label. Require separate approval to
implement/push/execute that job; the existing failed SHA tag must not be overwritten.

Retain `fail-fast: true` and `max-parallel: 1` for the next approved publication.
`false` would gather more independent image outcomes, but after a shared privacy/
association verifier failure it also publishes three more potentially unverified
packages and spends runner time. A read-only diagnostic run should resolve shared
verification first. No matrix modification is justified here.

### Executed local validation

- `pnpm exec vitest run tests/unit/ghcr-verification.test.ts tests/unit/ci-safety.test.ts`:
  **69 passed, 0 failed/skipped, 2 files, 5.36s** (62 verifier + 7 CI-safety).
  Eight new tests cover optional/null/partial association, explicit wrong identity,
  missing metadata without automatic propagation retries, and incomplete sizes.
  Existing tests retain identity/privacy, inaccessible API/401/403/404/429/500,
  invalid credential/configuration, digest mismatch and failed pull coverage.
  All tests are mocked, not registry-provider acceptance.
- Focused ESLint, Node `--check`: **PASS**.
- actionlint 1.7.12 / YAML workflow parsing, all four workflows: **PASS**;
  ShellCheck unavailable, disabled explicitly; ignore only the pre-existing
  constant-false cloud scaffolds. No workflow was modified.
- Full application suites/builds not run: no application runtime change.
- Exact staged-body Gitleaks 8.30.1: **PASS**, zero findings in all three selected
  files. `git diff --cached --check`: **PASS**. Commit SHA is in the handoff.

Tracked changes: `scripts/verify-ghcr-image.mjs`,
`tests/unit/ghcr-verification.test.ts`, and this document (including preserved
earlier local CI/publication evidence). Ignored local diagnostic helper:
`.deploy-test-git-audit/diagnose-package.mjs`, no credentials stored in its source.
No remote settings, package, workflow run, source branch, canonical data, Stripe,
MFA, or staging state was changed. Publication remains **PARTIAL**, provider
verification **BLOCKED** pending separately approved read-only evidence gathering.

## Single authorized publication — FAILED verification, 2026-10-23

This section supersedes the earlier missing-gate blocker. The user configured the
three variables; fresh authenticated inspection confirmed `GHCR_PUBLISH_ENABLED`
and `GHCR_PRIVATE_CONFIRMED` equal `true`, and `GHCR_PUBLISH_ACTOR_IDS` equals
`91531302`. Repository visibility remained Private. Remote `main` still matched
`a286668836dbcdb0f7b658e76fcf2a4799749894`.

Fresh account-budget inspection confirmed both Actions and Packages retain
**$0.00 / $0.00, Usage blocked**, with included-usage alerts On. No spending cap
or account setting was changed. The existing workflow retained manual-only
dispatch, main/actor/exact-successful-CI gates, temporary `GITHUB_TOKEN`,
contents-read and job-scoped packages-write, serial matrix and fail-fast behavior.

Exactly one dispatch was submitted with branch `main`, input `image=all`:
[Publish approved application images #1](https://github.com/ragrats1403/clipforge/actions/runs/39839647523).
Actual source SHA is the approved SHA above. Final conclusion **Failure**, total
duration **2m 27s**. Approval passed in **5s**; Web build/push step succeeded in
**1m 30s** (Buildx build summary 1m28s). Verification failed in **1s** with:

```text
Package repository association mismatch
Process completed with exit code 1.
```

Failure is at `scripts/verify-ghcr-image.mjs`'s package repository assertion:
`pkg.repository?.full_name` must match the expected repository and
`pkg.repository?.private` must equal `true`. Earlier repository, package identity
and package-visibility checks completed before this assertion. The redacted log
does not reveal which association field was absent or mismatched. Do not infer
an unlinked/public package or claim a confirmed API-schema root cause from this
message alone. A focused read-only follow-up is needed before any code correction.

Independent authenticated UI inspection of the
[Web package](https://github.com/ragrats1403/clipforge/pkgs/container/clipforge%2Fclip-web)
showed **Private**, a link to `ragrats1403/clipforge`, the correct SHA tag and
Linux AMD64. The account package list contained exactly one package. No package
settings were modified. UI evidence contradicts a simple missing-link diagnosis,
but does not substitute for completing the verifier's API and pull checks.

| Image (under `ghcr.io/ragrats1403/clipforge/`) | Actual outcome |
|---|---|
| `clip-web` | Built and pushed; Private and repository-linked in UI; automated association verification failed |
| `clip-api` | Cancelled by fail-fast; not published |
| `clip-worker` | Cancelled by fail-fast; not published |
| `clip-migrate` | Cancelled by fail-fast; not published |

Web immutable OCI index digest, recorded by the successful build/push output:

```text
sha256:8686c6f230a0b100b7a52b2176b269f423c568fbde2f7d2920121229889b410b
```

Web Linux AMD64 child-manifest digest, independently displayed in package UI:

```text
sha256:d80060e0c68c1878472bbc17657b47d46332639ca652b29bc095ee9ad18604e8
```

The additional unknown/unknown manifest is Buildx attestation metadata, not a
second runnable architecture or application package. The common tag is the full
approved commit SHA above. **Authenticated digest pull, compressed registry size,
registry-referenced size and local unpacked size were NOT EXECUTED/RECORDED**:
verification stopped before those operations and no release JSON was uploaded.
No deployment-readiness claim follows from this partial push.

**GHCR PUBLISHING: PARTIAL. IMAGE VERIFICATION: BLOCKED by association assertion.
WEB PACKAGE PRIVACY/REPOSITORY LINK: PASS — authenticated UI evidence only.
CLOUD DEPLOYMENT: DISABLED.** The single run authorization has been consumed.
No retry, rerun, extra dispatch, PAT, source change, commit, push, deployment,
Stripe operation, canonical-data or staging-volume change occurred. The partial
Web package/tag is preserved. Existing overwrite refusal means blindly rerunning
the same SHA is not a safe recovery plan. Further diagnosis/repair and any
additional publication require separately scoped approval.

Only this local document was modified; prior local evidence is preserved.

## First controlled publication authorization — preflight blocked, 2026-10-23

The user authorized exactly one manual four-image publication of the approved
revision. Local HEAD and `git ls-remote origin refs/heads/main` both resolved to
`a286668836dbcdb0f7b658e76fcf2a4799749894`. The existing local CI-evidence update
was preserved; no source code or commit was changed.

Authenticated inspection of repository Actions variables reported **"This
repository has no variables"**, and no environment variables. Consequently the
existing workflow's required gates are missing:

| Required repository variable | Required value | Observed |
|---|---|---|
| `GHCR_PUBLISH_ENABLED` | `true` | Unset |
| `GHCR_PRIVATE_CONFIRMED` | `true` | Unset |
| `GHCR_PUBLISH_ACTOR_IDS` | `91531302` (previously verified owner actor ID) | Unset |

Per the explicit instruction to stop when required configuration is missing,
**no workflow was dispatched and no setting was changed**. The single authorized
publication has not been consumed. Publishing remains **BLOCKED — REQUIRED
CONFIGURATION MISSING**, not a failed build or a failed registry verification.
The workflow remains manual-only and fail-closed, using its temporary job token
with the previously reviewed least-privilege permissions.

Current spending controls, package privacy/association, image availability,
digests, authenticated pulls and compressed/unpacked sizes were **not reverified
in this attempt**: preflight stopped at the missing gates. Earlier account and
private-repository observations below are historical evidence, not fresh checks.
No publication run URL or duration exists. No PAT, GHCR package, deployment,
billing setting, Stripe resource, canonical database or staging volume was
created or modified. Only this local, unpushed document was updated.

Next step: approve/configure these exact non-secret repository variables, then
recheck private visibility, spending controls and the exact successful-CI SHA
before dispatching the one authorized `image=all` run. Do not bypass the gates,
raise spending caps or trigger a second publication without separate approval.

## Approved push and remote CI verification — 2026-10-23

- Approved and pushed commit: `a286668836dbcdb0f7b658e76fcf2a4799749894`.
- Before push, local `main` matched that exact SHA and the working tree was clean.
  The authenticated GitHub repository page confirmed `ragrats1403/clipforge` was
  **Private**. Origin fetch/push URL was
  `https://github.com/ragrats1403/clipforge.git`.
- Commit scope was exactly the five reviewed files: this document,
  `docs/PHASE_3H_1A.md`, `.github/workflows/docker-publish.yml`,
  `scripts/verify-ghcr-image.mjs`, and `tests/unit/ghcr-verification.test.ts`.
- Normal `git push origin main` succeeded (`8880095..a286668`). No force push,
  amend, rebase or additional commit was performed. `git ls-remote origin
  refs/heads/main` independently returned the approved full SHA.
- Automatic push-triggered [CI run #3](https://github.com/ragrats1403/clipforge/actions/runs/39831230670)
  completed **Success**, total **30m 7s**; its
  [validate job](https://github.com/ragrats1403/clipforge/actions/runs/39831230670/job/120007587848)
  completed in **30m 2s** on the GitHub-hosted Linux runner.

| Hosted CI check | Actual result |
|---|---|
| Frozen-lockfile installation | PASS, 15s |
| Prisma generation / validation | PASS, 3s / 3s |
| TypeScript | PASS, 29s |
| ESLint | PASS, 6s |
| Entire unit suite | 288 passed, 0 failed, 0 skipped; 35 files; Vitest 12.79s, step 14s |
| New GHCR-verifier tests | 54 passed in `tests/unit/ghcr-verification.test.ts`, 95ms; included in the unit total, not additional tests |
| Full isolated integration suite | 168 passed, 0 failed, 10 intentional provider skips; 29 passed / 4 skipped files; Vitest 157.80s, step 2m 43s |
| Production applications and shared packages | PASS, 47s; Next.js generated all 19 pages |
| Job-owned dependency teardown | PASS, 1s |

The verifier tests use mocked registry/Docker responses: their execution on a real
GitHub-hosted runner is verified, **not actual GHCR publication or pulls**.
Integration provider opt-ins (real Whisper, Ollama/Qwen, vision and paid-provider
cases) were intentionally disabled and reported by Vitest, not silently filtered.
The job supplied no Stripe credentials or canonical/staging database access.

The unusually long run was dominated by **24m 45s** installing Ubuntu FFmpeg/font
prerequisites. Download logs showed slow Azure Ubuntu mirror retrieval, including
`libflite1`, before the step eventually succeeded. No retry or workflow change was
made. One nonfatal annotation warns that pinned Node-20-targeting actions were
forced onto Node 24; it did not fail validation.

**Workflow update: PASS — remote CI verified.** Ready for separate authorization
of a manual GHCR publishing run, subject to the existing approval/private-package
gates. No publishing, deployment or benchmark workflow was triggered; no package,
billing setting, cloud, Stripe, application database or staging volume was changed.
Actual image publication, authenticated digest pulls, compressed registry sizes,
package privacy/access and repository association remain **PENDING** until that
separately approved run executes. This evidence update remains local and unpushed
pending review.

## Approved local verifier implementation — 2026-10-23

This section supersedes the missing-automation findings in the preserved preflight
snapshot below. **Publishing has still not been approved or triggered.**

Implemented only the approved workflow verification change and supporting tests:

- Existing manual-only triggers, exact-successful-CI main gate, actor allowlist,
  serial four-image matrix, overwrite refusal, permissions, timeouts and caches
  remain unchanged. No additional action, dependency or PAT was introduced.
- Added explicit OCI source-repository label alongside the source commit label.
- After each push, the job calls `scripts/verify-ghcr-image.mjs` using its temporary
  token in environment only. Existing `packages: write` includes required read
  operations; no new token permission is requested.
- Before registry inspection, GitHub REST must confirm the exact private source
  repository and a private container package owned by `ragrats1403`, linked to the
  same private repository. Missing/unauthorized metadata fails closed; there is no
  PAT fallback, anonymous fallback or ACL/visibility mutation.
- Registry pull authorization uses the same temporary token. Requests have fixed
  HTTPS GitHub/GHCR origins, reject redirects and have bounded timeouts. Response
  bodies and provider error details are never printed. Root and child manifest
  SHA-256 values are recomputed from raw response bytes; descriptor sizes and any
  digest response headers must agree. The source SHA tag must resolve to exactly
  the build-returned root digest.
- OCI and Docker v2 manifests/indexes are supported, including normal Buildx
  SBOM/provenance attestation manifests. Exactly one Linux amd64 runnable image is
  allowed. Malformed descriptors, duplicate runnable platforms, extra platforms,
  conflicting sizes and unsupported compression fail before pull success.
- Docker pulls `image@sha256:...` with `--platform linux/amd64`, never merely the
  SHA tag. It does not run the image. Inspection must retain that exact RepoDigest,
  correct platform and both source labels. Classic config IDs and containerd
  index/platform IDs are accepted only when they are verified nodes of that exact
  registry content graph. A read-only inspection of the prior local validation
  image confirmed this machine's containerd-backed store exposes an index ID.
- Repository/package privacy and association are checked again after pull.
- Missing images/digests, failed authenticated pull/inspection, unexpected identity
  or inaccessible/private-metadata checks make the matrix job fail. Existing
  fail-fast behavior makes the run fail if a required component fails. There is no
  `continue-on-error`; verified release metadata uploads occur only after success.

### Size accounting (bytes, not local estimates)

Successful per-image release JSON preserves `image`, `commit`, `digest` and adds
`schemaVersion: 1`, platform digest, privacy/association and pull evidence, plus:

| Field | Meaning |
|---|---|
| `compressedLayerBytes` | Sum of unique runnable gzip/zstd layer descriptor sizes from the registry; excludes config, manifests and attestations |
| `registryReferencedBytes` | Unique referenced layer/config/manifest bytes for this index, including attestation metadata; sizes validated against retrieved manifests where applicable |
| `localUnpackedBytes` | Docker's local image Size after pull, separately labelled and never substituted for compressed registry size |

Repeated descriptors are deduplicated by digest with conflicting sizes rejected.
The registry-referenced metric is not measured physical GHCR allocation, exact
network traffic, or billed account storage, and does not deduplicate across four
packages. Attestation blob sizes are descriptor metadata, not an independent full
download of every SBOM/provenance blob. Runnable content is verified by Docker's
authenticated digest pull. Per-image job summaries print these distinct metrics;
JSON artifacts retain the existing seven-day lifetime and filenames.

### Local validation and execution boundary

Tests in `tests/unit/ghcr-verification.test.ts` use generated JSON manifests and
mock GitHub/GHCR responses plus mocked Docker commands. They exercise all four
components, direct/index formats, attestations, size deduplication, tag/digest
binding, classic/containerd IDs, privacy/ownership/repository mismatches, missing
credentials and images, HTTP failures, malformed manifests/sizes, pull failure,
post-pull privacy changes and safe error output. **These are mocked unit tests,
not authenticated registry evidence.**

Validation commands and final counts are recorded after the final rerun below.
Workflow YAML is checked with actionlint, explicitly disabling unavailable
ShellCheck and ignoring only the pre-existing intentional constant-false disabled
cloud scaffolds. Node syntax and focused ESLint checks cover the new helper and
tests. Gitleaks scans exact staged bodies before commit; no runtime credentials,
models, media, databases or generated audit reports belong in that selection.

The approved local commit includes the preserved hosted-CI report update in
`docs/PHASE_3H_1A.md`, this preflight/implementation document, the publishing YAML,
the verifier and its focused test file. No application runtime, Dockerfile, billing,
MFA, database or staging configuration is changed.

The new revision must first be reviewed, approved for push and pass remote CI.
The former `8880095` CI success cannot satisfy the publishing gate for changed
workflow source. All eventual image tags must use the newly approved full SHA,
not the historical preflight tag below. **No remote pull, package privacy check,
size measurement, published digest or image is claimed PASS yet.** Actual package
API availability to `GITHUB_TOKEN` will be verified during the future authorized
run; a denied endpoint fails rather than widening permissions or creating a PAT.

If verification fails after a push, partial private packages may exist. This code
does not delete them, change ACLs, overwrite SHA tags or retry a publication with
different identity. Report the failure and obtain scoped recovery direction; the
existing overwrite refusal may block rerunning the same SHA. No cloud deployment
is included or enabled by verification success.

### Final local results for the approved change

- `pnpm exec vitest run tests/unit/ghcr-verification.test.ts tests/unit/ci-safety.test.ts`:
  **61/61 PASS**, two files, zero failed/skipped, 3.69s. Of these, **54** are new
  verifier tests with mocked providers/Docker and **7** retain existing CI safety
  coverage. Earlier development runs (47 and 59 passing tests) are superseded by
  this expanded final run, not counted as separate acceptance scenarios.
- `pnpm exec eslint scripts/verify-ghcr-image.mjs tests/unit/ghcr-verification.test.ts --max-warnings=0`:
  **PASS**.
- `node --check scripts/verify-ghcr-image.mjs`: **PASS**.
- actionlint **1.7.12**, all four workflow files: **PASS**, using `-shellcheck=`
  because ShellCheck is unavailable, and ignoring only the intentional constant
  false conditions in disabled cloud workflows. ShellCheck itself was **NOT RUN**.
- `git diff --cached --check`: **PASS**. Exact staged-body Gitleaks **8.30.1**:
  **PASS**, zero findings across the five reviewed files. No broad
  secret-scan suppression or existing fixture allowlist change was introduced.
- Full application integration, production image rebuilds and remote workflows:
  **NOT RERUN** for this workflow/helper-only change. The prior remote CI result
  applies only to `8880095`, not the new unpushed revision.

Changed/created files in this one approved local commit:

1. `.github/workflows/docker-publish.yml` — source label and gated verification step.
2. `scripts/verify-ghcr-image.mjs` — new dependency-free Node verifier.
3. `tests/unit/ghcr-verification.test.ts` — new mocked safety tests.
4. `docs/PHASE_3H_1C.md` — preserved preflight and current implementation evidence.
5. `docs/PHASE_3H_1A.md` — preserved previous uncommitted hosted-CI receipt.

**LOCAL VERIFIER IMPLEMENTATION: PASS. GHCR PUBLISHING / REMOTE IMAGE VERIFICATION:
PARTIAL — NOT RUN. CLOUD DEPLOYMENT: DISABLED.** Repository variables, package
permissions, account budgets, credentials, local staging and canonical data remain
unchanged. The local commit's SHA is provided in the final handoff; do not embed a
self-referential SHA or infer approval to push/publish from its creation.

## Historical preflight snapshot (before the approved local change)

Date: 2026-10-23 (Asia/Shanghai). **No publishing run has been approved or triggered.**
The existing uncommitted hosted-CI evidence in `docs/PHASE_3H_1A.md` is preserved.

## Source and intended destinations

Local HEAD and remote main both identify
`888009506c619f1255d051c6b9bca95cce7e663d`. Its actual hosted CI passed at
https://github.com/ragrats1403/clipforge/actions/runs/39824096763.
The existing workflow derives the lowercased repository namespace, not a guessed
top-level package prefix. With `image=all`, its exact image destinations are:

```text
ghcr.io/ragrats1403/clipforge/clip-web
ghcr.io/ragrats1403/clipforge/clip-api
ghcr.io/ragrats1403/clipforge/clip-worker
ghcr.io/ragrats1403/clipforge/clip-migrate
```

Append the same tag to each: `888009506c619f1255d051c6b9bca95cce7e663d`.

This is four application packages, Linux amd64 only, one full-SHA tag each. OCI
SBOM/provenance manifests may also exist within the image indexes; these are not
additional application releases. Tags are technically mutable registry pointers:
the workflow refuses overwriting an existing SHA tag, while the registry-returned
digest is the immutable identity that future deployment must use.

## Workflow security inspection

`.github/workflows/docker-publish.yml` is manual `workflow_dispatch` only, with no
push/PR/workflow-run trigger. Approval requires main, an approved actor numeric ID,
explicit publication/private-confirmation variables and successful trusted-main CI
for the exact dispatch SHA. Checkout does not persist credentials. Executable
actions are SHA pinned. Builds use the repository root and the four existing
`infrastructure/Dockerfile.{web,api,worker,migrate}` files.

Top-level token permissions are contents-read. The approval job additionally
reads Actions; only the publishing job has packages-write and contents-read.
Registry authentication uses the job's temporary `GITHUB_TOKEN`, not a committed
token or PAT. The token is not a Docker build argument or build secret. Only public
Web API/auth configuration is passed as build arguments. The matrix is serial
(`max-parallel: 1`), fail-fast, each publishing job has a 45-minute timeout, approval
five minutes. Concurrency prevents overlapping publication of the same SHA.

Digest JSON and job summaries are produced for each successful build; release
artifacts expire after seven days. Buildx uses per-image GHA caches in mode=min,
with implicit Docker build-record artifact upload disabled. These gates do not
enforce account budgets or prove future package visibility by themselves.

The four Dockerfiles have separate runtime stages, copy only packaged application
outputs, use non-root runtime users and inject no runtime credentials. Reviewed
`.dockerignore` excludes actual env files, Git state, private acceptance/session
configuration, backups, models, media scratch directories, tests, reports, docs,
dependencies and previous build outputs. The current remote tracked source was
previously audited; no local ignored state is uploaded by remote checkout.
The retained production env example has placeholders, not actual runtime secrets.

Read-only checks of all four previously built local image histories found **zero
sensitive-key assignment/prefix matches**. This supports the Dockerfile/source
inspection; it is not a complete byte-level forensic scan of every image layer or
a vulnerability scan. Published remote layers do not exist yet and cannot be
declared inspected. No source/runtime/build behavior was changed by this preflight.

## Actual account observations (authenticated browser, read-only)

- GitHub account: `ragrats1403`; plan: **GitHub Free**.
- Actions allowance: **9 minutes used / 2,000 included** at inspection; usage can
  lag or change through other runs. Actions storage showed **0.2 GB / 0.5 GB**.
- Actions billable usage showed **$0**, with consumed usage covered by discounts.
- Account-level Actions and Packages budgets each showed **$0 / $0, Usage blocked**.
  These are existing paid-usage caps, not evidence that included minutes are
  exhausted. Included usage alerts were On. No budgets or payment settings changed.
- Default package setting **Inherit access from source repository** is enabled.
- The authenticated Packages page showed the empty getting-started state; no
  existing package collision was visible. Effective registry state will still need
  checking during the approved run.
- Repository variable page reports **no repository variables** and no environment
  variables. Therefore `GHCR_PUBLISH_ENABLED`, `GHCR_PRIVATE_CONFIRMED`, and
  `GHCR_PUBLISH_ACTOR_IDS` are unset; the current publication gate is closed.
- Repository visibility was verified Private in the immediately preceding push
  acceptance; no visibility change is authorized. New package visibility must be
  checked independently after creation, not inferred solely from repo privacy.
- GitHub continues to show the account MFA-enrollment deadline October 28, 2026.
  Account credential enrollment remains a user-managed action.

GitHub documents that first publication defaults to private and publishing with
the repository's `GITHUB_TOKEN` automatically associates the package with that
repository. Access inheritance is enabled here. This is documented default behavior,
not proof of permissions on an as-yet-unpublished package:
[Container registry documentation](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

## Resource and financial implications

Plan roughly **20–60 standard Linux runner minutes total** for four cold serial
builds/pushes (planning estimate, not measured GHCR evidence). Configured job
timeouts permit approximately **185 summed job-minutes** (4 x 45 + 5), excluding
possible runner cleanup overhead. Do not raise the existing zero-overage caps.
No paid runner, self-hosted runner, cloud VM or paid CI service is proposed.

Local validation image sizes were Web 411,419,060 bytes; API 1,918,765,448 bytes;
worker 2,444,015,184 bytes; migrate 822,759,097 bytes, about **5.60 GB summed local
uncompressed accounting**. These are not compressed registry storage/transfer
sizes and do not account for shared-layer deduplication. Registry sizes remain
unknown until actual manifest inspection. Do not multiply these numbers into a
claimed GitHub storage charge. Build caches can consume several GB and cause
eviction near the normal 10-GB repository cache allowance; tiny seven-day release
JSON artifacts still consume artifact storage.

As checked on this date, GitHub states GHCR container storage and bandwidth are
**currently free**, distinct from ordinary Packages/artifact allowances. This is
not a promise of perpetual free service. Actions minutes, artifacts and caches
retain their own accounting and limits:
[Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages),
[Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

## Remaining verification gap before a complete publication acceptance

The current workflow builds/pushes and records digests, but does **not** perform a
post-push authenticated digest pull, measure compressed registry sizes, or query
the package's actual visibility/repository association. Those required acceptance
items must not be reported PASS from the push alone.

Recommended smallest improvement: use the already logged-in publishing runner and
temporary `GITHUB_TOKEN` to inspect each pushed digest, verify package privacy and
repository association, measure manifest/layer sizes, and `docker pull` the exact
Linux amd64 digest without running it. Record verified metadata in the release
artifact. This avoids introducing a personal token just for local pull testing.
If read access to package metadata needs adjustment, keep it job scoped and verify
it explicitly; do not globally grant write credentials or expose a token.

No such workflow edit, commit or push was made here. Changing the workflow would
change the approved revision and require a new source review/CI pass before its
one publishing run. Alternatively, an approved existing authenticated registry
verification mechanism could be used, but none has been established in this task.
Do not assume the expired CI job token can be retrieved or reused locally.

Any subsequent approval should identify the exact reviewed SHA, the four image
destinations, one `image=all` dispatch, and the three non-secret gate values:
enabled/private-confirmed true and actor `91531302`. Gate changes and dispatch
remain unperformed. No package ACL changes, package deletion, cloud deployment or
paid-budget increase is included in this preflight.

## Executed checks and status

`pnpm exec vitest run tests/unit/ci-safety.test.ts`: **7/7 PASS**, one file, 6.33s.
No full suite or image rebuild was repeated. All evidence above is inspection,
not publication. The cloud and AI benchmark jobs remain unconditional false with
empty token permissions and no remote execution steps.

| Area | Status |
|---|---|
| Workflow safety/static preflight | PASS for inspected controls; acceptance automation gap above |
| GHCR publishing | PARTIAL — not approved, gates unset, no run |
| Image verification | PARTIAL — local inspection only; no remote images/digests/pulls |
| Repository security | PASS for inspected private-repository/workflow/access-inheritance controls; future package ACLs unverified |
| Cloud deployment | DISABLED |

Only `docs/PHASE_3H_1C.md` was created. The prior uncommitted
`docs/PHASE_3H_1A.md` update is preserved. No settings were changed, no workflow was
triggered, no token was created and no commit/push/deployment occurred.
