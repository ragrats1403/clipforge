# Phase 3H.3C — Prisma native continuation, 2026-11-14

Final: native Prisma NOT_RUN; application startup FAIL before container creation;
full video E2E NOT_ACCEPTED. One start consumed; no starts remain. VM TERMINATED,
original7200s STOP/no restart restored; temporary OS Login key count0 and owned
private staging independently404. No persistent mode authorized.

## Native result and root cause

The corrected migrator was imported successfully and its immutable engine contract
bound successfully. Exact migrator config:
`sha256:45c6cf95ae1576cabbf00336779f288cd516e8a0bc1ff8fd6c1df7e14b804424`.
Engine commit `0edf323efd1d98336f3f0a68684b56f689b900d3`, SHA256
`29557c21d47da6f1695ec1a747cb6c607dade5e44e8b3e4fa687bd4dc226956d`.
All four expected application image IDs were verified on the native daemon.
No unchanged image rebuild, S2D retest or Prisma version change occurred.

At10:19:37.890Z, configuration validation failed with COMMAND_FAILED_NODE before
container creation. Child stderr was redacted. Re-executing the same validator on
that actual protected operator payload in Cloud Shell reproduced the exact fixed
code PRIVATE_PROXY_NAMED_VOLUME_REQUIRED. The prepared payload had been cloned
from an older protected configuration and lacked Caddy's required named /data and
/config mounts. Existing pre-start admission tested operator fixtures and source
integrity but did not validate the actual protected Compose payload. This was a
preparation error, not a failed Schema Engine or S2D boundary.

No container was created in this run. No migration, database initialization,
application health gate, upload or video-processing stage ran. Previous S2D,
volume-ownership and container-creation acceptance remains historical evidence;
it does not accept this run's startup or full E2E.

## Quarantine and cleanup

The retained-state admission before deployment found zero containers, all three
original Docker/containerd units masked, no private Docker/model/database
processes, no private mounts/loops, and22,109,007,872bytes free. Only unrelated
read-only snap loops remained. No resource was adopted or removed at that gate.

On configuration failure, cleanup required the complete post-creation volume
inventory, including volumes not yet created, and returned
PRIVATE_VOLUME_INVENTORY_INCOMPLETE. The guard failed closed. It was not relaxed.
All four daemon processes exited0 without forced signals. TLS copies and the
protected guest Compose file were scrubbed; global mappings stayed unchanged.
No new private XFS mount/loop had been created. Cache/root evidence is retained
in quarantine; quiescent admission markers were not restored. No unidentified
volume was removed, adopted, overwritten or relabeled.

The independent controller stopped the VM on that failed cleanup admission.
A second startup or a deployment retry was not attempted.

## Offline correction completed after STOP

The protected corrected operator payload now explicitly includes the already
reviewed Caddy volumes caddy-data:/data and private-caddy-config:/config, plus the
reviewed named MinIO initializer data binding. All12 services and the same pinned
image IDs remain. Fresh test-only database/storage credentials are consistently
bound; no production credentials or data were used.

Added validate_operator_compose to scripts/private-gce-control.py. Mandatory
prepare now invokes the existing private Compose validator on the actual protected
payload and expected image IDs before prepared admission, key authorization and
startup. Only fixed public error codes leave the validator; no secret values are
printed. Existing named-volume, immutable-image, single-job and no-public-port
protections remain unchanged.

Executed validation:
- python tests/native/private_operator_compose_test.py:4 PASS. Covers complete
  payload, stale Caddy mounts, foreign Caddy volume, missing initializer binding,
  mutable images and public ports.
- Original actual protected payload reproduced PRIVATE_PROXY_NAMED_VOLUME_REQUIRED;
  corrected actual12-service payload passed the new helper locally. Corrected
  protected payload SHA256:
  `9e7d9afe20484aacf1458eee3686ce6aca8262e6fc3e5224ffa936cfd2ad3440`.
- python tests/native/prisma_cache_upgrade_test.py:2 PASS on Windows and Cloud
  Shell Linux, including seven receipt and four archive-preservation scenarios.
