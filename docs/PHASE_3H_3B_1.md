# Phase 3H.3B.1 — targeted recovery preflight

2026-10-26, Asia/Shanghai. **Stopped before cloud restart: private test SMTP
conflicts with the verified application's explicit production policy.**
The request requires approval before an application-source/new-image change.
No application change, VM start, image publication or cloud mutation performed.
Earlier documentation/evidence and the existing disk are preserved.

## Current provider state — read-only verified

CloudShell reconnected and authorized for normal existing credentials. Project
`inspiring-tower-423517-i6`: exactly one `clipforge-staging` VM, **TERMINATED**,
existing100GBpd-standard diskREADY, zero reserved addresses. LastStart/LastStop
timestamps unchanged from3H.3B. No additional infrastructure appeared in these
instance/disk/address inventories. No disk/volume deletion or database access.
GoogleConsole currently shows FreeTrial,$300credit/$0used and expiryJanuary24,2027.
This delayed billing display is not proof prior usage was free.
New VM runtime in this task: **0seconds**; incremental compute estimate$0.
Existing retaineddisk~$4/month before allowances and registry storage continue.

## MinIO failure and Silo candidate

Prior actual VM Docker response was HTTP401UNAUTHORIZED for HEAD of
`quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`.
This establishes denied pull/access at that registry, not image deletion or an
ArtifactRegistry/IAP role defect. No repeated Quay retries or IAM expansion.

