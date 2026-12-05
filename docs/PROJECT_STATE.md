# ClipForge engineering checkpoint

Updated 2026-11-11 (Asia/Shanghai). Deadline: November 13, 2026.
Read AGENTS.md and linked evidence before continuation.

## Architecture and implementation

Next.js/NestJS modular monolith, Node 24/TypeScript, PostgreSQL/Prisma durable
jobs/attempts/outbox, Redis/BullMQ delivery and private S3 storage. Preserve API
and event contracts, workspace authorization, immutable lineage, idempotent
credits and lease/attempt fences. Media remains asynchronous. Selected inference
remains Faster-Whisper and **Qwen3:8B**; historical smaller-model experiments do
not authorize substitution.

All audited production FFmpeg/FFprobe paths now use the pinned mTLS host broker:
upload/URL-import inspection, proxy, thumbnail, canonical audio/alignment window,
clean clip, reframe frames, basic/enhanced composition and clip-edit rendering.
Host DB lineage derives bounded numeric plans and ASS; workers never supply paths,
filters, fonts or argv. Sealed readonly inputs, quota-owned auxiliary files,
fixed reviewed fonts, output probes, immutable attempt keys and transactional job
fences preserve the existing boundary. Missing isolation fails admission.
See [full path matrix](SECURITY_MEDIA_PATH_COVERAGE.md) and
[ADR](SECURITY_MEDIA_ISOLATION_ADR.md). Faster-Whisper library decoding/inference
is a separate provider boundary, not claimed to inherit broker XFS/Landlock.
Project IDs remain monotonic: quarantine/exhaustion deny admission; automatic ID
recycling is not implemented or claimed. The prepared fixture fits 64 IDs.

## Local evidence and candidate

Detailed final sprint evidence: [runtime report](SECURITY_MEDIA_RUNTIME_INTEGRATION.md).
Receipts/baseline: `D:/CodexData/clipforge-final-sprint-20261109/`.

- Broad integration: **101 passed / 13 files**, including actual ONNX inference.
  Real mTLS/DB/S3/Docker worker flows and security negatives passed. Transcript,
  selection and injected failure fixtures are explicitly distinguished from AI.
- Compiled production API/worker startup, real DB/Redis/S3, authenticated metrics
  and unavailable-broker rejection passed. Qwen3:8B/Faster-Whisper remained idle;
  local broker readiness is not native kernel evidence.
- Unit suite **286/20 files**; later **62/5 files** and harness **34** overlap.
- Pinned Node harness **40/40**; Linux Python **114/114**; Windows same 114 with
  **97 passed / 17 capability skips**, never native acceptance.
- Previous actual Docker lifecycle stress: 20 cycles and three negatives passed.
  Final portable gate passed: real SSH/transfer/recovery, lifecycle, nine media
  operations, source/image/blob integrity, packaged DB/storage and19integration
  tests; cleanup passed. Local proxy is not real IAP or native-kernel proof.

Initial broad tests passed but disposable PostgreSQL teardown hit a checkpoint
error. Original server diagnostics were unavailable, so a storage cause is not
proven. Bounded fixture capacity/checkpoint settings, ownership-checked cleanup
and diagnostic capture were added; corrected rerun passed all tests and cleanup
with fsync enabled. This was a local harness failure, not a native quota failure.

Current source-bound candidate: `artifact-reviewed/acceptance.tar.gz` under the
evidence root; **330991877 bytes**, SHA-256
`a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522`.
Includes both synthetic fixtures, compiled full native worker driver, migrations,
dependency closure and offline images. Older artifact-final/aecd candidates are
stale. Source/image changes require rebinding and affected validation.

Comprehensive native runner requires all nine transform operations plus URL-import
probe, authentication, authorization, sealing, valid/corrupt media, XFS byte/inode
limits, confinement, cancellation/timeout/watchdog/cgroup recovery, fences and
independent zero-counter/PID/FD/container/unmount/loop cleanup proofs. Proposed
policy: 512MiB/no swap, 16 PIDs, 0.5 CPU, 15s/operation, 4MiB input, 2MiB scratch.
Measured 256MiB composition OOM failed closed locally. No cloud policy was changed.

## Native status and authorization boundary

S2D-P3 prototype: historical scoped PASS. Previous native session
`9a8cfd1893924493`: private GCS/SHA (5.13s), images and XFS byte boundary passed;
removal confirmation failed before recovery/integrated broker gates. Lost inspect
stderr prevents proving the race hypothesis. Integrated native FFprobe/media
acceptance **NOT RUN**. Overall S2D **PARTIAL**, deployment **BLOCKED**.

Historical teardown confirmed TERMINATED, temporary key/staging removed, 7200s
STOP restored and automatic restart false; last recorded provider stop
2026-11-08T13:45:59.320Z. The earlier implementation sprint made **zero cloud calls/starts/writes** and
incurred **$0 incremental cloud cost**. Historical state is not a fresh cloud read.
All previous one-time grants are exhausted. No startup, key registration, cloud
resource creation, deployment, IAM/firewall/disk/snapshot changes or legacy-service
unmasking is authorized. No commit/push/reset/merge/rebase or Linux installation.

Offline Phase 3H.3C result: **PREPARED_NOT_DEPLOYABLE**. Current candidate bytes and
sources, historical rollback locks, real speech fixture and selected model profile
verified. Target TLS/private reachability, current release review, actual inference
and performance, authenticated downloads, remote Stripe TEST, monitoring and rollback
execution remain their own gates. Local billing tests do not prove remote Stripe.
See [bounded native and full E2E procedure](CLOUD_E2E_ACCEPTANCE.md).

## Preservation and next action

Preserve HEAD `b81abe652c5a9ab1922bb93d4d6e41b13f987a88`, exact index and every
preexisting tracked/untracked change. Current baseline/index copy is in the final
sprint evidence root. No credentials, models or generated media belong in Git.

Final portable gate passed; verify preservation receipts, then stop at authorization. A future
run needs a fresh explicit ONE-start grant, current read-only cloud/OS Login and
transport preflight, package/source hashes and independent watchdog: 12min native
STOP, external STOP by 8min, TERMINATED by 15min, <=$0.50, no automatic restart.
Include one short-lived OS Login registration only if needed and explicit task-owned
private generation-pinned GCS staging permissions; never change IAM/firewall.
Run the prepared comprehensive gate once, clean owned resources and independently
confirm STOP. Do not renew authorization through documentation or repeat prototype
work. Only after native security acceptance may separately authorized deployment
and Phase 3H.3C E2E proceed.

Further context: ARCHITECTURE.md, ROADMAP.md, SECURITY_MEDIA_ISOLATION_P3.md,
SECURITY_MEDIA_ISOLATION_P3_R1.md, PHASE_3H_3B_7B.md and its DIAGNOSIS report.


## Latest consolidated result: 50dbcc45b16447c9 (2026-11-09)

Overall S2D PARTIAL; native acceptance NOT RUN; attempt BLOCKED at bootstrap time
admission. ONE start used, grant exhausted. Full private artifact upload/preboot SHA
and access negatives passed. IAP/OS Login/pinned SSH and guest containment passed.
At T+64.634s a blanket105s reserve rejected the265s native budget before transfer.
That controller check is corrected locally with41tests; native/deadline limits
remain unchanged. Upload timeout now cleans its owned process group and uses one
process/thread;10Linux regressions passed. Preflight30passed Windows/Linux and
latest closed-boot evidence is bound. Actual local SSH/transfer recovery passed.
No second start, deployment, schedule or application implementation occurred.

Supervisor confirmed TERMINATED04:51:32.550Z after121s; provider last stop
2026-11-08T20:51:28.409-08:00. Temporary key/object/bucket removed;7200s STOP and
no automatic restart restored/read back. Protected disk/snapshot/IAM/firewall
unchanged. Estimated incremental cost about$0.05 (<$0.10; not finalized billing).

Evidence: D:/CodexData/clipforge-consolidated-50dbcc45b16447c9/ . Primary raw archive
in Cloud Shell: ~/native-acceptance-evidence-50dbcc45b16447c9.zip,
SHA716957a0ff77637b2513d953d7a187a6f2c3323c4e7a249491ac860f2d16de04.
Same330991877byte a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522
candidate remains valid while sources match. Corrected controller was tested locally,
not cloud-proven. See the runtime report for exact observed versus unexecuted gates.

Next: fresh explicit bounded native authorization and current read-only preflight,
then use the corrected controller/verified artifact once. Current group cannot be
reused. Phase3H.3C stays PREPARED_NOT_DEPLOYABLE; native security and separate
release/deployment/full-E2E authorization remain prerequisites. Preserve concurrent
API/web edits, Git HEAD/index and all prior work. No new roadmap phase is needed.


## Latest checkpoint - accelerated native 33e8250f8e4cf643 (2026-11-09)

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. One authorized start exhausted.
Cloud transfer/timing fixed:330991877bytes SHA-verified in5.183s. Native XFS byte/
inode limits,container absence/zero counters and filesystem/network denials passed.
Target runtime check failed. Retained cleanup journal shows exact-ID removal already
in progress treated as fatal; watchdog health invalidated fail-closed. Original
check stdout reason was not captured. Broker/FFprobe/fences,native recovery and
protected FFmpeg acceptance remain unexecuted. Guest cleanup failed EBUSY on private
run directory; XFS unmounted/loop detached cleanly. No complete cleanup/security PASS.

External STOP10:49:48.108Z; confirmed TERMINATED10:50:45.192Z,249.389s after start.
7200s STOP/no restart restored; temp OS Login key and object/bucket removed;
disk/snapshot/IAM/firewall unchanged. EstimateUSD0.06(<0.10),not finalized billing.
No second start,deployment,schedule,commit or push; HEAD/index/API/web edits preserved.

Locally fixed exact-ID pending-removal handling without replaying rm or relaxing
absence/quota verification,and fixed-code stdout diagnostics.64 Linux runtime/media
and31 offline harness tests passed afterward. Earlier54 controller,75 supervisor,
30 preflight,5 portable unit tests and full portable gate(real SSH,nine media paths,
19 integrations) passed preboot. Rebuild/rebind artifact and refresh affected portable
proof before future acceptance; current proof predates final runtime/guest changes.
EBUSY residue requires owned-path inspection under fresh authorization. No clean-boot
proof or new startup authorization is implied. Formatting-only candidate patch was
isolated externally(6files);81other files require separate review; no mixed commit.

Detailed result and complete changed-file list: docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md,
section Accelerated native final33e8250f8e4cf643. Local evidence:
D:/CodexData/clipforge-accelerated-native-33e8250f8e4cf643/ . Primary raw archive remains
in Cloud Shell: ~/native-acceptance-evidence-33e8250f8e4cf643.zip,
SHA2569109baa11b74872ebd358e2cb162855b9c605ef20454d3c566c8006314bfa6d6
(observed remote hash;not downloaded/hash-verified locally).


## Restart recovery checkpoint - 2026-11-09

