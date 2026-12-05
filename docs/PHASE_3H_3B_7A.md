# Phase 3H.3B.7A — Qwen3:4B alias correction (local only)

2026-10-27, Asia/Shanghai. Narrow deployment-tooling correction; no cloud access,
VM start, image build/publish/transfer, database access, model download or push.
Previous uncommitted documentation, release evidence and audit artifacts preserved.

## Root cause and corrected identity

The experimental cloud profile required an81-character tag. Ollama rejected it,
while ClipForge's exact-name validator rejected the shorter proposed replacement.
Original:
```text
clipforge-qwen3:4b-q4_K_M-sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0
```
Corrected (71-character tag):
```text
clipforge-qwen4b-q4km:sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0
```

Reviewed the pinned runtime's actual
[Ollama v0.40.11 name validator](https://raw.githubusercontent.com/ollama/ollama/v0.40.11/types/model/name.go).
Model and tag parts are1..80 ASCII bytes, begin with alphanumeric or underscore,
and otherwise permit alphanumeric, underscore, hyphen and period. Our small
validator deliberately accepts only explicit local model:tag names; registry
hosts, namespaces, implicit latest and digest suffix syntax are unsupported in
this deployment alias contract. A syntactically valid unknown alias remains
rejected by the exact reviewed profile allowlist.

Model artifact remains exactly
`2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`,
source qwen3:4b-q4_K_M, quantization Q4_K_M. No weight or quantization change.
Digest validation is independent of name syntax: CLOUD_MODEL_DIGEST must match
the approved profile, and actual provider inventory must contain exactly one
source and alias, BOTH with that digest and quantization. Missing identity,
wrong digests/quantization and duplicate/conflicting aliases fail closed.
Profile quantization is now explicit metadata rather than a shared magic string.

## Actual dependency and image compatibility

`scripts/validate-staging-release.mjs` imports staging-model-profile.mjs for
environment, inventory and effective Compose checks. That script is deployment
tooling, not an API/worker runtime dependency. Corrected optional4B template and
profile now agree exactly. The4B profile remains the selected cloud-recovery
choice; explicit opt-in remains required. The separate8B baseline template,
local model default and baseline identity/limits are unchanged; no fallback.

Inspected the actual verified image source revision3e81a17:
- packages/config/src/index.ts accepts SEMANTIC_MODEL as a nonempty string up to
  200characters, with no hard-coded staging alias. API/worker call loadConfig.
- workers/jobs/src/main.ts passes config.SEMANTIC_MODEL into the existing
  OpenAICompatibleLanguageModelProvider. Request model identity is supplied by
  configuration; no new alias compiled into the worker is necessary.
- API semantic-rankings.service.ts and final-selections.service.ts fingerprint
  and persist the configured model string. Existing fingerprint implementations
  also include contract/config versions and relevant inference settings.
- Dockerfile.api and Dockerfile.worker build the workspace, then deploy the
  production package dependency closure. Runtime stages copy only those deployed
  packages (plus worker entrypoint), not the deployment validator scripts.

Therefore existing API/worker images accept the corrected environment alias;
**no image rebuild is required**. All four mixed GAR application digests and
historical preparation/transfer receipts are unchanged. The existing release
remains compatible at configuration level; this does not claim runtime success
or independently authorize deployment.

Prior operational model registration lives in ignored
.deploy-test-3h3b/model-probe.py: it verifies approved source manifest digest,
copies SOURCE to ALIAS using ollama cp, then verifies provider inventory. The
earlier standalone probe deliberately omitted the failed copy. No application
automatically creates this alias. Future authorized recovery must use the NEW
alias in both registration and the shared API/worker environment, preserving
the existing weights, then collect fresh provider inventory and validate it.
Do not run the historical bootstrap with its old hard-coded alias unchanged.
No registration/copy/inference executed in this local correction.

Naming changes intentionally change ranking AND selection fingerprints: tests
prove old alias, corrected alias,8B and changed-revision strings remain distinct.
Old cached results cannot silently be reused under the new name. This is cache
lineage isolation for a naming correction, not evidence of different weights.
No fingerprint algorithm, schema, prompt, ranking/selection behavior, context4096,
generation parameters, memory6144m, retry rules or concurrency1 changed.

## Executed validation

- Focused model/profile + staging safety + private SMTP + mixed lock tests:
  **123passed,0failed,0skipped**, fourfiles. Model file53tests, including19new
  cases over the34-test baseline. Original81tag, corrected71tag,80/81boundaries,
  invalid characters/missing identity/quantization and lineage coverage pass.
- Private synthetic full environment validation: CONFIGURATION_VALIDATED.
- Actual Docker Compose config rendering (production + Google + private-mail):
  MODEL_COMPOSE_VALIDATED, exact corrected model in API/worker/migrate, CPU-only
  capacity/concurrency guards preserved. Internal mail network/no published
  proxy/SMTP/UI ports confirmed. Only generated throwaway fixture keys, no real
  environment file, Docker daemon or cloud credentials used.
- Original and mixed release validators: PREPARATION_VALIDATED, four images each,
  deploymentAuthorized=false. Historical files unchanged; no fake activation.
- pnpm typecheck: PASS. pnpm lint: PASS (including changed test file).
- Explicit ESLint of scripts/staging-model-profile.mjs and node --check: PASS.
- Scoped Gitleaks of the exact four-file correction: PASS, no leaks. Final diff
  check passed. No scanner-rule changes, release-lock changes or secret inclusion.
- Initial pnpm test:562maintained assertions passed, but command FAILED because
  it also collected two historical test copies under ignored
  .deploy-test-3h2b/staged-review. Those copies cannot import a missing copied
  ghcr-release-policy.mjs. No maintained assertion failed. Kept old audit work;
  did not alter package scripts, remove assertions or disguise initial failure.
- Clean maintained-suite rerun excludes only integration, E2E and ignored audit
  directories: **562passed,0failed,0skipped,44files**,44.42seconds. Includes
  provider startup, semantic ranking, final selection, billing, authentication,
  SMTP and both release-policy/transfer integrity regression coverage.

Commands:
```text
pnpm exec vitest run tests/unit/staging-model-profile.test.ts tests/unit/google-staging-safety.test.ts tests/unit/private-staging-mail.test.ts tests/unit/private-mail-release-lock.test.ts --exclude '**/.deploy-test-*/**'
pnpm test
pnpm exec vitest run --exclude 'tests/integration/**' --exclude 'tests/e2e/**' --exclude '**/.deploy-test-*/**'
pnpm typecheck
pnpm lint
node .deploy-test-3h3b7a/offline-check.mjs
node scripts/validate-staging-release.mjs --lock-file infrastructure/releases/staging-7d39f98.lock.json --evidence-file infrastructure/releases/staging-7d39f98.evidence.json
node scripts/validate-staging-release.mjs --lock-file infrastructure/releases/private-mail-api-worker.lock.json --evidence-file infrastructure/releases/private-mail-api-worker.evidence.json
```

The ignored Compose helper initially had a wrong relative import and failed
before validation; corrected only the helper path and reran successfully.
No integration/provider/media/browser/GPU or cloud acceptance claimed here.

## Remaining recovery prerequisites

Separate approval required before push/deployment. Re-run current cloud security,
trial/budget, exact registry release and persistence/backup preflights; establish
the reviewed post-transfer deployment configuration without rewriting historical
locks. Verify actual new alias resolution/digest/quantization before dispatch.
Silo S3/multipart/presigned-URL/persistence runtime acceptance, private Mailpit
delivery/auth/MFA, API/worker health, one authorized media workflow and complete
16GiB resource measurement remain unexecuted cloud gates. No public staging.

## Exact local commit scope

1. scripts/staging-model-profile.mjs
2. infrastructure/google-staging.qwen3-4b.env.example
3. tests/unit/staging-model-profile.test.ts
4. docs/PHASE_3H_3B_7A.md

Ignored .deploy-test-3h3b7a/ contains local synthetic Compose helper/config and
sanitized validation/scan evidence, never staged. No other historical documents
or evidence included. No cloud resource/configuration or staging volume changed.

## Approved push and remote CI — 2026-10-27

Explicit user approval received for commit
`9ff656bf016e9a1db8bf3b8afa428a8898c8ac9f`. Authenticated GitHub UI confirmed
PRIVATE repository. Connector returned404 (insufficient private access), so
browser evidence was used;404 was not interpreted as repository deletion.
Local main/HEAD matched approved SHA and its parent exactly matched remote main
df4f1de25013cbb4269546260cf8b571b9b11c37. Exactly the four reviewed files;
prior uncommitted documentation/evidence remained preserved. Final one-commit
Gitleaks and diff checks passed. Normal git push origin main succeeded;
local and remote main both equal the approved full SHA. No rewrite/additional push.

Actual standard hosted CI:
https://github.com/ragrats1403/clipforge/actions/runs/40404744807

**SUCCESS**, total **4m52s**, validate job **4m47s**.
- Prisma validation, TypeScript and ESLint: PASS.
- Entire maintained unit run: **562PASS,0failures,0skips**,44files.
- Model-profile53, private SMTP28, staging safety31, mixed release-lock11,
  selective-release38, registry-transfer18, GHCR release-policy44: PASS, directly
  observed hosted log entries. Original release-lock coverage also ran as part
  of staging safety. No historical ignored audit snapshots collected; CI checks
  out tracked source only, runs normal pnpm test, and reports exactly44files.
- Full isolated integration: **168PASS,10intentional provider skips**,29files
  passed and4skipped (33total). Existing provider opt-ins intentionally disabled;
  deterministic tests not filtered. Security concurrency22PASS, including
  never rotates a challenge revoked while TOTP verification is in flight.
- Production applications/shared-package builds: PASS,36seconds.
- No suite failure or unexpected skips. Completed loaded job-log search for
  unhandled returned0matches. No unhandled-rejection failure reported.

After push, unchanged offline helper again returned CONFIGURATION_VALIDATED,
MODEL_COMPOSE_VALIDATED and privateMail VALIDATED for synthetic full4B/private
mail configuration. Existing verified runtime source dependency inspection above
still applies; no new API/worker image build/publication is required.
Read-only authenticated Cloud Shell registry probes independently rehashed all
four existing destination OCI indexes, AMD64 manifests and config blobs; exact
approved per-image revision labels and digests unchanged. Compute describe again
confirmed **TERMINATED**. No alias registration, VM/service start or cloud mutation.
Sanitized actual read-only evidence, selected hosted log lines and screenshot
remote-ci-success.png saved under ignored .deploy-test-3h3b7a/.

Source push and hosted correction validation: **PASS**. Existing mixed GAR release
remains configuration-compatible; not newly deployed or runtime-verified.
Silo and private Mailpit runtime gates, fresh full cloud/persistence preflight,
actual Ollama alias registration/inventory and video/resource acceptance remain.
Separate authorization required before any VM restart/deployment. No GitHub
workflow manually dispatched, image release, IAM/network change, Stripe/MFA or
database operation. This appended evidence is LOCAL/UNCOMMITTED/UNPUSHED;
no further commit authorized. File modified after push: this document only,
plus ignored diagnostic evidence; all earlier uncommitted work preserved.
