# Phase 3H.3B.6 — controlled two-image GAR transfer

2026-10-27, Asia/Shanghai. User authorized exactly ONE new manual transfer run,
not deployment. Approved workflow/main revision:
`df4f1de25013cbb4269546260cf8b571b9b11c37`.

Approved inputs:
```text
approved_revision: df4f1de25013cbb4269546260cf8b571b9b11c37
release_lock_file: infrastructure/releases/private-mail-api-worker.lock.json
approved_evidence_sha256: 90c73603932e51d5968e9a716f57441a29c25712739c6e5d556fa144fab261b4
image_selection: api-worker
```

## Verified preflight

Remote main and local HEAD equal the approved SHA. Authenticated GitHub confirms
PRIVATE repository ragrats1403/clipforge and CI40392503010 SUCCESS (4m9s).
Committed v2 lock exists; original release and reviewed evidence unchanged.
Actual evidence hash matches90c73603... exactly; unchanged validator returns
PREPARATION_VALIDATED, four images, deploymentAuthorized=false.
API/worker source3e81a17 and genuine RELEASE_VERIFIED evidence/manual reviews
retained. Their private GitHub version pages independently show exact digests:

- API: sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a
- Worker: sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947

GitHub variables before activation: GAR_TRANSFER_ENABLED=false,
GHCR_PUBLISH_ENABLED=false. Workflow remains manual-only with the existing exact
repository/actor/main controls, ephemeral GITHUB_TOKEN and WIF, no compute path.

Read-only cloud preflight ran gcloud describe/get-iam-policy/images-list calls.
Existing registry is Docker, immutableTags=true; no allUsers or
allAuthenticatedUsers bindings in repository or project IAM. Existing active
WIF provider condition EXACTLY matches approved repository1429269280,
owner/actor91531302, ragrats1403/clipforge, main, workflow_dispatch and exact
transfer-staging-images.yml workflow_ref. No IAM change.
Twelve existing manifest inventory entries; approved retained Web/Migrate digests
present; new API/worker digests absent. Repository sizeBytes unavailable through
that describe response; do not invent storage bytes from missing fields.
VM clipforge-staging is TERMINATED. No compute or database action performed.
Google Console shows active Free Trial, $299.95 remaining,89days and expiry
January24,2027. A separate rounded panel shows $0/$300 used; rounded/delayed
billing is not evidence of zero prior cost. No billing upgrade.

## Gate and execution state

Entered GAR_TRANSFER_ENABLED=true, but GitHub requires fresh Confirm access.
User asked to verify directly in GitHub, not disclose credentials in chat.
Saved gate state is not yet confirmed. **Zero new transfer runs dispatched**;
the single-run authorization is unused. Publishing remains disabled. No source,
validator, workflow, digest, IAM or permission modifications to pass preflight.

Workflow URL/result, actual destination verification, gate restoration and final
release manifest remain pending execution. Do not call new images transferred.
Existing four-image rollback release and Web/Migrate remain unchanged.

Local evidence under ignored .deploy-test-3h3b6/; earlier documentation and audit
work preserved. This report is uncommitted/unpushed. No deployment lock change,
new release commit, cloud resource creation, Silo/Ollama/Mailpit activation,
Stripe/MFA change or protected database access.

## Completed authorized execution (supersedes the pending state above)

User completed GitHub Confirm access. Saved `GAR_TRANSFER_ENABLED=true` was
read back, while `GHCR_PUBLISH_ENABLED=false`. Dispatched exactly ONE new run
with the four approved inputs and main at the approved full SHA:

https://github.com/ragrats1403/clipforge/actions/runs/40397904883

Result: **SUCCESS**, total **1m 18s**, transfer job **1m 12s**. No retries or
additional workflows. Actions history shows this run immediately after the
previous approved CI run40392503010. Existing first transfer40169363865 remains
unchanged. No build or GHCR publication occurred.

Private repository/package checks passed for all four source packages. REST
association is INCONCLUSIVE for each (repository field absent); genuine locked
manual association reviews remain the evidence, without new fabricated reviews.
Existing WIF authentication, ephemeral GitHub token authentication, source
config/index validation, two-image preserve-digests copy and destination digest
reads succeeded. Ephemeral registry credential cleanup and auth post-cleanup
passed. No PAT, service-account key, IAM or federation modification.

Downloaded workflow receipt artifact12688415031 (757-byte ZIP). Its SHA-256
matches GitHub's displayed artifact digest exactly:
`56a083daaa1ecbce533d20c6a6c353f8179bcad9706416cc1f9f7e86d0423796`.
Receipt reports MIRROR_VERIFIED and exactly two EXACT_DIGEST_VERIFIED images.
Archive contained only artifact-registry-transfer.json; extracted to ignored
audit directory, not arbitrary archive paths.