Reviewed latest S2D report and retained evidence before resuming. The last recorded
cloud run was already TERMINATED and its key/staging cleanup and scheduling restore
completed; no interrupted startup or renewed authorization is inferred. No cloud
service was contacted this session. Previous16 evidence hashes and nine final source
audit copies match; Git HEAD/index unchanged and no prior baseline source missing.
No application/security source or API/web formatting was changed during recovery.
Docker processes were observed read-only; engine readiness was not probed and Docker
was not invoked or started. No Linux environment installed or cloud resource used.

Windows/Docker-independent checks executed:
python -m unittest discover -s tests/native -p test_acceptance_artifact.py :31 PASS;
-p test_local_preflight.py :5 PASS; -p test_acceptance_storage.py :5 PASS,5 SKIPPED.
The five skips are POSIX process-group/session,timer and exact file-safety tests;
LOCAL_CAPABILITY_UNAVAILABLE on Windows,not native PASS or security failure.

Used existing prepare-native-acceptance.py --reuse-bundle with the pinned a3c3498b
cached input to refresh host sources without Docker. Fresh external artifact:
D:/CodexData/clipforge-restart-resume-20261109/artifact-refreshed/acceptance.tar.gz
330991925bytes,SHA25664933c849887e46684d888a8fc807125b203a5c0bac6bd2538a9f50e1604ffd0.
Offline verification passed:7host/162application/4executor source bindings,41 image
blob digests,image archive/bundle hashes,embedded manifest/host files and fixtures.
This is artifact integrity validation only. Previous portable evidence must not be
relabelled as validation of this refreshed artifact. Guest driver remains separate
and must be source-bound when preparing any future authorized controller packet.

Next validation requiring local Docker: isolated offline image loading,real local
SSH/SCP interruption recovery,media commands and DB/storage portable fixtures for
the refreshed artifact. Deferred pending user's local Docker preference. Native
EBUSY residue/root-cause inspection and complete broker/FFprobe/recovery acceptance
remain unresolved; no cloud start is authorized. S2D PARTIAL,Phase3H.3C
PREPARED_NOT_DEPLOYABLE. No commit,push,deployment or scheduling changes.
Evidence: D:/CodexData/clipforge-restart-resume-20261109/resume-integrity.json
and artifact-offline-verification.json. This session changes only
 docs/PROJECT_STATE.md,docs/CODEX_HANDOFF.md,docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.


## Latest checkpoint - bounded local Docker validation (2026-11-09)

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. No cloud start authorized/used.
One local Docker session completed in about12min; Desktop/backend fully stopped,
engine unavailable. User authorized stopping the13 pre-existing running workloads;
existing containers and volumes were preserved. All test-owned resources removed.

Current portable gate PASS: offline image loading,nine media operations,19 database/
storage integrations,real SSH/SCP/hash/interruption recovery,54 controller tests.
12 real lifecycle cycles included6 actual concurrent-removal responses; absence and
three ownership negatives passed.66 Linux runtime/media,10 Linux storage,33 offline
harness and7 SSH unit tests passed. No unit simulation is native enforcement proof.

Fixed watchdog orphan cleanup bypassing the shared cleanup lock; inventory inspection
now accepts only typed authoritative absence. Added durable-quarantine failure test.
Guest quiesces broker/watchdog before container teardown and captures owned mounts/
process status. Local tmpfs mount reproduced EBUSY,not its exact native root cause.
Also fixed unused-stdin false failures without accepting lost script/ACK writes.

Fresh bundle330991971bytes,SHA2563195cf6fd2bd00bcd8731b8eda7e5a92391410c776de1c302fa105b81eb361b4:
D:/CodexData/clipforge-local-bounded-20261109/artifact-final/acceptance.tar.gz
Evidence: same root,portable-current.json,removal-stress.json,docker-shutdown.json.
See latest bounded-local section in docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.

Next native run requires fresh explicit authorization,current controller/driver
binding and safe retained-guest-residue inspection/cleanup. Exact native EBUSY cause,
XFS/open-FD/process/watchdog recovery and broker/FFprobe/FFmpeg/fenced integration
remain unproven. No native security or overall S2D PASS. HEAD/index and API/web edits
preserved; no commits,pushes,deployment,cloud resources or persistent Docker changes.


## Latest checkpoint - consolidated native acceptance 76a160b8da8553f9 (2026-11-10)

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. The single authorized start was
used. VM TERMINATED at 01:26:26.446Z after312.6s; no further start authorized.
Docker Desktop stayed stopped. No commit,push,deployment or IAM/firewall changes.

Native PASS: private checksum-verified offline transfer/image loading, XFS byte/inode
limits and zero counters, concurrent cleanup with authoritative container absence,
filesystem/network denials, unmount and authoritative loop absence. Exact EBUSY
residue was an owned Docker nsfs mount; guarded normal unmount completed cleanup.
Native run FAILED at TLS_AND_BROKER: runtime.py check PID3331 received SIGKILL.
Broker/mTLS/FFprobe, full watchdog/open-FD recovery and protected FFmpeg/publication
acceptance were NOT RUN. These remain prerequisites, not inferred successes.

Postrun correction: atomic operation/recovery reads, bounded cleanup-owner lease,
serialized refreshed watchdog decision and durable OWNER_REAP evidence. Controller
now treats unexpected native signals as a safety failure.72 affected Linux runtime/
media tests and52 focused Node tests passed;39 preboot offline harness tests passed.
These tests are not native validation of the correction. Exact kill issuer was not
logged; reproduced stale-snapshot/cleanup-owner race supports the diagnosis.

Cleanup confirmed: test processes/containers/daemon/mounts/loops removed, mapping
hashes unchanged, temporary key and private staging removed,7200s STOP/no restart
restored. HEAD/index and95 API/web file hashes preserved. Estimated incremental
cost about$0.06 (under$0.10 planning estimate, not final billing). Provider STOP audit
read unavailable; independently observed TERMINATED before480s.

Corrected candidate:330992394bytes SHA256
71945b238b236e7f5beae4daf8c0bfd1adbbc6c4f0f8209f73c5f0e4ca3e663a.
Offline bundle/7host/162application/4executor bindings,41 image blobs and fixtures
verified. Current portable controller proof must be refreshed before retry;
READY_FOR_CLOUD_RETRY is not claimed. No second startup or local Docker needed now.
Next: refresh controller source-bound portable evidence, then obtain a fresh bounded
start grant to validate corrected watchdog and remaining broker/media native gates.
Details and changed-file inventory:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
Evidence:D:/CodexData/clipforge-native-final-76a160b8da8553f9/native-observations.json
and fixed-artifact-verification.json. Remote raw evidence retained in Cloud Shell;
no claim that its ZIP downloaded locally.


## Latest checkpoint - critical-path native acceptance ea268390da2c4977 (2026-11-10)

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE authorized startup consumed;
no second start authorized. VM confirmed TERMINATED at03:38:46.326Z,234.788s after
03:34:51.537Z start request. Native720sSTOP/external480s limit respected;7200sSTOP
and no automatic restart restored. Temporary OS Login key/private GCS bucket removed.
Docker Desktop remained stopped. No commit,push,deployment or IAM/firewall changes.

Native PASS: artifact/offline loading, XFS byte/inode limits and zero counters,
concurrent authoritative container absence, filesystem/network confinement,
native host/cgroup target gate, watchdog health and authenticated broker readiness,
unmount/loop absence and owned nsfs cleanup. Historical SIGKILL issuer remains
UNRESOLVED; no recurrence in this run. Task-owned sig9 trace available,zero events;
kernel/systemd-oomd evidence available,no OOM lines. Watchdog race correction passed
host/broker self-tests; full destructive watchdog/process recovery NOT RUN.

Native client FAILED: INTEGRATED_CLIENT / VALID_WORKER_INGESTION_PROBE / ERR_ASSERTION.
The old client discarded the specific assertion and durable ingestion job/stage
failure codes. Seven journal operation IDs show runtime activity beyond the three
quota and three image-readiness self-tests, but no accepted nativeWorkerProbe marker.
Do not infer a full worker/broker/FFprobe PASS. Protected FFmpeg,corrupt-media,
authorization negatives,fencing/publication and remaining recovery gates unaccepted.

Local postrun fix: retain safe assertion and ingestion stage/error checkpoints;
durably journal runtime invocation failures even before operation admission. Cached
packaging now refreshes/binds the client plus diagnostic dependency.44 offline
harness,2 Node diagnostic and1 focused Linux SQLite regression passed. Earlier
52 Node,60 Linux harness/storage/residue,66 Linux runtime and43 final preboot harness
checks passed; these are not native proof of postrun fixes. A broad Windows Linux-
dependent run did not pass and is excluded (LOCAL_CAPABILITY_UNAVAILABLE); it was
not repeated. API/web formatting remains preserved,including existing whitespace.

Verified postrun candidate:330993714bytes SHA256
1cf2855c8198eeb76731cffa76815abf4f3a51b0ddc09ab468a6e22320050c7a.
7host/163application/4executor/2harness bindings,41 image blobs and fixtures verified.
This candidate is NOT native validated; controller still pins the actual executed
cloud bundle db2e2734... for reproducibility. Future use requires explicit source-
bound controller/preflight refresh and fresh cloud authorization. Do not reuse the
consumed grant or label READY_FOR_CLOUD_RETRY from prior receipts.

Original disk/snapshot/IAM/firewall,HEAD,index and95 API/web hashes preserved.
Estimated incremental cost about$0.06 (under$0.10 estimate,not final billing).
Guest cleanup complete with no errors,mapping hashes unchanged;40 verified transfer
chunks removed while canonical bundle/raw evidence retained. AcceptanceCleanup
elapsed95.637s measures the whole guest driver,not cleanup alone.

Next action: bind the instrumented candidate to fresh preflight/controller evidence,
then obtain a new bounded-start grant to identify the precise ingestion failure and
complete worker FFprobe/media/security gates. No further cloud execution is authorized.
Evidence:D:/CodexData/clipforge-critical-native-ea268390da2c4977/native-observations.json,
postrun-artifact-verification.json and final-preservation.json. Detailed changed-file
inventory and commands:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.


## Latest checkpoint - ingestion recovery bf566dc058ac493f (2026-11-10)

S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE startup consumed; no second
startup authorized. VM TERMINATED09:25:47.152Z after282.288s;7200sSTOP/no restart
restored. Temporary OS Login key and private GCS object/bucket removed automatically.
Original disk/snapshot/IAM/firewall/service masks,HEAD,index and95 API/web hashes
preserved. Docker Desktop remained stopped. No commit,push,deployment or scheduling.

Exact native assertion:tests/native/acceptance-client.mjs:88,
metadata && metadata.width === 64 && metadata.durationMs > 0n;
expected true,actual null,WORKER_METADATA_NOT_VALIDATED at VALID_WORKER_METADATA.
Object validation and HASH_SOURCE passed. INSPECT_MEDIA failed with
MEDIA_ISOLATION_UNAVAILABLE; job/asset FAILED,metadata absent. Fixture identity and
hash validation succeeded; no invented sleep or assertion bypass. No accepted probe
response marker. Full worker/broker/FFprobe gate FAILED despite readiness PASS.

