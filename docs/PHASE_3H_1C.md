# Phase 3H.1C — Private GHCR publication preflight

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
