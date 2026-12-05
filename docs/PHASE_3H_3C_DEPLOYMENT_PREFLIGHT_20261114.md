# Phase 3H.3C — complete offline deployment preflight, 2026-11-14

Result: OFFLINE PREFLIGHT PASS. Source-bound candidate ready for a conditionally
authorized native run; native cache ownership/readmission and runtime E2E remain
unaccepted. No cloud operations, VM startup, Docker daemon startup, image rebuild,
resource admission/removal or persistent infrastructure change occurred.

## Complete configuration

Rendered the five current Compose overlays using existing Compose5.5.1 config
only, with an explicit protected env file. No production .env was read. Removed
inactive profiles/build/env-file metadata for immutable runtime use; applied the
same reviewed common-environment binding, baked migrator path and offline Whisper
setting as the native guest. This also caught the Google overlay's fixed queue
namespace differing from the fresh isolated namespace; API/worker/migrator now
agree through the existing guest normalization before preflight.

Validated the actual protected payload and a simulated native normalization:
all12 exact services, ten named volumes, complete mount sets, two internal
networks including existing private-mail isolation, dependency graph/conditions,
initializer commands, readiness definitions, immutable image identities, existing
resource limits, isolated database/storage/queue consistency, single-job settings,
private inference/broker endpoints and privilege/port restrictions.

The complete validator is shared by mandatory pre-start admission and the actual
effective guest configuration. Its module and contract are included in the guest
packet. Caddy has explicit /data and /config named volumes; its config-file bind
is readonly with host-path auto-creation disabled. Caddyfile is byte-identical to
preserved operator source; prior private TLS/web/static/metrics PASS is reused.
Runtime Caddy health is still a native acceptance step.

Prisma retains exact migrator config45c6cf95ae1576cabbf00336779f288cd516e8a0bc1ff8fd6c1df7e14b804424.
Verified the unchanged application archive digest/size and inspected its migrator
config: Linux/AMD64, USER node, migrate deploy CMD and the baked OpenSSL3 engine
path. Reused the digest-bound actual-image proof:24 migrations applied and safe
second execution. Migration SQL source hashes remain unchanged. No migration test
or engine download/import investigation was repeated.

MinIO initializer executable presence was checked in the exact retained image
69b2ec208575b69597784255eec6fa6a2985ee9e1a47f4411a51f7f5fdd193a9:
config digest and all9 uncompressed layer DiffIDs verified; sh/minio/mc/curl
members found. Existing initialization command remains unchanged.

The native guest additionally checks the running Whisper image, project/service,
canonical container and owned network before probing its private TCP endpoint.
This is an availability check, not accepted inference. Real Whisper and Qwen
inference, broker/media execution and playable-MP4 acceptance still require the
single native video workflow; S2D policy and tests were not changed or repeated.

## Session TLS and focused validation

Reused leaves no longer covered a full3h session. Prepared new task-local EC P-256
material with the same encrypted CA-key handling,72h CA/48h leaves and byte-identical
role extensions: serverAuth+exact frontend/broker DNS, clientAuth+same worker URI.
Original PKI files were not overwritten or deleted. No system trust store changed.
The new worker fingerprint and protected payload SHA are bound to deployment.json
and candidate.manifest.json. Full preflight checks CA/signatures, roles/hosts,
private-key pairs, worker pin and at least11000s remaining validity before start.

Executed focused checks:
- pnpm exec vitest run tests/unit/private-gce-deployment.test.ts:34 PASS, including
  all12 changed-image negatives, missing/duplicate/foreign mounts, dependencies,
  initialization, health gates, database/storage/queue drift, quota drift,
  privilege/public exposure, public broker/inference and mail-network cases.
- python tests/native/private_cache_inventory_readonly_test.py:7 PASS. Covers
  complete/foreign/missing/duplicate/interrupted/changing inventory, image mismatch,
  explicit empty media inventory, canonical attachment graph and Whisper identity.
