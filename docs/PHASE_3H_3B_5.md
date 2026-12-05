# Phase 3H.3B.5 — finalized mixed-revision v2 release lock

Prepared 2026-10-26; resumed and finalized 2026-10-27, Asia/Shanghai.
LOCAL validation/commit preparation only. No push, publishing, transfer, gate
activation, VM action, IAM, billing or application/database changes.

## Authoritative evidence and provenance

Read the actual private-mail-api-worker.evidence.json, original verified
staging-7d39f98.lock.json/evidence.json and prior staging-7d39f98.gar-transfer.json.
Original release artifacts are unchanged. The existing v2 validators and assembler
re-evaluate all four image records and digest-bound manual reviews; no review or
acceptance flag was fabricated or regenerated from partial records.

Reviewed evidence SHA256 matches exactly:
`90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4`.
Contract is SHA256 of exact UTF-8/LF file bytes, **not** parsed/re-serialized JSON,
sorted-key canonical JSON or whitespace normalization. Existing .gitattributes
enforces LF for release JSON. The expected hash was not changed.

Publication run: https://github.com/ragrats1403/clipforge/actions/runs/40295997051
Historical result remains **failure**, duration548 seconds, workflow tooling
1ac84b9f2a2ee191586404cf0ca636c1a83d3210. Both image builds and automated checks
passed; final job gates awaited subsequent genuine package-settings review.
Later manual reviews and unchanged assembler evaluated image RELEASE_VERIFIED.
REST association remains API_ASSOCIATION_INCONCLUSIVE, not silently promoted.

## Exact four-image source manifest

All image names use ghcr.io/ragrats1403/clipforge/clip-<component>, linux/amd64.

| Component | Source revision | OCI index digest | GAR action |
|---|---|---|---|
| web | 7d39f98d19874dc97a133ab2e5c0190950d74e04 | sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946 | Retain prior verified destination |
| api | 3e81a17ba3178cad4292e63253f6b6ed80786d52 | sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a | Transfer pending |
| worker | 3e81a17ba3178cad4292e63253f6b6ed80786d52 | sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947 | Transfer pending |
| migrate | 7d39f98d19874dc97a133ab2e5c0190950d74e04 | sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2 | Retain prior verified destination |

Every image has actual recorded private visibility, source identity, platform and
manifest integrity, authenticated digest pull and genuine manual association
acceptance. Retained Web/Migrate identities are read from original evidence and
cross-checked against prior GAR receipt; their digests were not guessed.

## Lock and destination state

New infrastructure/releases/private-mail-api-worker.lock.json uses existing
schemaVersion2: releaseVersion, repository, platform, releaseAcceptance,
deploymentAuthorized=false, exact evidenceSha256, four immutable images refs and
four per-image sourceCommits. Additional descriptive provenance/imageVerification
records bind platform manifests, review statuses and existing verification flags.
No single-source revision is incorrectly imposed on the assembled release.

Destination is the existing private repository:
`us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images`.
Each target image name is clip-<component>. Expected API/worker immutable
destination references use the source index digests above but are explicitly
**NOT_TRANSFERRED**, destinationDigest=null. Overall transfer status is
PENDING_API_WORKER. These expected refs are not claims of existing GAR objects.
Web/Migrate retain the exact source-equal destination digests from the verified
prior transfer receipt/run40169363865. No fresh live registry query performed;
actual availability/privacy must be rechecked in the authorized transfer preflight.

Transfer selection is enforced by existing targets(): api-worker only for v2,
with retained Web/Migrate refs/revisions fixed to the verified baseline. The
workflow uses its fixed DESTINATION, not arbitrary descriptive lock metadata.
Existing schema validation rechecks trusted image evidence rather than trusting
descriptive acceptance fields in isolation. Runtime environment validation is
separate and remains mandatory before deployment.

## Transfer input and authorization contract

```text
release_lock_file: infrastructure/releases/private-mail-api-worker.lock.json
approved_evidence_sha256: 90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4
image_selection: api-worker
approved_revision: full resulting local commit SHA reported at task completion
```

The final SHA is obtained only after commit creation, not invented or embedded
self-referentially. It must first receive push approval and successful remote CI;
local commit preparation alone does not authorize a workflow execution.

Workflow remains manual-only on main with repository/actor allowlist and
GAR_TRANSFER_ENABLED=true required at execution (not activated here). It checks
approved_revision equals actual workflow SHA, reads the committed lock and derived
evidence file, checks approved raw-byte checksum and selects only API/worker.
Ephemeral GITHUB_TOKEN permissions contents/read, packages/read, id-token/write;
existing repository/actor/main/manual/workflow-scoped Google WIF unchanged.
No PAT or service-account key. Exact-digest source reads, source revision labels,
Linux AMD64, immutable-tag collision refusal and preserve-digests destination
checks remain enforced. Private IAM access is an external preflight/runtime gate,
not something a local JSON flag can establish. No permission expansion authorized.