## Independent destination verification

Authenticated Cloud Shell read-only registry GETs verified raw OCI index,
AMD64 child manifest and configuration blob hashes independently for ALL FOUR
images. Verified linux/amd64, exact platform digests, source repository label
and each image's own source-revision label. Access token stayed in process
memory; no credentials printed or saved. This was metadata/config integrity
verification, not an application runtime or full layer-download test.

Destination prefix:
`us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images/`

| Image | Exact source AND destination OCI index digest | Source revision | Result | Compressed AMD64 layer bytes |
| --- | --- | --- | --- | ---: |
| clip-web | sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946 | 7d39f98d19874dc97a133ab2e5c0190950d74e04 | RETAINED_VERIFIED | 96,823,344 |
| clip-api | sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a | 3e81a17ba3178cad4292e63253f6b6ed80786d52 | TRANSFERRED_VERIFIED | 317,567,006 |
| clip-worker | sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947 | 3e81a17ba3178cad4292e63253f6b6ed80786d52 | TRANSFERRED_VERIFIED | 476,659,917 |
| clip-migrate | sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2 | 7d39f98d19874dc97a133ab2e5c0190950d74e04 | RETAINED_VERIFIED | 183,706,562 |

Full destination references, platform digests, actual workflow receipt and
per-image verification are recorded separately in
`infrastructure/releases/private-mail-api-worker.gar-transfer.json`.
Original preparation lock/evidence remains byte-for-byte unchanged, including
historical publication failure and pending fields. New evidence does not rewrite
history or claim deployment.

New image compressed layer sums total794,226,923bytes; all four sum1,074,756,829.
These are OCI AMD64 compressed layer descriptor sizes, NOT measured uploaded
network bytes, unpacked disk size or deduplicated billed registry storage.
Repository describe has no sizeBytes value; actual billed storage unavailable.
Inventory grew from12 to18 manifest entries (two new indexes plus their platform
and attestation entries). Old API/worker indexes and tags remain present; retained
Web/Migrate and entire original four-image rollback baseline were not modified.

Post-copy read-only IAM checks confirm no anonymous bindings in repository or
project and immutable tags enabled. Final compute describe again reports
clipforge-staging in us-central1-a **TERMINATED**. No start/restart or deployment.
Trial console observation: $299.95 remaining,89days, January24,2027 expiry;
billing reporting may lag. No paid billing upgrade.

## Final controls, limitations and next phase

Immediately after completion saved `GAR_TRANSFER_ENABLED=false` and verified
readback; publishing remains false. No unexpected workflow execution observed.
Ignored screenshots: transfer-success.png and gates-disabled.png under
.deploy-test-3h3b6/. No temporary credentials included in local report/manifest.
One GitHub warning: pinned Node20 actions forced onto Node24; nonblocking and
no action changes authorized here.

Classification: **TRANSFER_VERIFIED**. Both new images and the four-image mixed
destination release pass registry acceptance. **NOT DEPLOYED; NOT RUNTIME_VERIFIED**.

Remaining prerequisites require separate controlled recovery authorization:
1. Review VM state, isolated storage/backups, retained configuration and rollback
   plan before approving any start.
2. Validate/fix Silo S3 runtime compatibility; do not infer it from unit tests.
3. Adopt and verify the approved valid Ollama revision alias and model identity
   without replacing the model baseline.
4. Apply reviewed private-staging Mailpit opt-in/internal endpoint/recipient
   restrictions with no external ports, using the verified API/worker images.
5. After separate approval, update deployment inputs to verified GAR digests,
   preserve volumes/keys, then run health/auth/MFA/storage/mail and safe runtime
   acceptance. Keep the old four-image release for application rollback.

No new unit/integration/build/media suites run: application/tooling code unchanged;
this phase executed actual registry workflow and independent read-only checks.
Local release validator passed unchanged. Documentation and new evidence only,
uncommitted/unpushed; prior uncommitted work preserved.

Final checks: Gitleaks scoped to both touched reports and the new destination
manifest **PASS, no leaks**; git diff --check **PASS**; all three original release
lock/evidence files unchanged against HEAD; HEAD remains df4f1de. An initial scan
flagged the known application Git SHA in a duplicated raw API tag URI as a generic
API key. Kept the authentic raw receipt unchanged in ignored audit storage and
referenced its checked artifact hash instead of embedding redundant raw tag
metadata in the normalized digest-based manifest. No scanner exception or rule
change. Reports contain no runtime credentials. No new commit or push.

Files created/modified this phase:
- docs/PHASE_3H_3B_6.md (new)
- docs/PHASE_3H_3B_5.md (append outcome)
- infrastructure/releases/private-mail-api-worker.gar-transfer.json (new)
- Ignored .deploy-test-3h3b6/ audit receipts/screenshots/verification files.