Confirmed Linux lifecycle defect: a daemon thread blocked on buffered stdin can
abort Python at shutdown AFTER valid output (SIGABRT -6,_enter_buffered_busy).
Actual production subprocess bridge A/B test rejected old pattern and accepted
fixed ControlChannel; parser/security execution was simulated and only inactive
validation-error dependency stubbed. This strongly supports the native failure
mechanism, but original native child stderr/signal was discarded: do not claim
signal-confirmed native causality or native validation of the fix.

Corrected raw bounded request read,select/os.read cancellation observer and explicit
stop/join before exit. EOF/cancellation still revoke execution; nonzero exits remain
rejected.70 affected Linux runtime/process regressions passed,including real open-
stdin process shutdown,coalesced cancellation/EOF and healthy-close negatives.
Driver also captures SIGABRT in future traces; that trace change is native-unverified.

Native PASS: artifact/offline loading,quota limits/zero counters,concurrent absence,
confinement,host/cgroup/watchdog and authenticated broker readiness,cleanup. Protected
FFmpeg,native recovery/cancellation/open-FD and remaining negative/fencing/publication
gates NOT RUN. The first failure+cleanup at~170s left less than the existing265s
full-native plus20s channel reserve before450s native cutoff. A safe full replay did
not fit the same-start budget; no limits or protections were relaxed.

Verified corrected candidate:330994577bytes SHA256
486cf88844cb7a217f8991f9bd6c09be7b61d3079dbe8e1de3532f52e0f30395.
7host/163application/4executor/2harness bindings,41 image blobs and fixtures verified.
NativeFixValidated=false. Controller still pins the executed0c84768a... cloud bundle;
next-native-inputs.json binds the corrected artifact/current driver. Fresh reviewed
preflight/controller binding and explicit one-start authorization are required.

Evidence:D:/CodexData/clipforge-ingestion-native-bf566dc058ac493f/native-observations.json,
control-artifact-verification.json,next-native-inputs.json,final-preservation.json.
Detailed commands and changed-file inventory:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
Estimated incremental cost about$0.06,under$0.50 ceiling (not final billing).
Next: validate the prepared control-reader fix on the native target,then continue
FFprobe,FFmpeg,recovery and security gates within a fresh bounded-start grant.


## Latest checkpoint - critical path 7c52327be65043b6 (2026-11-10)

S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE startup consumed;no further
startup authorized. Native worker/broker FFprobe PASSED:64x64,2000ms metadata.
Ingestion FAILED at GENERATE_PROXY:MEDIA_ISOLATION_UNAVAILABLE,host EXECUTOR_FAILED,
container exit245,OOMKilled=false,bridge exit1/no signal/no timeout. Exact FFmpeg
cause unresolved:runtime discarded executor stderr. Later media/recovery/negative/
fencing gates NOT RUN. Native prerequisites,quotas,confinement and cleanup passed.
Postrun safe executor diagnostics:72 Linux+2 final snapshot tests,7 bridge tests and
worker typecheck PASS;native-unverified. Historical SIGKILL cause still unresolved.
VM ran280.349s,controller confirmed termination293.766s;estimated totalUSD0.06.
Fresh read-only verification:TERMINATED,7200sSTOP/no autorestart,key/bucket absent,
original disk/snapshot/IAM/firewall preserved. Guest masks/mount/loop/quota cleanup
verified. HEAD/index and96 API/web hashes preserved;local Docker stopped.
No commit,push or deployment. Prepared330999565byte candidate SHA256
7a345e78ccda4c51b1f6157e62034cb66b5760299a1056fb84b71831bc559454;
7host/163app/4executor/2harness bindings verified,images unchanged,native-unverified.
Next:identify proxy exit245 using this diagnostic candidate under unchanged
confinement,then complete remaining gates;requires fresh preflight and new bounded
startup authorization. Detailed evidence/changed files:SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
Local evidence:D:/CodexData/clipforge-bridge-native-7c52327be65043b6/.
Remote consolidated ZIP4203b9f5873a71bfc0664716ca64d05c5e23a44d226df37e490b73e4f310d447
retained in Cloud Shell;observed through console,not downloaded.


## Latest checkpoint - proxy recovery cd48c4d3fbde49e3 (2026-11-10)

S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE startup consumed;no further
startup authorized. FFprobe passed again (64x64,2000ms);proxy failed after pthread
creation failure:FFmpeg/container/CLI245,bridge1,no signal/timeout/OOM flag.
372byte stderr retained as THREAD_CREATE_FAILED/RESOURCE_UNAVAILABLE plus hash.
Same image/args produced42296byte MP4 unconfined;full Cloud Shell confinement
LOCAL_CAPABILITY_UNAVAILABLE. Separate Linux seccomp test proves clone56 denied
withEPERM. Exact FFmpeg syscall/per-container pressure counters not retained.
No sandbox permission widened. Thread-policy compatibility needs review before retry.
Native quota/confinement/container-absence/cleanup prerequisites passed;otherFFmpeg,
recovery/cancellation/timeout,authorization-negative/fencing gates NOT RUN.
Stricter postrun thread-failure classifier:55 Node+48 Python PASS,native-unverified.
Preboot66 Linux+4 Node and8 affected Linux residue tests PASS. Docker stayed stopped.
VM285.792s;termination confirmed306.813s. Estimated totalUSD0.06,not final billing.
Fresh verification:TERMINATED,7200sSTOP/no restart,key/bucket absent;disk/snapshot/
IAM/firewall/masks and HEAD/index/96 API-web files preserved. No commit/push/deploy.
Evidence:D:/CodexData/clipforge-proxy-native-cd48c4d3fbde49e3/.
Detailed evidence,remote archive hashes,changed-file inventory and pending security
review scope:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md. Next:review constrained
pthread support without general clone/process/namespace permission,rebuild/pin the
offline image,then obtain a fresh bounded-start grant to finish remaining gates.


## Latest checkpoint - FFmpeg pthread compatibility (2026-11-11)

Thread incompatibility FIXED_LOCALLY;S2D PARTIAL andPhase3H.3C PREPARED_NOT_DEPLOYABLE.
Actual pinned-image ptrace:FFmpeg/musl clone56(flags0x7d0f00) returnedEPERM;no clone3.
PID2/16,zero PID/memory limit events,unlimitedNPROC/AS excluded resource exhaustion
in the reproduction. FFmpeg-only BPF now permits that exact64-bit flag value;
all other clone flags/clone3/process/namespace access remain denied. FFprobe policy
unchanged. Corrected trace:4 successful pthread clones,proxy42296bytes,64x64/2.005s.
No limits increased;Landlock/seccomp/capability/network/readonly protections active.
3 BPF+51 artifact regressions,72 Linux lifecycle tests and4 real container cases
passed. Linux lifecycle tests mockDocker/XFS;real thread gate separately checks
PID exhaustion16,11 process/namespace denials,network/filesystem/input protections,
corrupt rejection and thread reaping. Source-bound archive has42 verified image blobs.
Native target image:sha256:db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d.
Bundle331004848bytes SHA256a99fce2bf4059383d8c1ee54d1a3b361d22d3fc452c0477d87b11aed2a4f1c39.
READY_FOR_NATIVE_AUTHORIZATION,not nativePASS. No cloud operations/startup authorized
or performed. Docker session17.82min,Desktop fully stopped,test containers absent;
existing data/volumes retained. HEAD/index/API-web formatting preserved,no commit/push/deploy.
Evidence:D:/CodexData/clipforge-thread-compat-dc5bb552bc5d4511/source-bound-preflight.json.
Next:explicitONE staging start grant(720sSTOP,external480s,confirmed900s,USD0.50),
temporaryOSLogin/privateGCS using existing permissions;fresh operational preflight
and source/request binding required. Then validate corrected image on real XFS,
broker/worker media paths,multithreaded recovery/auth negatives/fenced publication.
Detailed commands/file inventory:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.


## Latest checkpoint - native FFmpeg acceptance (2026-11-11)

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. Session4a1e79c617054a81 used
its ONE start; no remaining authority. Native corrected-image worker FFprobe,
proxy/thumbnail and thread/clone/network/filesystem/PID16 negatives PASS.
Scope correction: inherited guest harness used512MiB, not approved256MiB;
preflight missed it. Native256MiB remains pending. Harness now fixes256MiB and
acceptance rejects512MiB; production image/security unchanged.
Next audio fixture failed before established execution: processingJob.create
omitted required input; real Prisma reproduces Argument `input` is missing.
Fixed input:{}, bounded typed diagnostics and stage IDs. Local54 artifact,
2 predicate,5 diagnostics and2 real-Prisma regressions PASS; no local Docker.
Later audio/media/recovery/auth/fencing/publication gates NOT RUN.
Postrun source-bound bundle SHA747556f0b3c5d4e9f623fdaeebae41bc6d79cdc98f8b8f08440e35c09399755c,
image db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d unchanged.
VM238.117s, estimateUSD0.06; independently TERMINATED,7200sSTOP/no restart,
key/bucket absent; native mount/loop/daemon/quota cleanup and protected infra preserved.
HEAD/index/96 API-web hashes unchanged; Desktop stopped; no commit/push/deploy.
Evidence D:/CodexData/clipforge-native-ffmpeg-4a1e79c617054a81/; detailed commands,
resource-scope limitation, raw archive hash and changed files in runtime report.
Next: fresh ONE bounded-start authorization, refresh grant/latest-boot/artifact
binding, then run corrected256MiB/audio-fixture candidate through remaining gates.
Do not reuse the consumed grant or label local corrections as native PASS.


## Latest checkpoint - actual256MiB native acceptance (2026-11-11)

S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE start399fe83a3b02b29f consumed.
Native256MiB/PID16 enforced across22 sampled executor cgroups. Authenticated FFprobe,
proxy,thumbnail,audio/window,clean clip,reframe-frame and import-probe path PASS;
import HTTP download injected. Thread/clone/network/filesystem/PID negatives,
XFS byte/inode/concurrent-removal/zero-counter gates and final cleanup PASS.
Composition FAILED with confirmed container OOM:exit137,OOMKilled=true,
peak268435456,memory.events oom1/oom_kill1,operation1aea3c69-5865-4690-9710-fb5cec230925.
Bridge exit1/signal null,EXECUTOR_FAILED. No limit raised. Allocation source within
1080x1920 encoder/filter path not yet traced. Enhanced composition/clip-edit and
later auth negatives,cancellation/recovery/fencing/publication gates NOT RUN.
Local diagnostic corrections: confirmed OOM classification preserves hard-stop
priority; cgroup observer teardown/errno handling; portable media runner256MiB/16
(replaced stale512MiB/64). Postrun58 Python+3 Node focused PASS; no real local Docker.
Preboot74 Linux+36 controller+5 diagnostics PASS. Exact driver/policy embedded and
bound in cloud bundle636b6c58fd7d4f3c5f7563bed3d7892cdcbca354a62f7c0eff3226487d0b3d30.
Native image db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d unchanged.
VM332.904s;estimatedUSD0.06;independentlyTERMINATED359.355s from request;
7200sSTOP restored,no restart,key/bucket absent,mount/loop/daemon cleanup verified.
Original infrastructure,HEAD/index/96 API-web hashes preserved;Desktop remains stopped.
Evidence:D:/CodexData/clipforge-native-256-399fe83a3b02b29f/;full details/commands,
raw archive hash and12 changed files in SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
Next: measure/fix composition memory in the same runtime at256MiB,validate all three
portrait operations locally before another cloud run. Essential Docker session needs
separate approval under the explicit Desktop-stopped restriction; no new cloud grant
exists. Future source-bound bundle must include current diagnostic corrections and
new image if encoder implementation changes. No commit,push,deployment/schedule.