## Rollback and compatibility

Original four-image GHCR/GAR refs retained for rollback. No schema migration,
application build/source change, data deletion or volume action introduced.
Recorded old GAR objects remain the rollback evidence; live access is not claimed
from local tests. New API/worker require reviewed private-staging Mailpit env and
internal-network overlay. Old API/worker reject that profile: restore compatible
SMTP configuration or leave them stopped. Never down-migrate or delete volumes.
Artifact acceptance is not full-stack deployed runtime acceptance.

## Executed local validation

- Exact reviewed evidence SHA256: PASS.
- Existing v2 CLI: PREPARATION_VALIDATED, four images, deploymentAuthorized=false.
- Focused lock/mixed-release/transfer/staging/SMTP run: **126 PASS**, five files;
  includes **11 new actual-evidence lock regression tests**. These tests do not
  access registries or claim a real transfer. Mocked copy tests remain labeled.
- Full maintained unit suite: **543 PASS**, 44 files, zero failures/skips,
  80.51 seconds (2026-10-27 resumed run).
- TypeScript: PASS. ESLint: PASS (both explicitly rerun to completion).
- Staged Git evidence blob independently SHA256-checked: exact reviewed hash PASS.
- Merged production/Google/private-mail Compose isolation: PASS, synthetic env only.
- Actionlint for both publishing/transfer workflows: PASS; workflow files unchanged.

Commands:
```text
node scripts/validate-staging-release.mjs --lock-file infrastructure/releases/private-mail-api-worker.lock.json --evidence-file infrastructure/releases/private-mail-api-worker.evidence.json
pnpm exec vitest run tests/unit/private-mail-release-lock.test.ts tests/unit/selective-release.test.ts tests/unit/registry-transfer.test.ts tests/unit/google-staging-safety.test.ts tests/unit/private-staging-mail.test.ts --exclude '**/.deploy-test-*/**'
pnpm test --exclude '**/.deploy-test-*/**'
pnpm typecheck
pnpm lint
node .deploy-test-3h3b2/compose-check.mjs
```

Only ignored audit-copy trees are excluded locally; no maintained tests filtered.
No integration/database/provider/browser/cloud tests or builds rerun: only lock,
authentic evidence, documentation and offline regression tests changed. The prior
interrupted typecheck/lint session result was unavailable, so those checks were
rerun instead of assumed passing. No database accessed or destructive test run.

## Source-control scope

The scoped commit includes exactly:

1. infrastructure/releases/private-mail-api-worker.lock.json (new)
2. infrastructure/releases/private-mail-api-worker.evidence.json (existing local,
   exact reviewed bytes, now included as required committed evidence)
3. tests/unit/private-mail-release-lock.test.ts (new)
4. docs/PHASE_3H_3B_5.md (new)
5. .gitleaks.toml (exact path-and-value provenance false-positive exception)

Scope justification: final Gitleaks classified sourceCommits.api's approved Git
revision 3e81a17ba3178cad4292e63253f6b6ed80786d52 as a generic API key. It is an
existing Git commit, not a credential. The exception requires BOTH this exact
lock path AND this exact secret-match value; other values/paths remain scanned.
No global rule disable, evidence hash edit or secret suppression was introduced.
The exception explicitly targets only generic-api-key. Three separate scanner
boundary checks passed: exact path/value allowed; a different revision at that
path detected; the same revision at another path detected. A preliminary global
form was rejected during these checks and narrowed before the final scan.

Older uncommitted Phase3H2B through3H3B4 docs and prior GAR receipt stay outside
this commit unchanged. No temporary audit ZIP, screenshot, cache, secret,
credential, model or customer media included. Ignored new logs under
.deploy-test-3h3b5/. Final staged hash and Gitleaks/diff checks precede commit.

## Remaining gates

Local transfer preparation can be reviewed; execution remains unauthorized.
Require separate push approval, remote CI, explicit one-run transfer authorization,
gate activation, current private registry/auth/federation and tag preflight.
No deployment authorization. Silo runtime S3 compatibility, Ollama alias adoption,
private Mailpit and full-stack/media runtime acceptance remain pending, unchanged.
No VM start or cloud call made; last externally verified VM state TERMINATED is
historical evidence, not a new live status check in this local-only task.

Final staged diff and Gitleaks scan passed before the focused local commit.
No unrelated files staged. The resulting exact commit SHA is reported in the
task completion message and becomes the proposed approved_revision only after
separate review, authorized push, remote CI and transfer approval.

## Approved push and remote validation — 2026-10-27

