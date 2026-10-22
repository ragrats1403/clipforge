# Phase 3H.1C — Private GHCR publication preflight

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