## Latest checkpoint - composition OOM fixed locally (2026-11-11)

LOCAL_COMPOSITION_PASS;S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE.
Pinned-image OOM reproduced:lookahead30,exit137,256MiB cap. Fixed only portrait
encoder rc-lookahead8;CRF21/fast,dimensions/captions/audio and isolation unchanged.
New-image basic/enhanced/edit PASS at256MiB/PID16;motion repeat worst179.76MiB,
76.24MiB(29.78%) headroom,zero OOM/PID events. SSIM0.999926 vs512MiB reference,
audioPCM identical,caption pixels visible.8 media+59 artifact unit tests,4 real
kernel/proxy/probe/corrupt cases PASS;TERM cancellation/cleanup PASS. Scope is
measured synthetic fast-profile inputs,not all codecs/resolutions/native XFS.
Image df7f53bec15ebadfd2aa3742c8a87cd3ee0dff3e3fb891d1aef5f18204e59860;
bundle ade85a6dd4aef6f9bb7f2810af6d6a2ac193982c9a843c44a782e62982a70ede.
Evidence:D:/CodexData/clipforge-composition-870bd065aad5b4a8/source-bound-composition.json.
Docker14.5min operational,fully stopped by17min;23 prior containers/data retained.
No cloud startup. Native corrected-image portrait/auth-negative/recovery/fencing
acceptance remains required. Enhanced is mandatory in current workflow;no reduced
release profile activated. Full single-run plan in CLOUD_E2E_ACCEPTANCE.md.
Reviewed local checkpoints prepared on codex/s2d-composition-memory-870bd065 using
alternate index;retain original checkout/index/96 API-web file bytes. Source review
separates78 equivalent-format files,9 existing web UI files,andS2D/runtime source.
Actual commits/bundle in external checkpoint.json. PUSH BLOCKED pending verification
of Railway/Render branch/preview rules:those apps appear in GitHub checks;GitHub
workflow settings alone do not prove absence of deployment triggers. No push/merge/
deploy;private remote main unchanged. Verify app rules before pushing;fresh bounded
native grant and source/request/latest-boot preflight needed before native execution.


Latest accelerated check(2026-11-11):candidate image df7f53be/bundle ade85a6d verified
unchanged,256MiB/PID16/driver/lookahead8 bound. Existing offline E2E preparer refreshed
current artifact+real fixture:PREPARED_NOT_DEPLOYABLE;S2D native/release/TLS/deployment
prerequisites remain. No cloud/Docker startup. Push held:Railway/Render branch rules
unverified;local3-commit checkpoint8d6a1b4 and Git bundle intact. Exact one-start
REQUEST_ONLY and receipts:D:/CodexData/clipforge-final-ready-d6e9ceceb2311e4c/.
No authorization renewed;see latest runtime report and existing consolidated plan.


## Latest checkpoint - S2D native acceptance PASS (2026-11-11)

Supersedes prior PARTIAL. Session abd5fd752a57fa9e used ONE authorized start.
Corrected df7f53be image:FFprobe and all10 required media paths,including basic/
enhanced composition and clip-edit,PASS at actual256MiB/PID16.33 sampled executors,
maximum173.60MiB,zero OOM kills. Native authorization/substitution/corrupt negatives,
real-result stale fencing/no READY artifact,timeout/cancellation/owner/watchdog/
cgroup recovery,real XFS zero-counter reclamation and full cleanup PASS.
Native runtime/lifecycle/verifier accepted;no unexecuted required S2D gate marked PASS.
Synthetic fixtures/import HTTP injection scope remains;full cloud product E2E not run.
VM runtime354.854s;estimated incrementalUSD0.06. STOP at320.119s;TERMINATED confirmed
371.760s after request.7200sSTOP restored,no restart,key/bucket absent;separate live
readback confirms original disk/snapshot/IAM/firewall and preserved service masks.
HEAD/index,96 API/web hashes,3-commit branch8d6a1b4 and Git bundle preserved.
Docker Desktop remained stopped;no commit/push/deploy/schedule. Grant consumed.
Evidence:D:/CodexData/clipforge-final-native-abd5fd752a57fa9e/native-observations.json;
full archive SHA e8f7c3f3510dc1a9d3573b429c557ad884c71ea5e3b0f397a07235793516f7d2
retained in Cloud Shell. Detailed results/file list in SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
Phase3H.3C remains PREPARED_NOT_DEPLOYABLE. S2D is unblocked;next review immutable
application release,migrations/rollback and broker TLS/private routing,then obtain
separate deployment/E2E authority. Railway/Render push safety remains unverified;
preserve the existing local checkpoint. No authorization is renewed here.


## Latest post-S2D release readiness - 2026-11-12

S2D PASS unchanged;Phase3H.3C PREPARED_NOT_DEPLOYABLE. No S2D test repetition.
Push held:Railway/Render dashboards require login;branch/preview rules unverified.
Private GitHub main unchanged,checkpoint remote absent;3 existing commits/bundle
preserved,subsequent approved changes saved as checked supplemental patch.
Release blockers:current app digests absent/historical GHCR refs return404;
operator TLS/config/UID access and broker9443-loopback vs worker19443 route unverified;
live staging DB backup/restore/history unverified;cloud-target driver/budget absent.
Static24 migration-file parity and historical release-evidence contract PASS.
Offline preparer now binds accepted native receipt/image/artifact and SHA256;
reports nativeAccepted=true without deployment approval.24 focused tests+lint PASS.
Live read-only cloud check01:27 local:TERMINATED,7200sSTOP,no restart,key/bucket absent,
original disk/snapshot/IAM/firewall unchanged. No VM/Docker startup or deployment.
Target E2E cannot reuse local hardcoded identities/containers or TLS bypass.
Existing20min test requires explicitly reviewed controller/runtime budget;no prior
native grant renews. Review-only30/25/35min proposal in existing E2E report is NOT
approved or validated. Next:provider settings access+operator config,then source-
bound release/backup/target-driver gates and separate E2E deployment/run approval.
Evidence/ordered gated handoff:D:/CodexData/clipforge-release-readiness-20261112-0b216ec2a9/release-e2e-handoff.json;
see latest CLOUD_E2E_ACCEPTANCE.md for exact blockers,commands and changed files.


## Current hosting decision - entire initial stack on GCE (2026-11-12)

User decision supersedes the Vercel frontend proposal. Existing clipforge-staging
hosts Next.js,NestJS,PostgreSQL,Redis,MinIO,Faster-Whisper,Qwen and BullMQ workers.
Reuse existing modular containers;accepted S2D broker/watchdog remain host-side
with their isolated executor daemon. S2D PASS is unchanged;do not repeat it.
Private IAP-only Phase3H.3C first,no public beta ingress. Existing Caddy routes
same-origin /api -> NestJS,bucket paths -> MinIO,remaining paths -> Next.js.
NEXT_PUBLIC_API_URL=/api;private HTTPS/secure cookies/CSRF remain enforced.
Use inspected private container IP for IAP SSH forwarding;no published public
ports. No Vercel/Railway/Render hosting dependencies or new infrastructure.
Queued empty GitHub app checks alone do not prove linked deployment services;
provider account access is not an application-release prerequisite.
Interrupted readiness work is preserved:private TLS/secrets are outside Git;
one-video API driver,private Compose/topology and owned DB checkpoint preparation
exist;27 targeted contract tests passed,not cloud acceptance. No new image build
or actual private routing/restore proof exists. No commit/push/deployment occurred.
Phase3H.3C remains PREPARED_NOT_DEPLOYABLE. Shortest path:verify current immutable
application images and Caddy/worker UID,finalize owned TLS/config/model cache and
finite deadline/cost packet,then separately authorize ONE private GCE deployment/
start and real upload-to-download E2E with one concurrent job. Use only fresh
owned test DB/volumes;preserve original data/snapshot,service masks and7200sSTOP.
Latest details/changed-file record:CLOUD_E2E_ACCEPTANCE.md,current hosting section.
No cloud/Docker startup,deployment,migration,public ingress,IAM/firewall change or
new execution authorization is implied by this checkpoint.


## Latest offline release checkpoint - 2026-11-12

S2D PASS unchanged. Four actual current app images built/exported;37 OCI blobs and
24 migration SQLs verified. Lock:infrastructure/releases/private-gce-e2e.lock.json.
Actual image runtime/Web tests and strict private Caddy TLS/login/static/metrics404
PASS. Fixed archived worker CRLF and Caddy deny/proxy ordering.39 focused tests and
lint PASS. Existing Whisper/Qwen/ONNX cache bytes verified;no model substitution.
Docker/backend fully stopped at04:19:12UTC;test-owned routing resources removed;
existing containers/volumes preserved. No cloud call/start/deploy/migration occurred.
Phase3H.3C PREPARED_NOT_DEPLOYABLE:complete support-image/model staging and target
admission/TLS/DB/broker/provider verification;then separately authorize ONE private
GCE upload-to-download run. Proposed30min nativeSTOP/25min external/35min confirmed,
$0.50;NOT AUTHORIZED. Fixture-sized quotas remain review-only;accepted256MiB/PID16
unchanged. GitHub push withheld:installed-app branch rules not provably safe.
Bundles preserved;HEAD/index/API/web remain intact. Exact evidence,changed files,
image pins and ordered execution handoff:latest CLOUD_E2E_ACCEPTANCE.md section;
D:/CodexData/clipforge-immutable-d867adc04b3a5ab3/. No prior grant renews.


## Active private E2E continuation - 2026-11-12

S2D PASS is unchanged. Phase 3H.3C remains PREPARED_NOT_DEPLOYABLE; no cloud
upload-to-download result exists yet. The user authorized one conditional GCE
start (30min native STOP, external STOP by25min, TERMINATED by35min, $0.50)
and one temporary OS Login registration. Both remain UNUSED at this checkpoint.
Local Docker remains stopped. No commit/push/deployment/migration has occurred.
Live read-only protected VM/disk/snapshot/IAM/firewall checks passed. Required
15 private staging objects are size/checksum-bound and generation-frozen;
Whisper cache, Qwen blobs, fixture, accepted native and current app archives are
present. Four app image classic-format/diffID checks passed; target loading and
fresh owned DB migration/restore remain unexecuted. Accepted native receipt
establishes ~73.7GiB free on the last guest boot; actual admission is checked again
on the target. All service memory caps total14.125GiB (including stopped init
services), plus256MiB executor, leaving1.625GiB on the16GiB VM. No media limit raised.
Corrected operator packaging, guest-helper path, worker TLS bind paths, readable
ONNX cache, pinned model inventory, non-resetting transfer deadline, child-failure
propagation and owned cleanup. Focused Python7/Node5 tests passed locally;
Linux portable transport/controller/preflight/import checks passed in Cloud Shell.
These are portable/controller results, NOT cloud E2E acceptance.
Current prerequisite: existing Cloud Shell OAuth token has insufficient remaining
lifetime for the complete safety envelope. Routine refresh/reconnect retained its
original expiry; a bounded refresh wait is active with the VM still TERMINATED.
Do not register the temporary key or start until a renewed credential covers the
window, certificate validity is rechecked and final source binding is frozen.
Evidence/public candidate: D:/CodexData/clipforge-private-e2e-preflight-c445a70d6c07a12f/.
Detailed continuation and file inventory: CLOUD_E2E_ACCEPTANCE.md, active section.
This checkpoint never renews a consumed startup, key registration or deployment grant.