- python tests/native/prisma_migrator_test.py:6 PASS on Windows and Cloud Shell Linux.
- Mandatory Cloud Shell operator prepare/tests passed before the start. The new
  actual-payload preflight correction was tested after STOP and was not deployed.

This run also added an exact old/new archive and engine-only cache transition:
old/new archive digests are pinned, other three image IDs must be unchanged, and
foreign/missing/incomplete/interrupted receipts deny admission. A proven old named
archive is retained under a predecessor filename; unknown content or a pre-existing
retention target denies replacement. These checks never assign volume ownership.

## Safety, runtime and cost

Start requested10:10:46.685Z; actual VM start10:11:02.936Z; stop10:20:32.390Z.
Actual runtime569.454s (9m29.454s); request-to-confirmed termination591.796s.
Outer supervisor receipt635.42s includes pre-start checks and original-policy restore.
Estimated compute$0.021199956 at the existing$0.13402284/hour planning rate;
ancillary billing is not finalized. Preflight plan$0.85 was below the$1 ceiling.
Live preflight billing was enabled/account open; trial credit$298.52,70 days.

Before startup, provider10500s STOP/no restart was armed and read back; independent
Python STOP10100s, controller STOP10200s and termination confirmation10800s remained.
These are stricter than the user's3h/2h50m/3h10m limits. Live final readback confirms
TERMINATED,7200s STOP restored,automaticRestart false. Independent checks confirm
OS Login keys0 and owned staging404. Seven task-only Cloud Shell credential/key
copies were removed after shutdown. Existing user SSH/authentication state and
protected local inputs remain intact. No IAM/firewall/account upgrade/public
exposure or unrelated deployment occurred.

Cloud Shell home filled during upload; only this task's new image archive was
moved to temporary storage and its full digest verified. Truncated small transfers
were preserved and re-uploaded. The serial SDK retry completed all3 staged objects.
An optional chunked HTTP fallback sent no data because its stricter source-token
lifetime prerequisite failed. Final mandatory staged checksum/source admission
passed before the start. No transport failure was treated as sandbox acceptance.

## Evidence, preservation and next exact action

Cloud protected evidence: ~/clipforge-prisma-native-20261114/, including
sanitized-final-summary.json, stages/controller JSONL, final/shutdown receipts,
residue inspection/review and task-secret-copy-cleanup.json. Native quarantine
remains on the stopped protected VM; do not restore cache markers offline.
Local observed receipts/source backups: D:/CodexData/clipforge-prisma-native-20261114/.
Corrected private input: D:/CodexData/private/clipforge-prisma-native-20261114/;
never include it in a public source/evidence archive.

HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 and index SHA256
332b21107840fe46a1c7b1f48e288bf9722c4b78e65cf3e96c0725727c757f9b unchanged.
Existing source/Git backups, API/web formatting, model caches and S2D controls
are preserved. No staging, commit, merge, push or force-push occurred.

Next requires fresh bounded startup authorization. First obtain the complete
native canonical container/volume graph and quiescence proof for the quarantined
cache, including exact named model-volume ownership and all image IDs, before
restoring admission markers. Then use the corrected actual-payload preflight,
reuse the verified migrator/cache, and finish native migrations, private-stack
health and one speech-and-motion upload-to-download playable-MP4 workflow within
Phase3H.3C. Full E2E remains unaccepted; no new development phase is proposed.

Files modified/created by this task:
- tests/native/private_gce_guest.py
- scripts/private-gce-control.py
- tests/native/prisma_cache_upgrade_test.py (new)
- tests/native/private_operator_compose_test.py (new)
- docs/PROJECT_STATE.md; docs/CODEX_HANDOFF.md; docs/CLOUD_E2E_ACCEPTANCE.md
- This milestone report (new).
External task files include source-patch/continuation ZIPs, index.original,
authorization/preflight/final receipts and preparation/staging scripts. Private
JSONs remain only in the protected private directory; no credentials were committed.