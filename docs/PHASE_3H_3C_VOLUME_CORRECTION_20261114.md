# Phase 3H.3C volume/inventory correction â€” 2026-11-14

Scope: offline engineering correction only; no GCE API, startup, guest execution,
deployment, Docker startup, policy change, key registration or volume mutation.
Retained Cloud Shell files were read without guest access. No recovery audit repeated.

## Proven causes and evidence limits

Cleanup compared abbreviated IDs from `docker ps -aq` against canonical 64-character
`docker inspect` Ids. A complete real inventory therefore failed
PRIVATE_CONTAINER_INVENTORY_INCOMPLETE. Prior mocks used identical short fake IDs
and missed Docker's actual contract. This is a proven harness mismatch.

FOREIGN_VOLUME_DENIED occurred after VERIFIED_CREATE for all 12 services.
The private proxy `volumes: !override` removed inherited caddy-data:/data and left
/config unbound. Any image-declared anonymous volume would lack the Compose project
ownership label required by owned_volume. This is a concrete manifest/admission
hazard (historical image mount metadata was not exported), but identifying which
historical volume triggered the rejection is NOT
possible from exported evidence: stages.jsonl retains only the error code, and
residue-inspection.json predates the app daemon and contains no volume metadata.
No historical volume name, labels, mountpoint or UID was fabricated. Root-only
quarantine on the stopped guest remains the source for the exact identity.

Expected current daemon owner: application session 06d7dc85bac21eb1, derived from media session
b1d18195201e90e3; project clip-google-staging. Required named proxy volume identities:
- clip-google-staging_caddy-data, logical label caddy-data, target /data.
- clip-google-staging_private-caddy-config, logical label private-caddy-config,
  target /config.
Both require local driver, no driver options and exact path
/var/tmp/clipforge-media-isolated-06d7dc85bac21eb1/docker-data/volumes/<name>/_data,
with matching Compose project/volume labels and no symlink/path indirection.
Actual historical metadata: unavailable offline, NOT classified as owned.

## Correction

Private manifest explicitly binds both proxy volumes. Offline profile rejects
missing, external or foreign bindings before creation. Guest admission checks
exact configured volume names/logical labels, direct path, local driver/options;
null/missing labels fail closed. Every volume is validated before caller writes
or removes anything; bounded diagnostics retain name/driver/path/ownership labels.
No label rewriting, adoption, pruning or unidentified-volume deletion exists.

Container inventory requests --no-trunc and requires an exact duplicate-free
canonical-ID set plus project/service/image identities across the entire daemon.
Cleanup validates containers and all volumes before non-forced container removal,
then proves absence. Interrupted/incomplete operations cannot yield admission.
Residue inspector reads both deterministic media/application metadata roots and
exports bounded mount identities without environment variables or volume contents.

## Executed targeted validation

- python tests/native/private_volume_inventory_test.py: 11 PASS.
- python tests/native/private_gce_preflight_test.py: 32 PASS, 1 explicit
  LOCAL_CAPABILITY_UNAVAILABLE POSIX-mode skip on Windows (33 total).
- node node_modules/vitest/vitest.mjs run tests/unit/private-gce-profile.test.ts:
  9 PASS, one file.
- python -m py_compile scripts/private-gce-residue-inspect.py
  tests/native/private_gce_guest.py: exit 0.
No Linux native security acceptance claimed; S2D remains unchanged.

## Source-bound continuation and remaining prerequisite

External candidate: D:/CodexData/clipforge-volume-correction-20261114/.
Source SHA256 manifest, candidate ZIP and zero-authority plan prepared. Old grants
stay consumed. Historical image IDs are retained as verification expectations,
not permission to trust mutable cache. Do not replay import or all-service create.
First authorized native action must inspect retained app container MountPoints
and volume metadata with one pinned IAP transport and original fail-closed policy.
Unidentified volumes remain untouched and quarantine remains unadmitted. If root
metadata is missing, ambiguous or foreign, stop and retain diagnostic causes.

Images may be reused only after exact digest re-verification and authoritative
quiescence/cache admission; created containers are evidence, not a reusable cache
receipt. Proxy's changed mounts require planned recreation after all attached
volumes are identified; do not start the old proxy under the corrected manifest.
Other containers require exact image/config/mount/network/TLS reconciliation;
expired TLS requires fresh protected configuration. Never skip these checks just
because creation previously passed. Existing media VFS/XFS/seccomp/Landlock,
256MiB/16-task security, no restart, bounded STOP and cleanup reserve are unchanged.

Readiness: offline correction and bounded reconciliation candidate READY;
full native deployment NOT READY until exact retained volume identity and ownership
are proven. No fresh native/deployment authority exists. Request a fresh bounded
one-start session for reconciliation, at most one temporary OS Login key if needed,
existing private staging and pinned IAP; <=3h termination, <=$1, independent STOP,
no restart or persistent transition. Deployment continuation must be explicitly
included and is conditional on all ownership/admission gates passing.

Remaining video route: ownership/quarantine admission -> cache/container/config
reconciliation -> DB/storage initialization -> broker/app/model readiness -> normal
registration/MFA -> real upload -> Whisper/Qwen3:8B -> rendering/captions -> download
and lineage validation -> independent cleanup/STOP proof. Full E2E NOT_ACCEPTED.

## Task file inventory

Modified: tests/native/private_gce_guest.py;
tests/native/private_gce_preflight_test.py; scripts/private-gce-residue-inspect.py;
scripts/private-gce-profile.mjs; infrastructure/compose.private-gce-e2e.yml;
tests/unit/private-gce-profile.test.ts; docs/PROJECT_STATE.md;
docs/CODEX_HANDOFF.md; docs/CLOUD_E2E_ACCEPTANCE.md.
Created: tests/native/private_volume_inventory_test.py; this report.
External created: continuation-plan.json, source-manifest.json,
continuation-source.zip, backup-manifest.json. Existing backups untouched.
