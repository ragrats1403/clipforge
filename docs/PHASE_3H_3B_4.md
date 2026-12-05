# Phase 3H.3B.4 — controlled selective GHCR publication

2026-10-26, Asia/Shanghai. User authorized exactly ONE manual docker-publish run.
Workflow/main: `1ac84b9f2a2ee191586404cf0ca636c1a83d3210`.
Application source: `3e81a17ba3178cad4292e63253f6b6ed80786d52`.
Inputs: `image=api-worker`, `approved_source_revision=3e81a17ba3178cad4292e63253f6b6ed80786d52`.

Run: https://github.com/ragrats1403/clipforge/actions/runs/40295997051
Exactly one dispatch submitted; no retry authorized or performed.

## Actual preflight

Remote/main and local HEAD exactly matched approved workflow SHA. Existing source
contains approved private Mailpit policy; build context uses source checkout and
labels/tags/verifier use application SHA. Selector returns exactly API and worker.
Authenticated browser confirms repository private; prerequisite CI success at
40294067313. No source/workflow change, commit or push made here.

Both API/worker package settings showed private visibility, expected repository
link, inherited access checked and repository Actions role Admin. Both tagged
inventories contained only original 7d39f98 tag, no intended 3e81a17 tag. Workflow
also enforces immutable-tag absence immediately before build/push.

Variables observed: GHCR_PUBLISH_ENABLED=true, GHCR_PRIVATE_CONFIRMED=true,
GHCR_PUBLISH_ACTOR_IDS=91531302; GAR_TRANSFER_ENABLED=false. Gates were already
enabled, so none needed enabling. Actor allowlist, privacy confirmation and GAR
gate must remain unchanged. After this run disable GHCR_PUBLISH_ENABLED only.

Read-only account budgets: Actions and Packages each $0/$0 with paid usage
blocked; included usage alerts On. No spending/payment setting changed.
Deploy/benchmark workflows remain disabled; transfer is manual-only and gated.
No publishing path triggers cloud deployment or transfer.

## Runtime evidence

Single run completed in **9m 8s**, historical workflow result **FAILURE**.
Both builds/pushes and automated verifications passed. Both final per-image
acceptance steps exited1 with ASSOCIATION_REVIEW_PENDING because REST metadata
omitted repository. No build, privacy, authentication, digest or platform failure
occurred. No rerun. Later local manual acceptance does not rewrite this outcome.
Nonblocking warnings: pinned actions target Node20 and GitHub forced Node24.

API evidence artifact12638137609 downloaded from the actual workflow. ZIP
SHA256 `9fe5edca44fe77ff8ad0c3584d7f980a9f8228278879fd14e3832738e3eafe86`
matched GitHub's recorded archive digest. Parsed release-api.json records:
index `sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a`,
AMD64 manifest `sha256:14e34a4f00b04c79b74faf9d5d2d33dc6aaf460b2bda31627431d6d7285d896f`,
source3e81a17, private, authenticated digest pull/manifest/source checks PASS.
Compressed layers317567006 bytes; registry referenced321705451 bytes;
local unpacked980993112 bytes. These are distinct metrics, not billed storage.
REST HTTP200, propertyState=absent, API_ASSOCIATION_INCONCLUSIVE.
Automated checks passed; final API job gate returned ASSOCIATION_REVIEW_PENDING
and exit1. Preserve that historical job failure; do not retry.

The browser download event helper timed out, but the actual ZIP was present in
Downloads and its GitHub checksum matched. This was evidence retrieval only,
not another publishing execution. Extracted evidence stays in ignored audit dir.

Worker evidence artifact12639135585 ZIP SHA256
`a0640c931fe9c136cc5065b862fe161ee2f1bff2c5f523b6eda90b7159f7d2a3`
also matched GitHub's recorded archive digest. Worker index
`sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947`;
AMD64 manifest `sha256:8c8c98f3d7187d4c67cf6375b285237a0cd268a09f1e7fc3da53bb639ea20b6c`.
Source3e81a17, private, authenticated digest pull/manifest/source checks PASS.
Compressed layers476659917 bytes; registry referenced481898365 bytes;
local unpacked1373427175 bytes. REST HTTP200, repository absent,
API_ASSOCIATION_INCONCLUSIVE. API Docker build3m25s; worker build2m56s.

## Genuine post-run association review

