# Phase 3H.3C bounded native recovery and video E2E â€” 2026-11-14

Status: FINAL / PARTIAL / E2E NOT_ACCEPTED. One startup consumed 03:02:12.383Z
(11:02 Shanghai). Native provider deadline 05:57:14.468730Z; independent parent
STOP T+10100s (05:50:32.383Z at latest), controller external T+10200s;
termination confirmation deadline 06:02:12.383Z. These are stricter than the new
3h/2h50/3h10 maximum grant. No second start or persistent operation authorized.
Live billing preflight: trial $298.58,70 days; billing enabled; existing plan $0.85
under $1 ceiling. Source ZIP CRC/hash and HEAD/index verified. Existing private
bucket reused. One temporary OS Login registration. Protected disk/snapshot/IAM/
firewall checks passed before startup. Python independent supervisor, provider STOP
readback, parent/child heartbeat and pinned SSH/IAP were enforced during the session.

P0 PASS: complete native inventory found all12 exact-image, Compose-owned containers
Created/stopped, canonical IDs. The actual rejected volume was
`d011db93c96f2afb64cb073c5cee7750964b170aaaa8538c4409ca286921c8b8`, local driver,
no options, no Compose project/logical labels; exact sole attachment to minio-init
`e9b3c408a32d67e58d3100bdbaf04861fa3380b68eb1dc7f240e682e9d1c264a` at /data.
Pinned MinIO image 69b2ec208575b69597784255eec6fa6a2985ee9e1a47f4411a51f7f5fdd193a9
actually declares /data. Expected named task owner lacked a declaration in the
initializer service; Docker allocated an anonymous image volume. The historical
Caddy hypothesis is disproven: this pinned Caddy image declares no image volumes,
and its retained proxy mounts were only the three reviewed binds. Explicit Caddy
/data and /config declarations remain preventive configuration hardening.

Ownership was proven through the entire native graph, not assigned by relabeling.
The exact-ID cleanup plan requires the observed application daemon,12 unique
Created/stopped canonical containers, approved service/project/image identities,
all8 volumes with direct paths and local/no-options drivers, seven exact named
labels, and the sole exact initializer attachment plus actual image declaration.
Any extra/missing/duplicate/shared/foreign resource denies mutation. Provenance
was retained in a root-only receipt before removal. Removed12 stopped containers,
four owned fresh-test storage/scratch volumes and the identified anonymous volume;
three model volumes preserved. No adoption or unidentified volume removal.
Application daemon shut down exit0/no forced signals and mount/process quiescence
proved;11 existing application/support images verified without import. Separate
media VFS daemon verified3 existing images,zero containers/volumes, clean exit and
quiescence,zero imports. Source-bound cache markers restored only after proof.
S2D/VFS/XFS/seccomp/Landlock/256MiB/16-task policy unchanged; no S2D retest.

Exact correction: named private-minio-init-data:/data; offline profile rejects a
missing/foreign declaration; versioned named-initializer-data-v1 normalizes only
that reviewed deployment binding, never adopts actual host data. New guest packet
includes the broker-bind.ts dependency and is rehashed/rebound before deployment.
Initial local compose preflight failed because it used config image IDs before
normalizing source image references; corrected before startup, no start consumed
by that preflight. A shell wrapper quoting error was corrected before native
execution. Neither was classified as a native security-boundary failure.

Executed targeted tests:6 quarantine-plan tests PASS on Windows and Linux;
12 volume-inventory tests PASS on Windows and Linux;10 private-profile Vitest
PASS;6 development authorization/deadline tests PASS on Windows, with the same
mandatory operator suite PASS in Cloud Shell prepare. Python compile checks exit0.
These do not substitute for full native video acceptance.

P1 PARTIAL: all12 corrected containers CREATED; source/model artifacts rehashed;
application images VERIFIED_CACHE_REUSED, zero imports. PostgreSQL, Redis, MinIO
and private Mailpit reached their health gates. The migrate initializer exited1
before MinIO initialization/application/broker/model/worker readiness completed.
P2 NOT RUN: no registration, upload, FFprobe, Whisper, Qwen inference, clip selection,
rendering, captions or download. Cached models are not inference evidence.

The first OWNED_INITIALIZATION_FAILED lacked retained container stderr. A bounded,
redaction-tested initializer diagnostic was added and source packet rebound; one
same-session diagnostic recovery captured the exact failure:
`Loaded Prisma config from prisma.config.ts.` followed by a failed request for
`debian-openssl-3.0.x/schema-engine.gz.sha256` at commit
`0edf323efd1d98336f3f0a68684b56f689b900d3` (EAI_AGAIN binaries.prisma.sh).
This is a runtime dependency-closure failure: pnpm production deploy does not
preserve the postinstall-downloaded Prisma schema engine. The private network
correctly prevented runtime download. Existing credentials/environment bindings
were compared as booleans only and matched; no secret values were logged.

Attempted bounded official artifact retrieval from Cloud Shell returned HTTP403
on schema-engine.gz before any binary was received. No download retry, alternate
user-agent, policy change or access-control bypass was attempted. Existing file
caches contained no schema-engine binary. Linux engine integrity/version therefore
could not be established; no binary or substitute was admitted. This is an
artifact-availability prerequisite blocker, not a failed S2D security boundary.