- python tests/native/private_operator_compose_test.py:4 PASS, affected prior helper.
- Actual protected complete pre-start helper PASS; native-normalized projection PASS;
  TLS actual payload PASS plus four pin/key/role/expiry negative cases PASS.
- OpenSSL issuance verification:3 role positives,3 wrong-role negatives and2 wrong-host
  negatives PASS. Python compile checks PASS.
- Existing six operator authorization/deadline tests PASS for the source-bound
  adapter; unchanged compiled artifact/test proof reused during final repackaging.

## Strict read-only native inventory

Prepared separate source-bound contracts for application OverlayFS and accepted
media VFS. The client starts no daemon and supports only HTTP GET against an
already-owned Unix socket after root/authority/PID/config/data-root checks.
It captures full stable canonical container/image/volume metadata and attachments;
checks exact image IDs, local drivers/options/labels/direct mountpoints; and rejects
foreign, unknown, incomplete or changing graphs. Missing Volumes differs from an
explicit empty Docker response. Application pre-creation expectation is zero
containers and the three retained model volumes; media expects zero containers
and zero volumes. Unexpected resources are recorded/denied, never adopted/deleted.

No cache markers or contents are written. Unproven ownership exits nonzero.
Even complete ownership returns admissionAuthorized:false and quiescenceAccepted:false:
forensic shutdown and independent quiescence proof remain separate prerequisites.
Native inventory was NOT RUN on Windows or against GCE. Last confirmed VM state
remains the previous report's TERMINATED evidence; no live cloud state is claimed.

## Candidate and next action

Artifact: D:/CodexData/clipforge-deployment-preflight-20261114/deployment-candidate.zip
427174bytes, SHA256:
14ebf3769a1553ff528dbec35c2e0bde5f70a3196a8c5f3814b2d2f60a9d9316.
All78 source files and all packaged artifact hashes verified after packaging.
Includes root-layout source, source-bound adapter, code manifest, deployment and
both inventory contracts, checks/proofs and README. Excludes private payload,
private keys, authorization, access tokens, images and model weights.
Protected input: D:/CodexData/private/clipforge-deployment-candidate-20261114-fresh/.
Runtime policy remains unchanged, including256MiB/16PIDs and VFS/XFS isolation.

Exact remaining blocker: native ownership and quiescence/readmission of both
quarantined caches. Offline checks cannot establish that proof. Minimum next grant
is ONE bounded startup of the existing VM, inventory-first and deployment/E2E only
if proof passes, all within the same session. Retain live billing/safety preflight,
$1 ceiling, temporary OS Login/IAP/private GCS, independent external STOP and native
STOP/termination confirmation; no second startup, IAM/firewall change, public
exposure or continuous staging. Existing stricter10500s/10100s/10800s safeguards fit
the previous3h/2h50m/3h10m maximum envelope. This document renews no authorization.

HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 and index SHA256
332b21107840fe46a1c7b1f48e288bf9722c4b78e65cf3e96c0725727c757f9b unchanged.
Original backups, API/web formatting, source images and model caches preserved.
New index backup, source/artifact manifests and protected inputs retained externally.

Files changed/created:
- infrastructure/compose.private-gce-e2e.yml
- infrastructure/private-gce-deployment.contract.json (new)
- scripts/private-gce-deployment.mjs (new)
- scripts/prepare-private-gce-candidate.py (new)
- scripts/private-gce-cache-inventory.py (new)
- scripts/private-gce-control.py; tests/native/private_gce_guest.py
- tests/unit/private-gce-deployment.test.ts (new)
- tests/native/private_cache_inventory_readonly_test.py (new)
- This report (new), docs/PROJECT_STATE.md, docs/CODEX_HANDOFF.md,
  docs/CLOUD_E2E_ACCEPTANCE.md.
External only: render/TLS/initialization/preflight receipts, protected TLS/input
copies, candidate package/manifest/source snapshots, packaging helpers and index
backup. No credentials or generated binaries were added to Git.