Reviewed official [October18 release](https://github.com/pgsty/silo/releases/tag/RELEASE.2026-10-18T00-00-00Z),
[publisher download guidance](https://silo.pgsty.com/download/),
[component compatibility](https://silo.pgsty.com/compatibility/versions/),
[compatibility boundary](https://silo.pgsty.com/compatibility/) and
[license](https://silo.pgsty.com/about/license/).
Publisher is PGSTY, maintained MinIO fork, source0cd388c666f82; software
AGPL-3.0-or-later. Its official four-component stack is supported, while upstream
MinIO/MC compatibility is best-effort. The release documents authorization,
object-metadata/recovery and multipart-related fixes; this review is not a full
vulnerability scan or blanket production security certification.

Selected **candidate, not deployed/accepted**:

- `docker.io/pgsty/silo@sha256:2636fc4155d9a7e41ff58cdb65ddd13ba9304e67184e13c25bc5cb34016269d7`
- Release tagRELEASE.2026-10-18T00-00-00Z.
- LinuxAMD64 manifest `sha256:706e0d419d23bdab663486044165fb4de1ee6b82885a8637b2935216fb2286ec`.
- DockerHub actual HTTP200. Raw index hash matched official release digest and
  Docker-Content-Digest header. AMD64 manifest and config hashes independently
  verified. Configplatformlinux/amd64; emptyUSER (defaultroot), entrypoint
  `/usr/bin/docker-entrypoint.sh`; compressedlayers56,603,958bytes.
- Registry authorization token was public read-only, memory-only, never logged
  or persisted. No PAT/Googlecredential used for DockerHub.

Future staging overlay should replace only minio/minio-init image references,
retain serviceDNS `minio`, existingS3endpoint/bucket/credentials and minio-data
volume, and publish no ports. Standard image bundles shell,curl andmcli with
mc compatibility alias. Readiness should use documented MinIO-compatible health
endpoint and authenticated bucket check. Inspect actual retainedvolume ownership
before any migration; no ownership mutation was performed now. Rootdefault is
observed image metadata, not a claim nonroot conversion has been validated.

Silo runtime put/get/list/delete/SHA256, multipart, signedURL/tamper, restart and
graceful-shutdown tests are **NOTRUN**. Existing
`tests/integration/storage-compatibility.test.ts` covers applicationclient private
object operations and signed URLs but is hardcoded to disposable localhost9000
fixtures. Its prior MinIO results do not prove Silo compatibility. A dedicated
allowlisted Silo fixture/endpoint and multipart coverage remain required; no
canonical/stagingdata must be used for destructive contract tests.

## Ollama exact root cause

Reviewed the pinned runtime's [name validator](https://raw.githubusercontent.com/ollama/ollama/v0.40.11/types/model/name.go).
It permits **80characters maximum per tag**. The rejected alias has15characters
in its model part, **81 in its tag**,97total. Its character syntax is otherwise
valid; the tag exceeds the limit byone. This agrees with the prior actual
`ollama cp` destination-invalid response. It was not a missing weight or digest
mismatch; prior source-artifact digest and standalone inference passed.

Proposed syntax-only candidates, **not adopted or runtime-validated**:

- User example `clipforge-qwen4b:staging`, but a mutable generic tag alone must not
  remove model revision identity from processing fingerprints.
- Prefer a valid revision-bearing alias, e.g.
  `clipforge-qwen4b-q4km:sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.
  Its tag is71characters, below80; full approved digest and quantization remain
  represented. ActualOllamacopy and `/api/tags` equality must pass before adoption.

Reason: semanticRankingFingerprint and finalSelectionFingerprint include the
model string. The alias originally encoded revision deliberately; retaining only
`staging` plus an unused deployment variable would weaken cache/model lineage.
No prompt, fingerprint algorithm, weight, source model, quantization, retry,
context4096 or local8Bbaseline changed. Existing runtime/model-profile files
remain untouched until an approved actual-validation session.

## SMTP policy blocker and precise approval boundary

Application `packages/config/src/index.ts` explicitly rejects production
EMAIL_PROVIDER other than smtp and local/Mailpit SMTP_HOST values. It requires
Secure sessioncookies and production HTTPS independently. The application SMTP
schema itself does not require authenticated/TLS SMTP for every host: secure is
a boolean and credentials are optional. Do not overstate that contract.

The reviewed Google staging validator is stricter: SMTP_SECURE=true,port465,
non-placeholder hostname and user/password required. The Nodemailer transport
uses normal certificate verification and suppliedauth, without a configurable
insecure verification bypass. `tests/unit/auth-security.test.ts` explicitly
asserts production SMTP_HOST=mailpit is rejected; this test passed in this run.

A private Mailpit service renamed only to evade the hostname rejection is not an
acceptable fix. Changing NODE_ENV, using test-smtp underproduction, disabling
TLSverification or weakening MFA/session/emailverification is also rejected.
No fake/external SMTP credentials or provider registration was introduced.

**Proposed next reviewed source scope, not implemented:** explicit private-staging
mail-sink policy separated from ordinary production, defaultdenied outside that
deployment tier; require SMTP_TLS/auth and certificate verification, a dedicated
internal-only Mailpit service, no publishedSMTP/UIports, no forwarding/relay,
disposable test identities and auditably private operator inspection. Normal
production must retain its existing Mailpit rejection. Preserve all session,
MFA/emailverification and durable notification contracts. Add negative tests for
attempts to enable the sink in normalproduction and expose/relay mail.

This requires a narrowly reviewed application/config change and separately
approved updated application images before cloud deployment. Those changes and
images are outside this task's current authorization. Alternatively, an already
authorized real secure SMTP endpoint meeting current policy can unblock without
this exception; credentials must be supplied securely outside chat/Git.

Following the explicit stop condition, no recovery overlay was applied and the
single authorized VM restart was **not consumed**. No unit pass is represented
as Mailpit/runtime acceptance.

## Executed offline verification

`pnpm exec vitest run tests/unit/auth-security.test.ts tests/unit/storage-signing.test.ts tests/unit/staging-model-profile.test.ts tests/unit/google-staging-safety.test.ts --exclude '**/.deploy-test-*/**'`:
**66passed,0failed,0skipped**: auth4,storage-signing2,model-profile34,staging26.
These verify current contracts; old model-profile tests do not prove the invalid
alias works, and storage-signing unit tests do not prove Silo runtime behavior.

`pnpm typecheck`: PASS. `pnpm lint`: PASS.
`node scripts/validate-staging-release.mjs --evidence-file infrastructure/releases/staging-7d39f98.evidence.json`:
PREPARATION_VALIDATED, fourimages, deploymentAuthorizedfalse. Source and GAR
release evidence/digests unchanged. Registryindex/manifest/config integrity probe
PASS against actual DockerHub. YAML/env changes were not applied; no new schema
success claimed. Storageintegration, cloudprovideralias, internalMailpit,
applicationhealth, resourcebenchmarks and upload-to-render are **NOTRUN** here.
No broader builds/integration suite rerun because source/images unchanged and
the safety prerequisite failed. Final document secret/diff checks recorded at
handoff; no application source or cloud configuration modified.

| Area | Current task classification |
|---|---|
| Storagecompatibility | PARTIAL — candidateverified; runtime contracts NOTRUN |
| Qwen3:4Bconfiguration | PARTIAL — exactcause identified; validalias adoption pending |
| API/workerstartup | BLOCKED — current production mail policy and absent permittedSMTP |
| Privatefullstack | BLOCKED — do not restart before approved prerequisites |
| End-to-endclip | NOTTESTED |
| Memory/CPUfeasibility | PARTIAL — prior standalone4Bprobe only; no new fullstack result |
| Costsafety | READY — VM remainsTERMINATED;0newcompute runtime |

## Modified files

New documentation only: `docs/PHASE_3H_3B_1.md`.
Ignored audit helper/receipt: `.deploy-test-3h3b1/silo-preflight.mjs` and
`.deploy-test-3h3b1/silo-preflight.json`. No actual credential persisted.
All preexisting uncommitted documentation/release receipts retained unchanged.
No commit,push,newimage,VMrestart,volumechange,Stripeoperation or canonicalDBaccess.