Source preparation only: Dockerfile.migrate now explicitly carries the existing
pinned @prisma/engines@7.10.0 Linux schema engine into the runtime image; the guest
supports an exact commit/platform/SHA/size-bound readonly supplemental artifact
through PRISMA_SCHEMA_ENGINE_BINARY. This existing dependency is Apache-2.0; no new
dependency was added. No image rebuild, supplemental engine staging or native
migration success is claimed. The pending engine contract fails closed without
verified artifact identity. Official feature reference:
https://docs.prisma.io/docs/cli/v7/debug (custom schema-engine location).

P3 PASS: both failed deployment attempts independently reported cleanups accepted,
errors empty, no containers remaining, all four daemon processes exit0/no forced
signals, unmounted/loop detached, mappings unchanged, model/image caches preserved,
TLS copies removed. Owned initial quarantine/provenance retained. Controller's
final verifier is null after explicit early STOP; runtime/lifecycle acceptance is
shutdown evidence only and does not accept E2E.

Early STOP requested on prerequisite blocker; independent controller confirms
TERMINATED at03:30:20.645Z (11:30:20 Shanghai). GCE readback confirms TERMINATED,
7200s STOP restored and automaticRestart false. One start consumed,zero remain.
Actual VM start03:02:22.796Z to stop03:30:16.679Z =1673.883s (27m53.883s);
request-to-confirmed termination1688.262s (28m08.262s). Compute estimate$0.062316 at
$0.13402284/hour; ancillary billing not finalized. Python supervisor shutdown
receipt1723.89s includes pre-start/restore overhead. Temporary OS Login key count0;
owned private staging independently404; current-task operator credential and
certificate copies removed. No persistent transition, IAM/firewall/API change,
account upgrade or second startup.

Final targeted test receipts (counts overlap earlier runs):
- python tests/native/private_quarantine_plan_test.py:6 PASS, Windows and Linux.
- python tests/native/private_volume_inventory_test.py:14 PASS final Windows;
  Linux13 PASS before the unavailable-engine binding test was added.
- node node_modules/vitest/vitest.mjs run tests/unit/private-gce-profile.test.ts:
  10 PASS final Windows.
- node --test tests/native/private-development.test.cjs:6 PASS Windows;
  same mandatory development suite PASS in Cloud Shell prepare.
- python -m py_compile on changed Python modules: exit0.
No S2D repeat or claim of Dockerfile build validation.

Next exact prerequisite: obtain the pinned commit/platform engine from an
authorized verifiable source, bind its SHA/size and execute offline migration
closure tests (including no-network startup) before proposing another bounded
native run. Do not boot merely to discover the missing artifact again. Once that
portable gate passes, fresh explicit one-start authorization is required for
DB/storage initialization, application/broker/model readiness and the real video
pipeline, followed by independent cleanup/STOP. Phase3H.3C remains the objective.

Evidence: D:/CodexData/clipforge-native-volume-20261114/ and Cloud Shell
/home/lolmetamer/clipforge-native-volume-20261114/. Native forensic/application/
media reconciliation JSON,source-bound packets,source manifests,controller/stages
JSONL and shutdown receipt are retained there. No credentials or large raw logs
are included in this document.


## Final evidence preservation and file inventory

Cloud sanitized-native-evidence.zip:26177bytes,SHA256
1054f5e5894e5651a029f17136ac1cfbc81bb9cb2a656f0263dcef893a3fa3ec.
Retained at /home/lolmetamer/clipforge-native-volume-20261114/.
The UI download incorrectly selected the home folder despite the requested exact
file; it was canceled at zero progress. No local raw-archive presence/hash is
claimed. Local native-result-summary.json records bounded observed receipts;
source-final.zip and backup-manifest.json verify current task source independently.

Modified this task: scripts/private-gce-control.py;
scripts/private-gce-profile.mjs; tests/native/private_gce_guest.py;
tests/native/private_volume_inventory_test.py; tests/unit/private-gce-profile.test.ts;
infrastructure/compose.private-gce-e2e.yml; infrastructure/Dockerfile.migrate;
docs/PROJECT_STATE.md; docs/CODEX_HANDOFF.md; docs/CLOUD_E2E_ACCEPTANCE.md.
Created: scripts/private-gce-volume-inspect.py;
scripts/private-gce-quarantine-plan.py; scripts/private-gce-quarantine-reconcile.py;
tests/native/private_quarantine_plan_test.py; this report.
External created under D:/CodexData/clipforge-native-volume-20261114/:
authorization.json,live-checkpoint.json,native-result-summary.json,
native-preflight-patch.zip,native-reconcile-patch.zip,native-reconcile-final.zip,
initializer-diagnostic.zip,source-final.zip,index.final,backup-manifest.json.
Python checks also produced ignored bytecode caches. No generated video/model,
credentials or source bundle was committed. HEAD/index and all earlier verified
backups remain unchanged; no commit,push,merge or unrelated deployment.