Codex inspected the actual settings through signed-in ragrats1403, acting under
the user's explicit authorization. No automatic approval inferred from labels.
For EACH API/worker package the UI showed owner ragrats1403, private visibility,
repository source ragrats1403/clipforge, inherited source-repo access checked,
and clipforge repository Actions access Role Admin. No permissions changed.
Exact source-tag version pages independently showed the artifact index digests:

- API version1446543724, source tag3e81a17, index5d0da529...
- Worker version1446565160, source tag3e81a17, indexf5a87831...

Digest-bound reviews recorded at2026-10-26T09:11:32Z with actual settings links
and this workflow as digest evidence. Sanitized AX receipts and screenshots are
in ignored .deploy-test-3h3b4/. Both raw provider artifacts remain unmodified.
REST field remains absent/INCONCLUSIVE after manual review; it was not relabeled.

Unchanged approved assembler executed:
```text
node scripts/ghcr-release-policy.mjs assemble-mixed private-mail-api-worker .deploy-test-3h3b4 .deploy-test-3h3b4/manual-association.json
```
Actual result **RELEASE_VERIFIED** for all four image acceptance records, using
original verified Web/Migrate evidence/reviews and authentic new API/worker
artifacts plus observed manual reviews. No synthetic registry result used.
Source/API/schema compatibility is the unchanged contract audit and successful
exact-source CI; this does not prove a deployed full-stack runtime.

New local assembled evidence:
`infrastructure/releases/private-mail-api-worker.evidence.json`
SHA256 `90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4`.
It records original workflowConclusion=failure and deploymentAuthorized=false.
All per-image acceptance records are RELEASE_VERIFIED, with mixed exact revisions.
The older committed candidate proposal remains unchanged as prepublication history.
No Google deployment lock or production configuration was modified.

## Gate restoration and retained release

After completion, GHCR_PUBLISH_ENABLED=false was entered. GitHub required fresh
Confirm access; user completed verification directly. Repository variables page
then showed the saved value false. GHCR_PRIVATE_CONFIRMED=true and actor allowlist
91531302 unchanged; GAR_TRANSFER_ENABLED=false unchanged. No further publication
run enabled. Screenshot publishing-disabled.png preserves the saved state.

Private Web version1440624346 remains index
`sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946`.
Private Migrate version1440654052 remains index
`sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2`.
Both source tags remain7d39f98d19874dc97a133ab2e5c0190950d74e04. Original four-image
lock/evidence retained byte-for-byte. GitHub's Latest UI badge denotes most recent
version; no mutable Docker latest tag was introduced.

Final read-only gcloud describe: clipforge-staging **TERMINATED** with unchanged
2026-10-25 start/stop timestamps. No compute action, GAR transfer or deployment.

## Next separately authorized transfer

First prepare/review a schema-v2 release lock against this actual evidence, then
obtain separate commit/push/CI approval. That lock/evidence must exist in the
approved workflow checkout; current main does NOT contain the new local evidence
or a matching lock. No transfer should be attempted with only the old lock.
Future inputs:

- approved_revision: full future reviewed lock/evidence commit SHA after CI;
  not yet known, do not substitute a guessed SHA or current1ac84b9.
- release_lock_file: proposed infrastructure/releases/private-mail-api-worker.lock.json
  (not created or approved in this task).
- approved_evidence_sha256: 90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4
  while these exact evidence bytes remain unchanged.
- image_selection: api-worker.
- GAR_TRANSFER_ENABLED requires separate activation approval; currently false.

Then one separately authorized exact-digest transfer must verify both destination
indexes/platforms/private access. Retain Web/Migrate GAR refs. Runtime blockers
remain Silo S3 compatibility, Ollama alias adoption and private Mailpit/full-stack
acceptance. None was modified or claimed passing here.

Image release acceptance: **RELEASE_VERIFIED**. Historical workflow: **FAILURE**.
Transfer/deployment: **NOT EXECUTED / NOT AUTHORIZED**.
Files created: this report and the new mixed evidence JSON only. Ignored artifacts,
screenshots and reviews under .deploy-test-3h3b4/; downloaded genuine ZIPs remain
in Downloads. No source changes, new commit or push; all prior changes preserved.

## Preserved artifacts and boundaries

Web/Migrate not selected; original verified four-image lock/evidence unchanged.
No GAR transfer, VM start, IAM/network change, PAT/key creation, cloud deployment,
Stripe/MFA/database/volume action. Prior uncommitted documents/receipts preserved.
This report remains local, uncommitted and unpushed.
