# Phase 3H.3B.3 — selective API/worker release preparation

2026-10-26, Asia/Shanghai. LOCAL implementation/testing only.
Approved application source: `3e81a17ba3178cad4292e63253f6b6ed80786d52`.
[Successful source CI](https://github.com/ragrats1403/clipforge/actions/runs/40227519724).

## Dependency audit and decision

API and worker Dockerfiles build workspace packages, prepare runtime exports and
deploy their production dependencies. Both manifests depend on `@clip/config`;
compiled main.js imports confirm that both call loadConfig. Worker dispatch uses
the common SmtpEmailProvider for verification/reset and security notifications.
Rebuild **clip-api and clip-worker only**. Existing compiled output was inspected,
not treated as evidence of a newly built image.

Web packages Next standalone output, depends on Next/React and does not import
shared config. Migrate deploys database/Prisma without a config dependency. No
schema/migration, Web, public API or event contract changed in the approved mail
policy. Retaining Web/Migrate is compatible at the source-contract level; actual
composed runtime compatibility remains pending deployment acceptance. COPY/cache
invalidation does not imply all runtime images must be replaced.

Retained source: `7d39f98d19874dc97a133ab2e5c0190950d74e04`.
Retained immutable index digests:

- Web: `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946`
- Migrate: `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2`

Original four-image lock/evidence and staging image references remain unchanged.

## Manual publishing

New choice `image=api-worker` produces exactly API and worker, and is the default.
Existing explicit allowlisted choices remain for other separately authorized
releases. Empty/unknown selections and arbitrary paths are rejected.
New required `approved_source_revision` input is an exact 40-character source SHA.
Both workflow main SHA and application source require successful trusted-main CI.
GitHub compare must establish identical source or source ancestry of workflow main.

Workflow tooling is checked out at dispatch main. Exact application source is
checked out separately under `source/`; Docker build context and Dockerfile use
that tree. Verification uses the reviewed workflow tooling. Tags, revision labels
and IMAGE_SOURCE_REVISION use the approved application SHA, not the workflow SHA.
Original verifier fallback remains compatible with existing callers.

Manual-only, private repository, actor 91531302, actor allowlist,
GHCR_PUBLISH_ENABLED and GHCR_PRIVATE_CONFIRMED gates retained. No latest tag,
ordinary-push publishing or deployment. Existing SHA-tag collision refusal,
private identity checks, AMD64 verification, authenticated digest pulls, compressed
sizes and manual association review retained. Approve job requests contents/read
and actions/read; publishing requests contents/read and packages/write. No PAT.

Future inputs, NOT executed: `image=api-worker`,
`approved_source_revision=3e81a17ba3178cad4292e63253f6b6ed80786d52`, branch main at
the separately approved tooling revision after its CI succeeds.

## Mixed-revision release schema

Legacy release/lock version 1 remains supported. Version 2 separates assembled
`releaseVersion` from each image's `commit`. Exactly four canonical image names
are required for complete acceptance. Existing per-image automated evidence is
revalidated: index/platform digests, source identity, linux/amd64, private registry,
authenticated digest pull, byte integrity, compressed layer accounting and sizes.

Every v2 image additionally requires digest-bound manual association review, even
with positive REST association. Missing REST repository stays INCONCLUSIVE;
explicit mismatch blocks. Missing/invalid/rejected manual review cannot promote
acceptance. Existing reviewed evidence can be reused for unchanged Web/Migrate;
new API/worker evidence must follow actual authorized publication and inspection.

V2 lock fields: schemaVersion=2, releaseVersion, repository, platform,
releaseAcceptance=RELEASE_VERIFIED, deploymentAuthorized=false, evidenceSha256,
four immutable `images` references and four matching `sourceCommits`.
Checksum, image acceptance, digest and revision are independently cross-checked.

```text
node scripts/ghcr-release-policy.mjs assemble-mixed private-mail-api-worker <evidence-directory> <actual-reviewed-association-file>
```

Incomplete assembly returns nonzero. The new `.candidate.json` is NOT a lock or
approval record: API/worker digests are null/PUBLICATION_PENDING, acceptance is
incomplete and deploymentAuthorized=false. Validator rejects it. No new real
manual review or digest was invented; synthetic evidence exists only inside tests.

## Two-image private transfer

Pure release-lock validation moved into `staging-release-lock.mjs`. The staging
validator re-exports it and keeps its application-dependent env validation.
Transfer now imports only standard-library policy modules: no Zod/pnpm install
required. An isolated temp-directory import with no node_modules verifies this.
Runtime SMTP/MFA/environment checks were not removed: transfer validates release
evidence, not runtime deployment settings.

Required future inputs: exact `approved_revision` workflow SHA, tracked safe
`infrastructure/releases/<name>.lock.json`, reviewed `approved_evidence_sha256`,
and `image_selection=api-worker`. Matching `.evidence.json` is derived; unsafe
paths or missing checksum are rejected. No future lock exists yet.

V2 selects API/worker only and requires retained Web/Migrate digests AND revisions
to match the historical baseline. All selected immutable sources are validated
before upload, including each source revision label. Existing destination inventory
is preserved. Any target SHA-tag collision or unknown tag metadata fails closed
before copy. Legacy all-image first handoff retains its empty-registry requirement.

Skopeo `copy --all --preserve-digests` preserves the index graph. Destination bytes,
AMD64 manifest and independent digest-addressed reads must match. Failure preserves
an incomplete receipt; no retry, rebuild, deletion, retag or credential fallback.
[Official package-scoped tag listing](https://docs.cloud.google.com/sdk/gcloud/reference/artifacts/docker/tags/list)
was consulted. Unknown response shapes block instead of proving tag absence.

Destination, provider/pool path and workflow filename are unchanged. Permissions:
contents/read, packages/read, id-token/write. Manual main and GAR_TRANSFER_ENABLED
gate remain mandatory. Recorded Phase3H3A WIF restrictions require repo1429269280,
owner/actor91531302, exact repo, main, workflow_dispatch and this workflow path;
the revised workflow retains those identities. No fresh cloud IAM/OIDC query or
execution occurred in this local-only task. No IAM changes are needed by design.

## Release and rollback sequence

1. Review local commit; separately authorize push and normal remote CI.
2. Separately authorize one API/worker publication using source3e81a17.
3. Inspect actual new digests, private packages, authenticated pulls, sizes and
   digest-bound manual association evidence. Do not rebuild/retag Web/Migrate.
4. Assemble/review new v2 evidence and checksum-bound lock, retaining original
   release artifacts. Never mark the candidate verified before real evidence.
5. Separately authorize two-image GAR transfer and inspect exact destination
   digests/private access. Then separately review deployment lock/config.
6. Only a later explicit authorization may start the VM or deploy.

Rollback retains the historical four-image references and compatible config.
No volumes/data deleted or migrations reversed. Old API/worker reject private
test SMTP: restore permitted SMTP settings or leave them stopped. Do not call
the old partial stack a healthy SMTP rollback.

## Actual local validation

- New selective suite: 38 passing mocked/offline tests. No real registry mutation.
- Focused seven-file run before three extra tag-shape cases: **227 PASS**.
- Full maintained unit command: **532 PASS**, 43 files, no failures/skips, 32.51s:

```text
pnpm test --exclude '**/.deploy-test-*/**'
```

First unqualified pnpm test FAILED on two obsolete ignored staged-review copies
missing companion files; maintained tests passed. Exclusion removes only ignored
audit snapshots, not repository assertions. Clean CI checkout has no copies.
Two old static assertions were updated to follow extracted selection and dual
workflow/source CI checks, with behavioral restrictions retained and tested.
One new-test regex lint issue was corrected without changing its meaning.

PASS: pnpm typecheck, pnpm lint, explicit ESLint of all six changed/new scripts,
Actionlint on both workflows, node syntax checks, original release-lock CLI and
merged production/Google/private-mail Compose isolation check. SMTP/security
regressions remain in the full suite. Final Gitleaks/staged review precede commit.

Integration/database/browser/production builds were not rerun: application,
schema, security policy and Dockerfiles are unchanged; only offline release
tooling/workflows changed. No database access or destructive tests. Remote CI,
publishing, OIDC, transfer and deployment remain UNEXECUTED. Current CI collects
the new unit file, but hosted execution requires a separately approved push.

## Exact scoped files

1. .github/workflows/docker-publish.yml
2. .github/workflows/transfer-staging-images.yml
3. scripts/release-selection.mjs
4. scripts/ghcr-release-policy.mjs
5. scripts/staging-release-lock.mjs
6. scripts/validate-staging-release.mjs
7. scripts/verify-ghcr-image.mjs
8. scripts/transfer-staging-images.mjs
9. tests/unit/selective-release.test.ts
10. tests/unit/ci-safety.test.ts
11. tests/unit/ghcr-verification.test.ts
12. infrastructure/releases/private-mail-api-worker.candidate.json
13. docs/PHASE_3H_3B_3.md

Earlier uncommitted documentation and GAR receipt preserved outside this commit.
Ignored local logs: .deploy-test-3h3b3/; reused synthetic Compose helper. No new
secrets, dependencies, models/media, source-image releases, push or cloud changes.
No VM start; last verified state TERMINATED, not a fresh cloud-state claim.

**LOCAL PREPARATION PASS**, ready for review/separate push-and-CI authorization.
Publication/transfer acceptance PENDING actual authorized execution. Silo runtime,
Ollama alias and Mailpit runtime blockers remain unchanged and pending.

## Approved push / hosted validation — 2026-10-26

Approved tooling commit `1ac84b9f2a2ee191586404cf0ca636c1a83d3210` was pushed
normally to private `ragrats1403/clipforge`, main. Its parent exactly matched
remote main `3e81a17ba3178cad4292e63253f6b6ed80786d52`; local and remote main
match the pushed commit. Exactly the 13 reviewed paths were present. Original
verified lock/evidence unchanged; candidate retains pending null new digests.
One-commit Gitleaks and diff checks passed. Prior local documents/receipt retained.
The two excluded copies are obsolete, ignored and untracked staged-review files;
CI executes pnpm test without such exclusions on a clean checkout.

Hosted run: https://github.com/ragrats1403/clipforge/actions/runs/40294067313
**SUCCESS**, duration **5m 54s**; validate job **5m 50s**.
Hosted unit suite: **532 passed**, 43 files; no unit failures or skips.
New selective-release file: **38 tests PASS**, directly observed in hosted logs.
Hosted isolated integration: **168 passed, 10 intentional provider skips**;
29 files passed and four skipped (33 total). Security-concurrency file: **22 PASS**;
MFA core **2 PASS**, MFA key rotation **3 PASS**, security notifications **5 PASS**
were directly observed in the logs. Full unit/integration commands were unfiltered
for maintained tests; SMTP, staging, GHCR and registry regressions were included.
Prisma validation, TypeScript, ESLint and production application/shared-package
builds PASS. No unexpected skips, failed suite or unhandled-rejection failure
reported. Opt-in real Whisper/Qwen/vision/paid-provider exclusions are explicit
in the job summary. No browser or real image publication acceptance claimed.
One nonblocking GitHub annotation: pinned checkout/setup-node/pnpm actions target
Node20 and are forced onto Node24 by the runner; no action versions changed here.
Screenshot: ignored `.deploy-test-3h3b3/remote-ci-success.png`.
This post-push section remains local/uncommitted/unpushed.

Read-only gcloud describe freshly confirmed VM clipforge-staging TERMINATED;
lastStartTimestamp 2026-10-25T09:56:55.896-07:00 and lastStopTimestamp
2026-10-25T10:21:57.694-07:00 unchanged. Existing Cloud Shell credentials were
reauthorized/reconnected normally. No VM action performed. A read-only provider
describe also confirmed the exact recorded repository/owner/actor/main/manual
event/workflow-ref federation restrictions. No IAM modification.

### Exact proposed publication authorization (NOT EXECUTED)

- Workflow: Publish approved application images / docker-publish.yml.
- Dispatch branch main at tooling SHA 1ac84b9f2a2ee191586404cf0ca636c1a83d3210.
- Inputs: image=api-worker;
  approved_source_revision=3e81a17ba3178cad4292e63253f6b6ed80786d52.
- Required existing variables: GHCR_PUBLISH_ENABLED=true,
  GHCR_PRIVATE_CONFIRMED=true, GHCR_PUBLISH_ACTOR_IDS=91531302. Recheck actual
  variables, private identity, spending safeguards and both exact CI revisions
  immediately before a separately authorized publishing run. Do not alter gates.
- Only ghcr.io/ragrats1403/clipforge/clip-api and clip-worker, tagged with the
  full approved application SHA. No latest. Web/Migrate digests above preserved.
- Expected outcome: two privately published AMD64 images and real automated
  evidence; not an automatically VERIFIED mixed release. Capture digests, pulls,
  source labels, compressed sizes and genuine per-digest package association
  review. If REST repository field is absent, remain INCONCLUSIVE until review.
- Next, assemble and review new four-image mixed evidence/lock using retained
  Web/Migrate. Only then seek separate two-image GAR transfer authorization,
  including exact workflow revision, safe lock path and evidence checksum.
- Retain the complete original digest set and compatible config for rollback;
  no volume deletion, database rollback or protected application data change.

Zero image publishing/transfer workflow executions were initiated in this push
task. No package/registry visibility, Silo/Ollama, Stripe/MFA or database changes.
