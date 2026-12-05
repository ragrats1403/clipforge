# Phase 3H.3B.7 — mixed-release recovery preflight

2026-10-27, Asia/Shanghai. **Stopped before VM startup: existing model-profile
validator rejects the required valid Ollama alias.** The one controlled VM start
authorization was not consumed. No deployment, container or cloud mutation.

## Confirmed blocker

Read existing recovery, private-mail and transfer reports, preparation lock,
post-transfer evidence, Compose overlays and offline validators before changes.
`scripts/staging-model-profile.mjs` hard-codes the experimental profile model to:

```text
clipforge-qwen3:4b-q4_K_M-sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0
```

Its tag has81characters. Prior pinned-runtime source audit and actual cloud
`ollama cp` rejection establish an80-character limit. The recorded proposed
replacement is:

```text
clipforge-qwen4b-q4km:sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0
```

Its tag has71characters and retains the entire exact approved artifact digest.
An actual focused Node execution constructed this proposed environment with
unchanged profile, digest, memory limit and Ollama runtime, then invoked the
existing `validateStagingModelProfile`. It rejected with:
`Staging model profile identity mismatch`.

The checker compares SEMANTIC_MODEL to the hard-coded original using strict
equality. `validateStagingEnvironment`, inventory and rendered Compose validation
all reuse it. The optional4B environment template also retains the81-character
tag. A runtime-only rename would fail the mandated offline validation and create
a mismatch with recorded processing lineage. Keeping the old alias cannot fix
the provider's actual rejection. No silent alias substitution, validation bypass,
8B fallback, prompt change or model replacement was performed.

This phase prohibits unapproved source changes and explicitly requires stopping
before VM startup when a critical offline check fails. A narrow reviewed
configuration/validator correction is needed before deployment can proceed.
The preparation validator's deploymentAuthorized=false is intentionally an
offline/non-authorizing result, not itself proof a new committed lock is required.
No unsupported claim of a separate commit gate was made.

## Executed checks

1. Focused `node --input-type=module -e` assertion importing the actual
   STAGING_MODEL_PROFILES and validateStagingModelProfile: PASS as a reproduction
   of the blocker;81-character existing tag,71-character proposed tag, expected
   exact rejection. This is NOT successful proposed-configuration validation.
2. `node scripts/validate-staging-release.mjs --lock-file
   infrastructure/releases/private-mail-api-worker.lock.json --evidence-file
   infrastructure/releases/private-mail-api-worker.evidence.json`: PASS,
   PREPARATION_VALIDATED, four images, deploymentAuthorized=false. This checks
   unchanged historical GHCR preparation evidence, not runtime acceptance.
3. Git diff against HEAD for model-profile script, environment validator and
   committed mixed lock/evidence: unchanged. All prior uncommitted work retained.
4. Authenticated Cloud Shell read-only gcloud instance describe and
   instance/disk/address inventories: completed successfully. Exactly one VM,
   `clipforge-staging`, e2-standard-4, **TERMINATED**. Existing boot disk
   clipforge-staging attached, disk READY,100GB. Zero reserved addresses.
   LastStart2026-10-25T09:56:55.896-07:00 and
   LastStop2026-10-25T10:21:57.694-07:00 unchanged from prior phase.

No restart or shutdown operation was needed. Incremental VM uptime0seconds;
incremental compute estimate$0. Retained disk/registry storage costs continue.
No new billing usage measurement; prior $299.95 trial balance is historical,
not a new balance check. No paid upgrade, resource creation or IAM change.

## Release and unexecuted acceptance

The actual previous transfer receipt40397904883 and four-image manifest were
read, not rewritten. New API digest:
`sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a`.
New worker:
`sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947`.
Retained Web:
`sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946`.
Retained Migrate:
`sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2`.
No digest changes, new transfer, image release or GitHub workflow.

Fresh authenticated registry verification, complete cloud security/budget/trial
preflight, final post-transfer deployment configuration, Compose/Caddy validation,
VM volume inspection and backup verification were not completed after the
mandatory model gate failed. Prior registry verification remains explicitly prior
evidence. No new deployed or runtime-verified manifest was fabricated.

Silo candidate remains the previously audited PGSTY release index
`sha256:2636fc4155d9a7e41ff58cdb65ddd13ba9304e67184e13c25bc5cb34016269d7`.
Its documented AGPL licensing and compatibility review are prior evidence, not a
new review or runtime pass. S3/multipart/presign/persistence checks NOT RUN.
Private Mailpit/API/worker policy and approved image work remain preserved;
cloud sink delivery, auth/MFA and container health NOT RUN. No email sent.
One-video pipeline, Whisper/Qwen/FFmpeg, credit accounting, resource/latency/OOM
measurements NOT RUN. No customer or canonical database access.

| Area | Classification | Evidence limit |
| --- | --- | --- |
| Mixed GAR deployment | BLOCKED | Required complete configuration cannot pass existing model gate |
| Silo storage | PARTIAL | Prior candidate audit; runtime not tested |
| Qwen3:4B configuration | BLOCKED | Shorter alias rejected by actual approved validator |
| Private Mailpit | PARTIAL | Existing reviewed image/policy; no cloud runtime acceptance |
| API and Worker | PARTIAL | Images transferred previously; not started this task |
| End-to-end video processing | NOT TESTED | Startup preflight stopped |
|16GiB resource feasibility | PARTIAL | No complete-stack workload measurement |
| Cost safety | READY for this attempt | VM stayed TERMINATED, no new compute runtime |

## Smallest next correction for separate review

Update only the experimental4B profile's exact expected alias, matching optional
environment template and targeted model-profile tests/documentation. Preserve
full model digest, runtime digest, quantization,4096 context, memory limit,
fingerprints/prompts, strict schemas, retries and8B default. Re-run existing
profile/environment/inventory/Compose negative and positive cases. Establish
the reviewed post-transfer deployment manifest without rewriting historical
preparation evidence. Reassess whether repository commit/CI approval is needed
before continuing; do not assume this task authorizes a source push.

Then re-run ALL mandatory cloud/release/security/persistence/offline preflights
before using a controlled startup authorization. No VM should be started merely
to discover this known offline configuration failure again.

## Modified files

- New docs/PHASE_3H_3B_7.md only in repository-visible work.
- Ignored .deploy-test-3h3b7/ safe status/scan evidence.

No source, configuration, historical release lock, model, credential, database,
volume or cloud setting changed. No commit or push.