## Final private E2E attempt - 2026-11-12 (supersedes active checkpoint above)

S2D PASS unchanged. Phase3H.3C BLOCKED / PREPARED_NOT_DEPLOYABLE. The authorized
ONE startup and ONE temporary OS Login registration are CONSUMED; both remaining
counts are0. No further startup/key registration is authorized by this checkpoint.
Live preflight,15 staged-object bindings,21 Linux transport +5 controller +9 Python
checks, pinned IAP/SSH, guest packet SHA and accepted native image loading passed.
Current application image import exceeded120.010s: docker CLI exit-9/SIGKILL was
issued deliberately by the command-timeout handler. Underlying slow/stalled import
cause is UNRESOLVED; no storage-I/O progress was captured. Do not infer kernel OOM.
No private app readiness, database initialization/restore, broker integrated run,
Whisper/Qwen or upload-to-download workflow executed. No XFS operations were created
in this attempt; previous accepted S2D quota/confinement evidence remains valid.
VM runtime288.731s (~4m49s), compute estimate$0.01075, total estimate~$0.02 (not billing
verification). TERMINATED confirmed within304s of requested start;7200sSTOP restored,
no restart, temporary OS Login keys0, private GCS bucket verified404. Guest cleanup
removed its owned daemon/session, preserved project mappings and acknowledged durable
evidence. Cloud operator private input/downscoped token/leaf-key copies removed.
Original disk/snapshot/IAM/firewall/service masks preserved. Docker Desktop remains
stopped; HEAD/index and96 API/web files byte-preserved. No commit/push/production deploy.
Post-run local candidate: one image import only, authoritative completion checks and
bounded timeout reconciliation, explicit original setup deadline/service reserve,
added progress/memory/disk evidence.15 portable Python tests passed,1 POSIX-only test
skipped on Windows (same mode check passed earlier on Linux);6 Node tests passed.
These corrections are NOT cloud-verified and cold-import timing feasibility remains
unverified. Candidate is not READY_FOR_CLOUD_RETRY. Its packaged authorization permits
0 starts/0 registrations, preventing accidental renewal in a fresh checkout.
Next: separately authorize a brief essential local Docker import validation using
this exact archive and isolated vfs daemon, preserving existing containers/volumes
and stopping Desktop afterward. A subsequent cloud attempt needs a NEW explicit grant.
Evidence/changed files: latest CLOUD_E2E_ACCEPTANCE.md section;
D:/CodexData/clipforge-private-e2e-preflight-c445a70d6c07a12f/native-result-summary.json.


## Final cloud E2E recovery checkpoint - 2026-11-13

S2D PASS unchanged. Phase3H.3C PARTIAL / NOT_ACCEPTED. The ONE startup and ONE
temporary OS Login registration are CONSUMED; remaining counts0. No second startup
or key registration is authorized. VM TERMINATED;7200s STOP restored;restart disabled.

Native PASS:15 source-bound artifacts SHA256 checked before use; all4 immutable
application image IDs verified. Docker import took142.043s. The prior120s timer
interrupted healthy vfs expansion. Private configuration validation also passed.
Blocked before video upload: docker compose create exceeded60s; the timeout handler
killed its CLI (exit-9/SIGKILL). Daemon quiescence then failed; exact daemon exit cause
was not captured. Protected guest quarantine remains. Database initialization, private
application/broker readiness, transcription, Qwen ranking, rendering/captions and MP4
download did NOT run. Do not promote prior S2D or portable results to cloud E2E PASS.

Offline corrections: bounded one-shot create with authoritative reconciliation,
parallel limit2, no implicit recreation, longer owned-daemon grace, explicit exit/
signal evidence and fail-closed quarantine without replacing the original failure.
Linux focused checks:21 Python +13 Node +6 staging =40 PASS,0 skipped. Pinned Compose
flags verified without a daemon. These corrections remain NATIVE_UNVERIFIED.

Runtime1151.848s (~19m12s); compute estimate$0.042882. Ancillary storage/transfer
billing is not finalized. Trial balance before startup$298.99;conservative plan$1.20.
Final proofs:OS Login keys0;owned GCS bucket404;cloud operator secret/certificate
copies removed;original disk/snapshot/IAM/firewall preserved. Guest disk quarantine
is NOT accepted as clean or reusable. Local Docker Desktop was not started.

Evidence: D:/CodexData/clipforge-final-recovery-20261113-8428d2c3/.
Native result, cleanup screenshot, consumed-grant ledger and file inventory are there.
Refreshed Git/source backup verification is recorded in backup-manifest.json. HEAD,
index and API/web formatting are preserved; no commit/push/merge/deployment trigger.
Remote heads were read successfully; external deployment integration branch rules
remain unverified, so publishing the reviewed local branches was withheld.

Next native action requires NEW explicit one-start/temporary-key authorization,
fresh billing/TLS/safety checks, then inspect quarantine before the corrected create,
cleanup and upload-to-download gates. This checkpoint never renews authorization.


## Final reset native result — 2026-11-13

S2D PASS unchanged. Phase3H.3C PARTIAL / NOT_ACCEPTED. ONE startup and ONE temporary
OS Login registration consumed; remaining0. VM TERMINATED at10:52:06.621Z;7200s
STOP restored;automatic restart disabled. No second startup is authorized.

Actual native PASS: original service masks; no active test-owned daemon processes,
mounts or loops; retained daemon-log/residue capture. No disposable daemon was
admitted. Container creation, DB initialization, app/broker readiness, video upload,
Whisper, Qwen inference, rendering/captions and download did NOT run. Prior S2D
results are reused only for their accepted scope. Quarantine is still unaccepted.

Startup10:47:09.154Z;runtime297.467s (~4m57s);compute estimate$0.011074. Ancillary
billing is not finalized. Live preflight trial$298.96;bounded plan$0.85 under$1 ceiling.
Native STOP10500s / independent STOP10100s / confirmation10800s were enforced limits;
the supervisor stopped early on transport failure. Key count0,owned staging bucket
404,cloud operator secret/certificate copies removed. Disk/snapshot/IAM/firewall
and service masks preserved. Docker Desktop remains stopped.

Failure: retained-residue-recovery SSH exit255,IAP_INTERRUPTED,stdout0,stderr41bytes
at10:51:10.579Z. Pre-execution health command also failed; supervisor stopped safely.
Effective ControlPersist30s expired during187.236s review idle;connected state was
not revalidated before dispatch. This avoidable preflight gap was missed. Raw stderr
and server-side IAP trace were not retained;do not invent their exact contents.

Offline correction: finite10800s multiplex persistence;coalesced master-health check
before dispatch;retire a failed generation without replaying uncertain mutating
commands;bounded recognized SSH diagnostics plus stderr digest. One shared identity
window covers10000000ms transport+60000ms reserve. A pre-start three-hour identity
check was corrected before the actual boot;that rejection consumed no start/key.
Verified cached Node24 is reused by exact SHA256 after Cloud Shell /tmp expiration.

Post-run focused Linux validation:38 Node+22 Python=60 PASS,0 skipped. Windows37
PASS+1 LOCAL_CAPABILITY_UNAVAILABLE for Linux child-lifetime behavior;the Linux
check actually passed. The Windows test no longer attempts Docker implicitly.
These are portable/Cloud Shell results;the corrected transport is GCE_UNVERIFIED.
All15 source-bound artifacts staged successfully;Qwen composition recovered32
existing parts with pinned CRC32C zTW+eA==. Guest full SHA256 remained mandatory but
was not reached in this run. No image rebuild or S2D retest.

Evidence:D:/CodexData/clipforge-final-reset-20261113/. Native summary,cleanup screenshot,
zero-authority candidate,file inventory and backup-manifest.json are there. Raw
sanitized Cloud Shell archive:/home/lolmetamer/clipforge-final-reset/final-reset-evidence.zip
192577bytes,SHA2562e90c89875a8e4ae8f3e5af835ce2f1b2a8372e22c3afe4e18fc70c1194b85d3.
No local raw-archive download is verified. A wrongly scoped Cloud Shell download
request was canceled at zero progress. Expired historical generated /tmp cache
links were removed explicitly;current runtime sources remain on the PC.

HEAD/index and96 API/web files preserved;refreshed Git bundle and source ZIP are
verified in backup-manifest.json. No commit,push,merge or public deployment. Push
remains withheld because external deployment-integration branch rules are unverified.

Next: NEW explicit one-start/temporary-key authorization, fresh live billing/TLS/
artifact checks, then validate the idle-master correction and inspect/admit the
retained cache before private container creation and upload-to-download E2E. Do not
run a consumed historical package or promote quarantine to clean without proof.


## 2026-11-13 13:00Z - private cloud continuation ACTIVE

S2D PASS unchanged. ONE new authorized startup consumed at12:47:50.785Z;
no second start. Provider STOP10500s/deadline15:42:52Z; independent STOP10100s,
external10200s and confirmation10800s remain active. Protected infrastructure
and original service masks verified unchanged.
Native SSH PASS:194.652s idle plus controlled authenticated IAP reconnect,
generation1 to2, strict host checking retained. Empty retained daemon recovered:
12 images verified, zero imports/containers; both processes exited0, no forced
signals. Each cached artifact is rehashed. Private deployment began13:00:31Z.
E2E PENDING. Linux25Python+14Node PASS; no S2D retest/local Docker startup.
Trial UI:$298.89,71days,endsJanuary24,2027,Free Trial. Persistent mode DISABLED:
budget is alerts-only/no PubSub STOP; Scheduler API disabled; spend/expiry STOP
and TLS rotation unproven. Retain temporary shutdown. No IAM/firewall/API change.
Evidence:D:/CodexData/clipforge-persistent-e2e-20261113/ and Cloud Shell
/home/lolmetamer/clipforge-persistent-e2e-20261113/operator-code/evidence/.
HEAD/index/formatting preserved; no commit/push. Continue THIS live session only.


## 2026-11-13 final private GCE continuation - supersedes ACTIVE entry

S2D PASS unchanged. Phase3H.3C PARTIAL / NOT_ACCEPTED. ONE startup and ONE temporary
OS Login registration consumed; remaining0. VM confirmed TERMINATED;7200s STOP
restored;automatic restart disabled. Persistent staging was NOT enabled.