Commit df4f1de25013cbb4269546260cf8b571b9b11c37 was pushed normally to private
ragrats1403/clipforge main after explicit user approval. Parent exactly matched
remote main1ac84b9f2a2ee191586404cf0ca636c1a83d3210. Exactly the five reviewed
files; all prior uncommitted work preserved. Local/remote main match approved SHA.
Private repository badge verified through authenticated GitHub UI.

Committed Git evidence blob rehashed before push: exact reviewed90c73603... hash.
Unchanged original lock, Web/Migrate refs, new API/worker digests and statuses,
deploymentAuthorized=false and historical workflowConclusion=failure confirmed.
One-commit Gitleaks scan PASS. All three scanner-boundary checks reran locally
and PASS: exact exception allowed, different value/path detected. Exception still
requires generic-api-key rule AND exact lock path AND exact Git-SHA value.

CI: https://github.com/ragrats1403/clipforge/actions/runs/40392503010
Hosted result **SUCCESS**, total duration **4m 9s**, validate job **4m 4s**.
Unit suite: **543 PASS**, 44 files, zero unit failures/skips. Directly observed
new V2 lock tests **11 PASS** and selective-release tests **38 PASS**.
Isolated integration: **168 PASS, 10 intentional provider skips**; 29 files passed,
four skipped (33 total). Security-concurrency file **22 PASS**, MFA core **2 PASS**
directly observed. No unexpected skips or unhandled-rejection failures reported.
Prisma validation, TypeScript, ESLint and production application/shared-package
builds PASS (build step28s). Full maintained unit/integration commands ran without
scenario filters. One nonblocking GitHub annotation warns that pinned Node20
actions are forced onto Node24; no action versions changed in this approval.
Screenshot: ignored .deploy-test-3h3b5/remote-ci-success.png.

IMPORTANT coverage distinction:
standard ci.yml does not invoke Gitleaks itself or the three standalone scanner
boundary checks. Those are local executed evidence, not hosted test claims.
Maintained unit tests, including lock/selective-release regressions, and full
isolated integration are executed by standard CI without hidden filters.

Read-only GitHub variable inspection confirmed GAR_TRANSFER_ENABLED=false and
GHCR_PUBLISH_ENABLED=false. No gate value was modified. Transfer workflow remains
manual-only, fixed repository/actor/main identity, approved revision/file/checksum
inputs, ephemeral GITHUB_TOKEN contents/read+packages/read+id-token/write, existing
WIF provider, fixed private GAR destination, exact source/config/index checks,
preserve-digests copy, destination verification and immutable-tag collision refusal.
No compute start/deploy commands. No transfer or publication executed here.
Fresh read-only gcloud describe confirmed clipforge-staging **TERMINATED**,
lastStartTimestamp2026-10-25T09:56:55.896-07:00 and
lastStopTimestamp2026-10-25T10:21:57.694-07:00 unchanged. No VM mutation or database
access. Recorded prior scoped WIF identity/provider retained; real authentication,
registry privacy and tag checks remain prerequisites of a future authorized run.

Future separately approved transfer inputs:
```text
approved_revision: df4f1de25013cbb4269546260cf8b571b9b11c37
release_lock_file: infrastructure/releases/private-mail-api-worker.lock.json
approved_evidence_sha256: 90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4
image_selection: api-worker
```
Requires successful exact-SHA CI, separate one-run transfer approval, current
private registry/auth/federation/tag preflight and separately authorized gate
activation. These inputs do not authorize deployment or a VM restart.
Post-CI documentation is local/uncommitted/unpushed; no additional commit allowed.

Push and standard CI verification: **PASS**. Transfer configuration/committed
release is ready for separately authorized preflight and execution. Scanner
boundary validation is local-only, explicitly not claimed as hosted coverage.
No image digest, historical failure result, transfer status or deployment flag
changed during this push. No further commit, push or workflow execution performed.

## Subsequent separately authorized transfer — Phase 3H.3B.6

The user subsequently approved ONE selective API/worker GAR transfer at df4f1de.
Run https://github.com/ragrats1403/clipforge/actions/runs/40397904883 succeeded
in1m18s (job1m12s). Actual MIRROR_VERIFIED artifact and independent authenticated
four-image destination metadata/config checks confirm exact OCI index and
Linux AMD64 integrity, per-image revisions and private IAM. Web/Migrate retained;
previous complete rollback release preserved. New evidence is separate:
`infrastructure/releases/private-mail-api-worker.gar-transfer.json`.

Detailed source/destination digests, sizes, actual evidence and limitations:
`docs/PHASE_3H_3B_6.md`. Gate restored and saved GAR_TRANSFER_ENABLED=false;
GHCR publishing remains false. VM remains TERMINATED. No deployment or runtime
verification. Original committed preparation lock/evidence remains unchanged;
no commit/push performed for this transfer report. Silo runtime compatibility,
Ollama alias adoption and private Mailpit/runtime acceptance still require
separate controlled recovery authorization.