Native SSH PASS:194.652s idle, master generation1 to2 after controlled retirement,
authenticated IAP reconnect, strict host verification. Empty daemon admission PASS:
12 immutable images,zero containers,zero imports,both daemons exit0/no forced kill.
All source-bound artifacts were rehashed;four application images reused by exact
identity without reimport. Nine containers were independently inspected as Created;
worker creation later completed in CLI output. Full12-service creation NOT accepted.

Failure13:23:39Z:PRIVATE_CONFIGURATION / CONTAINER_CREATE_COMPLETION_UNPROVEN.
VFS Docker was still progressing after >18GiB writes;the1139.977s client deadline
expired and60s reconciliation could not prove all services. Docker reported no
application execution failure. Timeout SIGKILL targeted the owned CLI group;
recorded cgroup oom_kill remained0. Cleanup Compose stop timed out45.049s waiting
on the incomplete creation graph. Both daemons subsequently exited0 gracefully;
mount/loop released,global project mappings unchanged,TLS copies removed. Container
absence was NOT proven:quarantine retained,never relabeled clean. Fail-closed
supervision stopped the VM;another recovery now requires another start,not authorized.

DB initialization,application/broker readiness,upload,Whisper,Qwen inference,
rendering,captions and download DID NOT RUN. Cached model identity is not inference.
Last completed gate:artifact/image verification plus partial container creation.

Local correction:development create window2400s capped by original setup deadline
with1800s service reserve. Cleanup now inspects owned exact-image containers and
stops actual running processes directly,avoiding Compose graph convergence for
Created-only containers. Independent container absence/daemon/mount/quota checks
remain mandatory. Focused Python27/27 Linux PASS;Windows26PASS+1 POSIX capability
skip. EarlierLinux25Python+14Node passed. These corrections are GCE_UNVERIFIED.
Zero-authority candidate SHA25606c05d1e9e5196d429fa55accf7459432a76453c38e07bc602989285b6b04683.

Start12:47:50.785Z;termination confirmation elapsed2260.906s (~37m41s).
Compute estimate$0.08417;ancillary disk/storage/network billing not finalized.
Python supervisor completed2295.16s including STOP restoration. Temporary key count0,
owned GCS staging404,cloud operator credential/certificate copies removed. Original
disk/snapshot/IAM/firewall and service masks preserved;local Docker stayed stopped.

Persistent24/7 remains BLOCKED:trial$298.89/71days/endsJanuary24,2027/Free Trial;
conservative fixed-through-expiry estimate$245.40 leaves~$53.49 before network/ops
reserve. Existing budget has five alerts,no PubSub STOP;Scheduler API disabled.
Independent spend/expiry cutoff and broker TLS rotation are not operational/tested.
No APIs/IAM/firewall enabled or changed;temporary3h protection was retained.

Evidence:D:/CodexData/clipforge-persistent-e2e-20261113/native-result-summary.json.
Cloud sanitized archive:29723bytes,SHA256
3f51302227b828b50067d8eef19e3da8ed0d65b9219aa50f61450e5f2de22d2f.
Exact-file browser download reported Success;local archive presence/hash NOT verified.
Source/index backup refreshed separately;HEAD/index and96 API/web baseline files
preserved. No commit,push or merge;external deployment triggers still unverified.
Task file inventory:task-files.json (five code/tests,these three documents).

Exact next action:NEW explicit one-start/temporary-key grant,read-only quarantine
reconciliation,then corrected source-bound private deployment and real upload-to-
download. Preserve quarantine until authoritative absence and clean shutdown are
proven. Do not replay consumed authorizations or enable persistent mode without
verified independent spending/expiry protection.


## 2026-11-14 application storage candidate

VFS is explicitly selected,not a compatibility fallback. Preserve the accepted
media VFS/XFS/seccomp/Landlock/256MiB/16-task boundary. A separate application
daemon has a different deterministic session/socket/containerd/data root and
requires a native OverlayFS copy-up/unmount probe. Support images transfer locally
by exact immutable IDs; no system-daemon edits. Backup binds the exact derived
application daemon; both daemon cleanups remain mandatory. Linux28 and focused
DB ownership5 tests PASS; native pending. Live trial:298.80USD,71days,endsJanuary24
2027,Free Trial. New grant:ONE startup,3h bounded, planning ceiling. Persistent
transition NOT authorized. Reconcile quarantine first. Evidence:
D:/CodexData/clipforge-vfs-recovery-20261114/.


## 2026-11-14 recovery audit â€” supersedes stale DEPLOYING checkpoint

Live Codex browser confirms VM Stopped, restored 2-hour STOP, restart Off.
Controller confirms termination November 14 01:24:09 Asia/Shanghai, before original
03:27:50 termination deadline. Zero remaining starts; no startup authorized.
Retained evidence advances last gate: support restoration complete, four app images
imported and all12 services VERIFIED_CREATE. Then PRIVATE_CONFIGURATION /
FOREIGN_VOLUME_DENIED; cleanup inventory incomplete, quarantine retained.
Full upload-to-download NOT_ACCEPTED. No security policies changed or gates rerun.
HEAD/index and historical source ZIP/Git bundle integrity verified; nine source
entries differ from older backup and are preserved in recovery delta.
Next: offline ownership/inventory diagnosis; fresh grant required for native work.
Details/evidence: [recovery audit](PHASE_3H_3C_RECOVERY_AUDIT_20261114.md).


## 2026-11-14 offline volume/inventory correction

Cleanup short/full Docker ID mismatch corrected with canonical complete inventories.
Private proxy override now declares named /data and /config volumes; ownership gate
remains fail closed and is strengthened to exact manifest names/labels/driver/path.
Exact historical rejected volume metadata was NOT exported: no adoption/deletion;
quarantine still unadmitted. Offline11 Python +32 preflight PASS (1 Windows POSIX
capability skip),9 profile PASS; native correction unverified. Source-bound,
zero-authority reconciliation candidate prepared; deployment not ready until exact
retained ownership is proven. No startup/deployment authorized or performed.
See [volume correction](PHASE_3H_3C_VOLUME_CORRECTION_20261114.md) for evidence,
file inventory, tests and the conditional route to full video E2E.


## 2026-11-14 authorized native volume/E2E session ACTIVE

ONE startup consumed11:02 Shanghai; zero remaining. Independent STOP by13:50:32,
provider STOP13:57:14, termination due14:02:12; no persistent mode. P0 native ownership
PASS: exact anonymous minio-init /data volume identified through complete stopped
container/image/mount graph,provenance retained,owned graph reconciled without
adoption.11 app/support +3 media images verified,no import. Both forensic daemons
cleanly quiesced; separate source-bound cache admissions restored. Corrected named
initializer volume packet released; artifact rehash/deployment in progress.
Full E2E NOT_ACCEPTED. See [active native report](PHASE_3H_3C_NATIVE_VOLUME_E2E_20261114.md).


## 2026-11-14 native volume/E2E FINAL — supersedes ACTIVE

P0 ownership PASS: exact anonymous minio-init /data volume identified through the
complete stopped canonical graph and pinned image declaration; provenance retained,
owned resources reconciled without adoption.11 app/support +3 media images reused,
zero imports; all12 corrected containers CREATED. P1 startup FAIL at migrate exit1:
pinned Linux Prisma schema engine missing from runtime; private-network download
fails EAI_AGAIN. Official artifact request returned403; no verified engine admitted.
Full video E2E PARTIAL / NOT_ACCEPTED; no upload or video-processing stage ran.
Both attempts cleaned fully, model/image caches preserved. VM TERMINATED11:30:20
Shanghai,7200s STOP restored,restart Off; remaining starts0,key count0,owned staging
404,task secret copies removed. Confirmed session28m08s;compute estimate$0.062316,
ancillary billing pending. Pending Dockerfile/readonly-engine source corrections
are not built/native-validated. Next: verified pinned engine + offline migration
closure gate,then fresh one-start authorization. No persistent mode authorized.
Evidence/tests/full changed-file inventory: [native report](PHASE_3H_3C_NATIVE_VOLUME_E2E_20261114.md).

### 2026-11-14 — Phase 3H.3C offline Prisma migrator closure
Exact cached Prisma7.10.0 OpenSSL3 engine verified from retained digest-bound bundle;
old image carried OpenSSL1.1 target despite Bookworm/OpenSSL3 runtime. Immutable
repair image built offline. Actual image: all24 migrations PASS on fresh tmpfs
PostgreSQL, idempotent rerun PASS;6 admission tests,3 release tests PASS;33 prior
preflight tests completed with one Windows skip. Release archive39 blobs verified;
Git HEAD/index/backups unchanged. No cloud operations. Native migrator/startup and
full video E2E remain NOT_ACCEPTED. Next requires fresh bounded start authorization,
safety/billing preflight and fresh packet binding to corrected release; preserve S2D.
Detailed provenance, digests, commands and full changed-file inventory:
[Prisma closure report](PHASE_3H_3C_PRISMA_MIGRATOR_20261114.md).
### 2026-11-14 — Phase 3H.3C corrected Prisma native continuation (active)
Fresh user authorization: one bounded start, conditional on live billing/safety.
Zero starts consumed so far. VM readback TERMINATED, original7200s STOP/no restart;
billing enabled/account open, trial$298.52, plan$0.85. Corrected archive digest
verified locally/in Cloud Shell. Exact predecessor cache admission and archive
preservation correction: focused2 tests PASS locally;6 engine admission tests PASS.
Private staging transfer recovery is in progress before startup; all accepted S2D
controls and Git HEAD/index preserved. No persistent mode authorized.
Current evidence and file inventory: [active native report](PHASE_3H_3C_PRISMA_NATIVE_E2E_20261114.md).
Native start consumed at2026-11-14T10:10:46.685Z; actual VM start10:11:02.936Z.
Pre-start artifact/infrastructure/Linux operator admission PASS; one temporary
OS Login key verified. Python independent supervisor alive; provider10500s
STOP/no restart read back RUNNING. External STOP by12:59:06.685Z, provider STOP
about13:06:02.936Z, termination confirmation by13:10:46.685Z. No starts remain.
Pinned IAP backend and SSH connection established. Native deployment is active;
migrations/startup/video acceptance still pending. Serial GCS staging completed
all3 objects; optional HTTP fallback did not send data (stricter source-token
lifetime gate denied), and final mandatory staging/source gate passed.
### 2026-11-14 — Phase 3H.3C Prisma native continuation FINAL
One start consumed; no starts remain. VM TERMINATED at10:20:32.390Z (18:20 Shanghai),
original7200s STOP/no restart restored, temporary OS Login keys0, owned staging404.
Corrected migrator image imported/immutable engine bound PASS. Native Prisma NOT_RUN:
actual stale Compose payload lacked required Caddy /data and /config named mounts;
PRIVATE_PROXY_NAMED_VOLUME_REQUIRED blocked before container creation. Startup FAIL;
full video E2E NOT_ACCEPTED, no upload/processing stage. Cleanup denied incomplete
pre-creation volume inventory; all4 daemons exited0, secrets scrubbed, quarantine
preserved and no ownership guard weakened. Actual runtime9m29.454s; compute~$0.0212,
ancillary billing pending. Actual-payload preflight added and corrected12-service
private payload validated offline;4 new regression tests PASS. Git HEAD/index,
backups/API/web formatting and S2D unchanged. Next: fresh bounded authorization,
complete native quarantine inventory/quiescence proof, then corrected native run.
No persistent mode or second start authorized. Detailed evidence/tests/file inventory:
[final native report](PHASE_3H_3C_PRISMA_NATIVE_E2E_20261114.md).
### 2026-11-14 — Phase 3H.3C complete offline deployment preflight
PASS: actual freshly rendered12-service/10-volume candidate and native-normalized
projection; initialization/dependencies/readiness, image/resource/network bindings,
Caddy mounts, Prisma proof and fresh role-restricted TLS verified.34 deployment,
7 read-only inventory and4 affected helper tests PASS; actual TLS/negative checks
PASS. Separate GET-only application/media inventory contracts prepared; no resource
admission/removal or marker writes. Source-bound candidate427174bytes SHA256
14ebf3769a1553ff528dbec35c2e0bde5f70a3196a8c5f3814b2d2f60a9d9316.
No cloud operations/startup; prior grant remains exhausted. Native deployment gated
on complete quarantine ownership/quiescence proof under one fresh bounded grant,
then migration/health/one video in that same run. Full E2E remains NOT_ACCEPTED.
Git HEAD/index/backups/API/web formatting and accepted S2D controls preserved.
[Preflight evidence and complete file inventory](PHASE_3H_3C_DEPLOYMENT_PREFLIGHT_20261114.md).
### 2026-11-15 — Phase 3H.3C final native attempt and corrected continuation
Native pre-deployment inventory PASS:app13 images/0 containers/3 owned model
volumes;media3 images/0 containers/0 volumes;clean forensic quiescence. Proven
retained authority is a3e68d967ec156cd, not the older candidate template's c445.
Application startup FAIL at APPLICATION_STORAGE:omitted retained rehydration/
excluded-image metadata caused an absent Redis export from the media VFS cache.
Prisma NOT_RUN;no video stage;full E2E NOT_ACCEPTED. Cleanup failed closed on
uninitialized config;quarantine preserved,4 daemons exited0,guest secrets scrubbed.
One startup consumed;TERMINATED15:53:44.923Z November14,7200s STOP restored/no
restart. Runtime14m24.073s,compute~$0.03217,ancillary pending. Keys0;two owned GCS
buckets404;11 task-only cloud secret copies removed. Persistent mode NOT_READY
(no budget PubSub STOP/Scheduler);no second startup authorized.
Offline authority/restoration binding and explicit preconfiguration-quarantine
correction:24 focused tests PASS,actual protected config/TLS PASS,3 metadata
negatives rejected. Corrected81-source-file candidate436192bytes SHA256
 d5d21d0cb9a820c1c68c51581d1854e47f38b6c1560f29e62c72d481489d110d.
Native correction unexecuted. Next:fresh bounded grant and current quarantine
ownership/quiescence proof,then24 migrations/stack health/one video in same run.
Git HEAD/index/backups/API/web formatting/S2D unchanged. Detailed cause,tests,
safety,source package and full changed-file inventory:
[Final native deployment report](PHASE_3H_3C_FINAL_NATIVE_DEPLOYMENT_20261115.md).
### 2026-11-15 — Phase 3H.3C shared local/cloud deployment parity
Canonical contract/resolver now shared by source rendering, native guest and local
12-service/10-volume runner:images, mounts, startup stages and model paths. Actual
images validate runtime configuration before writes;source/candidate resolved diff0.
Fixed private-mail canonical DB/queue binding without weakening its guard, Caddy
bucket consistency, offline Whisper uv --no-sync and local Ollama models/ layout.
Actual24 migrations/raw checksums+safe repeat,storage/Redis/Postgres,API/Next,
Whisper startup,Qwen inference,private TLS/Caddy/API/S3 routing and metrics denial
PASS.96 focused regressions PASS. All disposable resources removed;existing23
containers/23 volumes unchanged. Docker Desktop restored to initial stopped state.
Full local deployment NOT_READY:actual worker fails closed MEDIA_ISOLATION_UNAVAILABLE;
tools/model/credentials readable,broker ECONNREFUSED. No fake executor. Registration/
email/MFA/video NOT_RUN;accepted S2D unchanged,cloud E2E NOT_ACCEPTED. No GCE operations.
88-source candidate471128bytes SHA256
2f60d85aef4659ab44abc80ba66856541e88499a5d107e3e4a3337c2e7b2b790.
GCE preflight now binds matching component receipt and classifies only native broker
availability as pending;stale source/config/images or ordinary/TLS failures deny.
Next requires fresh bounded startup authorization:billing/STOP,current quarantine
inventory,accepted broker+same startup plan,then authentication and one real video.
No persistent mode or startup authorization renewed. Git/index/backups preserved.
[Parity evidence,commands,limits and changed files](PHASE_3H_3C_LOCAL_CLOUD_PARITY_20261115.md).
### 2026-11-22 — Phase 3H.3C recovery checkpoints
Last verified deployment remains November 15 local component PASS. Native broker,
worker and cloud E2E remain pending. Added source-bound stage snapshots, native
and video replay fences, and live authenticated GET-only video recovery with
recorded run IDs. Whole-stack supervisor reattachment remains unavailable.
152 tests passed and one capability test skipped. Docker Desktop was not started.
Verified recovery candidate and exact read-only status/recovery commands are in
[the recovery report](PHASE_3H_3C_DEPLOYMENT_RECOVERY_20261122.md).
Next requires fresh TLS and bounded cloud authorization, live billing/STOP
preflight, current quarantine proof and one native upload-to-download run.
### 2026-11-22 — Final cloud startup held at safeguard gate
One conditional startup was authorized, with provider STOP at 7200s, external
STOP by 4500s, TERMINATED by 6000s, automatic restart off and $1 planning ceiling.
Zero starts used. Live console showed STOPPED, 7200s STOP, restart off, e2-standard-4
and retained 100 GB boot disk. Trial credit was $297.22 with 63 days remaining.
Refreshed candidate SHA256 e790467ba9bad79ea9944ee9fdf43445aa22c5c81b3a1eb80ccebad2ccb73583
matched. Its source-bound launcher expects provider 10500s and external
10100s/10200s with termination by 10800s in development mode. Short mode changes
provider STOP to 1800s. The compiled controller also rejects a provider deadline
beyond its session envelope. No compatible independently verified supervisor was
available in the candidate. No cloud mutation or staging occurred. Next: bind and
test a launcher that retains the 7200s backstop and independently enforces the
authorized shorter deadlines before using the single startup. E2E remains pending.
### Final supervisor compatibility correction
Local compatibility passed. Private development now reads back the original
7200s provider STOP without changing scheduling. The independent Python supervisor
requests STOP at 4400s or on controller exit. The Node watchdog requests STOP
at 4450s. Both use a 6000s termination verification boundary. The provider
timestamp must still be valid and within the configured 7200s duration.
23 focused tests passed, including real local controller process exit/kill
with an injected STOP endpoint, repeated STOP and late readback rejection.
Live independent STOP delivery, SSH loss and watchdog failure were not exercised
against GCE. The authorization remains unused. No cloud operations occurred
during this correction. Last live state was STOPPED with restart off.
Source-bound candidate: D:/CodexData/clipforge-deployment-recovery-20261122/deployment-supervisor-120m.zip
SHA256 fc5ea36ff4258291ffd0138a75a9602a1e19059b43724d47714987cca7088d23.
90 source files and protected deployment configuration/TLS checked.
Next: verify live independent STOP supervision and current protected resources
before consuming the existing one-start grant.
Changed: prototypes/controlled-startup/{adapter,controller}.ts,
scripts/private-gce-control.py, tests/native/{acceptance-transport,private-gce-controller,private-development.test}.cjs,
tests/native/private_supervisor_test.py, tests/unit/private-gce-development.test.ts,
docs/PROJECT_STATE.md and docs/CODEX_HANDOFF.md. External candidate and adapter
bundle are in the recovery directory. Git index unchanged.
### Final watchdog preflight
Verified the 90-source watchdog candidate and nine focused local checks. Live
read-only Compute permission check returned instances.get, instances.start and
instances.stop for clipforge-staging. Billing and the pinned VM, retained 100 GB
disk, rollback snapshot, IAM and firewall fingerprints matched. VM TERMINATED,
provider STOP 7200s and restart off. A same-UID process in its own Cloud Shell
session survived its launcher being killed and read TERMINATED from the live API.
This was a read-only process probe, not a STOP delivery test. The actual Node
controller does not monitor loss of the outer Python watchdog. Its fallback
waits for the scheduled STOP instead of stopping immediately on supervisor loss.
Both processes also share the Cloud Shell host. Preflight failed before boot.
No VM start, key registration, staging or STOP request occurred.
### Cross-watchdog repair
Node checks the Python parent PID and sequenced private-pipe heartbeat with a
12s freshness limit. A failure cancels the guest verifier and triggers immediate
fenced STOP; Python handles controller exit and retries transient STOP failures.
STOP requires pinned instance ID and matching observed boot when known. Before
first boot observation the fence relies on the claim timestamp and a 120s window.
Compute read and STOP are separate requests, so exact boot ownership cannot be
guaranteed against a concurrent VM restart. Both watchdogs also share a host.
30 focused tests passed, including real process/pipe failure injection. Live
cloud termination behavior was not run. Startup remains unused.
Candidate D:/CodexData/clipforge-deployment-recovery-20261122/deployment-cross-watchdog.zip
SHA256 c84ae7e757e379b32915f507aef316729a9a5896f0baf3eb72d654c48e85c42f.
Files: adapter.ts, controller.ts under prototypes/controlled-startup,
scripts/private-gce-control.py, tests/native/private-gce-controller.cjs,
tests/native/private_supervisor_test.py, tests/native/private-watchdog-pipe.test.cjs,
PROJECT_STATE.md and CODEX_HANDOFF.md. No cloud operations.
### Revised 90-minute provider STOP authorization
Prepared a 91-source candidate for 5400s provider STOP with readback before boot,
4400s Python and 4450s Node STOP, and 6000s termination verification. The wrapper
checks TERMINATED and exact instance ID before restoring 7200s, then verifies
readback. Shutdown receipts now record restoration errors and observed scheduling.
30 focused tests passed. No cloud changes or starts were made. Last verified VM
state remains TERMINATED with the original 7200s STOP policy and restart off.
The launcher requires a private GCS bucket and generation-bound speech fixture
before arming. The last verified cleanup found the task-owned bucket absent.
The revised grant prohibits additional cloud resources. Use an existing approved
private staging source or explicitly authorize recreating temporary staging before
changing the VM policy. The single startup remains unused.
Candidate D:/CodexData/clipforge-deployment-recovery-20261122/deployment-provider-90m.zip
SHA256 a3bc753154989f50029da980512f374039c0eca5fb29aab538439eb550c9119b.
Files changed: prototypes/controlled-startup/{adapter,controller}.ts,
scripts/private-gce-control.py, tests/native/{private-gce-controller,private-development.test}.cjs,
tests/unit/private-gce-development.test.ts, PROJECT_STATE.md and CODEX_HANDOFF.md.
External adapter bundle and ZIP are in the recovery directory.
### Private staging checkpoint

Created gs://clipforge-e2e-a3e68d967ec156cd in us-central1 after finding no
existing bucket. Public access prevention and uniform access were verified.
Owned generations: private-gce-e2e.lock.json#1795307638880483 and
real-ai-short.mp4#1795307645044660. Both downloaded SHA-256 hashes match.
Cloud Shell staging receipt: ~/clipforge-staging-90m.vRymyNaS.
Verified candidate extracted to ~/clipforge-provider-90m.0VFYts9H.
Read-only prepare stopped at the missing candidate-bound private operator input.
Existing Cloud Shell copies have a different SHA-256. Await explicit transfer
approval for the TLS-bearing input to the restricted operator directory.
Then rerun python3 scripts/private-gce-control.py prepare --root "$PWD"
from that directory before any scheduling change. VM TERMINATED, original
7200s STOP and automatic restart disabled. Startup remains unused.
Staging retained for continuation. Cleanup must use exact recorded generations
and verify the bucket is empty before deletion.

### TLS reconciliation and single-start native result

The November 22 candidate-bound TLS input matched source and destination SHA-256.
All three issued certificates matched their keys, chain, roles, and intended
hostnames where applicable. Read-only Linux deployment preflight and 10 watchdog
tests passed. One startup was consumed. Provider readback showed 5400s STOP and
automatic restart disabled. IAP and read-only native inventory succeeded.
The cache roots and three retained application volume directories exist, with zero
container directories and 13 application and 3 media image configs rehashed.
Both required cache-admission receipts were absent, and the application Docker
root failed the canonical ownership/permissions predicate. Quarantine was
preserved. No deployment, migrations, broker/worker readiness, or video ran.
Immediate supervised STOP succeeded. VM TERMINATED after 203.9s, original 7200s
STOP restored and verified, automatic restart disabled. Temporary OS Login key,
Cloud Shell secret copies, and the two owned GCS generations and bucket were
removed and verified. Sanitized receipts: ~/clipforge-provider-90m.0VFYts9H.
Next: prepare independent native volume ownership and root-mode evidence review
using retained evidence. A new startup requires fresh explicit authorization.

### Fresh application Docker root

November 15 opened both isolated daemons after consuming their one-use admission
receipts. Application support export failed and cleanup stopped before reissuing
receipts. November 22 read-only evidence found both receipts absent and the
historical application Docker root at
/var/tmp/clipforge-media-isolated-06d7dc85bac21eb1/docker-data failed the combined
canonical ownership/mode predicate. The capture did not record individual UID or
mode values. Zero containers, known image configurations and three named volume
directories are insufficient to reestablish full ownership.

New private-development policy fresh-per-attempt-v1 derives a distinct daemon
identity per attempt, reserves 50 GiB on its filesystem, claims the root exclusively
and verifies root ownership, inode and empty OverlayFS Docker inventory. It records
initialization evidence only after those checks. Existing roots never qualify,
including interrupted roots with plausible receipts. Cleanup uses verified container
absence and the owned daemon mount cleanup. Uncertain cleanup preserves the root.
The accepted media configuration and admission checks are unchanged. The missing
media receipt now stops the fresh path before guest staging or either daemon starts.

100 focused tests passed, one Windows POSIX capability skip. Native execution
and full-stack E2E were not run. Verified candidate outside the repo:
D:/CodexData/clipforge-deployment-recovery-20261122/deployment-fresh-application-root.zip
SHA-256 edbc74e97b4d8f6f436459084cd4d26927a84a0603dba7a1c121f0ba797cefeb.
Verified 115 code bindings, 91 worktree bindings and 16 artifact bindings.
Exact application and native runtime archive SHA-256 verified locally. Complete
model and fixture availability remains unverified this turn. No cloud operations.
Next: establish independent read-only media ownership/quiescence evidence and
verify every exact model and video artifact source before requesting a fresh
bounded startup. No permission has been renewed.

### Fresh media admission and complete artifact preflight

Historical media ownership remains unproven. Missing one-use receipt, no active
daemon and three matching configs establish neither complete ownership nor
readmission. Preserve the old media and application Docker roots. Both new roots
are exclusive to one attempt. The media daemon still uses the accepted VFS
configuration. The fresh XFS backing and broker staging are attempt-scoped.
A new media checkpoint requires the existing native XFS/quota/confinement check
and fresh watchdog pulse before database and service startup. Limits remain
256 MiB and 16 tasks. Failed initialization preserves uncertain resources.

Verified all 15 public objects locally by full SHA-256 (6,552,059,982 bytes),
including four Whisper and six Qwen files, ONNX, the audio/video fixture and
release lock. Verified four application configs, three archived native/support
configs, all 24 SQL files after LF normalization, the executable migrator engine,
the protected private input digest, and five support-image registry manifests
and Linux/amd64 configs. Registry layer pulls, live guest space and native
admission remain pending. Policy requires 50 GiB free before provisioning,
12 GiB runtime reserve, and a 512 MiB isolated XFS backing file.

125 targeted tests passed, six capability skips. No cloud operations. Candidate:
D:/CodexData/clipforge-deployment-recovery-20261122/deployment-fresh-application-media.zip
SHA-256 1ee0f501c848264e5beb72f6e8e0c027196dfbd88a0e32eb42f322f682c2b440.
116 code, 91 worktree and 17 artifact bindings verified. The candidate contains
fresh-media-artifact-inventory.json and RECOVERY.txt. After explicit authorization
for one private bucket and one bounded startup, stage the 15 exact objects.
From the protected operator directory run:
python3 scripts/private-gce-cloud-stage.py --root "$PWD" --verify-all
python3 scripts/private-gce-control.py prepare --root "$PWD"
Then complete live safeguards and private transport checks before startup.
Use 90m provider STOP, Python 73m20s, Node 74m10s, confirm by 100m, restore 120m.
No startup was authorized or used for this work.

### Final native acceptance preflight stopped before startup

Reverified the authorized candidate SHA-256, 116 code/91 worktree/17 artifact
bindings, all 15 local public artifacts, five pinned Linux/amd64 registry
manifests/configs and the private TLS input validity. Verified current billing
enabled with about USD 297 trial credit, protected 100 GB boot disk and READY
rollback snapshot, and VM TERMINATED on the original 7200s STOP with automatic
restart disabled. No public IPv4 was returned. IAM matched the candidate pin.

The last native inventory from this same boot recorded 20,396,789,760 bytes
(19.0 GiB) available on the shared ext4 filesystem for /var/lib and /var/tmp,
against the required 50 GiB. The current firewall list also fails the
candidate's full JSON hash check even when order is normalized by permutation.
Observed IAP TCP/22 rule remains and default public SSH/RDP are disabled.
No policy change was made; the exact firewall field difference is unverified.

No VM start, provider-policy change, bucket, temporary SSH key, TLS transfer,
or staging was performed. The one-start grant remains unused. Next: establish
a separately approved capacity plan that preserves quarantine and account for
staged bytes, and reconcile the firewall evidence without policy changes.

### Capacity and firewall reconciliation

Firewall gate PASS. The live raw digest exactly matches the controller pin.
The earlier manual comparison omitted 95d. Effective nic0 policy permits
IAP-range TCP 22 only. Capacity remains blocked by a 33,290,301,440-byte gap
to 50 GiB. No per-directory allocated-byte inventory proves safe reclamation.
Recommended plan is one temporary 64 GiB pd-balanced with explicit path
binding of all large staging, model and Docker writes. Implement and test
the path binding before requesting provisioning. Original VM stays TERMINATED
and one start remains unused. No cloud changes.
[Capacity and firewall evidence](PHASE_3H_3C_STORAGE_FIREWALL_20261123.md).

### Temporary data disk contract

Offline contract now maps staging, native extraction, both fresh Docker/containerd
roots, model volumes, temporary files and the media XFS backing to one exact
64 GiB attempt disk. Device/API identity, boot-disk exclusion, blank-signature
format gate, 50 GiB post-staging check, 12 GiB runtime reserve, receipt-bound
resume, and owned-only detach/delete checks are implemented. Focused tests:
49 Python passed with one Windows capability skip; 11 controller tests passed;
Python compilation passed. No disk was created or mounted. Native ext4 space,
OverlayFS and XFS admission remain unverified. The prior ZIP does not include
these changes; do not deploy it as the new candidate.

VM remains TERMINATED and the existing single-start grant remains unused.
Next prerequisite is separate authorization for one blank 64 GiB zonal
pd-balanced disk, exact attach/format/mount, and proof-gated detach/delete;
then refresh the source-bound candidate and run the separate live safety
preflight before using any startup grant.
[Disk preparation evidence](PHASE_3H_3C_TEMP_DATA_DISK_20261123.md).

### Local app usability checkpoint — 2026-11-25

The Windows launcher now reuses only matching healthy services, waits for a
matching worker that is still starting, verifies API/worker/frontend readiness,
and leaves unknown port listeners untouched. Stop-process identity checks now
match the actual Node child command lines. `start-clipforge.bat` completed
locally; the 24 migrations were current and all three app endpoints passed.
The browser-facing failed project explains that its six-word transcript came
from the deterministic test provider. The host-run localhost:3000 app has no
host-reachable Whisper service. A separate Docker staging project has a
Whisper container and real-AI configuration, but uses separate network,
database, and storage; it is not connected to this uploaded project. Inference
readiness was not verified. No video was reprocessed and no cloud operation
occurred. See `LOCAL_DEVELOPMENT_GUIDE.md`.

The failed-project UI now exposes `Retry processing` and `Remove project`.
Same-source retries create an idempotent fresh workflow only with real
transcription and semantic providers configured; demo mode returns a clear
409 instead of queuing identical placeholder work. Remove archives a terminal
project from the list and preserves uploads/output; active processing and
uploads are protected. Four focused test files (8 tests), API/web typechecks,
and focused ESLint passed. The live page showed both controls; neither retry nor
archive was invoked on the user's project.

### Project media deletion — 2026-11-25

The project removal confirmation now permanently removes its database-owned
uploaded source and generated binary media, then archives the project and keeps
processing history. It refuses active work and shared/unverified assets; exact
storage keys are deleted idempotently, with a durable retry marker for partial
storage failures. `POST /projects/:id/archive` retains the previous archive-only
behavior. The delete action is visible in the terminal workflow panel as well as
the page header. Six deletion and two archive regressions passed; API/web typechecks,
Prisma validation and API/web ESLint passed. The feature was not invoked on any
existing project. Details: [local media deletion](LOCAL_PROJECT_MEDIA_DELETE_20261125.md).

### Local launcher stop behavior — 2026-11-25
stop-clipforge.bat now invokes an ownership-checked PowerShell stop routine for the Next.js dev server, API and worker, including verified child processes discovered from listener ports. It stops only the default ClipForge infrastructure Compose project and the explicitly named clip-local-staging-3f1 Compose project. Docker containers and named volumes are retained; unrelated processes/projects are untouched. Validation performed: PowerShell parser check passed. The stop routine was not executed during this change, so live stop behavior remains unexercised. See scripts/local/Stop-ClipForge.ps1.
