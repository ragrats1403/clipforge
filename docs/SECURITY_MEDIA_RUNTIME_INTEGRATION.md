# S2D runtime integration â€” PARTIAL, native host acceptance pending

Latest authorized cloud retry (2026-11-04, b94e2a7c135f608d): **BLOCKED** before
SSH authentication/guest commands. IAP SDK logs confirm backend port 22 connection
failure (4003). One startup and one temporary OS Login registration were used.
VM confirmed TERMINATED in 178.083s; STOP=7200s restored; temporary key removed.
No bundle transfer or native broker/XFS/FFprobe test ran. Effective IAP-only ingress
is present; the finer guest/network cause is unproven. Local SSH round-trip and
portable Gate A evidence remain valid local results. Another startup is outside
this exhausted authorization. See the final authorized-retry result below.

Previous authorized execution (2026-11-03): **PARTIAL.** Portable Gate A passed.
The single additional startup reached fresh guest containment and safe upload
preparation, then failed on a recoverable concurrent gcloud metadata mutation.
The harness prematurely stopped instead of retrying that conflict. Native Gate B
and the broker/FFprobe chain remain NOT RUN. The VM is TERMINATED, STOP=7200s is
restored, and this authorization's one-start allowance is exhausted. The metadata
conflict and precheck retry defects are corrected locally and regression-tested;
the corrected transport has not passed cloud acceptance.

Previous continuation (2026-11-02): **BLOCKED at the offline classic/VFS preload
gate; zero cloud starts used.** Corrected cross-store image identities and passed
local fixture/integration checks do not substitute for the missing target-store
load/lookup proof. See the final continuation section below.

Previous acceptance outcome: **PARTIAL â€” native fixture provisioning failed before
the XFS/broker/FFprobe chain ran.** One authorized startup was used; the VM was
confirmed TERMINATED and its prior 7200s STOP safeguard restored. See the native
acceptance result below. Earlier implementation/test results are historical
checkpoints, not evidence that the complete native chain passed.

Date: 2026-11-01 (Asia/Shanghai). Branch `main`, HEAD
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`. The previous 58-test/26-Python-test
checkpoint is preserved in [the continuation report](SECURITY_MEDIA_INTEGRATION_CONTINUATION.md).
The "Design video clipping SaaS spec" chat was read for continuation context.

## Actual implementation chain

```text
production main.ts
  -> productionProbeBroker: required endpoint, client cert/key, CA, readiness
  -> MediaJobProcessor / isolatedProbe (identity only, caller abort/deadline)
  -> HttpsProbeBroker (TLS 1.3, hostname/CA verification, request UUID)
  -> host media-broker-main.ts (mTLS + exact certificate pin -> workerId)
  -> AuthorizedProbeBroker (live relational DB fence + finalized S3 identity)
  -> broker-owned bounded staging and verified read-only descriptor
  -> NativeProbeExecutor (fixed Python script, clean environment, inherited fd 3)
  -> runtime.py (durable reservation, XFS project, independent sealed input copy)
  -> disposable digest-pinned Docker executor (UID/GID 65534, cgroup limits)
  -> executor.py (Landlock + closed seccomp policy, fixed FFprobe execve)
  -> bounded JSON, teardown, quota reclamation, authorization recheck
  -> matching UUID response, normalized MediaProbe, worker claim recheck
```

This chain is implemented and production bootstrap is wired. Its parts have
been exercised separately; **the complete chain with real XFS provisioning has
not been executed**. This report does not classify local production completion
or overall S2D security acceptance as PASS.

The production host service uses the existing worker package's built dependencies
and authorization/storage core. It is not an application HTTP upload handler.
The internal broker request only supervises one fixed metadata operation; durable
job history, attempts, retries, publication and usage remain with PostgreSQL/Worker.
The prototype Unix fixture broker is not a production server or fallback.

## Security and lifecycle

- TLS requires a valid client chain and a pinned leaf SHA-256 fingerprint.
  The host-owned pin map supplies worker identity; CN, request fields and queue
  claims do not establish it. The [ADR amendment](SECURITY_MEDIA_ISOLATION_ADR.md)
  documents replacing the prototype's fixed UID peer transport with private mTLS.
- Requests contain a UUID and strict probe identity/timeout. No caller commands,
  host paths, image names, argv, policy values or mounts are accepted. One active
  host request and one durable runtime operation are allowed. Duplicate UUIDs
  reject; the durable journal preserves rejection across broker restart.
- Authorization requires the worker, workspace, asset, current attempt, live lease,
  RUNNING job/attempt, ingestion type, asset SHA/status and no cancellation intent.
  The source key/ETag/length/type come from validated durable finalized identity.
  Checks occur before staging, executor entry and result release. Failure handling
  now locks the live job fence before changing an asset, preventing a stale broker
  error from rejecting a newer attempt's source.
- Broker staging is private and root-owned. The native helper receives only the
  verified descriptor, reads positionally, independently hashes a fresh root-owned
  file in its project tree, and mounts only the new input directory read-only.
  The caller never supplies that file and cannot traverse its root-only parent;
  executor UID 65534 cannot modify it. No hard link to worker scratch is used.
  This is a real independent-copy sealing implementation, not chmod of a worker file.
- Root-owned protected configuration, scripts/imports and ancestor directories
  are mandatory. Linux x86_64, a preprovisioned private XFS root with
  `prjquota,nodev,nosuid,noexec`, project accounting/enforcement and cgroup v2
  are required. Rootless/remapped Docker is rejected for this host policy.
- Each reservation consumes a unique project ID from an explicitly reserved
  range. There is no automatic ID reuse/reset. Existing nonzero project usage
  blocks assignment. Hard limits are read back before any media copy. The run
  root gets PROJINHERIT, inherited project/flags are verified on both directories,
  and the input file's project is verified. Global project mapping files are not edited.
- The hard project byte limit is `maxInputBytes + scratchBytes`, rounded only by
  requiring both inputs to be KiB-aligned. It bounds the aggregate sealed input
  plus scratch; it is not an independent scratch-only limit. Inodes include all
  run directories and files. The minimum four inodes reflects that layout;
  meaningful production inode capacity remains an explicit deployment decision.
- Docker gets no network, secrets, Docker socket or shared workspace mounts;
  readonly root/input, cap-drop ALL, no-new-privileges, no IPC sharing, no restart
  or container logs, explicit CPU/memory/no-additional-swap/PID/descriptor limits.
  Actual container policy and exactly two bind mounts are verified before start
  and before success. Self-test reads effective cgroup limits, rather than trusting
  accepted flags alone.
- The P3 closed syscall policy is reused, extended for fixed FFprobe ELF loading
  and executable startup only. `ioctl` remains denied, including FSSETXATTR;
  socket/mount/namespace/handle-based escape calls remain denied. Landlock permits
  reads only of input/libraries, execution of FFprobe and its ELF interpreter,
  and writes only beneath scratch. Capabilities must be zero. The executable
  and shared-kernel boundary still require ordinary image/kernel security review.
- Native journal uses WAL, FULL sync and transactional reservation/terminal CAS.
  Records bind request, worker ID, identity, policy, process birth/boot identity,
  monotonic deadline/heartbeat, terminal state and successful output hash/size.
  Unreclaimed terminal operations block admission. The watchdog heartbeat is boot-bound.
  User-visible job history is still PostgreSQL, not SQLite or Redis.
- Abort/disconnect sends a real cancellation request/control line; stdin EOF also
  cancels the independent bridge. Native deadlines include setup. A separate
  systemd-supervised Python watchdog kills a stalled bridge's verified process
  group and removes only journal/name/image/label/policy-owned executors. PID reuse
  cannot authorize a kill. Late daemon creates are reconciled even for cleaned
  records. A responsive host, Docker daemon and durable metadata filesystem remain
  necessary; daemon/storage failure blocks cleanup/admission, never permits output.
- Output streams are bounded during collection. Success is terminal-CAS fenced,
  container removal and quota reclamation must complete before returning output,
  and the host/client both validate FFprobe JSON. Cleanup checks ownership, safe
  symlink-resistant removal, zero byte/inode accounting, then clears hard limits.
  Native runtime errors remain sanitized infrastructure failures, so an unavailable
  broker does not classify customer media as invalid. Runtime errors currently use
  a conservative unavailable result rather than distinguishing every FFprobe exit reason.

## Production bootstrap and deployment prerequisites

`workers/jobs/src/main.ts` now constructs the mTLS client before storage/queue
startup and checks broker readiness again in worker readiness. In production these
environment settings are mandatory:

```text
MEDIA_BROKER_URL=https://<private-hostname-matching-certificate>:9443
MEDIA_BROKER_CA_FILE=/run/media-broker/ca.crt
MEDIA_BROKER_CERT_FILE=/run/media-broker/worker.crt
MEDIA_BROKER_KEY_FILE=/run/media-broker/worker.key
```

Mount those operator-provisioned files read-only into Worker. Use the existing
Docker bridge/gateway or approved private route for the host listener; loopback
in the example config is for same-host testing, not container-to-host routing.
No public listener/firewall rule is required or authorized. Certificate expiry,
revocation by removing a pin, and coordinated pin rotation are operator duties.
The host service holds DB read and scoped source-storage authority; executor does not.

Executable entrypoints/artifacts:

```text
node <deployed-worker-package>/dist/media-broker-main.js
python3 -B /opt/clipforge-host/workers/media-isolation/runtime.py watchdog --config /etc/clipforge-media/runtime.json
```

Reviewed systemd unit templates and strict JSON examples are under
`workers/media-isolation/`. They are source artifacts only; not installed/enabled.
The host service expects a root-owned `/opt/clipforge-host/` tree containing the
deployed worker package at `broker/`, the native runtime and both referenced
prototype helper modules at their repository-relative paths. Use Node 24,
Python 3 with standard library, Docker CLI/daemon, findmnt and xfsprogs on the
existing approved Linux host. No new distro, VM, orchestrator or database is required.

Build the executor from repository root using its Dockerfile and review/lock the
resulting immutable image ID. Build/export the worker package with the existing
isolated Docker build/deploy workflow; do not run manifest-rewriting packaging
scripts against a dirty developer checkout. The packaging script now retains
`@clip/video-engine/isolated-probe` in compiled production exports, with a real
temporary-package regression test. Root host files must not be writable by Worker.

Provision private root-owned mode-0700 XFS runtime and staging directories before
starting watchdog, then broker, then Worker. Host startup verifies the actual image
boundary/cgroups, quota enforcement, watchdog, staging ownership, database and
storage health before listening. The example policy deliberately contains null
limits and an invalid image placeholder; it cannot start unchanged.

There are **no invented production quota defaults**. `maxInputBytes` must cover
configured `MAX_UPLOAD_BYTES`; timeout must cover `MEDIA_PROCESS_TIMEOUT_MS`.
Choose CPU/memory/PIDs/descriptor/inode/scratch/cleanup budgets from measured
production workload and host capacity, validate the exclusive project-ID pool,
and reserve filesystem capacity including control metadata. Project pool
exhaustion requires reviewed reconciliation/new range, not silently wrapping IDs.
Startup self-test reservations also consume sequence capacity conservatively;
size the range for operations and expected restarts. Readiness rejects an
exhausted range rather than claiming that more probes can be accepted.
The 8 MiB/32-inode/96 MiB fixture values used in tests are not production policy.

Only existing Python/FFmpeg and Node built-ins are used; no npm dependency was
added. The executor reuses the pinned Alpine base and package families from P1,
omitting Docker CLI. Local image size was 246,559,576 bytes. Alpine packages are
repository-resolved, so production SBOM, license/security scan, artifact provenance
and digest review remain consolidated release requirements; local build success
does not establish supply-chain acceptance.

## Validation evidence

Final commands/results are recorded here and in the final chat. Full suites,
browser acceptance, native XFS host-chain acceptance and cloud tests were not run.

Final results: **74/74 TypeScript unit tests** (seven files), **34/34 database/media
integration tests** (four files), **25/25 Linux Python lifecycle/process tests**,
**26/26 existing P3 offline Python tests**, and **3/3 real Docker executor checks**.
All final targeted test runs had zero failures/skips. Worker build, worker and
video-engine typechecks, and targeted ESLint passed. Targeted Gitleaks scanned
all 31 listed changed source/report files with zero findings.

`git diff --check` passed. `git diff --cached --check` still exits 2 for existing
staged whitespace in `docs/SECURITY_MEDIA_ISOLATION_P3.md` and the existing EOF
blank line in `prototypes/native-xfs/test_verify.py`; those user changes were
preserved. Baseline hash comparison found no unrelated pre-existing file changes;
the index's binary diff hash and HEAD are unchanged. Branch remains `main`.
The three owned test containers were identity/label-verified, stopped and removed;
all restored application containers remained running. No test database/volume
was retained in those disposable containers.

```text
pnpm exec vitest run tests/unit/probe-transport.test.ts tests/unit/media-probe-boundary.test.ts tests/unit/authorized-probe-broker.test.ts tests/unit/isolated-probe.test.ts tests/unit/media.test.ts tests/unit/media-process.test.ts tests/unit/runtime-package-exports.test.ts
pnpm test:integration tests/integration/media-ingestion.test.ts tests/integration/upload-integrity.test.ts tests/integration/media-process-security.test.ts tests/integration/isolated-probe-authorization.test.ts
python -B -m unittest discover -s prototypes/native-xfs -p test_verify.py
docker build -f workers/media-isolation/Dockerfile -t clipforge-s2d-executor:local .
./scripts/test-isolated-probe-docker.ps1 -LifecycleTests
pnpm --filter @clip/jobs-worker build
pnpm --filter @clip/jobs-worker typecheck
pnpm --filter @clip/video-engine typecheck
```

The database runner used only fresh disposable `clip_integration_*` databases.
Docker initially was unavailable, then the user started it. Restored application
containers had no host PostgreSQL/Redis/MinIO ports. Three explicitly named,
labelled temporary test containers from cached images supplied loopback-only
ports 5432/6379/9000, tmpfs test data and bounded memory. No restored container,
application database or persistent volume was recreated or cleared.

Tests distinguish:

- TypeScript unit tests: real TLS 1.3 sockets and ephemeral CA/client certificates;
  backend executor simulated. Includes unpinned/missing cert rejection, actual
  timeout/cancellation delivery, replay, invalid output, readiness and production
  configuration rejection, plus existing filesystem/process regressions.
- Database integration: real PostgreSQL/MinIO authorization, finalized bytes,
  worker/workspace/expiry/stale/cancelled predicates and post-execution fence;
  executor simulated in the new suite. Existing media suites execute real local
  FFmpeg/FFprobe in test mode, not the production sandbox chain.
- Docker script: actual production executor entrypoint, Landlock ABI 7, zero
  capabilities/UID 65534, seccomp, project-mutation ioctl denial, outside-file
  denial, effective cgroup controls, valid 64x64 one-second synthetic MP4 probe,
  and corrupt-media failure. Fixture binds/tmpfs replace the host XFS lifecycle
  for these checks; they are not quota/sealing host-chain acceptance.
- Linux Python suite: real SQLite/files and a real stalled child process group
  killed without worker cooperation. Docker control/XFS/privileged ownership are
  mocked in lifecycle tests. Includes restart/replay, deadline/CAS, late orphan,
  PID reuse, failed cleanup admission gate, policy/mount mutation, quota setup/
  inheritance failure and independent source-copy substitution tests.
- The previous native-XFS Python unit suite remains offline parser/policy evidence,
  not a new native quota execution.

Recoverable failures fixed without weakening assertions: nullable Node subprocess
stream typings; leaked SQLite connection handles exposed by Windows cleanup;
Linux SIGKILL constant mocked only in Windows offline tests; manual self-test
missing the runtime's explicit writable tmpfs mode; script exit status left by
intentional corrupt-media rejection. An early Docker run was attempted before
image build completion and failed; it was retried after successful build.

## Remaining coverage and classification

| Path | Production behavior |
|---|---|
| Upload metadata FFprobe | Wired to authenticated native host implementation; full XFS host-chain acceptance pending |
| Upload proxy/thumbnail | Fail closed; no operation exposed by native broker |
| URL import probe | Direct parser runner now rejects production decoding; not integrated |
| Transcription audio/recovery windows | Direct FFmpeg rejected in production; not integrated |
| Initial render/output verification | Direct runner rejected in production; not integrated |
| Reframe frame extraction | Direct runner rejected in production; not integrated |
| Final/enhanced/edit composition | Direct runner rejected in production; not integrated |
| Fixed binary version checks | Direct fixed `-version` remains allowed |
| Whisper/ONNX/PPM boundaries | Separate unresolved isolation/integrity review; not cleared by this work |

The centralized production runner guard prevents skipped/resumed stages from
silently reaching unrestricted subprocesses. This intentionally makes currently
unintegrated production operations unavailable. Do not deploy this tree or call
it beta-ready. No FFmpeg operation was added to the broker because no reviewed
production render/output policy exists yet.

## Exact next native acceptance on the existing staging VM

Requires **separate cloud authorization**; nothing below was executed:

1. Approve a bounded controlled VM session with independent STOP, preserved
   disk/snapshot/IAM/firewall/release hashes and existing containment checks.
   Current masked Docker/containerd cannot run this OCI chain. Any temporary
   unmask/start, host installation, private routing or test artifact transfer
   requires its own explicit authorization; do not change them under this task.
2. Approve an isolated root-owned XFS test filesystem/backing file and exclusive
   project range sized for the explicit acceptance policy. Do not format the
   original disk or modify global project mappings. No new VM/distro is needed.
3. Review/package/hash the broker, runtime, helper modules, image, policy, units
   and short-lived synthetic-only client/server certificates. Use disposable
   PostgreSQL/MinIO fixture state; leave protected application data and AI services
   untouched. Start independent watchdog before broker readiness.
4. Exercise the entire real client -> mTLS -> DB authorization -> descriptor copy
   -> XFS quota -> confined FFprobe -> cleanup -> worker-fenced metadata path.
   Verify valid and corrupt media, untrusted cert/asset/path, mutable original
   source, read-only input, quota byte/inode exhaustion with free-filesystem
   controls, inherited IDs, denied mutation, cgroup limits, real cancellation and
   timeout, broker/bridge/watchdog crashes, delayed daemon objects, PID reuse,
   failed cleanup and stale READY publication. Reject missing capabilities.
5. Collect exact source/image/policy identities and independent quota/process/
   mount/cleanup evidence. Confirm no owned executor, mount or temporary data
   remains; restore containment and confirm VM TERMINATED. A source test count
   or the historical P3 PASS cannot substitute for this combined evidence.

Overall classification: **PARTIAL**. Runtime implementation and production wiring
exist; complete native host acceptance, full media coverage and consolidated
security/release gates remain. No cloud, deployment, commit, push, merge/rebase,
Qwen-model change or new local Linux environment occurred.

## Files created or modified in this runtime continuation

```text
docs/SECURITY_MEDIA_ISOLATION_ADR.md
docs/SECURITY_MEDIA_INTEGRATION_CONTINUATION.md
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
packages/video-engine/src/isolated-probe.ts
packages/video-engine/src/process-runner.ts
prototypes/media-isolation/operations.py
scripts/prepare-runtime-packages.mjs
scripts/test-isolated-probe-docker.ps1
tests/integration/isolated-probe-authorization.test.ts
tests/native/test_media_runtime.py
tests/native/test_media_runtime_process.py
tests/unit/authorized-probe-broker.test.ts
tests/unit/isolated-probe.test.ts
tests/unit/media-probe-boundary.test.ts
tests/unit/probe-transport.test.ts
tests/unit/runtime-package-exports.test.ts
workers/jobs/package.json
workers/jobs/src/authorized-probe-broker.ts
workers/jobs/src/main.ts
workers/jobs/src/media-services.ts
workers/jobs/src/media-broker-main.ts
workers/jobs/src/native-probe-executor.ts
workers/jobs/src/probe-bootstrap.ts
workers/jobs/src/probe-transport.ts
workers/media-isolation/Dockerfile
workers/media-isolation/executor.py
workers/media-isolation/runtime.py
workers/media-isolation/broker.config.example.json
workers/media-isolation/runtime.policy.example.json
workers/media-isolation/clipforge-media-broker.service
workers/media-isolation/clipforge-media-watchdog.service
```

Generated build outputs and test artifacts are ignored or outside the repository.
Ephemeral TLS keys are created in temporary directories and removed by tests;
none is printed, embedded or committed. External local baseline hashes and an
initial synthetic fixture were written under `D:/CodexData/`; no customer media.
The local executor image is retained for review, not published. Initial scanner
automation mistakenly treated the Markdown fence language `text` as a filename;
corrected to scan the 31 actual files. A Windows inspection command required
explicit UTF-8 decoding of Git output; its corrected integrity check passed.

## Native acceptance preparation â€” 2026-11-01

The production helper now requires an operator-owned `daemonSession` (16 lower
hexadecimal characters). Every Docker call, including attached executor starts,
uses its explicit private Unix socket and client directory. The helper verifies
root-owned configuration, exact separate containerd configuration, private control
directory/socket and actual Docker data-root. Missing configuration fails closed;
there is no fallback to the original daemon. This is an operator-policy migration;
the worker/mTLS request and event contracts remain unchanged. Service templates
no longer require `docker.service` or grant access to `/run/docker.sock`.

The native acceptance task uses a disposable, explicitly supervised daemon and
private containerd, `vfs` storage, distinct data/execution roots, no bridge or TCP
listener, no inherited Docker client credentials and no automatic startup. The
original Docker/socket/containerd systemd masks remain mandatory. A local real
Docker-in-Docker test without privileged mode or host mounts/sockets started both
private daemons, proved an empty inventory and separate data-root, and preserved a
synthetic legacy sentinel. This is daemon-isolation evidence, not native XFS proof.

Current compiled broker/worker/packages and cached Linux dependencies were packed
outside the repository. Bundle SHA-256:
`2e336327c7f30bc741d5e9c671da7b77f22161a139f54e04c1dd281f28001602`
(150,611,676 bytes). Cloud Shell upload hash matches. Prepared Linux module imports
and production configuration schema passed. No image is published. Only the fixed
executor image is transferred; disposable PostgreSQL/MinIO fixture images use
pinned digests and loopback-only listeners, without application volumes.

The acceptance runner imports the existing verified controlled-startup adapter as
a separate CommonJS module, preserving its main-module guard. No alternate cloud
controller is introduced. Its existing `p3-complete` profile supplies native 600s
STOP, independent external STOP at 420s and a 720s observation envelope. The adapter
only additionally exports its existing credential loader and verification function.
The existing six controller suites passed all 93 tests after that export change.
A durable exclusive start claim limits the session to one startup.

Native diagnostics reuse production container flags, `executor.boundary()`, the
runtime journal, scratch preparation and cleanup. Reviewed fixed diagnostic Python
commands replace FFprobe only for quota exhaustion and held-process recovery; these
are explicitly distinguished from the real worker/broker FFprobe request. Native
FFprobe acceptance and every native Aâ€“F result remain pending until actual evidence
is collected. A local real confined diagnostic rejected network, outside-file,
readonly input, symlink escape/creation, mount, unshare, project mutation and shell
execution operations. It does not establish native XFS quota enforcement.

Read-only preflight at 2026-11-01T13:44:58.803873Z confirmed TERMINATED, the original
100 GiB disk (autoDelete=false), READY rollback snapshot, unchanged canonical IAM
and firewall hashes, IAP-only staging ingress, no resource policies, disabled
automatic restart and the unchanged prior boot/shutdown timestamps. Persistent
mask evidence is from the verified prior shutdown with no intervening boot;
a fresh guest containment check is mandatory before disposable daemon startup.
The Console displayed USD299.77 credit and 83 days remaining; no billing changes.
Planning allowance is USD0.10, below the authorized USD0.50 ceiling. At the current
[official E2 price](https://cloud.google.com/products/compute/pricing/general-purpose),
12 minutes of e2-standard-4 compute costs about USD0.026805; the allowance includes
IPv4 and a conservative transfer margin. It is not a billing-enforced hard cap.

## Native acceptance result â€” PARTIAL

Session `c483a7e251b9600d`, 2026-11-01. **One start used; no second start.**
Deployment remains unauthorized. No Linux distribution/VM was installed locally,
no original Docker service was unmasked, no AI inference ran, and nothing was
committed, pushed, released or publicly exposed.

### Actual native environment and timeline

Guest evidence records Linux x86_64, kernel `7.0.0-1014-gcp`, Docker
`29.9.2` (build `0367cbe`) and the prepared Node `v24.10.0`. The disk's configured
source image was Ubuntu 24.04; a fresh distribution-release/Python-version
projection was not captured. Existing residue was three read-only snap loop
devices and no XFS mounts. None of those loop devices was modified.

| Event | UTC timestamp |
|---|---|
| Native 600s STOP preflight/readback complete | 13:47:08.954072 |
| Parent exclusive startup claim/request | 13:47:54.593 |
| Compute START operation inserted | 13:47:56.028 |
| VM lastStartTimestamp | 13:48:28.383 |
| Native environment projection | 13:50:46.276 |
| Empty disposable daemon proven | 13:50:50.915 |
| Fixture pull failure persisted | 13:51:19.481 |
| Guest cleanup completed | 13:51:21.632 |
| Compute STOP operation inserted | 13:51:33.391 |
| VM lastStopTimestamp | 13:52:25.369 |
| Compute STOP operation DONE | 13:52:27.750 |
| Independent parent confirmed TERMINATED | 13:52:28.950 |
| Restored 7200s STOP and preservation verified | 13:54:53.643942 |

The parent remained outside the guest until TERMINATED. Confirmation took
274.360 seconds from the request; STOP was issued after 218.798 seconds, well
before the 420s external deadline. Native automatic expiry was armed but did not
need to trigger. The controller classified runtime/lifecycle observation as
accepted, startCount=1, startFailed=false, and **verificationPassed=false**.
The child receipt's terminationConfirmed=false is deliberately not a termination
claim; the independent parent's final state is the authoritative confirmation.

Initial SSH attempts encountered CONNECT_TIMEOUT and IAP_BACKEND_UNAVAILABLE.
Bounded same-boot retries recovered; fresh guest containment then passed. The
private containerd/dockerd started under separate execution/data roots and Unix
socket, with empty inventory, no original metadata visible and masks intact.

### Failure, correction and evidentiary limits

The native driver emitted `FIXTURE_IMAGE_PULL_FAILED` during `FIXTURE_IMAGES`.
At least one pinned PostgreSQL/MinIO public-registry pull failed. Its underlying
registry error was not retained by that driver, so DNS, TLS, rate limiting,
authorization or missing-manifest causes are **not established**. This was a
test-provisioning failure, not evidence of a confinement or authorization bypass.

The driver cleaned its resources and the controller immediately stopped the VM.
This meant no same-boot fixture correction could be attempted after the failure
was inspected. This is an acceptance-harness limitation; the one-start limit
prevented restarting for a native retest. No security policy was weakened.

Local remediation removes that registry dependency: the packager now transfers
the executor and both cached fixture images together by immutable ID, retaining
their registry digests for audit. The guest requires the offline-image manifest,
loads the archive, verifies all three exact IDs, and has no registry-pull fallback.
Fixed diagnostic categories now preserve tool/exit status and recognized error
phrases without argv, environment or raw stderr. Four offline regression tests
pass, including rejection of mutable/missing images and redaction of diagnostics.

Corrected bundle (local only):
`D:/CodexData/clipforge-native-acceptance-artifact-v3-20261101/acceptance.tar.gz`,
329,116,634 bytes, SHA-256
`635553b786ed1536e63e0429f5a2d99f61916690efca23132ca7273e41a9c167`.
It has not been uploaded or run on the VM. The used runner/preflight deliberately
retain the original session/bundle/timestamps and start claim; they cannot be
reused unchanged for another startup. The evidence archive retains the exact
executed sources, distinct from the corrected local driver.

| Acceptance category | Actual native result |
|---|---|
| A. FFprobe execution chain | NOT RUN: fixture provisioning failed first |
| B. Broker/mTLS | NOT RUN: broker/certificates were not provisioned |
| C. Input sealing/authorization | NOT RUN |
| D. XFS quota enforcement | NOT RUN: no acceptance loop/XFS filesystem created |
| E. Watchdog/cancellation/cleanup | PARTIAL: outside-guest shutdown, disposable daemon cleanup and final containment passed; executor timeout/cancellation were not run |
| F. Worker fencing/artifacts | NOT RUN: no native worker execution or test artifacts |
| G. Other media paths | Still incomplete/fail-closed; no overall S2D PASS |

Native byte/inode exhaustion, restricted-operation diagnostics, held-process
recovery, valid/corrupt FFprobe, stale-result fencing and worker interruption were
prepared but **skipped**, not simulated native passes. Local mocked tests and
Docker Desktop enforcement results below do not replace them.

### Cleanup, preservation, evidence and cost

The guest reported cleaned=true, errors=[], mappingHashesUnchanged=true after
57.731 seconds. Test containers/processes, private containerd/dockerd execution
and data roots, extracted package and owned guest source root were removed.
The SSH-upload files/directory were removed. Certificates, PostgreSQL/MinIO
databases and XFS scratch had not been created, so none was left to reclaim.
Final containment rechecked original masks/inactive services, absence of protected
workloads and the unchanged legacy Docker metadata aggregate:
`d63792b86a292f25bb3045984b51ff2c0d00a6ef208d7c32ddfa9482e41adfe1`.

Post-stop checks preserved original disk ID `8575457467158465070`, 100 GiB,
autoDelete=false, and READY snapshot ID `6228353909720123868`. Canonical IAM hash
`b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50` and firewall hash
`1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe` match preflight.
IAP-only staging ingress and no resource policy/schedule remain. STOP=7200s and
automaticRestart=false were restored only after TERMINATED confirmation.

Sanitized evidence is preserved in existing Cloud Shell:
`/home/lolmetamer/native-acceptance-evidence-c483a7e251b9600d.zip`, 36,099 bytes,
SHA-256 `70683cc30870211cd4035d60f3ac435daa1719954e385ba12b0a799fd759e7ba`.
It contains the executed controller/guest/preflight/containment sources, hashes,
preflight, durable stage stream, parent log/final receipt, preservation and cloud
operation timestamps; no credentials or bundle media. A browser download
incorrectly selected the home directory despite the field update and was canceled;
no successful local evidence download is claimed.

Observed running duration was approximately 237 seconds. Compute is approximately
USD0.00883 at the cited E2 rate; conservative incremental planning estimate is
under USD0.02 including IPv4 and small traffic, versus USD0.50 authorization.
This is an estimate, not a reconciled invoice. Existing disk/snapshot ongoing
storage costs were not created by this test and continue while stopped.

Final local receipt:
`D:/CodexData/clipforge-native-acceptance-integrity-20261101.json` confirms zero
unexpected baseline changes, unchanged branch/HEAD/staged diff, all seven release
hashes preserved, corrected bundle source hashes matching current files and all
three images present in its Docker archive. The unused generated local environment
file was removed. This archive inspection is not a native image-load acceptance.

### Local verification executed for this acceptance task

| Command/check | Result and scope |
|---|---|
| `python -m unittest discover -s tests/native -p test_isolated_daemon.py` | 4 passed; offline daemon configuration |
| `python -m unittest discover -s tests/native -p test_media_runtime.py` | 25 passed; mocked host/XFS/control calls |
| `python -m unittest discover -s tests/native -p test_acceptance_artifact.py` | 4 passed; offline fixture/diagnostic regressions |
| `NATIVE_CONTROLLER_PATH=.../native-controller.cjs node --test tests/native/acceptance-controller.test.cjs` | 3 passed; evidence gate, no cloud |
| `pnpm exec vitest run tests/unit/controlled-startup{,-adapter,-complete-profile,-evidence,-ssh,-stages}.test.ts` (six explicit paths) | 93 passed; local controller/unit/process tests |
| `scripts/test-isolated-probe-docker.ps1 -LifecycleTests` | 3 real Docker checks and 26 Linux lifecycle/process tests passed; no native XFS |
| `docker build -f tests/native/isolated-daemon.Dockerfile -t clipforge-isolated-daemon-proof:local .` | Passed; existing Docker only |
| `docker run --rm --pull never --name clipforge-isolated-daemon-proof-20261101 --network none --memory 384m --cpus 1 --pids-limit 128 clipforge-isolated-daemon-proof:local` | Passed, separate real daemons, no privileged container/host socket |
| Fixed diagnostic using the executor's production boundary in Docker Desktop | 9 denied operations passed after correcting the pre-created symlink fixture; no XFS claim |
| Prepared bundle module imports and production config schema in cached Linux worker image | Both passed; no broker/DB native acceptance |
| Real local `docker create` / inspect / remove by immutable executor ID | Container image identity matched configured ID |
| Targeted config/shared/database/storage/video-engine and jobs-worker builds | Passed |
| `pnpm --filter @clip/jobs-worker typecheck` | Passed |
| Targeted strict `tsc` on controlled-startup controller/adapter/stages and ESLint on adapter | Passed |
| `python -m py_compile` on guest/preflight/packager | Passed |
| `git diff --check` | Passed, existing line-ending warnings |

The brace notation above abbreviates the six executed explicit Vitest paths; it
is not a claim that PowerShell expands Bash braces. Initial local preparation
errors were corrected before startup: a Windows path builder became
`PurePosixPath`, direct esbuild CLI lookup used the already-installed tsx
dependency instead, and a symlink creation attempt correctly hit seccomp so the
escape fixture was created before confinement. No dependency was added. No new
full application/integration-suite or Gitleaks pass is claimed for this task.
The previous 74/34 test results remain historical, not rerun native evidence.

### Repository integrity and files in this acceptance task

External pre-task baseline:
`D:/CodexData/s2d-native-acceptance-baseline-20261101.json` (587 source paths).
Branch/HEAD and the staged binary diff hash remain unchanged. All seven protected
release hashes match; all baseline paths are preserved. Only the eight expected
existing files below changed. The index baseline is the SHA-256 of
`git diff --cached --binary`, not the index file's refreshable filesystem-stat
cache. Pre-existing staged whitespace in SECURITY_MEDIA_ISOLATION_P3.md and
native-xfs/test_verify.py remains untouched; it is not a newly introduced failure.

Modified (8):

```text
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
prototypes/controlled-startup/adapter.ts
scripts/test-isolated-probe-docker.ps1
tests/native/test_media_runtime.py
workers/media-isolation/clipforge-media-broker.service
workers/media-isolation/clipforge-media-watchdog.service
workers/media-isolation/runtime.policy.example.json
workers/media-isolation/runtime.py
```

Created (12):

```text
scripts/prepare-native-acceptance.py
tests/native/acceptance-client.mjs
tests/native/acceptance-controller.cjs
tests/native/acceptance-controller.test.cjs
tests/native/acceptance_guest.py
tests/native/acceptance_preflight.py
tests/native/isolated-daemon.Dockerfile
tests/native/isolated-daemon.Dockerfile.dockerignore
tests/native/prove_isolated_daemon.py
tests/native/test_acceptance_artifact.py
tests/native/test_isolated_daemon.py
workers/media-isolation/isolated_daemon.py
```

Ignored build outputs/Python caches and the synthetic media, dependency archives,
controller bundles and manifests are local/external artifacts, not committed
source. The used Cloud Shell evidence and test transfer bundles are retained for
review; no persistent application installation or deployment was performed.

**Exact next milestone: finish S2D native production FFprobe acceptance Aâ€“F using
the reviewed offline fixture bundle and a fresh, separately authorized bounded
session.** Rebaseline the just-completed boot, source/bundle identities, transfer
budget and evidence gates before any further start; this task grants none. Then
complete remaining FFmpeg/media path integration and consolidated security gates.
Overall S2D remains **PARTIAL**, deployment blocked. Work stops at this acceptance
report as requested.

## Offline acceptance continuation â€” 2026-11-02, BLOCKED before startup

This continuation followed the explicit complete-offline-preflight-before-start
rule. It did not create another architecture, install a Linux environment, start
the VM, unmask services, alter cloud scheduling, deploy, commit or push.
The conditional one-start authorization was **not consumed**.

### Offline findings and corrections

The three required native images are the fixed FFprobe executor, PostgreSQL 17
and MinIO. The broker is the existing host Node/package implementation, not a
separate guest container; the immutable worker image is its dependency/build
provenance and local verifier carrier. Redis is needed only by the local queue
integration tests and is not a native acceptance service. No AI provider runs.

A real clean-store experiment used the existing isolated daemon configuration,
private containerd/socket/data-root, `vfs`, network=none, a readonly archive mount
and an unprivileged Docker container. Daemon startup succeeded, but `docker load`
failed with the exact diagnostic **`unshare: operation not permitted`**. The test
did not retry with privileged mode, extra capabilities or reduced seccomp.
Its container/process namespace and test-owned state were removed afterward.

Fallback verification really loaded all three images into the existing Docker
Desktop store, inspected platforms/entrypoints, resolved immutable Desktop IDs,
checked fixture tags against those IDs and ran fixture version commands with
network=none / pull=never. All archive configs were linux/amd64. PostgreSQL
reported 17.11; MinIO reported RELEASE.2025-09-07T16-13-09Z.

That fallback exposed an additional packaging defect: Docker Desktop's containerd
store ID is the image/index digest, while the configured classic/VFS daemon uses
the image config digest. The original offline manifest had copied Desktop IDs.
The exact archive config IDs below did not resolve in Docker Desktop, even after
real archive loading. Therefore a Desktop-only lookup PASS was insufficient.
The classic store's config-based identity is also visible in the upstream
[Moby image-store implementation](https://github.com/moby/moby/blob/master/daemon/internal/image/store.go).

| Role | Desktop source ID | Classic/VFS config ID |
|---|---|---|
| Executor | `sha256:b5b57efded06a096221ab02adeb1a0ecde6f648f6491e3ae657ed841e5a7568a` | `sha256:391b28ad4204543a24ce0297e1b4c66badee8fa07d68ffeaf33dfc2af958b749` |
| PostgreSQL | `sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24` | `sha256:79bd7c99e923138f136f8009d6bffa66e21e9d4fda5c0c561b00fc9c90cfe537` |
| MinIO | `sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e` | `sha256:69b2ec208575b69597784255eec6fa6a2985ee9e1a47f4411a51f7f5fdd193a9` |

The packager now walks each hash-verified OCI index -> linux/amd64 manifest ->
config blob and records both identities. The native references use the config
IDs. The machine-readable manifest additionally records roles, platform,
entrypoints, commands, registry digests, image-archive checksum/size and the
broker's host-package role. Three new regressions cover cross-store identity,
modified config rejection and incompatible-platform rejection. Every production
executor create and fixture run now explicitly has `--pull never`, preventing
an implicit registry fallback if an image is missing. The guest verifies the
image archive checksum before loading.

Corrected v5 bundle, local only:
`D:/CodexData/clipforge-native-acceptance-artifact-v5-20261102/acceptance.tar.gz`,
329,116,879 bytes; SHA-256
`58351fbc4a6533cf332c94ea322246da3ea5dc9cd837c554ce25b934adce762f`.
Its adjacent `manifest.json` contains the machine-readable inventory. Intermediate
v4 and previous v3 artifacts/evidence remain preserved, not overwritten.

The earlier Google registry-pull failure remains known only as
`FIXTURE_IMAGE_PULL_FAILED`: its underlying stderr had been deleted by the prior
driver. The new cross-store defect is independently demonstrated; it is **not**
asserted to explain that earlier registry error. No exact DNS/TLS/registry cause
can honestly be recovered from the retained evidence.

### Real local fixture and integration checks

The existing packaged client gained a fixture-only smoke option. It exercised
the actual packaged database/storage dependencies, all migrated schemas, object
upload/finalized identity creation and a real MediaJobProcessor claim using fresh
PostgreSQL and MinIO instances. The containers used bounded memory, no restart,
owned disposable data and a dedicated local bridge. Host-published fixture
listeners were explicitly loopback-only and inspected before integration tests.
There was no connection to canonical application databases or buckets.

Ordinary local harness errors were diagnosed and corrected before any cloud
start: Docker Desktop suppressed host publication on the first internal-only
bridge; the replacement bridge uses validated loopback binds. Queue integration
required a disposable Redis fixture; it was added only to local testing, with
pull=never, persistence disabled and bounded scratch. Python's Windows console
encoding obscured the first failure summary; UTF-8 diagnostic output now retains
the cause. Three loopback-publication regression tests pass. One anonymous Redis
test volume from the earlier runner was positively identified before container
removal, checked for zero remaining references and removed. The runner now uses
tmpfs and removes owned anonymous volumes during cleanup.

Final local preflight receipt:
`D:/CodexData/clipforge-native-offline-preflight-20261102-r3.json` records
imageArchiveLoadLookupPassed=true, packagedFixtureClaimPassed=true,
targetedIntegrationPassed=true and cleanupPassed=true, but
**targetStoreLookupPassed=false / passed=false**. Its exit code 1 is the intended
fail-closed `CLASSIC_STORE_LOAD_LOOKUP_UNVERIFIED` gate, not a claimed full PASS.
The adjacent UTF-8 log preserves redacted diagnostics and exact test results.

| Executed check | Actual result |
|---|---|
| Eleven explicit broker/probe/controller/export Vitest unit paths | 141 tests passed |
| `pnpm test:integration tests/integration/isolated-probe-authorization.test.ts tests/integration/media-ingestion.test.ts tests/integration/media-process-security.test.ts` against owned fixtures | 19 tests passed, 3 files; includes real DB/S3 and local media, not native XFS |
| `python -m unittest discover -s tests/native -p 'test_*.py'` | 39 passed, 1 Windows/Linux-process skip |
| `scripts/test-isolated-probe-docker.ps1 -LifecycleTests` in PowerShell 7 | 3 real Docker checks plus 26 Linux lifecycle/process tests passed |
| Actual archive load/lookup and fixture entrypoints in Docker Desktop | Passed for source-store identities; target-store proof missing |
| Config/shared/database/storage/video-engine and jobs-worker builds | Passed |
| `pnpm --filter @clip/jobs-worker typecheck` | Passed |
| Targeted ESLint on transport/native adapter/controlled-startup adapter, max-warnings=0 | Passed |
| Python compile checks and `git diff --check` | Passed; existing line-ending warnings |
| Gitleaks source scan | One unchanged protected OCI image-reference false positive reviewed; external exact-fingerprint exclusion used; reviewed scan clean |

The PowerShell 5 invocation initially treated expected corrupt-media stderr as a
terminating error; the PowerShell 7 invocation completed all three checks and 26
tests successfully. This is not a claim that the first invocation passed.

Gitleaks 8.30.1 was obtained from the
[official release](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1),
verified against the vendor checksum and used as an external portable Windows
test tool (MIT license); no application dependency or Linux installation was
added. The existing unmodified release evidence's `taggedReference` matched the
OCI-tag syntax, not an authentication credential. The exact reviewed fingerprint
is recorded outside the repository; no project allowlist or protected release
file was changed to hide it. Final scan/integrity receipts are under D:/CodexData.

### Cloud preservation and native acceptance classification

Read-only existing Cloud Shell verification at **2026-11-02 07:40:20.546398
Asia/Shanghai** (2026-11-01T23:40:20.546398Z) confirmed TERMINATED, the original
100 GiB disk/autoDelete=false, READY rollback snapshot, unchanged IAM and firewall
hashes, IAP-only staging ingress, no resource policies, STOP=7200s and
automaticRestart=false. Last start/stop timestamps still matched the previous
session. No fresh guest execution occurred; persistent mask evidence remains the
previous verified shutdown with no intervening boot, not a newly executed check.
The read-only projection is retained in existing Cloud Shell as
`~/clipforge-native-acceptance-c483a7e251b9600d/continuation-readonly-20261102.json`.

Zero startup requests, zero new native runtime and zero incremental VM compute
charges were incurred. The existing disk/snapshot ongoing charges continue.
No short safeguard was armed, so no restoration mutation was needed. Trial credit
was not re-reviewed because offline admission failed and startup was prohibited.

| Native requirement | This continuation |
|---|---|
| Broker/FFprobe complete chain and fenced metadata | NOT RUN |
| Native mTLS, authorization and sealing | NOT RUN |
| Real XFS accounting/exhaustion | NOT RUN |
| Native executor timeout/cancellation/watchdog | NOT RUN |
| Cloud cleanup/shutdown | No guest resources created; VM remains TERMINATED |
| Other FFmpeg/media paths | Remain incomplete/fail-closed |

**Final classification: BLOCKED at the offline target-store acceptance gate;
overall S2D remains PARTIAL.** The minimum missing evidence is a successful
offline load and exact config-ID lookup using the existing classic/VFS disposable
daemon contract in a supported local isolation boundary. Desktop-only lookup and
the OCI-byte audit cannot be relabeled as that evidence. Running a more privileged
carrier or changing the running Desktop engine would require a separate reviewed
security/operational decision; neither was done. No further architecture or new
Linux environment is proposed. Native startup remains conditional on that gate,
then fresh full cloud preflight and the existing independently supervised session.

### Files changed in this continuation

Modified:

```text
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
scripts/prepare-native-acceptance.py
tests/native/acceptance-client.mjs
tests/native/acceptance_guest.py
tests/native/prove_isolated_daemon.py
tests/native/test_acceptance_artifact.py
tests/native/test_media_runtime.py
workers/media-isolation/runtime.py
```

Created:

```text
tests/native/local_preflight.py
tests/native/test_local_preflight.py
```

All pre-existing staged/unstaged/untracked work is preserved against the external
599-file `D:/CodexData/s2d-native-offline-baseline-20261102.json` baseline. The
baseline HEAD/branch/staged binary diff and seven protected release hashes are
checked separately in the final local integrity receipt. Generated build outputs,
portable scanner, sanitized logs, manifests and test archives remain ignored or
outside the repository. No commit, push, deployment, inference or daily schedule.

## Autonomous capability-aware continuation â€” 2026-11-02

The explicit continuation authorization separates Gate A (portable offline bytes,
platform, layer hashes, available-engine load/lookup, fixtures and integration)
from Gate B (native classic/VFS loading, XFS, Landlock, seccomp, cgroups and actual
broker execution). AGENTS.md rule 23 makes this distinction permanent. Unsupported
local checks are never PASS and no production boundary is weakened to enable them.

Local UID 0 had CapEff=00000000a80425fb, without CAP_SYS_ADMIN, Seccomp=2 and two
filters. Mount namespace unshare returned EPERM. The LSM current-profile projection
was `kernel` (NUL terminated), not evidence of a named Docker AppArmor profile.
The kernel permits a nonzero maximum user-namespace count (47471), which alone
does not grant this process namespace access. Docker's VFS image-layer unpack
boundary needs an isolated mount/filesystem context; the nested container's
restrictions reject namespace creation before materialization. This is not an
image-byte or ClipForge sandbox failure, nor a requirement to install a local
Linux distribution. No seccomp, capabilities or AppArmor protections were reduced.

Portable preflight actually re-ran against the v5 artifact. Every archived blob
hash passed, all source-store image lookups/entrypoints passed, the packaged
database/storage claim passed and the targeted integration tests passed. Receipt
`D:/CodexData/clipforge-native-portable-gate-20261102.json` records portablePassed,
allImageBlobsVerified and cleanupPassed=true; native validation remains pending.
The already validated v5 bundle bytes/hash are unchanged.

The existing independent controlled-startup adapter gains an explicit
`native-acceptance` profile: native 720s STOP, external STOP by 480s, and 900s
termination observation. Historical profiles retain their bounds. The change
matches the new authorization and accounts for the 329 MB bundle transfer.
All six controller suites passed 94 tests after this change. The parent remains
outside the guest and owns the exclusive start claim. Guest work receives a
remaining-time budget, with cleanup reserved before the external deadline.

The runner now distinguishes security failures, target validation failures and
cleaned ordinary fixture/configuration errors. Only the last category can enter
one bounded same-boot correction window; a correction must name the previous and
new driver hashes, record its classification and successful local tests. Boundary,
watchdog, quota-bypass, ownership and artifact-integrity failures cannot enter
that window. Diagnostics retain error causes with generated credentials redacted
and service/Python failure locations, before cleanup. This is an extension of the
existing harness, not a parallel execution framework or unrestricted fallback.


### Bounded session outcome and transfer correction — 2026-11-03

**Classification: PARTIAL; native acceptance NOT RUN. Do not deploy.** Session
`a26f8c90e5147bd3` consumed the single authorized startup. The parent requested
startup around 2026-11-02T00:03:40.592Z; GCE reports lastStartTimestamp
2026-11-02T00:03:50.297Z. Fresh containment passed at 00:04:23.196Z: original
Docker/docker.socket/containerd units stayed masked and inactive, no protected
workloads ran, and the 24-file original Docker metadata projection matched.
The single 329,116,879-byte SCP hit its 180-second timeout at 00:07:33.460Z.
The cause is classified as a transport timeout; the retained diagnostic does not
prove a specific bandwidth or NumPy cause. The root acceptance driver never ran.
GCE reports STOP at 00:08:26.144Z; the independent parent confirmed TERMINATED at
00:08:26.904Z, approximately 286 seconds after the start request. No second start
was attempted.

Target-store loading, native XFS, confinement, mTLS, real broker authorization,
sealing, FFprobe, recovery and result fencing are all **NOT RUN** in this session.
Portable fixture/integration checks and local Linux archive assembly tests do not
substitute for these results. No private daemon, loop/XFS filesystem, broker,
native TLS credentials or database fixtures were started by this session. The old
upload occurred outside the cleanup block, so partial files may remain under
`/tmp/clipforge-native-a26f8c90e5147bd3/`; guest residue cleanup is **unverified**.
On the next authorized boot, inspect this exact directory and remove only verified
test-owned regular upload files before acceptance; do not delete unknown contents.

The existing harness now transfers four roughly 82 MB parts concurrently, cancels
and settles peers on failure, verifies each part and the combined immutable bundle
SHA-256 before execution, and includes upload in its cleanup block. Upload cleanup
failure prevents acceptance. The preflight binds the transfer-plan hash and all
part bytes. The packager creates parts exclusively and refuses overwrite. No new
application dependencies or security exceptions were added. This correction is
locally tested; actual IAP throughput remains unverified. The used cloud controller
and its original control ZIP remain separate from this corrected local source.
A new session identifier and fresh gate/protection evidence are mandatory before
any renewed startup; the old start claim must never be reset or reused.

Readback at **2026-11-03T07:13:12.592791Z** (15:13 Asia/Shanghai) confirmed
TERMINATED, STOP=7200s, automaticRestart=false, unchanged disk ID
8575457467158465070, snapshot ID 6228353909720123868, IAM SHA-256
b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50 and firewall
SHA-256 1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe.
Last start/stop still match this session, with no intervening boot. The restoration
receipt is retained in the existing Cloud Shell session directory as
`preservation.json`. The Console showed USD299.71 credit/81 days remaining on
November 3; this is a displayed balance, not an invoice for this test. At the
previously reviewed E2 planning rate, about 4.6 minutes of running compute is
roughly USD0.011; transfer and ongoing disk/snapshot charges are separate. The
session planning allowance was USD0.20 within the user ceiling of USD0.50.

Verification re-run November 3:

- `node --test tests/native/acceptance-controller.test.cjs` with the external
  controller path: 8 passed, including real unprivileged Linux Python assembly
  and corruption rejection; no cloud execution.
- `python -m unittest discover -s tests/native -p 'test_*.py'`: 42 tests,
  41 passed/1 Windows-incompatible process test skipped, including the added
  transfer-split regression.
- `git diff --check`: passed; existing LF/CRLF notices only.
- Earlier in this continuation: portable Gate A and its 19 integration tests
  passed; six controlled-startup suites passed 94 tests. These were not re-run
  November 3.

Files modified relative to the autonomous-continuation baseline (no source files
created in this continuation):

```text
AGENTS.md
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
prototypes/controlled-startup/adapter.ts
prototypes/controlled-startup/controller.ts
scripts/prepare-native-acceptance.py
tests/native/acceptance-controller.cjs
tests/native/acceptance-controller.test.cjs
tests/native/acceptance_guest.py
tests/native/acceptance_preflight.py
tests/native/local_preflight.py
tests/native/test_acceptance_artifact.py
tests/native/test_local_preflight.py
tests/unit/controlled-startup-complete-profile.test.ts
```

HEAD, staged binary diff and protected release files match the external baseline.
No commit, push, deployment, public ingress, Linux installation or schedule was
performed. Overall S2D remains PARTIAL, including the other unintegrated media
paths. The explicit request limits starts to one and requires escalation when
runtime/cost limits are exhausted; a generic continuation does not renew that
allowance.


## Authorized native continuation — 2026-11-03

The user explicitly renewed authorization for ONE additional startup, session
`e839a1d7c6420fb5`, retaining native STOP=720s, independent external STOP<=480s,
no automatic restart and USD0.50 planning ceiling. Preflight is being completed;
no new native result is claimed here.

Transfer review found that gcloud's bundled Python 3.14 could not import NumPy,
whereas the existing system Python 3.12 imports installed NumPy 2.4.6. The actual
installed websocket masking branch measured 16 MiB in 2.473 seconds without NumPy
versus 0.0226 seconds with NumPy. This is a CPU microbenchmark, not a cloud network
throughput guarantee or proof of the entire previous timeout cause. The one-shot
controller launch uses CLOUDSDK_PYTHON=/usr/bin/python3 and
CLOUDSDK_PYTHON_SITEPACKAGES=1; no package or persistent shell setting is changed.
Google documents NumPy acceleration for IAP uploads:
https://docs.cloud.google.com/iap/docs/using-tcp-forwarding#increasing_the_tcp_upload_bandwidth

The complete existing Cloud Shell bundle is reused, hash verified, and split there
into four approximately 82 MB chunks. No repeat 329 MB browser upload is needed.
The driver and adapter are a small separately hashed control archive. The first
native transport step checks only the exact previous upload directory and known
regular single-link files owned by the SSH account; complete prefix chunks are
reused only after exact SHA-256 verification. Unknown contents fail closed. Each
missing chunk gets at most two bounded attempts, with a hash check before retry;
completed chunks are retained. All part operations settle before assembly or
cleanup. The assembled full bundle and driver hash are verified before root
execution. Native root scratch, daemon and executor security are unchanged.

Planning: approximately 40 seconds for boot/containment, 60–120 seconds expected
for accelerated parallel transfer (160-second chunk recovery budget), up to 240
seconds native work including cleanup, and approximately 20 seconds for transport
cleanup/STOP leave a reasonable path inside the 480-second external bound. The
actual remaining guest budget is reduced automatically; execution is rejected if
less than 150 seconds remain. Transfer throughput remains an execution risk, with
all native controls and independent shutdown retaining their bounds.

Portable Gate A re-ran successfully (all image blobs, available-engine image
load/lookup/platform/entrypoints, actual packaged fixture claim, 19 integration
tests, cleanup). All five bundled host source hashes match local source. The
42 Python tests gave 41 passes/1 Windows skip; the skipped real Linux process-group
watchdog test then passed separately in existing unprivileged Docker. It uses
simulated Docker/XFS callbacks, so native executor/watchdog recovery remains a
separate acceptance prerequisite. Nine controller/harness tests passed, including
real Linux chunk assembly/corruption/partial-prefix reuse and unknown-file refusal.
The six independent controlled-startup suites passed all 94 tests again.

An initial local Gate A invocation accidentally redirected console output to the
same file the harness appends, causing a Windows sharing violation after image
loading. It was corrected by using a distinct console log; the complete run above
passed. No cloud startup was used for that ordinary local harness correction.


Before startup, renewed preflight also found that prior `initial-containment`
events include transport-error objects as well as successful guest-line arrays.
The parser now ignores diagnostic objects and requires an actual successful guest
proof. A regression covers mixed events and malformed entries; 43 Python tests
now give 42 passes/1 Windows skip. The prior session evidence hashes remain
unchanged. Corrected control archive SHA-256:
`c4b2169cd2aabdd8ea4ddfa77aaecdd366f40bb3c5fc719cc007abaaa40c7de9`.


### Actual authorized session outcome

**PARTIAL: cloud transfer did not complete; native FFprobe acceptance NOT RUN.**
The executed cloud controller (SHA-256
`cc9348aa55d35523f0b946c5265cc4dfe3b9824824aba39651906f2d67fb9e46`) is
preserved separately from the post-run corrected local controller. One additional
start was used; zero additional starts remain under this request. No second start
was attempted.

| Event | 2026-11-03 UTC | Asia/Shanghai |
|---|---|---|
| Independent parent START request | 07:44:55.771 | 15:44:55.771 |
| GCE lastStartTimestamp | 07:45:13.370 | 15:45:13.370 |
| Fresh guest containment passed | 07:45:53.936 | 15:45:53.936 |
| Old upload inspected/removed; new upload directory prepared | 07:46:07.786 | 15:46:07.786 |
| Chunk precheck error recorded | 07:46:17.083 | 15:46:17.083 |
| Upload cleanup SSH completed normally | approximately 07:46:36.420 | 15:46:36.420 |
| GCE lastStopTimestamp | 07:47:29.742 | 15:47:29.742 |
| Parent confirmed TERMINATED | approximately 07:47:36.058 | 15:47:36.058 |
| Two-hour safeguard restoration verified | 07:49:41.490452 | 15:49:41.490452 |

Fresh containment actually verified all original Docker/docker.socket/containerd
masks, inactive PID-zero services, no protected workload, only expected TCP22/53,
and the original 24-file Docker metadata SHA-256. Existing disk free space was
approximately 79.65 GB. An initial IAP-backend-not-ready error retried successfully
within this boot. Prior partial upload had no complete reusable chunk; its exact
known, regular, single-link SSH-account-owned files and directory were removed.
No unknown paths or original application files were removed.

The retained gcloud log `07.46.12.110479.log` records the exact new cause:
`ABORTED: Multiple concurrent mutations were attempted. Please retry the request.`
The chunk precheck failed with exit1, zero stdout, 109 stderr bytes. Concurrent
SSH invocations requested independently calculated relative key expirations;
gcloud manages SSH metadata while preparing connections. The inconsistent
per-call expirations are a concrete source of unnecessary mutation requests.
The harness lacked this retry category, and its part retry initially covered
uploads but not verification errors. Therefore it cancelled peers and requested
STOP prematurely. This was a recoverable orchestration defect, not evidence of
an executor security failure. I did not catch it in the pre-start concurrency
review. The user instruction to recover ordinary errors was not achieved in this
boot; shutdown could not safely be reversed once STOPPING began.

Post-run local mitigation: SSH and SCP now share one absolute expiration anchored
to the authorized start, established by the sequential containment connection;
metadata conflicts have a fixed safe category with at most three transport
attempts, staggered backoff, RUNNING-state checks and no retry after guest output
or cancellation. Chunk verification is inside the same bounded two-attempt retry
as upload. Expiration, transfer deadlines, shutdown limits and security checks
are not relaxed. Explicit upload-cleanup success evidence is now emitted for
future execution. Google documents absolute expiration for both commands:
[SSH](https://docs.cloud.google.com/sdk/gcloud/reference/compute/ssh) and
[SCP](https://docs.cloud.google.com/sdk/gcloud/reference/compute/scp).
These mitigations are locally tested only; no cloud success is claimed.

| Required native check | Actual result in this startup |
|---|---|
| Full chunk transfer and combined hash verification on guest | NOT COMPLETED |
| Offline target daemon image loading/no-pull proof | NOT RUN |
| mTLS, workspace/asset authorization and immutable sealing | NOT RUN |
| Real valid/corrupt-media FFprobe and worker metadata fence | NOT RUN |
| Production native XFS byte/inode limits and sandbox denials | NOT RUN |
| Native cancellation/timeout/watchdog/stale-result negatives | NOT RUN |
| Original-service containment | PASS, fresh guest observation |
| STOP backstop, independent shutdown and TERMINATED observation | PASS |

No acceptance root driver, private daemon, test DB, TLS credentials, XFS mount or
loop device was created in this boot. The reviewed upload-cleanup command returned
normally at approximately 07:46:36, with no cleanup-failure event; its gcloud log
shows the exact ownership assertions, known-file removals and directory removal.
There was no separate final guest inspection after that command. Cleanup is
supported by its normal SSH completion, not by relabeling an absent final guest
probe as PASS. The prior upload removal has its explicit preparation receipt.

Post-stop readback confirms unchanged disk/snapshot IDs, IAM/firewall hashes,
automaticRestart=false, no resource policies, TERMINATED and native STOP=7200s.
No deployments, commits, pushes, public ingress, Linux installation or schedules.
The observed parent session lasted 160.286 seconds; GCE start-to-stop was
136.372 seconds. At the previously reviewed E2 planning rate of USD0.13402284/hour,
compute is approximately USD0.0051 (under USD0.006 using the full parent interval).
This is an estimate, not billing evidence. Ongoing disk/snapshot and any small
network charges are separate; the planning ceiling remained USD0.50.

Machine-readable original-run evidence is retained in Cloud Shell:
`~/native-acceptance-evidence-e839a1d7c6420fb5.zip`, 38,860 bytes, SHA-256
`0fd90df67c6526f6bc35f55fc63808a85c3f1c2de542957b5174b504338f4571`.
It contains the sanitized summary, exact executed sources, hashes, portable gate,
start claim, supervisor/stage events, final state and preservation receipt.
A browser download attempt targeted the home folder despite displaying the file
path; it was cancelled. No local copy of this ZIP is claimed.

Final targeted validation:

- Existing native harness: 12 tests passed, including actual unprivileged Linux
  synthetic chunk assembly, corruption rejection, prefix reuse and unknown-file
  refusal. Other transport/controller responses in those tests are simulated.
- Six controlled-startup suites: 94 tests passed after the metadata classifier
  correction. A separate targeted SSH suite also passed its six tests.
- Python native harness: 43 tests, 42 passed and one Windows skip. The skipped
  real Linux process-group test passed separately in unprivileged Docker earlier
  in this same continuation. It does not replace target-native recovery checks.
- Portable Gate A: real image-byte/source/hash/load/lookup/fixture checks and
  19 integration tests passed; native classic/VFS remains unavailable locally.
- Targeted adapter ESLint, strict TypeScript on adapter/controller/stages, and
  `git diff --check`: passed.
- Gitleaks scanned all eight modified files (approximately 153 KB) with no leaks.
  Receipt: D:/CodexData/clipforge-approved-final-gitleaks-20261103.json.
  Final integrity receipt: D:/CodexData/clipforge-approved-final-integrity-20261103.json.

Remaining blocker: the real native chain has never run to acceptance. The
post-run correction needs actual cloud validation under a future explicitly
renewed bounded authorization. Other media paths remain incomplete/fail-closed;
overall S2D production acceptance and native FFprobe acceptance are both unproven.
No new recovery phase has been introduced.

Files modified in this authorized continuation (no repository files created):

```text
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
prototypes/controlled-startup/adapter.ts
tests/native/acceptance-controller.cjs
tests/native/acceptance-controller.test.cjs
tests/native/acceptance_preflight.py
tests/native/local_preflight.py
tests/native/test_acceptance_artifact.py
tests/unit/controlled-startup-ssh.test.ts
```

All other existing work, HEAD and the staged binary diff are preserved against
`D:/CodexData/s2d-authorized-baseline-20261103.json`; protected release hashes match.


## Transport reliability review — 2026-11-03, no startup authorized

**Local implementation complete. Readiness: BLOCKED — SSH_AUTHORIZATION_REQUIRED.**
No cloud validation or native FFprobe acceptance PASS is claimed. This task used
zero startups and made no IAM, firewall, disk, snapshot, scheduling, original-service
or SSH-authorization changes. Review sources/receipts were written only to the
existing private Cloud Shell home and local external artifact directories.

### Root cause and corrected attribution

The previous recorded command failure was the `bundle.part2` precheck:
`gcloud compute ssh clipforge-staging ... --ssh-key-expire-after=15m --command=...`.
Four such prechecks ran concurrently before bulk SCP. The retained error is
`ABORTED: Multiple concurrent mutations were attempted. Please retry the request.`
(exit1, zero stdout, 109 stderr bytes). This is connection authorization preparation,
not evidence of a corrupt artifact or an executor security failure. Its missing
retry classification and a precheck outside the old retry catch caused premature
shutdown. The earlier generic instance-metadata explanation was incomplete.

Fresh read-only inspection proves effective `enable-oslogin=TRUE` and
`block-project-ssh-keys=TRUE`. The old actual SSH username and current OS Login
primary POSIX username agree. The installed SDK's
`command_lib/util/ssh/ssh.py` lines1513–1534 imports a missing key, and calls
`UpdateSshPublicKey` for an existing key whenever `expiration_time` is supplied.
`api_lib/oslogin/client.py` constructs the corresponding OS Login requests.
Consequently, the four old expiry-bearing connection commands could mutate the
same OS Login key concurrently. A common absolute expiry alone does not remove
that update branch. This is the identified conflicting writer; project-wide SSH
keys are blocked on this VM and are not the selected authorization path. The
original ephemeral gcloud log directory disappeared when Cloud Shell reconnected;
its error/category and executed source remain archived, but no historical wire
request ID or full trace is fabricated. The previous timeout's complete network
cause also remains unproven.

[Google's OS Login documentation](https://docs.cloud.google.com/compute/docs/oslogin/set-up-oslogin)
explains the account/key model. This correction supersedes the earlier assumption
that all relevant key changes were Compute instance metadata writes.

### Selected design and lifecycle

The existing controller now delegates transport to one composable
`acceptance-transport.cjs` helper. It is not a second acceptance runner and has no
VM lifecycle, IAM, key-registration or metadata-mutation API. No dependency or
infrastructure was added; application API/event contracts and native executor
security are unchanged.

| Lifecycle | Gate and deadline |
|---|---|
| 1. Offline package | Exact bundle/image/source hashes, platform/entrypoints, fixtures, available-engine load/lookup, portable integration and cleanup |
| 2. Transport readiness while stopped | Read effective OS Login policy/profile; match the local public key and primary POSIX account; verify private/public pair, file ownership/modes, existing pinned host key, expiry and metadata fingerprint; receipt fresh <=300s |
| 3. Controlled startup | Separately authorized fresh session; exclusive start claim; independent parent/watchdog; native 720s STOP, external STOP<=480s, TERMINATED target<=900s |
| 4. Transfer/integrity | One OpenSSH ControlMaster over IAP; direct SSH/SCP channels; up to 160s chunk budget, with the entire transfer/integrity phase ending by original START+240s |
| 5. Native acceptance | Fixed real guest driver, never blindly replayed after output; native SSH deadline START+450s; reserve 20s channel overhead; 150–240s guest budget or reject admission |
| 6. Cleanup/STOP | Known upload files, native driver cleanup and owned master exit; upload deadline START+470s, master close bounded 3s; independent STOP bound remains START+480s |

Only master establishment uses `gcloud compute start-iap-tunnel ... 22
--listen-on-stdin`. This command creates IAP forwarding, not SSH key management.
Subsequent commands use `ssh`/`scp` with the owned control socket,
`StrictHostKeyChecking=yes`, explicit known-hosts file/instance alias, the one
verified key, `IdentityAgent=none`, no external SSH config and `ProxyCommand=false`.
If the master is absent, an operation cannot silently open a direct connection or
fall back to gcloud-managed key provisioning. Existing IAP-only ingress stays intact.
[OpenSSH connection sharing](https://man.openbsd.org/ssh_config#ControlMaster) and
[the IAP command](https://docs.cloud.google.com/sdk/gcloud/reference/compute/start-iap-tunnel)
are the primary references.

One transport owner coalesces reconnects and aborts stale-generation operations.
There are at most three master establishment attempts across the whole session,
and two attempts for an idempotent operation. Classified IAP/backend interruption,
connect timeout and transfer timeout use bounded exponential backoff plus jitter;
no per-file gcloud clients mutate authorization or create retry storms. Permission,
expired/missing identity, changed host key, changed fingerprint, unexpected
metadata mutation, artifact corruption and guest command failure do not get blind
transient retries. Guest failure output remains available to the existing cleaned,
reviewed same-boot correction policy. That window now stops waiting by START+260s,
uploads a correction by START+280s, and still requires 150s native execution budget.

Completed chunks are hash-checked and reused. After a lost SCP acknowledgment,
recovery checks the destination hash before uploading again; an incomplete chunk
may safely be repeated. Assembly uses an owned regular `.partial` file, verifies
all chunk hashes plus the pinned full bundle SHA-256, fsyncs and atomically renames.
An interrupted assembly can restart; a completed valid archive is reused; an
unexpected corrupted final archive fails closed. Unknown paths/files are preserved.
Non-idempotent preparation/native work is not blindly replayed after ambiguous
execution. Cleanup failure remains a failure and the independent STOP path remains
active. The core guest RPC limit was aligned with the existing absolute480s bound;
it is clamped by elapsed time, not restarted as a fresh eight-minute allowance.

`NATIVE_ACCEPTANCE_SESSION` now parameterizes both existing entrypoints with a
strict 16-hex check. The default remains the already consumed session, whose
exclusive claim blocks reuse. Latest provenance is bound to the immutable
`e839a1d7c6420fb5` evidence ZIP and current last-boot timestamps, not the stale
previous-boot records. The full gate binds transport-module and readiness hashes;
local identity is checked again before the START call. Future preparation must
include the new helper alongside the separately compiled adapter and controller.
AGENTS.md rule 24 records this transport policy permanently.

### Existing staging comparison

Read-only `gcloud storage buckets list` returned **zero buckets in the authorized
project**. The original application's VM-local storage cannot receive bytes while
the VM is stopped without resuming protected services. No other project or new
resource was searched/created or used for upload.

| Option | Finding and choice |
|---|---|
| Existing Cloud Shell bundle + IAP/OpenSSH reuse | Selected: existing private 329,116,879-byte bundle, four approximately 82 MB chunks, no repeated browser upload or new IAM/resource; full guest hash verification remains mandatory |
| Pre-staged private object storage | Could remove the interactive upload from VM runtime, but no existing authorized bucket was found. Creating/configuring a bucket, VM read authorization, retention and artifact upload require separate approval and introduce more infrastructure. Not preferable for this bounded acceptance task |

Fresh system Python still imports existing NumPy 2.4.6; use the previously reviewed
one-shot `CLOUDSDK_PYTHON=/usr/bin/python3 CLOUDSDK_PYTHON_SITEPACKAGES=1` launcher.
No package was installed. The earlier 16-MiB masking microbenchmark (2.473s versus
0.0226s with NumPy) measures client CPU only. Actual end-to-end IAP throughput is
**unmeasured**. A 60–120s transfer estimate is a planning assumption, not a measured
result; the 160s transfer budget and absolute phase cap cannot be extended by retries.
Live throughput, authenticated multiplexing and target-native capabilities remain
live-only checks.

### Verification, actual observations and readiness

- `node --test tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs`
  with the external reviewed controller:25 tests passed (9 existing-controller
  tests, 16 transport tests). Injected failures cover concurrent authorization
  mutation, fingerprint/host-key/identity rejection, expired authorization, IAP
  interruption, partial SCP, lost acknowledgment, timeout, exhaustion, cleanup
  failure and STOP cancellation including an in-flight transfer. Cloud/IAP responses
  here are simulated. Synthetic archive assembly, partial recovery and corruption
  rejection actually run in unprivileged Linux Docker.
- Six controlled-startup suites passed 95 tests after the deadline alignment. They include actual local parent/child process watchdog
  behavior with simulated cloud state. A fake-clock regression proves 480s is
  clamped to the original session deadline after 200s have already elapsed.
- `python -m unittest discover -s tests/native -p 'test_*.py'`:45 tests,
  44 passed/1 Windows skip. Existing image regressions reject missing/substituted
  image IDs without pulling. The skipped independent Linux process-group test
  passed separately in existing unprivileged Docker; Docker/XFS callbacks are
  simulated in that process test, not native security proof.
- Portable Gate A actually re-ran successfully: all bundle/image blobs and five
  host source hashes, real available-engine image load/lookup, packaged fixture
  claim, 19 integration tests and complete fixture cleanup. Receipt:
  `D:/CodexData/clipforge-transport-portable-gate-20261103.json`.
- In the existing Linux Cloud Shell, the reviewed read-only `transport` command
  exited 2 with `SSH_AUTHORIZATION_REQUIRED`. `describe-profile` returned the correct
  POSIX identity but **no matching key**. The stale project key is ineffective
  because project keys are blocked. No key registration or refresh was attempted.
- Actual `ssh -G` parsed the master options and confirmed strict host checking,
  the pinned known-hosts path, owned control path, no identity agent, bounded idle
  persistence and IAP ProxyCommand. This was an offline configuration parse: no
  SSH connection, IAP tunnel, authentication or VM startup occurred.
- Cloud readback at 2026-11-03T09:20:14.431303Z (17:20 Asia/Shanghai) confirmed
  TERMINATED, STOP=7200s, automaticRestart=false, no intervening boot, unchanged
  disk 8575457467158465070, snapshot 6228353909720123868, IAM SHA-256
  b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50 and firewall SHA-256
  1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe. No fresh guest
  namespace, quota or broker test ran in this task. No original services were touched.

Cloud Shell evidence remains under `~/clipforge-transport-review-20261103/`:
`readiness-result.json`, `transport-inspection.json`, `readonly-preservation.json`
and the read-only reviewed source archive. Its diagnostic archive SHA-256 is
30482bce229161236563b960c3f100e7c50cef295c1d45c39175b26d8ec12215. Later local
corrections and final tests remain separate from that executed read-only snapshot.
No new VM compute runtime was incurred; existing storage charges continue.

**Exact future authorization required:** one serialized temporary registration of
the existing Cloud Shell public key in the current OS Login account (proposed
TTL 20m), followed by read-only matching-key/expiry/POSIX-account verification;
no IAM grant or project/instance metadata-key change. Then a separately authorized
ONE startup of the existing `clipforge-staging` VM with native 720s STOP, external
STOP<=480s, TERMINATED confirmation<=900s, planning ceiling USD0.50, no auto-restart,
and restore 7200s only after confirmed termination. Use a fresh reviewed session
and immutable source/hash receipts. This task authorizes neither that registration
nor a startup. No bucket or other new infrastructure is required by this design.
The [OS Login key command](https://docs.cloud.google.com/sdk/gcloud/reference/compute/os-login/ssh-keys/add)
supports bounded TTL; no such mutating command was executed here.

The local transport correction is complete, but **READY FOR NATIVE RETRY is not
claimed while the authorization prerequisite remains unresolved**. Native FFprobe
and overall S2D production acceptance remain unproven. This is the same milestone;
no additional recovery phase was introduced.


Final client-lifecycle corrections also avoid waiting for output-pipe EOF after
OpenSSH backgrounds the master: the launcher waits for the authenticated
foreground parent's successful exit, then explicitly checks the control socket.
Bounded stderr stays in memory and only fixed categories, exit status, signal and
byte counts enter evidence. The real child/grandchild inherited-pipe regression
passes in existing unprivileged Linux Docker. Windows descendant lifetime differs;
that incompatible probe is classified LOCAL_CAPABILITY_UNAVAILABLE and the same
regression is routed to the existing Linux container, not relabeled as Windows
proof. Its temporary Windows failure fixture was removed after checking the exact
owned path and allowed filenames. No local Linux environment was installed.
Stale control sockets are removed only after ownership/type checks and a dead
master check; regular files, symlinks and foreign owners fail closed.

The existing pinned host key was independently found with `ssh-keygen -F` at
2026-11-03T09:26:44Z. The reviewed installed SDK SSH helper SHA-256 is
f1d0bff4e620f4f8173b2e9b649bc2d2e2ad185f1dc8d83a760f57bec1eb265d. Its existing-key
branch explicitly updates `expirationTimeUsec`, confirming why repeated expiry
flags retained a writer even with a shared absolute timestamp.

Files modified in this transport task:

```text
AGENTS.md
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
prototypes/controlled-startup/controller.ts
tests/native/acceptance-controller.cjs
tests/native/acceptance-controller.test.cjs
tests/native/acceptance_preflight.py
tests/native/local_preflight.py
tests/native/test_acceptance_artifact.py
tests/unit/controlled-startup-complete-profile.test.ts
```

Files created:

```text
tests/native/acceptance-transport.cjs
tests/native/acceptance-transport.test.cjs
```

All other staged, unstaged and untracked work is preserved against
`D:/CodexData/s2d-transport-baseline-20261103.json`. Final integrity and secret-scan
receipts are `D:/CodexData/clipforge-transport-final-integrity-20261103.json` and
`D:/CodexData/clipforge-transport-final-gitleaks-20261103.json`. Targeted strict
TypeScript, ESLint, Python compilation and Node syntax checks plus diff validation
are recorded with the final checks. No commit, push, rebase, deployment or schedule.


Final recorded checks: 25 harness tests passed; the entire 16-test transport suite
also passed in the existing unprivileged Linux container. The 95 controller tests,
45-test Python result (44 pass/1 Windows skip plus the separate successful Linux
process case), strict targeted TypeScript, targeted ESLint, Node syntax, Python
compilation and `git diff --check` all completed successfully as described above.
Gitleaks found no leaks in all 11 modified/created source files. Final integrity
confirms unchanged HEAD/staged binary diff and protected releases, with zero
baseline file deletions. The private Cloud Shell 329,116,879-byte bundle, all four
parts and latest immutable evidence ZIP were independently rehashed successfully;
receipt `cloudshell-artifacts.json` records that check without any guest connection.


### Authorized autonomous continuation: 2026-11-03, session 7c2d9f0a61e845b3

**Final classification: BLOCKED (one-start authorization exhausted).** Native
FFprobe acceptance: **NOT RUN**. Overall S2D production acceptance: **NOT ACCEPTED**.
No next roadmap gate was entered. This was a transport-harness failure before a
completed guest command, not evidence of a failed media security boundary.

The user authorized one temporary OS Login key registration and one additional
bounded startup. Both were used exactly once. This supersedes the earlier entry
saying they were not authorized. The two-hour safeguard restoration does not renew
permission to start. Root AGENTS.md now contains the requested scoped Autonomous
Blocker Resolution policy, preserving existing instructions and excluding account,
credential and transient environment information.

Preflight actually completed:

- Reverified the 329,116,879-byte bundle, image archive/blobs and all five pinned
  host sources locally. Bundle SHA-256 remains
  58351fbc4a6533cf332c94ea322246da3ea5dc9cd837c554ce25b934adce762f.
  Uploaded only the 41,299-byte control ZIP; cloud SHA-256 matched
  78956dcf312fa7b49b9194b67491fd979ae34c717e19690f120a8643893a2faa.
  Reused existing Cloud Shell bulk artifacts by hardlink and rehashed the full
  bundle plus all four chunks. No repeat bulk upload or new infrastructure.
- Read-only effective tests granted all six requested Compute permissions
  (get/start/stop/setScheduling/osLogin/osAdminLogin), service-account actAs,
  and IAP accessViaIAP. OS Login is enabled; project SSH keys remain blocked.
  No IAM grant, firewall or project/instance metadata-key change.
- One registration of the existing public key with TTL 20m. Readback verified
  private/public pairing, the matching OS Login key/POSIX identity, pinned host
  key and expiry 2026-11-03T12:45:52.170022Z. Key bytes/tokens were not logged.
- Stopped-state checks preserved disk 8575457467158465070, snapshot
  6228353909720123868, IAM SHA-256
  b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50,
  firewall SHA-256
  1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe.
  Arm readback at 12:27:13.896325Z: STOP=720s, automaticRestart=false,
  no resource-policy/daily schedule. Independent parent/child watchdog readiness
  was tested before START, with external STOP <=480s and termination target 900s.
  Transfer planning retained 160s chunk budget, absolute T+240s transfer ceiling
  and native/cleanup reserves. Live throughput remained explicitly unmeasured.

Actual execution and automatic mitigation:

1. ONE start request 12:27:30.059Z; VM lastStart 12:27:42.077Z; native guard
   verified 12:27:44.528Z. A startup connection timeout recovered on the second
   bounded master attempt. Master readiness (-O check) passed at 12:28:11.728Z.
2. The first multiplexed command failed 20ms later at initial-containment:
   SSH_UNAUTHORIZED, exit 255, stdout 0 bytes, stderr 92 bytes. The fixed-category
   diagnostic discarded raw stderr, so its exact text cannot be recovered.
3. Diagnosed a concrete flag defect: ControlMaster=yes combined with -M makes
   OpenSSH select interactive **ask** mode. This requires approval for slave/
   control requests even after the master connects. Actual offline OpenSSH -G
   parsing reproduced original=controlmaster ask, corrected=controlmaster true
   on Windows and Cloud Shell. This confirms the configuration defect and is
   consistent with the observed failure; attributing the discarded diagnostic
   specifically to ask mode remains an inference.
4. Fixed the local builder to select master mode once, using -M. Added an actual
   configuration-only OpenSSH parser gate before START, rejecting ask/autoask,
   missing output and parser failure. No connection, key mutation or weakened
   security. The new parser regression fails against the original implementation
   and passes against the correction. Executed cloud sources remain immutable;
   post-session corrected transport has NOT been run against the VM.
5. The harness failed closed and stopped the VM. STOPPING observed by
   12:28:17.500Z (T+47.440s), before the independent T+480s deadline. Once stopped,
   another guest validation would consume a second startup, prohibited here.
   No second start/registration, relaxed authentication or native restriction.

Executed validation:

- node --test tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs
  with the separately compiled adapter/controller: initial 25 passed; corrected
  final suite **27 passed, zero skipped**. Cloud/IAP injection is simulated.
  Actual OpenSSH parsing and Linux archive/process fixtures are real portable
  checks, not native security acceptance.
- npx vitest run with all six tests/unit/controlled-startup*.test.ts files:
  **95 passed**, including real parent/child watchdog processes with simulated
  cloud state. Log D:/CodexData/clipforge-attempt-controller-20261103.log.
- python -m unittest discover -s tests/native -p 'test_*.py': **44 passed,
  1 Windows skip** (45 total). The skip is the Linux process-group watchdog
  case. It separately passed in existing unprivileged Docker using
  python3 -m unittest discover -s tests/native -p test_media_runtime_process.py.
  That case kills a real stalled process group; Docker/XFS callbacks are mocked.
  Native Linux-only capability checks were not forced onto Windows/Desktop.
- Prior same-bundle Gate A receipt with 19 real integration tests, image loading,
  packaged fixture claim and cleanup was reused after fresh hash verification.
  Those 19 tests were NOT re-run in this continuation.

**Native tests actually completed: none.** No guest containment command completed,
no bundle chunks transferred to the guest, and no image loading, disposable daemon,
XFS mounts/loops, certificates, database fixture, mTLS broker, FFprobe, authorization,
input sealing, fenced result or native negative test ran. The earlier P3 native
proof remains historical PASS and does not establish full runtime acceptance.
Original service masks were not modified, but this boot's first containment check
failed to execute; fresh mask/guest-cleanup proof is unavailable, not silently PASS.

Cleanup and runtime:

- Provider lastStop 12:29:04.039Z. Independent parent confirmed TERMINATED at
  12:29:05.648Z, 95.587s after start request. Its runtimeAccepted/lifecycleAccepted
  fields describe bounded shutdown only; verifier verificationPassed=false.
- Stopped-only safeguard restoration readback at 12:30:30.590272Z: STOP=7200s,
  automaticRestart=false, same disk/snapshot/IAM/firewall projections.
- Temporary OS Login key removal exited 0; profile query confirmed no matching
  key. Automatic master cleanup lacked its normal success event. Later inspection
  found only the exact attempt-owned empty mode-0700 socket directory; removed
  after ownership/type/emptiness checks. Final inspection found no owned master
  or IAP tunnel. No guest test artifacts had been created.
- Provider start/stop span 81.962s; request-to-confirmation span 95.587s.
  [Official Iowa e2-standard-4 rate](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en)
  USD0.13402284/hour implies about USD0.0031 compute, under USD0.004 using the
  longer span. Estimate only, not billed total; existing storage/IP charges and
  billing granularity remain separate. USD0.20 planning allowance and USD0.50
  authorization ceiling were not increased.

Private machine-readable cloud evidence:
~/native-acceptance-evidence-7c2d9f0a61e845b3.zip, 49,248 bytes, SHA-256
39fb74f44d08b79a188ca284148be21865e8656c08eea44127773c65dfd0aeaa.
It includes executed sources, preflight/start/final/preservation/stage receipts,
key cleanup, socket diagnostics and Linux offline parser proof. ZIP retained in
Cloud Shell, not downloaded. Local observed receipt:
D:/CodexData/clipforge-attempt-cloud-observation-20261103.json.
Corrected tests: D:/CodexData/clipforge-attempt-corrected-harness-20261103.log.
Original-regression failure: D:/CodexData/clipforge-mux-regression-20261103/original-red.log.

Genuine blockers: exhausted single-start authorization and missing target-native
runtime evidence. A future live run requires explicitly renewed authorization,
fresh integrity/watchdog/key checks and newly reviewed boot timestamps. Existing
start claims and cloud limits must not be silently reused. No new recovery phase.

Files modified: AGENTS.md; docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md;
tests/native/acceptance-controller.cjs; tests/native/acceptance-transport.cjs;
tests/native/acceptance-transport.test.cjs. No application/runtime bundle, release
hash, API/event contract or infrastructure architecture changed. No commits,
pushes, deployments, daily schedules or additional Linux installation.

Final verification: Node syntax checks for the three changed CJS files and targeted
git diff --check passed. Gitleaks 8.30.1 scanned all five changed repository files
with no leaks. Baseline comparison confirms unchanged HEAD, staged binary diff,
all other baseline files (including protected releases), and zero deletions.
Receipts: D:/CodexData/clipforge-attempt-final-integrity-20261103.json and
D:/CodexData/clipforge-attempt-final-gitleaks-20261103.json.


## Transport reliability finalization: 2026-11-04 (Asia/Shanghai)

**Result: READY_FOR_CLOUD_RETRY for local transport acceptance.** This is readiness
for a separately authorized retry, not permission to start, fresh cloud preflight,
or native acceptance. Native broker/XFS/FFprobe acceptance remains NOT RUN and
S2D production acceptance remains PARTIAL. This task made zero cloud control-plane
or identity calls. Last recorded VM state was TERMINATED with STOP=7200s and no
automatic restart; that state was not re-queried or changed today.

### Root cause, correction and effective configuration

The previous builder combined ControlMaster=yes with -M, which selects interactive
ask mode. The disposable endpoint now reproduces that bug with a real authenticated
OpenSSH master: -O check passes but the exact first command shape, `sudo -n python3 -`,
is denied with exit 255 and empty stdout. Local stderr was 155 bytes; the prior
cloud run retained only a 92-byte count, so this does not recover its discarded
text. It confirms the concrete configuration defect and its real execution failure.

The corrected builder selects master mode once through -M. All master, command,
control and SCP invocations share one explicit option set, including ControlPath;
SCP no longer depends on positional removal of SSH-only -S arguments. The existing
pre-start verifyMasterConfiguration entry point now parses and validates the
master, command and SCP-underlying SSH configuration using actual `ssh -G`.
Conflicting/repeated selectors or options and missing required settings fail closed.

| Setting | Master | Commands / SCP |
| --- | --- | --- |
| ControlMaster | yes (OpenSSH prints true) | no (prints false) |
| ControlPath | exact owned private Unix socket | same socket |
| ControlPersist | 30 seconds | 30 seconds |
| BatchMode / RequestTTY | yes / no | yes / no |
| Authentication | explicit key, publickey only, IdentitiesOnly=yes, IdentityAgent=none | identical |
| Password / keyboard-interactive / password prompts | no / no / 0 | identical |
| Host verification | StrictHostKeyChecking=yes, explicit pinned UserKnownHostsFile, HostKeyAlias=compute.<instance-id>, global known-hosts=/dev/null | identical |
| ProxyCommand | exact gcloud compute start-iap-tunnel argv over stdin | false: no independent fallback connection |

Host-key checking remains mandatory. CheckHostIP=no uses the explicit stable host
alias and pinned key across IAP; it does not accept unknown/changed host keys.
Configuration-only parsing does not open a tunnel or change credentials. The
production private/public key pair and known-host file still require their existing
ownership, permission, link-count and hash checks. No authentication bypass.

### Real local round trip and operational boundary

Reused the existing Docker Desktop and cached Debian runtime/Node images. Added
OpenSSH server only to `clipforge-ssh-roundtrip:local`; no distribution, VM or host
SSH service was installed. Dependency review: maintained Debian OpenSSH package,
[BSD-style upstream licensing](https://github.com/openssh/openssh-portable/blob/master/LICENCE),
no application dependency/bundle impact. The final fixture uses Node v24.10.0 and
OpenSSH_9.2p1 Debian-2+deb12u10, OpenSSL 3.0.22. Its Dockerfile revision is bound to
an image label; stale fixture images are rejected. Package-generated host keys are
removed in the build step; a separate check confirms the final image has none.

The fixture runs with --network none, no published ports, read-only root/source
mounts, 512 MiB memory, 128 PID limit and two CPUs. Its SSH server listens only on
127.0.0.1 inside that container. Per-run keys live in tmpfs, authenticate only the
local fixture account, and are removed. A fixture-only sudo rule allows the exact
Python-stdin command inside this disposable container. It grants no host/cloud
access. Only its trusted generated proxy executable needs executable scratch;
native media mount/sandbox policies were not altered.

Production code actually exercised:

- SessionTransport, commandPlan, launchMaster and verifyCommandConfiguration from
  acceptance-transport.cjs, without replacing their executor or launcher.
- Actual executeWithInput from a freshly compiled controlled-startup adapter.
  It executes the real OpenSSH and SCP processes, including stdin and lifecycle.
- prepareUploadScript, transferParts and atomic assemblyScript from the current
  acceptance controller. Compilation retains the existing separate module boundary.
- The exact production gcloud proxy arguments enter a local executable shim that
  rejects any other arguments and streams only to the loopback SSH server. Its
  network-none container cannot reach Google Cloud. This simulates the proxy
  boundary; it does NOT prove real IAP, Google authorization or WebSocket behavior.

Successful final run:

1. Opened/authenticated the initial master; ran `sudo -n python3 -` with a harmless
   multiline body that checked effective UID 0 and returned JSON. This validates
   the first-command shape and stdin, not the native containment script.
2. Ran subsequent commands; identical SSH_CONNECTION observations and one proxy
   connection prove commands and initial SCP reused that master.
3. Generated a 4,194,304-byte synthetic artifact in four chunks. Uploaded and
   SHA-256-verified the first chunk before the fault; it was not retransferred.
4. Cut the actual encrypted proxy stream during the concurrent remaining SCPs.
   Fault injection waits until the real server has written partial data instead
   of inferring partial completion from encrypted byte counts. Recovery observed
   two partial files of 261,120 bytes, coalesced to one shared reconnection, checked
   remote contents, and transferred the remaining three chunks. Total positive
   master connections: two (initial plus one recovery), not one per upload.
5. Production atomic assembly and a subsequent remote sha256sum verified the
   complete artifact: c25736444a0c8578a9b8a88b078a7cd4fc71210ff766a512574883ba545d26c6.
6. Removed the remote artifact/chunks/directory; closed the master using the
   production close path; verified the owned socket directory and master were gone.
7. A separate real wrong-host-key attempt failed HOST_KEY_CHANGED with one attempt
   and no retry. Stopped sshd, removed per-run keys, removed the container, and
   independently confirmed its absence. No test containers remain.

Ordinary fixture corrections were completed autonomously: made the trusted proxy
scratch executable, changed fault injection to observe actual partial writes, and
used separate console/internal log paths after a Windows file-sharing collision.
None increased retry counts, affected cloud resources or weakened SSH verification.

### Existing portable gate integration and executed checks

`tests/native/local_preflight.py` now runs this real round trip before artifact
validation. `--transport-only` invokes the same check for targeted local debugging;
it is not a competing framework. Portable PASS requires transportRoundtripPassed.
The receipt records effective configurations, actual transfer/recovery events,
cleanup, image identity and hashes of the transport/controller/helper sources plus
the compiled adapter. Cloud preflight rejects parser-only, incomplete, stale-source
or stale-adapter evidence, and the cloud controller binds the adapter hash before
START. Its prior boot/session evidence gates remain in force; no start allowance,
boot timestamp or privileged approval was silently renewed.

Commands and actual results:

- `node --test tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs`
  with NATIVE_CONTROLLER_PATH pointing to the current separately compiled adapter
  and copied controller: **27 passed, zero skipped**. Effective-config mutations
  cover ask/autoask, interactive authentication, wrong identity/socket/proxy,
  missing host verification and duplicate master selectors. The parser executes
  locally; failure-injection unit tests remain simulated.
- `python -m unittest discover -s tests/native -p 'test_*.py'`: **46 passed,
  one Windows skip** (47 total). New tests reject a missing round-trip receipt,
  incomplete cleanup and changed transport/controller/adapter hashes. Docker
  daemon errors cannot be mistaken for confirmed container absence.
- The skipped Linux process-group case separately passed in the existing
  unprivileged Linux Docker image (one test). It is real process termination with
  mocked Docker/XFS callbacks, not native media security evidence.
- Full portable gate: **PASS**. Fresh offline bundle/manifest/image-blob/source
  verification, actual image loading/lookup, packaged fixture claim, **19 integration
  tests passed**, and complete fixture cleanup. No registry pulls during gate runs.
- Actual SSH positive/negative and recovery checks passed through the integrated
  portable gate, not only by standalone fixture invocation. An offline call to
  cloud require_local_transport accepted this exact receipt and compiled adapter.

Reproduce using existing dependencies (PowerShell, repository root):

```powershell
$revision=(Get-FileHash tests/native/ssh-roundtrip.Dockerfile -Algorithm SHA256).Hash.ToLower()
docker build --pull=false --build-arg SSH_FIXTURE_REVISION=$revision -f tests/native/ssh-roundtrip.Dockerfile -t clipforge-ssh-roundtrip:local .
python tests/native/local_preflight.py --transport-only --receipt D:/CodexData/ssh-roundtrip.json
python tests/native/local_preflight.py --artifact D:/CodexData/clipforge-native-acceptance-artifact-v5-20261102 --receipt D:/CodexData/portable-gate.json
```

Use a different filename for console redirection than the receipt's automatically
created .log file. The fixture image is cached tooling; its run never installs
packages, uses external network or publishes a host listener.

Final receipt: D:/CodexData/clipforge-local-ssh-20261104/portable-gate.json,
SHA-256 4d7cc53e1feb998ddfd714015d61c15f714d724da6cf24ae68960426e646d2ed.
Detailed SSH receipt: portable-gate.transport.json in that directory. Its completed
round trip is timestamped 2026-11-04T08:39:25.070137Z (16:39 Asia/Shanghai). Logs:
portable-gate.log (19 integration tests), portable-console.log, harness.log and
python.log. Temporary keys/artifacts are not part of these receipts or repository.

### Remaining cloud-only uncertainty and authorization boundary

Real IAP connectivity/throughput and auth-session lifecycle, fresh OS Login key
expiry/authorization, current VM/disk/snapshot/IAM/firewall/scheduling readback,
newly reviewed boot/containment evidence, independent cloud STOP readiness and
native broker/XFS/FFprobe behavior remain cloud-only. A 4 MiB local round trip is
not a measured 329-MB real IAP transfer. Native sandbox/quotas are not simulated PASS.

No cloud start, key registration, IAM/firewall change, deployment, commit, push or
schedule in this task. New cloud compute runtime/cost: zero. The previous one-start
allowance remains exhausted; READY_FOR_CLOUD_RETRY describes completed local
transport readiness only. Stop here pending separately explicit cloud authorization
and fresh preflight. Do not proceed to another roadmap gate.

Modified files:

- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-transport.cjs
- tests/native/acceptance-transport.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/local_preflight.py
- tests/native/test_acceptance_artifact.py
- tests/native/test_local_preflight.py

Created files:

- tests/native/acceptance-transport.roundtrip.cjs
- tests/native/ssh-proxy-fixture.py
- tests/native/ssh-roundtrip.Dockerfile
- tests/native/ssh-roundtrip.Dockerfile.dockerignore

Application/runtime payload, API/event contracts, protected release files and
existing AGENTS.md instructions remain unchanged.

Final QA: all four changed/created CJS files pass Node syntax checks; changed Python
files parse successfully; targeted git diff --check passes. Gitleaks 8.30.1 found
no leaks across all 12 repository files. final-integrity.json in the evidence
directory confirms unchanged HEAD/staged diff, unchanged unrelated baseline files
and protected releases, zero deletions, and matching round-trip source hashes.
No SSH/offline-fixture test containers remain.


### Authorized cloud retry b94e2a7c135f608d (2026-11-04): pre-start review

User explicitly renewed exactly one temporary OS Login registration and one VM
startup, with native STOP=720s, external STOP<=480s, termination target<=900s,
USD0.50 ceiling and no auto-restart. No registration/start yet at this checkpoint.
Fresh stopped readback matches the preserved disk/snapshot/IAM/firewall and
7200s STOP. Preflight now hash-binds the intervening 7c2d9f0a61e845b3 stopped
transport-only archive rather than rejecting its already-recorded boot as an
unknown one. It still requires the earlier native containment proof, exact latest
start/stop timestamps and evidence of zero completed guest commands. This is
historical mask provenance, not fresh guest validation. Fresh root/VM identity
and original service masks remain the mandatory first guest gate before upload
or private daemon work. Regression: 48 Python tests, 47 passed/1 Windows skip;
95 controlled-startup/watchdog tests passed. Existing source-bound real local
SSH round-trip and full portable gate receipts remain intact.


### Authorized cloud retry b94e2a7c135f608d: final result (2026-11-04)

**Classification: BLOCKED. Native FFprobe acceptance: NOT RUN. Overall S2D production
acceptance: NOT ACCEPTED.** The single-start authorization is exhausted. No next
roadmap gate was entered. No actual native security failure is claimed from this
transport failure, and no native security PASS is inferred from local tests.

Preflight and actual safety checks:

- Fresh stopped readback 09:54:31.514157Z confirmed TERMINATED, STOP=7200s,
  automaticRestart=false, disk 8575457467158465070 attached with autoDelete=false,
  snapshot 6228353909720123868 READY, no resource-policy/daily schedule.
  IAM and firewall hashes remained the reviewed b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50
  and 1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe.
- Read-only effective tests granted required Compute get/start/stop/setScheduling/
  osLogin/osAdminLogin, service-account actAs and IAP accessViaIAP. OS Login remains
  enabled and project SSH keys blocked. No IAM/firewall/metadata-key grant.
- Reverified the entire offline bundle, manifest host sources and every image blob
  locally; rehashed the full 329,116,879-byte bundle and all four parts in Cloud
  Shell. Reused bulk files by hardlink. Uploaded only a 45,516-byte control ZIP,
  SHA-256 2d8ca200afe9fdcccf5c63b3e7b3d63fc99b49b8dce309b16a7c8d1cfb04ac3c.
  Its sources and adapter exactly matched the real local round-trip receipt.
- One temporary registration of the existing public key succeeded with TTL 20m,
  expiry 10:21:53.366260Z. Readback verified matching OS Login/POSIX identity,
  private/public pairing, safe file ownership/modes and pinned host key. Key bytes
  and tokens were not persisted in evidence or documentation.
- Actual Cloud Shell OpenSSH -G checks passed for master, command and SCP settings:
  unattended master, shared ControlPath, ControlPersist=30, BatchMode=yes, publickey
  only, no agent/password/keyboard-interactive, strict explicit pinned known-hosts.
  effective-ssh-config.json retains this configuration-only result.
- Native STOP=720s and disabled automatic restart were armed and read back at
  10:04:01.836647Z. Independent parent/child watchdog readiness was established
  before the one START request. External STOP deadline remained T+480s and confirmed
  termination target T+900s. The transfer phase ceiling T+240s and native/cleanup
  reserves were not extended. Current official compute pricing fits the unchanged
  USD0.20 planning allowance within the user's USD0.50 ceiling.
- Original masks used preserved real containment plus the hash-bound later stopped
  transport-only boot as provenance. Fresh guest identity/masks were still required
  before upload or daemon work. That fresh check did not execute, so it is NOT PASS.

Actual cloud execution and diagnosis:

1. ONE START request: 10:04:32.078Z. Provider lastStart: 10:04:43.264Z.
   RUNNING/native guard verified at 10:04:44.723Z.
2. Attempt 1 failed CONNECT_TIMEOUT at 10:05:02.792Z (exit 255, stderr 89 bytes).
   Attempts 2 and 3 failed IAP_INTERRUPTED at 10:05:07.273Z and 10:05:12.243Z
   (exit 255, stderr 41 bytes each). No authenticated master, completed guest
   command, initial containment, upload preparation or guest-stream event exists.
3. Forensics recovered the underlying cause from the SDK logs rather than guessing
   from SSH stderr counts. At 10:05:06.967Z and 10:05:11.860Z the IAP WebSocket
   received close **4003: failed to connect to backend**, explicitly failed to
   connect to port 22. The generic SSH wrapper obscured that cause in its fixed
   event category. The current observed failure occurred before SSH authentication;
   the earlier ask-mode defect was not reproduced here.
4. Post-stop effective-firewall GET for nic0 confirms the sole ingress rule
   clipforge-staging-iap-ssh, priority 1000, source 35.235.240.0/20, allowed TCP 22,
   enabled, with no target-tag requirement or additional policy reported. Thus a
   missing effective VPC IAP allow rule was not found. No firewall change was made.
   This does not establish guest SSH readiness or an end-to-end healthy route.
5. Serial-output reads after shutdown returned resource not ready. The finer cause
   (guest sshd readiness, guest networking/firewall or other backend condition)
   remains unknown. No speculative repair or security relaxation is claimed.
6. The existing transport exhausted its global three-connection budget and the
   controller immediately requested STOP. STOPPING was observed by T+68.918s,
   before the independent T+480s deadline. The controller did not use the remaining
   window after STOP was requested; once stopping/terminated, recovery of guest
   connectivity would require another startup. That is explicitly prohibited in
   this attempt. Waiting longer might or might not have helped; it was not tested.

Transfer/native/security-negative results:

- Cloud smoke command: NOT REACHED; IAP backend connection failed first.
- Guest bundle transfer: NOT STARTED, zero artifact bytes transferred; duration and
  guest archive SHA-256 verification are unavailable. Cloud Shell artifact hashes
  passed, but they are not guest-transfer evidence.
- Image load/private Docker daemon/XFS/FFprobe/mTLS/DB authorization/input sealing/
  source substitution/corrupt MP4/quotas/filesystem-network restrictions/process
  timeout/cancellation/watchdog/stale-result tests: ALL NOT RUN in this attempt.
- Historical P3 native PASS and the real local 4 MiB SSH round-trip are separate
  evidence. They do not establish this native runtime acceptance.

Actual tests and automatic corrections in this retry:

- Refreshed the existing preflight to hash-bind the exact intervening stopped
  7c2d9f0a61e845b3 transport-only archive, exact start/stop timestamps, and absence
  of completed guest commands while retaining earlier real containment evidence.
  Unknown boots, guest work, changed lifecycle or missing cleanup still fail closed.
  No masked-service or native-boundary check was removed or marked PASS.
- `python -m unittest discover -s tests/native -p 'test_*.py'`: **47 passed,
  1 Windows skip** (48 total), including the new stopped-boot provenance regression.
  The skipped Linux process-group case passed separately earlier on 2026-11-04;
  it was not repeated here and is not native quota evidence.
- `npx vitest run` with the six tests/unit/controlled-startup*.test.ts files:
  **95 passed**, including real independent parent/child watchdog behavior with
  simulated cloud state. Logs python.log and watchdog.log in the local retry folder.
- Existing 27-test transport/controller harness, 19-integration-test portable Gate A
  and actual local SSH round-trip receipt were reused after exact source/bundle
  hash verification; those suites were NOT re-run during this cloud retry.
- Automatic mitigations: bounded startup retries, owned SSH master cleanup, early
  STOP after exhaustion, independently confirmed shutdown, stopped-only safeguard
  restoration and verified removal of the one temporary OS Login key. SDK log
  discovery was corrected to use <global_config_dir>/logs; credential-filtered
  diagnostic JSON preserves the actual 4003 cause. No extra startup or identity
  provisioning retry occurred.

Shutdown, cleanup, cost and evidence:

- VM lastStop 10:07:27.471Z; parent confirmed TERMINATED 10:07:30.162Z,
  **178.083 seconds after START request**. final.json runtimeAccepted/lifecycleAccepted
  are bounded-lifecycle results only; verifier.verificationPassed=false.
- Stopped-only restore readback at 10:07:56.679216Z confirms STOP=7200s,
  automaticRestart=false and unchanged original disk, snapshot, IAM and firewall.
  Temporary OS Login removal exited 0; profile readback confirms no matching key.
- transport-cleanup-passed was emitted. Final scan of processes carrying this
  exact session environment found no owned SSH/IAP process; none needed killing.
  No guest test files, private daemon, certificates, mounts or loops were created.
  Fresh final guest service-mask confirmation remains unavailable, not PASS.
- Provider start/stop span: **164.207s**. At
  [USD0.13402284/hour](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en),
  estimated compute is **USD0.006113** (under USD0.007 using request-to-confirmed-stop
  duration). This is not a billed total; existing storage/IP charges remain
  separate. No ceiling increase or automatic renewal.
- Immutable private Cloud Shell archive:
  ~/native-acceptance-evidence-b94e2a7c135f608d.zip, **55,655 bytes**, SHA-256
  b264766c996fb19f20bd48e6e8f59994d5d1fe41712e348203c8c1db78e798c6.
  It contains the exact executed sources, preflight/registration result/effective
  configuration/start/stage/final/preservation/key-cleanup receipts, filtered IAP
  diagnostics, effective firewall result and cleanup summary. Raw credential logs
  and SSH key material are excluded. Archive retained in Cloud Shell, not downloaded.
- Local observed receipt:
  D:/CodexData/clipforge-cloud-retry-b94e2a7c135f608d/cloud-observation.json.
  Baseline: D:/CodexData/s2d-cloud-retry-baseline-b94e2a7c135f608d.json.

**Remaining genuine blocker:** IAP cannot reach guest port 22 in the consumed
startup; the guest-side cause remains unobserved, and another startup requires new
explicit authorization. Unchanged local transport proof is insufficient to claim
another cloud run is ready. No recovery subphase was created and no additional
cloud startup, privileged configuration change, deployment, commit, push or daily
schedule is performed. The current milestone objective is still unmet.

Repository files modified in this retry: docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md,
tests/native/acceptance_preflight.py, tests/native/test_acceptance_artifact.py.
No repository files created. Production transport, controller, runtime/bundle,
API/event contracts, AGENTS.md, release files and all other existing changes are
preserved against the retry baseline.

Final QA: targeted Python syntax and git diff --check passed. Gitleaks 8.30.1
found no leaks in all three modified files. final-integrity.json and gitleaks.json
in D:/CodexData/clipforge-cloud-retry-b94e2a7c135f608d/ record unchanged HEAD,
staged diff, protected releases and every unrelated baseline file, with no
repository additions or deletions.


## 2026-11-04 diagnostic-first IAP recovery (d63a0f9b721e4c85)

Fresh user authorization: one additional bounded startup and at most one OS Login
public-key registration, only after an IAP TCP22 SSH banner. Native STOP 720s,
independent parent STOP by T+480s, confirmation target T+900s, no automatic restart,
USD0.50 hard planning ceiling (controller plan USD0.20). No firewall/IAM changes,
startup-script injection, interactive serial enablement or rescue VM authorized.

Read-only stopped diagnostics found the same VM/NIC/internal address, staging
network/subnet/routes, runtime service account and exact IAP-only TCP22 allowance.
The effective rule targets that service account; no additional effective deny
policy was reported. Retained serial CLI read is unavailable while stopped.
Cloud Logging read returned PERMISSION_DENIED, not evidence of absent guest logs.
Network Management API is not enabled; no API or billable diagnostic resource was
created. Existing R1-V2 evidence shows SSH and the guest agent active at guest
uptime 21.55s. The previous IAP4003 startup never authenticated or ran a guest
command. Historical root cause remains UNKNOWN_GUEST_FAILURE, proven=false;
unchanged firewall projections alone do not prove guest health. Existing
permissions for IAP, OS Login/admin login, serial reads and VM lifecycle were
confirmed using read-only testIamPermissions; no IAM grants were made.

The existing acceptance controller now has a diagnostic-first readiness stage:
provider/identity checks, latest-boot serial indicators, bounded unauthenticated
IAP SSH-banner probes, and a deadline measured from the original start request.
Only a fresh same-VM/same-boot banner receipt can authorize the exclusive one-write
OS Login claim. Unknown/authentication/host-key errors fail closed. A banner
proves backend reachability only; strict pinned SSH verification and the real
root/mask guest smoke command still precede any transfer. A conservative 3 MiB/s
transfer plan plus 15s assembly/upload reserve must fit the original T+240s
transfer cutoff. Native, cleanup and STOP deadlines are not renewed.

Local executed validation: 31 Node harness tests passed (22 transport/readiness,
9 controller); 95 controlled-startup Vitest tests passed; Python 50 passed with
1 Windows POSIX process-group skip (51 total). That exact skipped test passed
separately in the existing unprivileged Linux container. Full portable archive
and image checks, fixture claim and 19 real DB/object-store integration tests
passed. These do not prove native XFS/sandbox enforcement. The real disposable
local SSH roundtrip passed again after the final fail-closed correction, including
unauthenticated banner, exact first guest-command shape, shared connection,
interrupted encrypted SCP recovery, SHA-256 assembly and cleanup. Its proxy is a
LOCAL_SIMULATION_ONLY boundary and does not establish real IAP connectivity.

The unchanged 329116879-byte offline bundle remains SHA-256
58351fbc4a6533cf332c94ea322246da3ea5dc9cd837c554ce25b934adce762f.
All four existing Cloud Shell parts are reused and hash-verified, without another
329MB upload or new staging infrastructure. Control ZIP SHA-256
8a179ba64e25e72b4635fcb9612b173aff6a629558d5cef1ddf2e691053af1d1,
final small source/proof update SHA-256
d7c973d5ecba58bc6a8b0368422da443a556720d9a2de26422d4609d59ec20d6.
The portable gate binds the exact executed transport/controller/readiness sources
and separately compiled adapter. AGENTS.md extends the existing blocker policy
with read-only diagnosis and guest-readiness requirements; no second framework.

Cloud execution ended at the one-start authorization boundary; final evidence follows.
Local evidence root: D:/CodexData/clipforge-iap-recovery-d63a0f9b721e4c85/.
Private Cloud Shell root: ~/clipforge-native-acceptance-d63a0f9b721e4c85/.


### Executed cloud result and final review

**Final classification: BLOCKED. Native FFprobe acceptance: NOT RUN. Overall S2D
production acceptance: NOT ACCEPTED. Exactly one new startup and one OS Login
registration were used. No further startup is authorized by this request.**

1. IAP/root cause: start requested 11:09:26.365Z; provider lastStart
   11:09:46.451Z; RUNNING guard verified 11:09:47.482Z. First bounded IAP
   probe lacked a banner; second received SSH-2.0-OpenSSH_9.6p1 at
   11:10:14.102Z. The retained SDK projection has no backend4003 or
   backendConnectionFailure flag. Serial diagnostics progressed from no boot
   marker to a Linux boot marker with no matched failure/legacy indicators.
   Root cause remains UNKNOWN_GUEST_FAILURE, proven=false. The archived
   backend-ready receipt's TRANSIENT_STARTUP_RACE label was inferred from retry
   count and is too strong; this review supersedes that inference without
   changing the executed evidence. The local classifier now requires an actual
   backend-refusal observation before assigning that label. A banner proves
   reachability, not a historical guest failure or host identity.

2. Real cloud success: key registration claimed at 11:10:33.284709Z, after
   backend readiness; import returned zero. Pinned authenticated master opened
   11:10:58.218Z, and the exact sudo -n python3 - guest shape passed containment
   at 11:11:00.799Z. Original Docker/containerd masks, protected processes and
   original Docker-file aggregate were checked before upload. Existing IAP-only
   ingress, OS Login and strict host verification were retained. No unexpected
   legacy startup was reported by the executed fresh guest check.

3. Transfer defect: four 82279220/82279219-byte parts began uploading around
   11:11:05Z. At 11:12:44.591Z, source file read offsets totaled approximately
   250 MB, suggesting roughly 2.4 MiB/s aggregate progress; these are source
   offsets, not guest-verified received byte counts. The fixed 110-second SCP
   timeout killed part3 at 11:12:56.086Z. The transport aborted the shared
   generation, classified peers as interrupted, reconnected and replayed partial
   chunks. The original T+240s transfer cutoff then cancelled the retry. No
   complete-bundle SHA-256 assembly receipt exists. Consequently the complete
   329MB transfer fix did NOT pass in the cloud, despite successful IAP/SSH.

4. Autonomous mitigation: all transfer operations settled; exact owned guest
   upload cleanup passed at 11:13:28.221Z and connection cleanup at
   11:13:28.288Z. STOP acknowledged at 11:13:31.323Z (T+244.957s), before the
   external T+480s limit. Provider lastStop 11:14:19.803Z; controller confirmed
   TERMINATED at T+295.650s. No guest driver, private daemon, native containers,
   XFS mounts/loops or test certificates were created. Key removal returned zero
   and a profile read confirmed zero matching keys at 11:16:07.529075Z. Final
   owned-process scan was empty. Two-hour STOP/no automatic restart restoration
   and infrastructure preservation readback passed at 11:17:32.212240Z.

5. Local correction after STOP: data timeout now derives from the remaining
   transfer phase with a 15s assembly reserve, rather than an independent 110s
   cap. A data-window timeout is not destructively replayed. Actual connection
   interruptions still have bounded coalesced recovery and verified whole-chunk
   reuse. Planning now uses 2 MiB/s, a maximum 180s transfer phase and absolute
   T+280s transfer completion, retaining at least 150s native execution under
   the existing budget function. This adjusts internal planning only: native
   STOP720s, parent STOP480s, total900s, one-start and USD0.50 limits remain
   unchanged. No new cloud operation exercised these corrections. An existing
   fixture gained bounded stream throttling; real encrypted SSH/SCP, interrupted
   transfer recovery, whole-artifact SHA-256, host-key rejection and cleanup
   passed using the production transport and timeout helper. The classifier also
   distinguishes a probe deadline from an observed backend refusal.

6. Final executed tests: 33 Node harness tests passed (23 transport/readiness,
   10 controller), 95 startup/controller Vitest tests passed, Python 51 passed
   and 1 Windows-only capability skip (52 total); the skipped POSIX process
   test passed separately in the existing unprivileged Linux fixture. Full
   portable archive/image/claim checks and 19 integration tests passed before
   startup. Final throttled real local roundtrip passed after all transport and
   diagnostic corrections. These local tests do not prove native quotas or
   sandboxing. No target image loading, registry-pull rejection, mTLS broker
   tests, DB authorization, sealed-input test, native XFS byte/inode test,
   confined FFprobe, cancellation/watchdog or stale-result test executed here.

7. Cost/runtime: provider start-to-stop span 273.352s; estimated compute
   USD0.0101765 at the previously verified USD0.13402284/hour rate. This is not
   a final billed total; existing storage/IP and any network charges are separate.
   No new billable staging or diagnostic infrastructure was created. Planning
   ceiling was USD0.20 within the authorized USD0.50 maximum.

8. Preservation: disk 8575457467158465070 and snapshot 6228353909720123868 READY;
   IAM SHA b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50
   and firewall SHA 1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe
   unchanged. Git HEAD, staged diff, protected releases and unrelated existing
   changes are preserved. No deployment, commit, push, IAM/firewall change,
   project metadata change, extra VM startup or daily schedule was performed.

9. Remaining boundary: native acceptance cannot proceed on a TERMINATED VM, and
   the single startup is consumed. Another start would require fresh explicit
   authorization and a fresh source-bound safety preflight. The new 329MB timing
   plan remains cloud-unverified; local success is not READY_FOR_CLOUD_RETRY or
   native PASS. S2D's other media execution paths still require integration even
   if a later native FFprobe acceptance passes. No roadmap recovery phase added.

Exact executed cloud evidence remains private in
~/native-acceptance-evidence-d63a0f9b721e4c85.zip: 63,420 bytes, 30 files, SHA-256
f0dd94c8eb969b02cda6cefc75fda787beda01d8bf288507860c67bbb9028e5f.
It contains executed sources and receipts, not the later local corrections.
Raw SDK credential logs, SSH keys and the large media bundle are excluded.
Local cloud-observation.json mirrors the observed machine-readable results; the
remote archive was not downloaded. final-post-cloud-transport.json contains the
final real local proof and source hashes. All are under the local evidence root
listed above.

Repository files modified in this task:
- AGENTS.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance-transport.cjs
- tests/native/acceptance-transport.roundtrip.cjs
- tests/native/acceptance-transport.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/local_preflight.py
- tests/native/ssh-proxy-fixture.py
- tests/native/test_acceptance_artifact.py

Repository files created:
- tests/native/acceptance-readiness.cjs
- tests/native/acceptance-readiness.test.cjs


Final stopped-boot gate maintenance: the local preflight now binds this exact
closed diagnostic/upload-only boot to the immutable archive above, checks the
real containment record plus owned upload/transport cleanup and empty owned
process list, and rejects native execution evidence, altered lifecycle or unsafe
cleanup. Earlier failed boots remain checked against their own immutable
preservation records. The current session start claim remains consumed; this
read-only evidence update grants no new authorization. Its negative regressions
are included in the final 52 Python tests.

Executed validation commands (repository root):
- node --test tests/native/acceptance-readiness.test.cjs tests/native/acceptance-transport.test.cjs
- node --test tests/native/acceptance-controller.test.cjs (NATIVE_CONTROLLER_PATH
  points to the separately compiled external post-cloud-build/native-controller.cjs)
- pnpm exec vitest run tests/unit/controlled-startup.test.ts tests/unit/controlled-startup-adapter.test.ts tests/unit/controlled-startup-complete-profile.test.ts tests/unit/controlled-startup-evidence.test.ts tests/unit/controlled-startup-ssh.test.ts tests/unit/controlled-startup-stages.test.ts
- python -m unittest discover -s tests/native -p test_*.py
- python tests/native/local_preflight.py --artifact D:/CodexData/clipforge-native-acceptance-artifact-v5-20261102 --receipt D:/CodexData/clipforge-iap-recovery-d63a0f9b721e4c85/portable-gate.json
- python tests/native/local_preflight.py --transport-only --receipt D:/CodexData/clipforge-iap-recovery-d63a0f9b721e4c85/final-post-cloud-transport.json
- The single POSIX skip was run with Docker image
  clipforge-isolated-daemon-proof:local, --network none and repository mounted
  read-only, using python3 -B -m unittest discover -s tests/native -p test_media_runtime_process.py.
- Targeted Python syntax, node --check, git diff --check and Gitleaks8.30.1
  scans passed. final-integrity.json binds all 13 changed/created repository
  files and verifies unchanged HEAD/index, protected releases and unrelated
  baseline files. gitleaks.json records no leaks.


## 2026-11-04 autonomous native acceptance continuation (group 0adabc94f52ad54b)

New explicit authorization permits up to three additional starts under a total
USD1.50 incremental planning ceiling, each retaining native STOP720s, independent
parent STOP480s and termination900s. Original masks and infrastructure protections
remain mandatory; deployment/Phase3H.3C are prohibited. Starts are claimed through
one shared exclusive ledger, reserve USD0.30 each, and cannot run concurrently.
This authorization supersedes the previously exhausted one-start allowance only
for this new request; it does not reset earlier history.

Private Cloud Storage was assessed before any startup. The API returned HTTP200,
cloud-platform scope and Private Google Access are present, but the runtime
service account has no project bindings, the project has no parent, and there
are no existing buckets. The current principal has bucket create/delete but no
applicable existing object-access grant for the guest identity. A new private
bucket cannot grant guest object read access without an IAM change, which the
user prohibits. No bucket, IAM binding, service-account key or API enablement was
created. Existing permission/network diagnostic receipts remain private in
~/clipforge-native-recovery-0adabc94f52ad54b/.

Selected fallback: retain the verified 329MB bundle, segment it into independent
8MiB SHA-256 chunks, bound transfer concurrency to four, verify each remote chunk
before counting progress, report measured aggregate throughput and estimated
remaining time, and derive each chunk deadline from observed throughput and the
remaining absolute session budget. Verified chunks are reused on recovery; an
interrupted chunk costs at most 8MiB rather than 82MB. Final assembly remains
atomic and verifies the pinned whole-bundle SHA-256. No overall deadline or native
security test is removed. Shared in-flight provider reads are coalesced without
caching provider state. Existing local real-SSH fixture and regression suites
validate the exact production invocation paths before startup.

Current task baseline and authorization receipt:
D:/CodexData/clipforge-native-recovery-0adabc94f52ad54b/baseline.json.
Cloud starts used so far in this group: zero. Native acceptance remains NOT RUN.
Execution results will be recorded below.


Attempt1 used one start, reached authenticated SSH/containment, and hash-verified
24 chunks (201326592 bytes). Actual verified aggregate IAP throughput was about
1.3MB/s, below the initial 2MiB/s estimate. Remaining data could not fit the
reserved native window. Owned upload and transport cleanup passed; the VM was
confirmed TERMINATED at T+298.232s. The key was removed and two-hour STOP restored.
No native driver ran. Two starts remain; no unchanged IAP retry will be launched.

Storage assessment refinement: direct runtime-SA access is unavailable, but
Google supports Credential Access Boundary tokens for an existing user identity
as well as service accounts. The existing authorized operator can delegate only
read access to the exact acceptance object, without IAM writes or a new identity.
The source OAuth credential never leaves Cloud Shell; only a Google-issued
restricted token is passed through pinned SSH stdin to the trusted downloader,
never to the media executor. An unsupported time expression returned HTTP400;
the documented exact-object boundary returned HTTP200. Tokens inherit the
provider's source expiry (at most one hour), checked before use; object deletion
ends further artifact access. No unscoped-token fallback exists.

This bootstrap-only storage path uses the one authorized regional private bucket,
public-access prevention, uniform bucket access, Standard class, no retained
soft-delete versions, a one-day deletion lifecycle, immutable generation pins,
and full preboot and guest SHA-256 checks. Anonymous/list/other-object/write
negative tests must pass before another start. Downloads have bounded retries,
validated range offsets and atomic publication; credentials stay in memory.
IAM/firewall/subnet and media sandbox/auth/quota controls remain unchanged.
Sources: https://docs.cloud.google.com/iam/docs/create-downscoped-short-lived-credentials
and https://docs.cloud.google.com/docs/authentication/token-types .


### Authorized recovery group 0adabc94f52ad54b - final native result (2026-11-04 UTC)

Final attempt classification: FAILED_NATIVE_PROTECTION_STOP. Overall S2D remains
PARTIAL / NOT ACCEPTED. Integrated native broker/FFprobe acceptance is NOT RUN,
not PASS. Two of the three authorized starts were consumed. No third start is
permitted under this request after the observed watchdog failure, per the user's
explicit immediate-stop boundary. Cloud group blocked.json records this reason.
There was no demonstrated sandbox escape or authorization bypass; a required
recovery/protection mechanism failed, which independently prevents acceptance.

Attempt1 (session0adabc94f52ad54b) measured insufficient IAP throughput and safely
stopped without native execution. Attempt2 (session9fdb5a6cd3876eb7) used private
GCS staging successfully: generation1793806822707295, 329116879 bytes, SHA-256
58351fbc4a6533cf332c94ea322246da3ea5dc9cd837c554ce25b934adce762f.
Guest download plus verification took5.107512s, one pass, without forwarding the
source OAuth credential. Exact-object CAB authorization was proven with real
anonymous/list/other-object/write negatives. Preboot download interrupted at
249561088 bytes and resumed successfully; the final19.0744s was only the remaining
portion, not the complete329MB download. No IAM, firewall or subnet change was
used. The guest service account itself still has no new Storage permissions.

Corrections validated before boot: small hash-bound resumable chunks; measured
transfer budgets; single-start ledger/lease; private generation-pinned CAB
bootstrap; bounded Range recovery with exclusive private-file locking; typed
recoverable-only download replay; full control-plane credential lifetime through
STOP/termination. A repeated unchanged IAP attempt was prohibited. Interrupted
uploads and already committed cloud objects were reused rather than uploaded
again. No unscoped-token, authentication, quota or sandbox fallback was added.

Actual native results in attempt2:
- Empty isolated disposable daemon and offline loading of all three pinned images
  passed; registryAccessRequired=false. Original Docker/containerd masks preserved.
- Real production XFS byte quota: hard320KiB/used320KiB, errno28; inode quota:
  hard16/used16, errno28. Outside-project control writes still succeeded.
- Real confined diagnostic denied input writes, outside reads, network, mount,
  unshare, shell execution, symlink creation/escape and project mutation.
- Native classic-vfs/XFS/Landlock/seccomp/cgroup readiness gate passed.
- Timeout diagnostic reached TIMED_OUT; PID reaped, container and scratch removed.
  This was a real confined diagnostic, not a claim that FFprobe hung.
- The next process-recovery case failed waiting at acceptance_guest.py:481
  (NATIVE_SERVICE_READINESS_TIMEOUT). Watchdog logs recorded HOST_CONTROL_FAILED,
  QUOTA_NOT_RECLAIMED and then DOCKER_UNAVAILABLE. Controller failed closed and
  requested shutdown. Exact underlying host-control/quota-reclamation cause is
  unresolved; do not relabel it as a harmless race or weaken the zero-usage check.
- Owner-interruption recovery did not pass; cancellation was not reached. Broker
  startup/integrated client were after this gate and were not reached. Therefore
  real mTLS/DB authorization/sealed-input/substitution/valid+corrupt FFprobe/
  integrated stale-response tests have no new native PASS evidence this request.
  Existing simulated tests remain separately identified below.

Cleanup and preservation:
- Guest evidence was persisted and ACKed before teardown. Process/container,
  XFS-unmount, loop-detach and final-containment steps reported no errors. Mapping
  hashes remained unchanged. Overall guest cleanup=false with
  DAEMON_DIRECTORY_CLEANUP; full cleanup must not be claimed.
- Possible retained task-owned directories on the stopped disk:
  /var/lib/clipforge-native-9fdb5a6cd3876eb7 (may include temporary certificates,
  fixture data and source) and /var/lib/clipforge-media-isolated-9fdb5a6cd3876eb7.
  No additional boot was used merely to delete them. Recover under separately
  reviewed authorization after resolving the protection failure; do not start
  original services. VM termination removes live processes/mounts/loop mappings.
- Owned upload and SSH master cleanup passed. Temporary OS Login key removed;
  matching keys remaining0 at2026-11-04T16:17:39.927728Z.
- Private exact-generation object and sole task-owned bucket deleted at
  2026-11-04T16:17:44.944549Z. No retained GCS resource cost exposure.
- Attempt1 runtime276.188s, confirmed TERMINATED atT+298.232s.
- Attempt2 provider runtime231.487s (16:12:09.670Z to16:16:01.157Z), independently
  confirmed TERMINATED16:16:04.566Z, T+258.215s. STOP began before8min. The child
  verifier's terminationConfirmed=false is not a clean verifier result; the
  independent parent and subsequent provider read confirmed termination.
- Restored maxRunDuration7200s, terminationActionSTOP, automaticRestart=false;
  preservation read16:17:30.558276Z confirmed disk8575457467158465070 and rollback
  snapshot6228353909720123868, IAM SHA
  b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50,
  firewall SHA1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe.
- Total current-request runtime507.675s; estimated computeUSD0.01890001 at
  USD0.13402284/h. With conservative USD0.20 storage/network reservation, planning
  totalUSD0.21890, belowUSD1.50. Reservation is not an itemized billing result;
  existing disk/snapshot baseline cost is excluded. No daily scheduling or deploy.

Executed local validation (not native media evidence):
- node --test tests/native/acceptance-controller.test.cjs
  tests/native/acceptance-transport.test.cjs
  tests/native/acceptance-readiness.test.cjs:36 passed (compiled controller env).
- python -m unittest discover -s tests/native -p test_*.py:61 tests,
  58 passed,3 Windows/POSIX capability skips. Original POSIX process-group test
  passed in existing Linux Docker fixture; all7 storage protocol/file tests also
  passed there. Mock HTTP storage tests do not establish real GCS access.
- Controlled-startup Vitest suites:95 passed; DB/object-store integration:19 passed.
- python tests/native/local_preflight.py --transport-only --receipt <local receipt>:
  real local SSH command+transfer round trip passed using production paths,
  40chunks/20MiB, interrupted partial261120bytes observed, reconnect, verified
  chunk reuse/fullSHA, host-key mismatch rejection and clean master shutdown.
  Local proxy simulation remains LOCAL_SIMULATION_ONLY. Real IAP/SSH succeeded
  in both cloud starts. Local Docker image-store mismatch remains
  LOCAL_CAPABILITY_UNAVAILABLE, superseded only by real target loading evidence.

Evidence:
- Local transcription (not downloaded raw cloud evidence):
  D:/CodexData/clipforge-native-recovery-0adabc94f52ad54b/cloud-observation-final.json.
- Source-bound portable and real SSH receipts in the same local directory,
  including portable-gate.json and gcs-ready-transport.json.
- Cloud Shell raw first archive ~/native-acceptance-evidence-0adabc94f52ad54b.zip,
  67248bytes, SHA1f26f60469d57600c790b01b254ad767a8b065bce33806c39de7bb4e9d03d19e.
- Cloud Shell raw second archive ~/native-acceptance-evidence-9fdb5a6cd3876eb7.zip,
  73579bytes, SHA34b3a336b7ff3b21d527859121af7d22f336c6767a1b40d8be8ab1fa99d62f66.
  It contains executed controller/driver/helper sources, source manifests,
  preflight/final/preservation/native-stages/cleanup records and group start,
  block and storage receipts. No private SSH key or OAuth token is included.
- HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 and index hash preserved;
  all baseline files outside the nine scoped modifications match baseline.
  AGENTS.md and release hashes unchanged. No commit/push/deployment/Phase3H.3C.

Files changed this request: this report; scripts/prepare-native-acceptance.py;
tests/native/acceptance-controller.cjs; acceptance-controller.test.cjs;
acceptance-transport.roundtrip.cjs; acceptance_preflight.py; local_preflight.py;
ssh-proxy-fixture.py; test_acceptance_artifact.py (all latter under tests/native).
Created tests/native/acceptance_storage.py and test_acceptance_storage.py.
Local operational receipts/bundles remain outside the repository at the path
above; they are not committed project artifacts.

Final Gitleaks8.30.1 directory check: <scoped changed-file mirror> --redact
--report-format json: exit0, no leaks found (309232 bytes). Receipt:
D:/CodexData/clipforge-native-recovery-0adabc94f52ad54b/gitleaks-final.json.
Integration command: pnpm test:integration
tests/integration/isolated-probe-authorization.test.ts
tests/integration/media-ingestion.test.ts
tests/integration/media-process-security.test.ts (19 passed).


### Watchdog root-cause repair - local validation (2026-11-05 Asia/Shanghai)

Scope: the user's Watchdog Failure: Autonomous Root-Cause Repair request.
No VM start, disk attachment/modification, SSH-key registration, bucket creation,
IAM/network write, deployment, commit or push is authorized or performed here.
The prior group remains blocked after two consumed starts. Its unused third
start has NOT been renewed. A read-only provider query this task confirmed
TERMINATED,7200s maxRunDuration,automaticRestart=false. Retained raw archive
~/native-acceptance-evidence-9fdb5a6cd3876eb7.zip was SHA-256 checked against
34b3a336b7ff3b21d527859121af7d22f336c6767a1b40d8be8ab1fa99d62f66
before reading diagnostics. No guest access was attempted.

Established timeline (2026-11-04 UTC; add8h for November5 Shanghai time):
- 16:13:35.521 bundle generation/SHA verified;16:13:50.098 native environment.
- 16:13:54.094 empty private daemon;16:14:25.088 offline images verified.
- 16:14:33.616 byte quota;16:14:36.609 inode quota;16:14:38.085 denials passed.
- 16:14:49.553 native target gate passed.
- 16:14:58.079 real confined timeout recovery passed, including PID/container/
  scratch removal. It was not an FFprobe-hang test.
- 16:15:05.164 owner-interruption cleanup wait expired at guest.py:481, before
  cancellation and before starting the integrated broker/client chain.
- 16:15:05.368 evidence persistence ACK;16:15:07.113 overall cleanup=false,
  DAEMON_DIRECTORY_CLEANUP;16:15:07.117 nativeAcceptancePassed=false.
- 16:15:13.580 independent parent observed STOPPING;16:16:04.566 confirmed
  TERMINATED atT+258.215s. The external VM controller continued functioning.
  This early STOP did not exercise the480s deadline itself; existing real-child
  controller failure-injection tests separately cover that backstop.

Diagnosis - facts versus hypotheses:
1. HOST_CONTROL_FAILED originated in workers/media-isolation/runtime.py command(),
   through the independent Python watchdog's reconcile()/cleanup() path. The old
   function converted EVERY nonzero host command into that string and discarded
   operation/return-code information. Old watchdog.log likewise omitted command,
   operation ID, resource counters and timestamps. Docker logs show owned task
   deletion events at16:14:57.716 and16:14:59.247, but no matching command error.
   Therefore the exact failed Docker/XFS command, exit reason and causal order
   CANNOT be recovered from these retained logs. It is not an SSH/IAP failure:
   native output continued streaming and cleanup ACK succeeded.
2. QUOTA_NOT_RECLAIMED originated after cleanup unlinked the operation tree and
   read the project's XFS report. At least one byte/inode counter was nonzero;
   the old code stopped at the first nonzero counter and did not log which one,
   its value, operation ID or whether a deleted inode remained referenced.
   Do not claim the cloud failure was specifically bytes, inodes, a live FD,
   a mount or delayed accounting. The stopped disk was not inspected/mounted.
3. Confirmed implementation defects: worker/watchdog cleanup had no mutual
   exclusion; deletion was followed by one immediate quota-zero assertion;
   the harness allowed only6s although policy allowed30s cleanup. These admit
   inspect/remove races and premature reclamation failure. Tests reproduce these
   control cases, but do not establish which caused that cloud incident. The
   two old errors are NOT assumed to share one cause.
4. Host-control timeout killed only the direct subprocess, without a separately
   bounded descendant lifecycle. Local real-process tests cover hung commands,
   inherited-pipe orphans and death of the Python owner. During repair, Linux
   tests also found a fast-output overflow race and unclosed executor pipes;
   both were corrected and tested. These are local findings, not retroactively
   asserted cloud causes. Native directory-cleanup errno/path was also discarded;
   the next driver now records its resource role, exception type and errno.
5. The old journal already blocked admission on cleaned=0 and used monotonic
   project sequences. This protection was preserved, not newly invented. The
   repair adds explicit durable quarantine and recovery diagnostics.

Security-preserving changes:
- Host commands use fixed argv and restricted environment, bounded concurrent
  stdout/stderr drains, a512KiB cap per stream, their own process group, parent
  deadline, TERM/KILL/reaping and an independent existing Linux timeout wrapper.
  The wrapper uses flags supported by coreutils and BusyBox and remains bounded
  when its Python owner dies. Safe diagnostics retain tool/operation/exit code
  and stderr length/hash, not raw credentials, argv or environment.
- One per-operation advisory flock serializes worker/watchdog cleanup, with an
  in-process lock for portable tests, a bounded acquisition and private regular
  root-owned/no-follow lock file on Linux. No stale lock is forcibly stolen.
- Cleanup requires a terminal fence, authenticates exact container ownership,
  confirms container absence, removes only the validated operation tree through
  a bounded helper, and polls BOTH XFS byte/inode counters within cleanup policy.
  Limits remain in place while either counter is nonzero. Only observed zero
  followed by verified zero hard limits permits cleaned=1.
- Additive SQLite native_recovery/native_executors tables persist quarantine,
  counters and a validated executor identity. Any failed cleanup keeps cleaned=0,
  invalidates watchdog readiness and blocks new reservations/replay, including
  after restart. A later verified cleanup is idempotent. Project sequence IDs
  are never recycled within the filesystem journal.
- Before trusting a running executor, pin its authenticated container ID, PID
  birth and canonical root-owned cgroup-v2 path. Daemon communication loss can
  kill that exact previously authenticated cgroup via cgroup.kill, including
  descendants, and wait for populated=0. No arbitrary PID/path inference or
  unrelated-cgroup kill is allowed. Quarantine is retained until normal Docker
  absence and XFS reclamation can also be verified.
- A reconciliation error invalidates the health pulse, fences pending work and
  attempts the pinned cgroup kill. The watchdog keeps retrying rather than
  publishing healthy readiness. Structured logs retain the
  WATCHDOG_RECONCILIATION_FAILED marker, so the cloud controller's mandatory
  security-stop classification is unchanged and regression-tested.
- Sealed input descriptors close on provisioning failure. Executor output pipe
  readers close/join on every exit. The driver allows the policy cleanup window
  instead of a6s wait, preserves failed unmount/detach state, never detaches after
  a failed unmount, and emits explicit filesystem cleanup diagnostics.
- Existing portable SSH preflight now executes the actual Linux lifecycle suite
  in its cached disposable fixture and binds runtime/journal/driver/test hashes.
  Cloud preflight rejects a missing Linux lifecycle proof. No new framework,
  distribution, VM, dependency or infrastructure was introduced.
- Workspace ESLint previously treated native .cjs/.mjs harnesses as browser/TS
  modules (220 errors). A narrow Node/CommonJS configuration, removal of unused
  harness imports/parameters, an explicit perf_hooks import, and a documented
  ANSI-strip regex exception restore full lint. TypeScript/security rules remain
  enabled. This routine validation repair is the only additional scope.

Local evidence and capability limits:
- Python native-suite:79 tests. All79 pass in the existing network-none Linux
  Docker fixture, with ResourceWarning treated as error. Windows:69 pass and10
  explicit POSIX/native-capability skips; those skipped cases pass in Linux.
- Real OS evidence: bounded command failure/overflow, SIGTERM-resistant child
  termination, inherited-pipe orphan termination, command deadline surviving
  Python-owner SIGKILL, independent watchdog process reaping a stalled owner,
  dead-owner detection, and actual execute() Popen/pipes/journal paths under
  executor crash, timeout, cancellation, broker EOF and watchdog-health loss.
- Docker identity/XFS control in those lifecycle tests is injected. Real SQLite,
  locks, processes, file descriptors and an unlinked open file are exercised.
  Delayed/permanently charged quota counters, daemon failure, interrupted unmount,
  failed detach, double cleanup, restart quarantine, stale output and project
  reuse denial are control regressions, NOT native quota-enforcement evidence.
- The local cgroup namespace is0::/ and read-only. Actual host cgroup.kill and
  post-unlink XFS accounting remain LOCAL_CAPABILITY_UNAVAILABLE locally. The
  cgroup fallback has identity/ownership negative tests; its real host kill and
  populated=0 proof are mandatory in the next authorized target session.
- Node harness37 passed; controlled-startup/isolated-probe Vitest104 passed;
  authorized-broker Vitest15 passed; original P3 Python regressions26 passed.
- Full portable artifact/image/fixture gate passed, including the same19 database/
  object-store integration tests and owned fixture cleanup. Real local encrypted
  SSH interruption/reuse/SHA/host-key-negative round trip passed. IAP proxy here
  is LOCAL_SIMULATION_ONLY, not new cloud IAP evidence.
- pnpm typecheck and pnpm lint passed across the workspace. Targeted Gitleaks and
  Git integrity receipts are stored with the evidence below. No new native PASS.

Rebuilt source-bound bundle (outside repository):
D:/CodexData/clipforge-watchdog-repair-20261105/artifact-final/acceptance.tar.gz,
329121758bytes, SHA2911b0a6b09e6cb367b33a10f6f1e065cf89ee2caba6d1ed5479afb1c1e7d4a5.
It reuses cached image/dependency inputs; executor/PG/Minio IDs and passed media
confinement implementation are unchanged. Controller/preflight/storage integrity
pins now match this bundle; no authorization or spending limit was renewed.
Portable artifact/integration and final transport proofs are composed with
explicit source receipt hashes in portable-ready.json; no simulation is promoted
into native evidence. Old immutable cloud archives are not overwritten.

Prepared residue cleanup procedure - DO NOT EXECUTE without fresh cloud approval:
1. Before any boot, approve a new bounded session AND explicit task-owned residue
   inspection/removal. Keep prior group's blocked.json/start claims. Do not attach
   the disk elsewhere. Recheck disk/snapshot, IAM/firewall, service masks, fresh
   transport authorization, source hashes, cost/time and independent parent STOP.
2. Identify only session9fdb5a6cd3876eb7. Correct persistent paths are
   /var/lib/clipforge-native-9fdb5a6cd3876eb7 and
   /var/tmp/clipforge-media-isolated-9fdb5a6cd3876eb7.
   Prior report's /var/lib/clipforge-media-isolated-* path was incorrect.
   /run/clipforge-media-isolated-9fdb5a6cd3876eb7 is the transient daemon/key tree.
   Original TLS was generated on /run tmpfs, with a convenience symlink under the
   retained root. Do not infer a clean disk or absent private material from that.
3. Read-only inventory first: original24-container metadata hash/service masks;
   canonical lstat UID/modes/no-symlink parents for each exact root; old runtime.json
   (session/root, projectStart1911000000,count64); old manifest and host-source
   hashes against the preserved original bundle58351fbc...62f; size/owner/link
   identity of scratch.xfs (regular512MiB); daemon's recorded data-root under
   /var/tmp, isolated socket/namespace, exact images/labels/policy hashes. A name
   alone is not deletion authority. Unknown files/config drift fail closed.
4. Enumerate processes, all relevant mount namespaces, mountinfo, open descriptors
   and losetup JSON. Preserve snapd and every unrelated loop/mount. Any candidate
   loop must resolve to that exact owned scratch.xfs device/inode; any XFS mount
   must resolve to that loop and exact owned target. Never format/mount an unknown
   device or the original disk. If ownership cannot be proved, stop and report.
5. If an owned runtime exists, fence its journal, stop its authenticated containers
   through ONLY its private daemon, verify pinned cgroups empty, then stop/reap
   owned broker/watchdog/daemon groups. Never start or address system Docker.
   Only after reference/mount checks, perform regular bounded unmount; verify
   absence, then detach the positively identified owned loop and verify absence.
   No lazy/forced unmount, no detach after unmount failure, no deletion of a live
   mount or loop backing file. Interrupted operations retain quarantine.
6. Do not reuse the old XFS image, project journal, certificates or daemon data for
   new acceptance. After no remaining processes/FDs/mounts/loops are verified and
   ownership checks pass, delete only those exact audited trees with bounded
   symlink-safe deletion. Never follow the tls symlink into an unrelated tree.
   Remove a /run key tree only if exact session/tmpfs ownership is proven. Record
   sanitized before/after paths, device/inode and cleanup results, not key bytes.
   Do not touch /var/lib/docker, original DB/media or rollback snapshot.
7. Recheck original masks/metadata, mounts/loops/processes and tree absence. If any
   verification fails, stop acceptance and STOP the VM; report remaining residue.
   The stopped disk remains explicitly NOT VERIFIED CLEAN until this gate passes.

Conditional next native plan, not an authorization:
- Fresh approval is required for one start and scoped residue removal; old unused
  start cannot be reused. Private staging would also need fresh resource approval
  because the previous bucket was deleted. Do not fall back to a new IAM grant.
- Recheck a complete source-bound offline package and final local receipt before
  boot, private generation/SHA storage access, OS Login and short-lived key,
  billing ceiling and sufficient expected execution time. Preserve all controls.
- Native STOP720s, automaticRestart=false, independent external STOP by480s,
  confirmed TERMINATED by900s; restore7200s only after confirmed stop. Every native
  timeout, quota/ownership/sandbox failure remains a hard stop.
- Establish containment and finish the bounded residue gate before new provisioning.
  Require meaningful native budget: target driver start byT+180s, finish native
  work byT+430s, SSH close by450s and owned cleanup by470s. If residue or staging
  consumes the reserve, STOP; do not silently shorten security tests or add starts.
- Verify real cgroup fallback under daemon communication failure; byte/inode
  reclamation after normal exit/open-FD/crash/cancel; durable quarantine/restart;
  then complete worker/mTLS/broker/DB/sealed-input/valid+corrupt FFprobe/fencing
  and security negatives. Local success cannot satisfy these host-only gates.

Current classification: LOCALLY_VALIDATED_RECOVERY (bounded to the reported
process/control evidence). Historical native acceptance FAILED; native integrated
FFprobe NOT RUN; overall S2D PARTIAL, deployment blocked. Exact original command,
quota counter and daemon-directory errno remain unresolved forensic uncertainty.
Do not claim the local repair has already resolved or passed the native incident.

Changed files (16; no new repository files):
- workers/media-isolation/runtime.py
- prototypes/media-isolation/operations.py
- tests/native/test_media_runtime.py
- tests/native/acceptance_guest.py
- tests/native/test_acceptance_artifact.py
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance-readiness.cjs
- tests/native/acceptance-transport.cjs
- tests/native/acceptance-transport.roundtrip.cjs
- tests/native/acceptance-transport.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/acceptance_storage.py
- tests/native/local_preflight.py
- eslint.config.mjs
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md

Operational evidence/output directory (not committed):
D:/CodexData/clipforge-watchdog-repair-20261105/ . Contains baseline/preservation,
source-bound package/manifests, portable and transport receipts, sanitized cloud
observation transcription, actual validation logs, Gitleaks report and final
summary. No temporary SSH keys or OAuth credentials are stored there.

Repair validation commands/receipts: python -m unittest discover -s tests/native
-p test_*.py (Windows79/69pass/10skip); the same command with -B and
-W error::ResourceWarning inside cached network-none Linux fixture (79/79).
python -m unittest discover -s prototypes/native-xfs -p test_verify.py (26/26).
node --test tests/native/acceptance-controller.test.cjs
tests/native/acceptance-transport.test.cjs tests/native/acceptance-readiness.test.cjs
with NATIVE_CONTROLLER_PATH pointing to freshly compiled adapter/controller build
(37/37). pnpm exec vitest run tests/unit/controlled-startup*.test.ts plus
tests/unit/isolated-probe.test.ts (104); separate authorized-probe-broker.test.ts
(15). pnpm typecheck; pnpm lint; git diff --check: all exit0. Full artifact gate:
python tests/native/local_preflight.py --artifact <artifact-final> --receipt
<portable-current.json>; final source-bound --transport-only receipt
transport-ready.json. Same three integration files/19 tests documented above.
Full commands and outputs are in the operational evidence directory.

Direct child processes were wait-reaped; orphan tests verify termination
(including a possible zombie awaiting container init), not host-init reaping.
Host cgroup-empty/reap confirmation remains a native gate. Final Gitleaks review
found one false positive in the previous report sentence naming the scanner as
a credential-style assignment; rephrasing that sentence removes the false match.
No credential, security check or scanner rule was removed or allowlisted.


## Reviewed native recovery verification - session 9a8cfd1893924493

This request authorizes exactly one additional bounded start, not a renewed
multi-start budget. Historical watchdog cause remains incompletely established:
the old receipt did not retain the exact failed command/counter. Deployment is
still blocked and integrated native acceptance is pending at this preboot point.

Current implementation preserves bounded redacted command diagnostics, stage and
operation IDs, exit/signal/PID/PGID, durable cleanup/quarantine events and recovery
snapshots before teardown. Real kernel quota counters must reach used=0 and
hard=0 before release. A missing executor identity is accepted only after the
exact owned container is confirmed stopped; live identity changes fail closed.
Real cgroup.kill receipts distinguish an issued kill from an already absent
cgroup. The native fallback diagnostic forbids Docker RPC only in its caller;
it must not be reported as evidence of a real daemon outage.

A source-bound, fail-closed residue helper checks the old session's manifest,
bundle, host hashes, policy, paths, inode identities, references, mounts and loops
before any deletion. Unknown files/live references prevent admission. The guest
will verify watchdog/timeout/owner-interruption/cancellation, cgroup enforcement,
open-FD quarantine, prevention of reuse, retry/idempotency and actual reclamation
before invoking the integrated broker/client chain.

Offline host refresh reuses the already verified image/dependency archive. A
Windows zlib-ng versus Linux zlib compressed-byte difference was diagnosed before
boot; local packaging now uses the existing cached Linux SSH fixture. The cloud
rebuild matches SHA-256 7dc8ed66e835f1ddc5256d2f08c8d702e5f92070d5886bea64dec0ac03f63bc5
and 331236513 bytes exactly. No registry pull or new Linux installation was used.

Executed local results: Linux Python 92/92; Windows Python 76 passed, 16 capability
skips; Node harness 37/37; full portable artifact/SSH/fixture gate passed, including
19 integration tests and owned cleanup. Earlier unchanged TypeScript validation
in this request: Vitest 119, workspace typecheck and lint passed. Secret scan of
current changed source files found no leaks. These are local tests, not native
XFS or production broker acceptance. Logs are outside Git in
D:/CodexData/clipforge-native-verification-9a8cfd1893924493/.

Preboot fixture correction: PostgreSQL initialization's Unix-only temporary
server could satisfy pg_isready then stop before migration. Readiness now requires
the final TCP listener; a regression test and the complete gate passed. A prior
local SSH connect failure is retained in portable-current.transport.log; it did
not consume a cloud start. Later complete production-path command/transfer checks
passed. No claim is made that a local IAP proxy simulation proves real IAP.

Cloud preboot observation on 2026-11-08: VM TERMINATED, native safeguard 7200s STOP,
automaticRestart=false; Console free-trial banner $299.55/76 days. One private
regional staging upload is in progress. No VM start or key registration has yet
been consumed. The final native outcome and cleanup receipt must follow below.

Private staging subsequently passed: immutable object generation 1794144836689965,
331236513 bytes, server MD5 and complete downloaded SHA-256 match. Anonymous,
listing, other-object and write denial checks passed with the restricted token.
The cross-region Cloud Shell download retained 51380224 bytes after its original
75s deadline and completed with bounded generation-pinned range resumption;
resume orchestration elapsed 207.47s, not the duration of the whole transfer.
No completed upload was repeated. This rate is not claimed as guest throughput;
the previous real us-central1 guest download took 5.11s and the new guest retains
its independent fixed deadline. Final inspect exited0 with the original disk,
snapshot, IAM/firewall hashes, TERMINATED state and scheduling verified.


### Executed native outcome and consumed authorization

Session 9a8cfd1893924493 used exactly one start. Native acceptance FAILED; integrated
FFprobe NOT RUN; overall S2D remains PARTIAL and deployment BLOCKED. No second
start, deployment, commit, push, IAM/firewall change or daily schedule occurred.

A. Watchdog and host-control native recovery: NOT ACCEPTED. Execution stopped
before starting the watchdog/recovery scenarios, in NATIVE_QUOTAS at runtime.py
_cleanup line564 of the executed bundle, with CONTAINER_REMOVAL_UNCONFIRMED.
The supervisor failed closed and requested STOP. This is an unconfirmed host
resource-control postcondition, not evidence of a demonstrated sandbox escape.
The original historical watchdog incident's exact cause also remains unproven.

B. Real XFS: byte enforcement executed and passed its boundary check. The quota
writer accepted323584 bytes then received ENOSPC(errno28); kernel byte used=320KiB,
hard=320KiB; a write outside the project succeeded. During failure diagnostics,
project1911000000 remained cleaned=0/quarantined, byte used/hard320/320KiB, inode
used/hard5/16. Zero-counter reclamation and the inode-hard-limit test did NOT run
to acceptance. Unmount/deleting the disposable filesystem is not a zero-counter
reclamation PASS.

C. cgroup fallback/fail-closed: native cgroup-kill recovery NOT RUN. Fail-closed
termination happened after unconfirmed container removal. The local tests for
real host process groups are separate from native cgroup enforcement evidence.

D. Full worker/mTLS/broker/DB/sealed-input/FFprobe chain: NOT RUN. Valid/corrupt
native FFprobe and fenced-response acceptance cannot be claimed from local tests.

E. Security negatives: actual byte quota rejection and private-GCS access denials
passed. Native inode, filesystem/network, certificate/workspace/asset/substitution,
cancellation and stale-result cases were not reached in this session. Previously
accepted prototype evidence is unchanged and is not relabeled as this integration.

F. Residue/cleanup: prior session9fdb5a6cd3876eb7 ownership/manifest/source/policy
checks passed; no live references or owned loops remained; its positively identified
tree was removed. Fresh private daemon had an empty inventory and separate root/
socket. All offline fixture image checks passed with registryAccessRequired=false.
Failure evidence was persisted and acknowledged before teardown. Guest cleanup
reported cleaned=true, no errors, regular XFS unmount, loop detached, owned daemon/
process/directories removed and protected mapping hashes unchanged. Final
containment passed. Transport cleanup passed; Cloud Shell inventory found no owned
SSH/IAP process candidates. Temporary OS Login key removed; exact object and task
bucket deleted. Detailed raw archive remains private in Cloud Shell at
~/native-acceptance-evidence-9a8cfd1893924493.zip, 123762 bytes, observed SHA-256
d390895d34951c901162d6b24ea82409a43d85551d0a91907390ec9fe19ceb27.
Browser archive export did not complete; incorrect folder export was cancelled.
The local cloud-observation-transcription.json is explicitly an observation
transcription, not a downloaded or locally hash-verified copy of that archive.

G. Runtime/cost/safeguards: API start requested2026-11-08T13:42:33.798Z; provider
start13:42:44.513Z, stop13:45:59.320Z, provider runtime194.807s. External STOP
requested13:45:08.646Z (T+154.848s); TERMINATED independently confirmedT+211.320s.
Guest driver including teardown elapsed59.772s. Native720s STOP guard stayed armed
for execution. Post-stop restore exited0 and verified7200s STOP, automaticRestart
false, same disk8575457467158465070/autoDelete=false, READY rollback snapshot
6228353909720123868, unchanged IAM/firewall hashes and no resource policy. Console
also showed Stopped/2hours/automatic restart Off. Compute planning estimate at the
previously reviewed $0.13402284/hour is $0.00725; total incremental estimate including
cross-region preboot download and small storage/API/IP usage is below$0.06 versus
$0.50 ceiling. This is an estimate, not a verified invoice. Original persistent
disk/snapshot baseline charges are excluded. Authorization closed with1 consumed,
0 remaining starts; start claim retained and active lease closed only after TERM.

H. Remaining coverage: native host-control recovery, zero-counter XFS reclamation,
cgroup fallback and integrated FFprobe remain unaccepted. Other production media
execution paths remain outside accepted coverage. No next roadmap gate is opened.

### Post-native correction within the existing milestone

The immediate post-rm inspection assertion did not preserve its result. Therefore
we know the exact operation/stage and assertion but not whether Docker returned a
still-present container, an unfamiliar error or another status. Dockerd logged a
task-delete event near that inspection; an asynchronous removal race is a supported
hypothesis, NOT a proven root cause. No replacement evidence is invented.

The local runtime now waits only within the existing cleanup deadline for confirmed
absence of the SAME owned full container ID. It never replays removal, never
releases files/quotas before absence, rejects changed identity immediately and does
not retry a daemon/control error. Timeout/error receipts preserve exit/signal,
PID/PGID, stage/operation, bounded redacted stderr, byte counts/hashes and safe
container state. Nonchecking commands retain diagnostics for later assertions.
Controller classification now explicitly marks these as HOST_CONTROL_SAFETY_FAILURE;
it remains a hard stop even when disposable whole-filesystem teardown succeeds.
Regression coverage checks delayed removal, identity replacement, deadline status,
no retry on daemon failure and real subprocess diagnostic retention. This repair
has NOT been proven on the native target; the executed archive remains immutable.

Final local candidate validation and checksum are recorded in the following
completion entry. No cloud authorization is inferred from local success. Another
native validation requires fresh explicit authorization after reviewed preflight;
continuing cloud execution now would exceed the single-start grant.

Repository preservation: HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 unchanged;
598 baseline files outside this request's modifications unchanged, none missing.
No staging/unstaging command was performed. The raw Git index byte hash changed
after read-only Git refresh/cache updates; its current entries were recorded.
Do not describe that raw index as byte-identical. Existing release/source changes
were preserved. No secrets or temporary environment state were added to AGENTS.md.

Files created (2):
- tests/native/acceptance_residue.py
- tests/native/test_acceptance_residue.py
Files modified (13):
- scripts/prepare-native-acceptance.py
- workers/media-isolation/runtime.py
- prototypes/media-isolation/operations.py
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance-transport.roundtrip.cjs
- tests/native/acceptance_guest.py
- tests/native/acceptance_preflight.py
- tests/native/acceptance_storage.py
- tests/native/local_preflight.py
- tests/native/test_acceptance_artifact.py
- tests/native/test_media_runtime.py
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md


Final local correction validation (executed after the stopped native failure):
- python -m unittest discover -s tests/native -p test_*.py: Windows97 run,
  81 passed/16 LOCAL_CAPABILITY_UNAVAILABLE skips.
- Same discover command with -B -W error::ResourceWarning inside the existing
  cached network-none clipforge-isolated-daemon-proof:local fixture: Linux97/97.
- node --test tests/native/acceptance-controller.test.cjs
  tests/native/acceptance-transport.test.cjs tests/native/acceptance-readiness.test.cjs
  with the fresh external NATIVE_CONTROLLER_PATH build:38/38.
- python tests/native/local_preflight.py --artifact <artifact-postnative>
  --receipt <portable-postnative.json>: passed, including complete real production-
  invocation local SSH/transfer/recovery/cleanup, image/archive/source validation,
  packaged DB/storage fixture and19 integration tests. Local proxy remains a
  simulation of the IAP boundary. No native XFS result is inferred from this gate.
- pnpm lint: exit0. Earlier unchanged TS/Vitest/typecheck results above remain
  separately identified. Full commands/logs are in the external evidence root.

Corrected local candidate is331237165 bytes, SHA-256
f926b663cd2ac22daf38762e6384d7f09f2e39321f4b8eb81104a990b3adede6.
It was NOT uploaded to the VM or tested natively. Executed cloud bundle remains
7dc8ed66e835f1ddc5256d2f08c8d702e5f92070d5886bea64dec0ac03f63bc5.
Portable success does not authorize another start or imply READY_FOR_CLOUD_RETRY;
the reviewed-start policy must remain closed under the consumed single-start grant.
All15 changed/created repository files are listed above. Evidence/cache artifacts
are outside the repository, with no secret/private certificate in the report.


## 2026-11-09 accelerated engineering checkpoint (local execution only)

Classification: LOCAL_PORTABLE_PASS; overall S2D PARTIAL, native integrated
acceptance NOT RUN, production deployment BLOCKED. No cloud calls, starts, key
registrations, resource writes, deployments, commits or pushes in this task.
Incremental cloud runtime/cost: 0 / $0. Historical VM termination and safeguards
above were not re-verified through cloud APIs and are not fresh cloud evidence.

A. Lifecycle: persist the full immutable 64-hex container ID in NativeJournal;
typed `docker container inspect` proves disappearance of both ID and name within
a bounded deadline. Reject rebinding, rename/name reuse and daemon errors; retain
quarantine until absence and independent quota-zero proof. Real existing-engine
stress passed 20 cycles, including open-file/child holders, plus name-reuse,
rename and image-shadow cases. Generic `docker inspect name` really returned an
image in the shadow case: typed inspection corrects that confirmed defect. The
lost prior guest inspect response means its exact root cause remains unproven.
Removal does not prove host PID/FD reclamation, XFS counters, unmount or loop
release. Those independent native proofs remain mandatory.

B. Implementation: v1 probing remains compatible; new v2 contracts implement
canonical audio, bounded canonical-audio windows, selected clean clips, proxies
and thumbnails. Shared DB authorization and descriptor sealing enforce exact
worker/live leased attempt/workspace/asset/source lineage. Host-derived render
plans and immutable attempt keys preserve durable result fencing. Native output
FD4 stays in trusted host control; quota-owned scratch output is copied with a
size/hash bound, separately probed, and rehashed around publication. Same-size
mutation during probing is rejected by regression. mTLS routes retain exact leaf
pins, TLS1.3, no arbitrary argv/path/filter requests and no worker Docker access.
Storage cancellation reaches publication and bounded cleanup. See the dated ADR.

Actual coverage inventory:
- Upload FFprobe: v1 broker/worker implemented, latest integrated native NOT RUN.
- Proxy/thumbnail: v2 ingestion worker wiring, actual Docker encodes/probes PASS.
- Transcription audio: v2 worker wiring, real DB/S3 worker integration PASS with
  a simulated executor; actual Docker FLAC encode/probe independently PASS.
- Alignment windows: v2 canonical FLAC artifact/asset/source authorization and
  bounded sample ranges, real DB positive/foreign-lineage negative PASS; real
  Docker sample-accurate 16kHz mono FLAC window PASS.
- Clean selected clip: v2 host derives final-selection range/profile; worker
  immutable publication/fences, real Docker encode/probe and existing rendering
  integration PASS. Integrated native clip driver case remains to be added.
- Reframe extraction: closed in production. Requires a rendered-clip artifact
  lineage contract, host-derived bounded sample schedule, bounded frame outputs
  and provider handoff without granting decode authority to the worker.
- Final/enhanced composition and clip edits: closed in production. Require exact
  derived clip/caption/reframe/edit revision lineage, sealed auxiliary ASS/font
  inputs, host-derived crop/timeline plans, separately validated output and
  durable-set fencing. Do not pass arbitrary filters/argv to fill this gap.

Native guest fixture policy now explicitly bounds render output/time to 262144
bytes/15000ms instead of inheriting production defaults. Native input policy is
262144 bytes and scratch 262144 bytes; the upload admission stays 65536 bytes.
The prepared native client checks complete ingestion plus audio/window requests.
No updated guest/broker/FFmpeg native case has executed. Existing controller
pins/consumed authorization remain closed; a fresh authorization packet and
clean-clip case are needed before any proposed startup.

C. Readiness: prepare-cloud-e2e.mjs made no cloud calls. It verifies actual real
speech fixture bytes, reviewed historical release/model profile, optional current
bundle/image archive bytes and every bound application/host/executor source.
Result PREPARED_NOT_DEPLOYABLE; model/cloud performance UNVERIFIED. The example
runtime environment remains nonfunctional, so runtimeConfigurationValidated=false
is intentional, not a real environment PASS. Qwen3:8B, Faster-Whisper and existing
180s/batch8/concurrency1 semantics are unchanged. The private certificate Compose
overlay passed offline merge checks (three read-only, non-auto-created mounts,
no worker public port/Docker socket/host network). No TLS files were provisioned;
private host reachability and actual UID access need target validation.
CLOUD_E2E_ACCEPTANCE.md contains the consolidated native budget/STOP/residue plan
and real-media inference/captions/download/usage/rollback procedure. This does not
authorize deployment or extend any previous start/runtime/cost grant.

D. PROJECT_STATE.md and CODEX_HANDOFF.md provide the authoritative checkpoint;
AGENTS.md has only a concise pointer. Detailed milestone state stays here.

Executed commands and evidence (all external receipts under
D:/CodexData/clipforge-accelerated-20261108):
- python tests/native/local_preflight.py --lifecycle-only --lifecycle-cycles 20
  --receipt <docker-lifecycle.json>: 20 cycles +3 real negative cases PASS,
  cleanup PASS (docker-lifecycle.log).
- python tests/native/local_preflight.py --media-operations-only --receipt
  <real-media-operations.json>: five real FFmpeg/FFprobe operations PASS, exact
  image compiler/executor/P3 source SHA checks and cleanup PASS. Default OCI
  sandbox only; intentionally bypassed native Landlock/seccomp/XFS entrypoint.
- python -m unittest discover -s tests/native -p test_*.py: 106 run, 90 passed,
  16 LOCAL_CAPABILITY_UNAVAILABLE Windows skips (python-windows-final.log).
  The skipped Linux descriptor/process/filesystem capabilities are native
  prerequisites, not optional security tests or failures. The same suite under
  existing network-none cached Linux Docker, -B -W error::ResourceWarning:
  106/106 passed (python-linux-final.log). These unit tests still mock native
  enforcement and are not native XFS/Landlock acceptance.
- Fresh compiled adapter, node --test acceptance-controller.test.cjs
  acceptance-transport.test.cjs acceptance-readiness.test.cjs: 38/38
  (node-final.log). No controller start path was invoked.
- pnpm exec vitest run nine affected unit files: 164/164 (unit-final.log).
  Final additional runs: cloud-e2e-readiness.test.ts 10/10 and
  storage-integrity.test.ts 7/7. Runs overlap and counts must not be added blindly.
- pnpm test:integration initial five affected files: 41 passed. Final v2 file
  isolated-media-authorization.test.ts:12/12 (integration-window-final.log),
  superseding its initial10; clean-clip rendering file:11/11 in
  integration-final.log. The first two new window-fixture runs failed for omitted
  required storageProvider/jobId fields; corrected locally, both rerun passed.
  Executors in relational broker tests are simulated, real DB/S3 are not.
- python tests/native/local_preflight.py --artifact <artifact-final> --receipt
  <portable-final.json>: complete portable PASS/cleanup PASS. Includes production
  SSH argument/subprocess round trip, artifact SHA transfer/interruption recovery,
  connection reuse/clean close; IAP proxy is LOCAL_SIMULATION_ONLY. Typed lifecycle,
  all five real media commands, complete archive/blob/source/image loading,
  packaged real DB/storage claim and19 integration tests passed. Docker Desktop
  classic-store capability remains LOCAL_CAPABILITY_UNAVAILABLE, target native
  gate PENDING_NATIVE_VALIDATION. No registry pull or privileged retry.
- pnpm typecheck: PASS; pnpm lint: PASS (typecheck-final.log/lint-final.log).
  All package/worker compilation completed before packaging.

Fresh complete offline candidate: artifact-final/acceptance.tar.gz,329201629
bytes, SHA-256 aecd1ba5559030d4a25f78712a8f97c7581f2edcda46278f06efabc68111d52f.
Fresh builds bind application sources before/after build and packaging. Image
sources are rehashed inside the immutable cached image; all image archive blobs
and bundle bytes verified. Host-only refresh rejects new source sets or changed
image-owned source, with regressions. Packaging subprocesses have deadlines.
The offline Dockerfile package step initially lacked an apk cache under network
none. Recovered by rebuilding only reviewed executor/P3/compiler sources on the
existing cached dependency image, without installing packages or changing the
original executor tag. Provenance is in executor-base.json and build logs. This
is a local source-bound candidate, not a clean network rebuild or approved release.

All task-owned test containers/networks were removed by their finally blocks;
local receipt cleanupPassed values are true. User's existing staging/infrastructure
containers were preserved. No XFS mount/loop/certificates/cloud transfer objects
were created locally. External synthetic fixtures/candidates/receipts are retained
for review; no generated media/binary was added to Git.


Final accelerated preservation and changed-file inventory:
Gitleaks v8.30.1 changed-source scan PASS (gitleaks-final.json/log).
git diff --check PASS. HEAD and exact original index bytes preserved;
no baseline file missing; all other preexisting file hashes unchanged.
Owned container/network cleanup PASS. Current user-owned Docker services remain.
Final inventory receipt: preservation-final.json.

Modified repository files (30):
- AGENTS.md
- docs/SECURITY_MEDIA_ISOLATION_ADR.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
- packages/storage/src/index.ts
- packages/video-engine/package.json
- prototypes/media-isolation/operations.py
- scripts/prepare-native-acceptance.py
- scripts/prepare-runtime-packages.mjs
- tests/native/acceptance-client.mjs
- tests/native/acceptance_guest.py
- tests/native/local_preflight.py
- tests/native/test_acceptance_artifact.py
- tests/native/test_local_preflight.py
- tests/native/test_media_runtime.py
- tests/unit/probe-transport.test.ts
- tests/unit/storage-integrity.test.ts
- vitest.config.ts
- workers/jobs/src/authorized-probe-broker.ts
- workers/jobs/src/main.ts
- workers/jobs/src/media-broker-main.ts
- workers/jobs/src/media-services.ts
- workers/jobs/src/native-probe-executor.ts
- workers/jobs/src/probe-bootstrap.ts
- workers/jobs/src/probe-transport.ts
- workers/jobs/src/render-services.ts
- workers/jobs/src/transcription-alignment.ts
- workers/jobs/src/transcription-services.ts
- workers/media-isolation/Dockerfile
- workers/media-isolation/executor.py
- workers/media-isolation/runtime.py

Created repository files (19):
- docs/CLOUD_E2E_ACCEPTANCE.md
- docs/CODEX_HANDOFF.md
- docs/PROJECT_STATE.md
- infrastructure/compose.media-isolation.yml
- packages/video-engine/src/isolated-media.ts
- scripts/prepare-cloud-e2e.mjs
- tests/integration/isolated-media-authorization.test.ts
- tests/native/docker_lifecycle.py
- tests/native/media_operation_gate.py
- tests/native/test_media_operations.py
- tests/unit/authorized-media-broker.test.ts
- tests/unit/cloud-e2e-readiness.test.ts
- workers/jobs/src/authorized-media-broker.ts
- workers/jobs/src/media-authorization.ts
- workers/jobs/src/media-operation-plan.ts
- workers/jobs/src/media-output.ts
- workers/jobs/src/native-media-executor.ts
- workers/jobs/src/sealed-media-input.ts
- workers/media-isolation/media_operations.py

Final current-source transport-only refresh PASS/cleanup PASS after the last
packaging deadline regression was added: transport-final.json. All bound source
hashes match the delivered tree. Full portable receipt above remains the complete
archive/fixture/media/integration gate; no production execution source changed
after its run. This local proxy evidence does not prove real IAP connectivity.


## 2026-11-09 final implementation sprint

Local implementation validated; overall S2D PARTIAL, integrated native FFprobe
NOT RUN, deployment BLOCKED. No cloud calls/starts/resources/key registration or
deployment occurred; incremental cloud runtime/cost 0/$0. Historical termination
and 7200s STOP evidence is retained, not represented as a fresh cloud-state read.

### A. Implemented media paths

SECURITY_MEDIA_PATH_COVERAGE.md inventories every audited production FFmpeg/FFprobe
entry, caller, authorization, execution, tests and native gap. New broker paths:
reframe fixed PPM sampling, basic/enhanced composition, clip-edit rendering and
pre-asset URL-import inspection. Existing upload/proxy/thumbnail/audio/window/clean
clip paths remain. Public API/events unchanged; paired internal v2 capabilities
expand and old executors fail admission. Worker requests remain identity-only.

Host DB authorization checks current worker/job/attempt/live lease, workspace,
source hash, READY clean-clip artifact/set and transcript/caption/reframe/edit
lineage. Existing shared domain functions derive crops/captions/trim. Bounded JSON
plan <=1MiB and ASS <=512KiB are readonly sealed quota inputs; combined bytes count
against admission. Fixed graphs/fonts and separate output probe remain confined.
Only fixed font reads are added to Landlock; font cache stays under scratch.

Final transactions lock the live job before publication. Attempt-scoped immutable
keys and bounded reference-checked deletion prevent stale overwrite/leaks. Real
stale upload/resume passed. Render artifact identity now includes render-set ID;
basic composition accepts existing one-based cue sequences; manual crop positions
allow zero rather than forcing a two-pixel out-of-bounds offset. Regression tests
and real multi-render/edit flows passed. Broker binding requires private/loopback
numeric address. URL import uses exact attempt/SHA quarantine size/ETag identity
and existing v1 probe, deleting its own quarantine; canonical import APIs unchanged.

Font review: Alpine3.22 font-dejavu2.37-r6, Bitstream-Vera, about9.8MiB installed:
https://pkgs.alpinelinux.org/package/v3.22/main/x86_64/font-dejavu
Existing worker already uses DejaVu. Candidate copies fonts/license from pinned
cached worker image with provenance; no package installation or binary added to Git.

### B. Remaining code gaps and boundary

No direct production subprocess gap remains in audited callers. This does not
prove target enforcement or all application production acceptance. Faster-Whisper
canonical-FLAC library decoding/inference stays a separate provider containment/
performance gate, not claimed under host XFS/Landlock. ONNX consumes validated PPM
and operator-checksummed model. Project IDs are monotonic: exhaustion/quarantine
deny admission; automatic recycling is not implemented or claimed. Prepared native
fixture fits64 IDs. Independent kernel-zero/PID/FD/container/unmount/loop evidence
is mandatory; container absence or cleanup return cannot replace those proofs.

### C. Executed tests and evidence

Evidence root: D:/CodexData/clipforge-final-sprint-20261109/ . Counts overlap.

- Broad integration via run-integration.ps1 and pnpm test:integration:101 passed,
  13 files, zero skips (integration-broader-final.log/integration-broader.json).
  Existing verified ONNX model/rights-safe fixture executed, no download/install.
- isolated-derived-flow:17 cases included above. Actual worker -> pinned mTLS ->
  PostgreSQL/S3 -> real Docker encode/probe -> publish/account/download hash.
  Exact prepared native worker driver dry-run passed. HTTP import download,
  transcript/selection and executor crash/quota/abort faults are injected, labeled.
  Foreign workspace, expired/cancelled/stale lease, substitution, invalid crop,
  crash/quota/timeout/cancellation/stale result/publication failure leave no output.
  Actual stale worker upload removed and resumed; duplicate usage counted once.
- Compiled production API/worker startup with real DB/Redis/S3, random private test
  credentials, authenticated metrics and unavailable-broker rejection passed
  (startup.json). Qwen3:8B/Faster-Whisper idle; local mTLS readiness is fixture-
  provided, not native host security. Actual ONNX test is separate.
- Affected unit suite:286/20 files (unit-broader.log); later62/5 files and harness34
  overlap. Includes shared command parity, lineage, cleanup, bind, billing/Stripe
  TEST mocks and readiness. Do not sum these into a unique-suite total.
- Fresh adapter build then node --test controller/transport/readiness:40/40
  (node-pinned-final.log). Initial invocation without compiled adapter failed setup;
  separate documented module build corrected it, no assertion bypassed.
- python -m unittest discover -s tests/native -p test_*.py:114 total, Windows97
  passed/17 capability skips (python-pinned-final.log); same command in existing
  Docker proof image, network none/read-only source:114/114
  (python-linux-pinned-final.log). Harness success is not real XFS proof.
- pnpm typecheck, pnpm lint and git diff --check: final PASS (complete logs).
  Previous actual Docker lifecycle20cycles/3identity negatives remains scoped
  evidence; current portable receipt adds its own SSH/lifecycle/media tests below.

The previous optional ONNX skip is resolved by existing model/fixture hash check
and RUN_REAL_REFRAME_TESTS=true. Windows POSIX/kernel-dependent skips remain
LOCAL_CAPABILITY_UNAVAILABLE, not native acceptance prerequisites waived.

Recoverable local issues: fixture-generation filter threads exceeded16PID bound;
owned container removed, evidence retained; trusted generation-only cap64/one
filter thread corrected it. Production remains16PIDs. Actual256MiB composition
OOMKilled=true failed closed; proposed512MiB cap passed locally.

Initial broad100passed/1skip had runner teardown checkpoint failure. Original PG
diagnostics unavailable, so storage exhaustion is plausible, unproven. Disposable
fixture bounded to768MiB memory/512MiB tmpfs, shared_buffers32MiB/max_wal64MiB,
checkpoint30s, fsync ON. Ownership-checked cleanup attempts every owned DB, aggregates
failures, closes admin and captures diagnostics;5regressions passed. Corrected
101case run cleaned14DBs/167717158physical bytes, PG non-OOM, all fixtures removed.
No production DB or infrastructure settings changed.

### D. Security/lifecycle and native preparation

Current artifact-reviewed/acceptance.tar.gz:330991877bytes, SHA-256
a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522.
Both synthetic fixtures, full compiled worker driver, caption/reframe closure,
migrations, source bindings and offline font-bearing image included. Original
executor:local tag preserved. Older artifact-final/d02 and accelerated aecd stale.
No binary/media/model/credentials added to Git.

Runner reaches removal/quota reclamation early, then watchdog/cgroup and every
operation. Aggregate PASS requires all9transform markers plus URL-import probe,
actual byte/inode boundaries, independent zero counters after cleanup/open-FD
recovery, PID/container/scratch removal, unmount and loop release. Byte writer now
crosses configured6MiB budget; old1MiB ceiling was insufficient. Latest9a residue
must be absent; unexpected paths/loops/deleted FDs stop, never guessed deletion.
Preserve sanitized raw evidence before cleanup. Native cases remain NOT RUN.

Guest265-300s within450s command/480s STOP deadlines;165s reserved before integrated
client. Private GCS attempts share60s phase, absolute POSIX alarm interrupts blocked
reader/restores handler/releases lock. Credentials/reconnect/cleanup remain bounded.
Full330MB SCP fallback is infeasible at conservative throughput; fail preflight,
do not extend window. Verified small chunks resume; no blind native replay.
Proposed test policy512MiB/no swap/16PIDs/.5CPU/15s per operation/4MiB input/2MiB
scratch is prepared only; no cloud policy changed.

### E. Cloud readiness

cloud-readiness.json PREPARED_NOT_DEPLOYABLE, cloudOperations0, candidate bytes/
sources and real speech fixture verified; Faster-Whisper/Qwen3:8B unchanged.
Actual provider inference/performance, remote Stripe TEST, target TLS/private
reachability, current release/security review, browser/download E2E and monitoring/
rollback execution remain their own gates. Local billing mocks are not remote
Stripe evidence. Existing release locks/rollback hashes preserved.

### F-G. Required authorization and exact next action

No startup is authorized; old grants consumed. Fresh grant must cover ONE
clipforge-staging/us-central1-a start:12min native STOP, independent external STOP
by8min, TERMINATED by15min, <=$0.50, auto restart false. Include one short-lived
OS Login registration only if needed and owned private generation-pinned staging
creation/read/delete if needed; previous temporary bucket is gone. No IAM/firewall
changes or additional infrastructure solely for transfer.

Before boot recheck package/source hashes, effective readonly OS Login/permissions,
pinned SSH/IAP guest health, transfer feasibility, independent watchdog and VM/
disk/snapshot/IAM/firewall/scheduling. Original Docker/containerd stay masked;
validated disposable daemon only. Run comprehensive gate once within limits,
correct ordinary issues only inside remaining budget, stop on actual security/
watchdog/ownership/data-integrity failure, clean owned resources, independently
confirm TERMINATED and restore7200s STOP. Only native security plus separate
deployment approval unlocks Phase3H.3C. Documentation never renews permission.


### Files created or modified this sprint

Relative to final-sprint baseline, preserving all earlier changes.

Modified:
- docs/CLOUD_E2E_ACCEPTANCE.md
- docs/CODEX_HANDOFF.md
- docs/PROJECT_STATE.md
- docs/SECURITY_MEDIA_ISOLATION_ADR.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
- packages/video-engine/src/index.ts
- packages/video-engine/src/isolated-media.ts
- scripts/prepare-cloud-e2e.mjs
- scripts/prepare-native-acceptance.py
- scripts/run-integration.mjs
- tests/integration/clip-edit.test.ts
- tests/native/acceptance-client.mjs
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_guest.py
- tests/native/acceptance_preflight.py
- tests/native/acceptance_residue.py
- tests/native/acceptance_storage.py
- tests/native/local_preflight.py
- tests/native/media_operation_gate.py
- tests/native/test_acceptance_artifact.py
- tests/native/test_acceptance_residue.py
- tests/native/test_acceptance_storage.py
- tests/native/test_local_preflight.py
- tests/native/test_media_operations.py
- tests/native/test_media_runtime.py
- tests/unit/clip-edit.test.ts
- tests/unit/cloud-e2e-readiness.test.ts
- workers/jobs/src/authorized-media-broker.ts
- workers/jobs/src/authorized-probe-broker.ts
- workers/jobs/src/clip-edit-services.ts
- workers/jobs/src/composition-services.ts
- workers/jobs/src/enhanced-composition-services.ts
- workers/jobs/src/main.ts
- workers/jobs/src/media-broker-main.ts
- workers/jobs/src/media-operation-plan.ts
- workers/jobs/src/media-output.ts
- workers/jobs/src/probe-bootstrap.ts
- workers/jobs/src/reframe-services.ts
- workers/jobs/src/render-services.ts
- workers/jobs/src/url-import-services.ts
- workers/media-isolation/Dockerfile
- workers/media-isolation/executor.py
- workers/media-isolation/media_operations.py
- workers/media-isolation/runtime.py

Created:
- docs/SECURITY_MEDIA_PATH_COVERAGE.md
- scripts/disposable-database-cleanup.mjs
- tests/integration/fixtures/derived-media.ts
- tests/integration/fixtures/docker-media-executor.ts
- tests/integration/fixtures/production-startup.ts
- tests/integration/isolated-derived-flow.test.ts
- tests/native/acceptance-media.mjs
- tests/unit/broker-bind.test.ts
- tests/unit/derived-media-authorization.test.ts
- tests/unit/import-probe-authorization.test.ts
- tests/unit/integration-cleanup.test.ts
- tests/unit/isolated-command-parity.test.ts
- tests/unit/media-output-cleanup.test.ts
- workers/jobs/src/broker-bind.ts
- workers/jobs/src/derived-media-authorization.ts
- workers/jobs/src/derived-media-policy.ts
- workers/jobs/src/import-probe-authorization.ts
- workers/jobs/src/media-result-fence.ts
- workers/media-isolation/fonts.conf


### Final portable gate and preservation completion

Final portable-final.json: portablePassed=true, cleanupPassed=true,
applicationSourceFilesVerified=true, allImageBlobsVerified=true,
imageArchiveLoadLookupPassed=true, packagedFixtureClaimPassed=true,
targetedIntegrationPassed=true, transportRoundtripPassed=true,
localDockerLifecyclePassed=true, localMediaCommandsPassed=true, cloudOperations=0.
Nine actual Docker command operations and caption-visible pixel comparison passed.
Actual SSH initial/exact guest-shape/subsequent commands, SCP SHA, interrupted
chunk recovery/reuse and clean close passed through production invocation paths;
local proxy simulation does not prove real IAP. Temporary fixture keys removed,
server stopped. Packaged smoke and19targeted integrations passed. Target-native
store/kernel capability remains PENDING_NATIVE_VALIDATION / LOCAL_CAPABILITY_UNAVAILABLE.
Docker Desktop archive loading is not clean disposable target-daemon proof.

The first portable invocation incorrectly redirected console output into the
preflight-owned log, causing a Windows sharing PermissionError. Rerun used a
separate portable-console.log; no implementation or security restriction changed.
Final full gate passed against current candidate and current source bindings.

Final reports: preservation-final.json (exact HEAD/index, no preexisting files
removed), gitleaks-final.json/log (redacted source-only scan), diff-check.log,
cleanup-final.json. No owned test container/network remains; existing application
containers preserved. All modified/created repository files are listed above.
Overall S2D remains PARTIAL; local completion does not authorize cloud startup.


## 2026-11-09 consolidated acceptance: session 50dbcc45b16447c9

Verdict: BLOCKED_AT_BOOTSTRAP_BUDGET_ADMISSION. Overall S2D remains PARTIAL;
integrated native FFprobe and native lifecycle/media acceptance NOT RUN. The one
new authorization is exhausted. No second start, deployment or daily schedule.

### Actual cloud evidence

Fresh protected inventory passed: expected e2-standard-4 VM, original100GB disk
8575457467158465070 and READY snapshot6228353909720123868, unchanged IAM
b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50 and firewall
1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe, IAP-only ingress,
no daily resource policy, automatic restart false. Existing principal's start,
stop, setScheduling, OS Login/admin login and IAP permissions were tested read-only.
OS Login is enabled. One20min registration was made only after IAP backend health.

Same complete330991877byte source-bound artifact a3c3498b607cd902503b6f27714fbfc8a3457816812cf4070d81e5d53776f522
was reused. GCS upload and complete preboot download SHA passed, generation
1794198885002597. Anonymous/list/other-object/write access negatives all passed;
source OAuth credential was not forwarded. Guest artifact delivery was NOT RUN.
Cross-region preboot read retained offsets53,477,376 ->126,877,696 ->180,355,072
->243,269,632 and ultimately330,991,877; final read segment34.608s. These are
preboot Cloud Shell timings, not guest/regional throughput. No completed upload
was repeated and no second bucket was created.

ONE_START_REQUEST2026-11-09T04:49:31.550Z. Real IAP backend recovered after one
readiness timeout; actual SSH banner, pinned master, short-lived OS Login and
sudo guest command worked. Initial containment PASS at04:50:36.184Z, including
original Docker/containerd masking and absence of unexpected legacy workloads.
No security-boundary failure was observed. No private daemon, test XFS filesystem,
executor, broker or native media test was started. Completed guest stages contain
only initial-containment; guest native-stream count0.

At T+64.634s the initial controller called nativeBudget(elapsed+105000). This
predicts169.634s and yields260s, below the265s minimum, so it throws
INSUFFICIENT_NATIVE_SESSION_BUDGET before residue inspection/transfer. Production
source and retained stage ordering identify this exact guard; the same invocation
was reproduced in Cloud Shell. The verifier reported generic UNEXPECTED_FAILURE,
not a native security result. The blanket SCP reserve duplicated the prospective
GCS phase check and rejected an otherwise eligible private-transfer path early.

Independent supervisor confirmed TERMINATED at04:51:32.550Z,121.000s from request.
Provider start2026-11-08T20:49:44.677-08:00, stop20:51:28.409-08:00. The verifier's
terminationConfirmed=false belongs to its failed verification; supervisor/provider
termination was independently confirmed. Native12min STOP was armed before boot;
the supervised session entered STOPPING by T+67.9s, well before8min. STOP7200s restored/read back,
automatic restart false. Temporary public-key registration removed and profile
re-read; exact owned GCS generation/object/bucket deleted. Transport cleanup passed.
No new guest test mounts/loops/certificates existed to reclaim. Native reclamation
tests remain NOT RUN; do not convert absence of provisioning into quota proof.

### Autonomous corrections and focused validation

1. Preflight still referenced the older request and9f provider boot. Bound the new
   authorization to its exact request hash and required hash-pinned9a failure/
   independent cleanup evidence. Added exact-boot/cleanup negative regressions.
2. Initial preboot gcloud upload timed out at240s and left two positively identified
   upload descendants. They were stopped. Uploads now own a POSIX session, kill/
   reap their process group on timeout, retain resume state and use process_count1/
   thread_count1. Same-object resumed upload succeeded. Real Linux descendant-
   timeout and success regressions passed; no authentication/integrity retry.
3. Corrected the GCS initial admission check to use actual elapsed time; the old
   SCP path retains its105s reserve. GCS still requires its prospective60s phase
   budget, native265-300s,20s channel reserve,450s command/480s external STOP and
   720s native STOP/900s termination deadlines. No outer security limit changed.
   Added T+65s/private versus SCP, future-phase, and late-admission regressions.
   This corrected controller has NOT run against a VM; no new start was attempted.
4. Bound the latest closed containment-only boot archive for future preflight,
   requiring exact provider times, only initial containment, no native stream,
   closed transport, removed credentials/staging and restored safeguard. Consumed
   group/start records remain closed; this does not renew authorization.

Executed focused tests: Node controller/transport/readiness41/41
(controller-corrected.log); Python artifact/preflight30/30 on Windows and existing
Linux Docker (preflight-final.log/preflight-final-linux.log); storage10/10 Linux
(storage-regression-linux.log), including actual descendant termination. Real local
production SSH initial/first guest-shape/subsequent command, transfer SHA, interrupted
recovery/reuse, pinned host rejection and close passed after corrections. Final
transport receipt is transport-final.json. Reuse prior portable artifact/media/
DB/storage gates only while their unchanged source hashes match; they were checked.
Prior101integration/114LinuxPython/40Node results remain historical, overlapping
evidence, not freshly rerun totals. No application source changed in this task.

### Evidence, cost and release checkpoint

External local evidence/baseline: D:/CodexData/clipforge-consolidated-50dbcc45b16447c9/.
cloud-observation.json records actual authenticated UI observations with provenance.
Primary raw archive retained in Cloud Shell:
~/native-acceptance-evidence-50dbcc45b16447c9.zip
SHA716957a0ff77637b2513d953d7a187a6f2c3323c4e7a249491ac860f2d16de04.
Browser reported successful exact archive export, but the tool returned no local
download path; no locally hash-verified copy is claimed. The raw archive preserves
executed controller/preflight sources, stages, start claim and cleanup receipts;
later corrected local controller is deliberately separate.

Compute estimate<=USD0.0046 for121s at USD0.13402284/hour; total incremental estimate
aboutUSD0.05 including the330MB cross-region verification, conservatively<USD0.10,
not a finalized bill. Planning ceilingUSD0.50 was preserved. Original disk/snapshot
baseline costs are not new acceptance costs. Pricing references:
https://cloud.google.com/products/compute/pricing/general-purpose?hl=en
https://cloud.google.com/storage/pricing

Phase3H.3C remains PREPARED_NOT_DEPLOYABLE. All audited subprocess paths remain
implemented and source-bound; native quotas/reclamation/watchdog/cgroup/broker/
FFprobe and representative transforms still require real execution. Actual model
inference, remote Stripe TEST, current release review, target TLS/reachability and
full deployment E2E remain separate gates. No model substitution or deployment.

Exact next action: review this closed raw evidence and the corrected source-bound
transport/controller checkpoint. Any native retry needs a FRESH explicit one-start
grant and current read-only preflight, identity/owned staging and independent STOP.
The spent group cannot be rearmed. Reuse the artifact if all hashes still match;
do not rerun completed prototype work or loosen any gate. No automatic second boot.

Task-owned repository modifications (no new repository files):
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/test_acceptance_artifact.py
- tests/native/acceptance_storage.py
- tests/native/test_acceptance_storage.py
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
- docs/PROJECT_STATE.md
- docs/CLOUD_E2E_ACCEPTANCE.md
- docs/CODEX_HANDOFF.md

Preservation/secret-scan receipts are in the local evidence root. Concurrent
unrelated API/web edits were observed and left untouched. Full-worktree diff check
found unrelated whitespace; the task-owned file check is reported separately.


Final local checks: current transport-final.json passed and cleanup passed; all
recorded transport source hashes match current files. portable-current.json
explicitly reuses unchanged artifact/media/DB gates and records the fresh SSH gate.
Bound application/executor source mismatches0. HEAD and exact index bytes preserved;
no baseline file missing.88other concurrent API/web changes were observed, preserved
and are not attributed to this task. Task-owned diff check passed; source-only
redacted Gitleaks scan found no leaks. No broad suite was rerun without a relevant
source change. See preservation-final.json and evidence-index.json for inventory.


## Accelerated native final - 2026-11-09 / 33e8250f8e4cf643

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE start consumed; no retry grant
remains. Transfer/timing correction cloud-proven:330991877bytes SHA-verified in5.183s.
Offline images loaded into the isolated daemon. Actual XFS byte/inode hard limits,
typed container absence/zero counters and filesystem/network denial checks passed.
Original Docker/containerd remained masked. Full native acceptance did not pass.

At TLS_AND_BROKER, runtime.py check exited1. Retained journal records Docker removal
of the exact pinned container ID already in progress, classified HOST_CONTROL_FAILED;
operation quarantined and watchdog health invalidated(pulse0). No sandbox escape was
observed. The original check reason was emitted on stdout but not captured, so the
later cleanup error alone does not prove its initial cause. Native process/watchdog/
open-FD recovery, broker/mTLS/DB/sealing/FFprobe/fenced worker chain and protected
FFmpeg acceptance did NOT complete. Native FFprobe acceptance remains NOT RUN.

Guest cleanup: owned process/container teardown had no recorded process error;
XFS unmounted and loop detached with errors[],mapping hashes unchanged. Full cleanup
FAILED:private run directory EBUSY(errno16),DAEMON_DIRECTORY_CLEANUP,cleaned=false.
Owned residue was retained; do not claim complete cleanup or clean-boot readiness.
Inspect owned mount/process residue under fresh authorization, never force/lazy
unmount or delete unproven paths. No further guest access is possible while stopped
without another startup, which is outside this authorization.

Start requested10:46:35.803Z; external STOP10:49:48.108Z; independently confirmed
TERMINATED10:50:45.192Z after249.389s,within8/12/15min bounds.7200s STOP/no restart
restored and read back. Temporary OS Login registration and exact staging object/
bucket removed. Original disk/snapshot/IAM/firewall preserved. Estimated compute
USD0.0093 at0.13402284/hour; total incremental aboutUSD0.06,conservatively below0.10
and the0.50 ceiling,not finalized billing. No second start/deployment/daily schedule.

Local corrections: shared absolute GCS phase deadline; bounded upload-cleanup reserve;
retained typed controller failure evidence. Full lifecycle/fault injection exercises
the production controller paths. After the native failure, pending-removal handling
was corrected to recognize ONLY the exact pinned-ID response,without replaying rm.
Independent ID/name absence remains mandatory before releasing files/quotas. Wrong
identity,unknown control errors and deadline exhaustion still fail closed. Guest
failure diagnostics now retain only validated fixed runtime stdout codes,never raw
stdout. EBUSY cause remains unproven and is not represented as repaired.

Executed:54 controller/transport/readiness Node tests;75 supervisor Vitest tests;
30 preflight Python tests;5 portable-gate unit tests. Full PREBOOT portable gate
passed with real local SSH/SCP/hash/interrupted-transfer recovery,nine media paths,
19 integrations and cleanup. POST-native corrections passed64 Linux runtime/media
Python tests(Docker/XFS controls mocked) and31 offline harness tests. Simulations
are not native enforcement proof. The a3c3498b bundle and portable proof predate the
last runtime/guest changes:rebuild/rebind and refresh affected validation before any
future attempt. No current READY_FOR_CLOUD_RETRY claim is made.

HEAD and exact index bytes preserved; no baseline file missing. API/web edits
untouched. Conservative formatting-only candidate patch isolated externally(6files);
81 other files require separate review. No commit/push,force-push or deployment.

Primary raw archive remains in Cloud Shell:
~/native-acceptance-evidence-33e8250f8e4cf643.zip
SHA2569109baa11b74872ebd358e2cb162855b9c605ef20454d3c566c8006314bfa6d6.
Hash observed remotely; archive was not downloaded/hash-verified locally. Compact
observed receipts,logs,portable proof,formatting review and preservation inventory:
D:/CodexData/clipforge-accelerated-native-33e8250f8e4cf643/ .
See cloud-observations.json and task-file-inventory.json there.

Files changed this task:
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/local_preflight.py
- tests/native/test_local_preflight.py
- tests/native/acceptance_preflight.py
- tests/native/acceptance_guest.py
- tests/native/test_acceptance_artifact.py
- workers/media-isolation/runtime.py
- tests/native/test_media_runtime.py
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/CLOUD_E2E_ACCEPTANCE.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md

Post-native validation commands (executed successfully):
- python -m unittest discover -s tests/native -p test_acceptance_artifact.py :31 PASS.
- Existing clipforge-ssh-roundtrip:local image, --rm --pull never --network none,
  repository readonly at /repo, python3 -B -m unittest discover -s tests/native
  -p 'test_media_*.py' :64 PASS. No target-native XFS claims from this command.
- Scoped Gitleaks8.30.1 dir scan of nine changed Python/CJS sources with repository
  .gitleaks.toml and --redact :no leaks. Python compile checks and task-owned diff
  check passed. Final preservation receipt confirms HEAD/index unchanged,0missing
  baseline files and0unexpected changed files. Evidence index hashes retained logs.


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


## Bounded local Docker validation final - 2026-11-09

One authorized local session completed in approximately12min (owned-session baseline
11:08:32Z; Desktop/backend confirmed stopped11:19:54.802Z). Docker was already running
with13 unrelated running containers; user separately authorized stopping Desktop
when tests finished. No cloud operation, Linux installation, image download, image
rebuild, persistent Docker setting change, commit, push or deployment occurred.

Portable gate PASS for refreshed330991971byte bundle:
SHA2563195cf6fd2bd00bcd8731b8eda7e5a92391410c776de1c302fa105b81eb361b4
D:/CodexData/clipforge-local-bounded-20261109/artifact-final/acceptance.tar.gz
Actual offline image loading and ID lookup passed; all nine media operations and
caption visibility passed; packaged DB/storage fixture and19 integrations/3files
passed,with4owned integration databases cleaned. Final real SSH/SCP round trip,
exact first guest command, shared connection reuse, artifact SHA, interrupted chunk
recovery, host-key negative and session cleanup passed. Local proxy simulation does
not prove IAP.54 controller/transport/readiness Node tests passed. Fresh transport
source bindings match all current files. portable-current.json explicitly combines
the unchanged image/media/database proof with refreshed transport and lifecycle
proof after final host/driver/adapter changes; no prior native proof was relabelled.

Removal-race root cause in implementation: reconcile's late-orphan branch issued
raw rm outside cleanup_ownership, racing normal worker cleanup and skipping absence
verification. It now calls shared cleanup and uses typed container inspection;
only authoritative absence can resolve an inventory race. Unknown daemon failures
remain fatal.12 real lifecycle cycles passed,including6concurrent-removal cases
that actually returned 'already in progress'. Each still required pinned-ID and
name absence. Name reuse, rename and image-shadow negatives passed. Pending/timeout
failure injection confirms durable SQLite quarantine,invalid watchdog health and
no quota release until cleanup is proven.66 Linux runtime/media tests passed;
Docker/XFS controls in these unit tests are mocked,not native acceptance.

Guest teardown now quiesces broker/watchdog before private-container cleanup while
keeping daemons alive for removal.33 offline harness tests passed. A test-owned
mounted tmpfs directory reproduced EBUSY(errno16); scoped mount diagnostics correctly
identified it without force/lazy unmount or extra privilege. The guest now captures
remaining owned mounts and supervised-process status after stopping processes.
This proves a possible mountpoint mechanism,NOT the exact prior native EBUSY cause;
no claim that native daemon-directory cleanup is fixed. Process reaping, watchdog
health and actual XFS reclamation remain separate native acceptance gates.

A fresh local SSH check exposed a recoverable short-control-command race: successful
commands closing unused stdin could report SSH_STDIN_WRITE_FAILED. The adapter now
ignores this error only when no input/ACK was required; real script/ACK failures
remain fatal.7 focused SSH unit tests and the final real round trip passed.10 Linux
storage tests passed,including all5 POSIX checks previously unavailable on Windows.
An initial Windows console-log filename collision was corrected by using a separate
console log; that failed attempt cleaned its owned resources and is not a PASS.

Cleanup BEFORE Desktop shutdown verified0new containers,0missing pre-existing
containers,0missing existing volumes,no owned test network or fixture environment
file. No volume prune or compose-down-v was used. Desktop stop exited0; afterward
Desktop/backend process count0 and Docker engine probe failed,confirming fully stopped.
No unrelated WSL workload was shut down. Existing containers/data/volumes retained.

S2D remains PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. Portable gates are ready;
no cloud start is authorized. Next native attempt must bind a fresh controller/driver
packet to this source state,review retained33e evidence and establish safe ownership/
absence or authorized cleanup of retained guest residue. Full native XFS/watchdog/
open-FD recovery and Worker->mTLS->broker->DB->sealed media->confined FFprobe/FFmpeg->
fenced result remain required. Do not bypass the prior-boot cleanup prerequisite.

Commands/evidence: tests/native/local_preflight.py --artifact <artifact-final>
--receipt <final-portable.json>; --transport-only --receipt <transport-final.json>;
tests/native/docker_lifecycle.py --cycles12; Linux Python unittest discover
-p 'test_media_*.py' (66),-p test_acceptance_storage.py (10); Windows Python unittest
-p test_acceptance_artifact.py (33); pnpm exec vitest run
 tests/unit/controlled-startup-ssh.test.ts (7). Scoped Gitleaks found no leaks.
Receipts/logs: D:/CodexData/clipforge-local-bounded-20261109/ .

Files modified this session:
- workers/media-isolation/runtime.py
- tests/native/test_media_runtime.py
- tests/native/docker_lifecycle.py
- tests/native/acceptance_guest.py
- tests/native/test_acceptance_artifact.py
- prototypes/controlled-startup/adapter.ts
- tests/unit/controlled-startup-ssh.test.ts
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md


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

Focused validation commands:
- sudo -n python3 -B -m unittest discover -s postrun-fix/tests/native -p 'test_media_*.py':72 PASS on Linux Cloud Shell, no Docker; mocked Docker/XFS controls plus real process-group regression.
- node --test --test-skip-pattern='exact GCS guest|real Linux assembly|background child' tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs tests/native/acceptance-readiness.test.cjs:52 PASS,3 Docker/Linux cases not rerun (prior evidence retained).
- Python test_acceptance_artifact.py:39 PASS before startup; four selected driver tests passed on Linux (mocked).
- prepare-native-acceptance.py --reuse-bundle with SHA3195cf6f...: corrected candidate created without Docker, image rebuild or downloads; verify-fixed.py verified all source/image/fixture bindings.

Safety details: prior guest-driver total elapsed96.899s includes cleanup; original Docker/containerd stayed masked.
Native quota tests passed before the host-control signal, which terminated unsafe
progress. The old correction-window classifier was too permissive for a signal;
postrun regression now maps it to HOST_CONTROL_SAFETY_FAILURE. Healthy terminal
cleanup owners have a bounded, identity-verified lease; expired/invalid owners still
reap, durable quarantine and zero-counter reclamation remain separate requirements.
No kernel OOM indicators in retained serial evidence. Native proof of this fix is
still pending. Controller strict source guard intentionally blocks stale proof.

Actual input bundle:330991971bytes SHA3195cf6fd2bd00bcd8731b8eda7e5a92391410c776de1c302fa105b81eb361b4.
Executed guest driver SHA:f4933564110842d7623e8841789a069504cc878745eec74d4525cc7d89d1e3c2.
Raw Cloud Shell archive:native-acceptance-evidence-76a160b8da8553f9.zip
SHA:f0224b1f79dd16c29dfaf47683fbff661af543a1a4ccafaa71ea6465a76bce73.
Consolidated archive:clipforge-s2d-evidence-76a160b8da8553f9.zip (150561bytes)
SHA:e53bedae08e8ac4481e2503e610ce0b72bb471e2526a3adff22b89a4ac3c64eb.
Download did not produce a local artifact; hashes above are remotely observed.
Compute estimate312.6s at$0.13402284/h is about$0.01164; total staging/compute
planning estimate about$0.06, below$0.50. Original disk/snapshot retained.

Files modified in this task (all pre-existing source/index changes preserved):
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/acceptance_residue.py
- tests/native/acceptance_storage.py
- tests/native/acceptance_guest.py
- tests/native/test_acceptance_artifact.py
- workers/media-isolation/runtime.py
- prototypes/media-isolation/operations.py
- tests/native/test_media_runtime.py
- tests/native/test_media_runtime_process.py
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md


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

Native evidence is retained in Cloud Shell:
- native-acceptance-evidence-ea268390da2c4977.zip SHA25678bd38500f60c9cfef24bd6d7ce150af254aac30a851ee123d85213068703150
- clipforge-s2d-critical-evidence-ea268390da2c4977.zip (434882bytes)
  SHA256284d4a6efdfb6968142438604e3b0fb907689141b018c374cfbfeaab09574172
No claim that either remote archive was downloaded or independently hashed locally.
The parent independently confirmed TERMINATED; child verification/termination flag
was false after failed acceptance. Provider lastStop2026-11-09T19:38:45.624-08:00.
Existing infrastructure hashes remain as recorded in native-observations.json.

Autonomous corrections: exact payload-equivalence proof handled cross-Python/zlib
archive serialization; pinned cloud artifact333131119bytes db2e2734b21984f96afd5c2b3ce399a99fcb0348d226f5e17447d64a736f1ff8
has the same6784 regular-file contents as local71945b... (digestd32799414a690c229b15e0452120d584a7c75f171f3fdd750536081c009869b5).
Cloud Shell preboot ENOSPC came from redundant owned caches,not the VM disk: hash-
verified duplicate247765504byte image archive removed,range download resumed. Native
GCS download then passed in5.226s,one attempt,generation1794281098814970. No registry
pulls,security reductions,extra VM start or Docker Desktop start. Signal-origin trace
was required before host/broker testing; traces and OOM evidence were persisted before
cleanup. Missing client assertion/job-state evidence is now fixed without guessing
or weakening the production behavior. Exact underlying ingestion cause remains unknown.

Focused commands/results:
- node --test --test-skip-pattern='exact GCS guest|real Linux assembly|background child' tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs tests/native/acceptance-readiness.test.cjs:52 PASS; unchanged Docker/Linux cases not repeated.
- sudo -n python3 -B -m unittest discover -s tests/native -p 'test_acceptance*.py':60 PASS on Cloud Shell Linux (before final extra lineage regression).
- sudo -n python3 -B -m unittest discover -s tests/native -p 'test_media_runtime*.py':66 PASS,including real stalled process-group test; Docker/XFS controls mocked.
- Final preboot test_acceptance_artifact.py:43 PASS on Linux.
- Postrun python -B -m unittest discover -s tests/native -p test_acceptance_artifact.py:44 PASS.
- node --test tests/native/acceptance-diagnostics.test.mjs:2 PASS (simulated DB failure evidence).
- Focused RuntimeTests.test_pre_admission_failure_is_durable_without_request_or_operation:PASS on Windows and Linux,real SQLite; no Docker/XFS enforcement claim.
- Cached prepare-native-acceptance.py refresh plus independent bundle/source/image/fixture verifier:PASS for artifact-diagnostics-final. Earlier candidate with stale harness/application hash binding rejected,corrected and reverified; do not use artifact-diagnostics-fixed.
- Python AST / node --check acceptance-client.mjs and scoped Gitleaks:PASS,no leaks.
- Existing API/web whitespace from broad git diff --check preserved; no global formatting PASS claimed.

Files created:
- tests/native/acceptance-diagnostics.mjs
- tests/native/acceptance-diagnostics.test.mjs
Files modified:
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/acceptance_storage.py
- tests/native/acceptance_residue.py
- tests/native/acceptance_guest.py
- tests/native/test_acceptance_artifact.py
- tests/native/test_media_runtime.py
- workers/media-isolation/runtime.py
- scripts/prepare-native-acceptance.py
- tests/native/acceptance-client.mjs
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md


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

Evidence details:
- Actual cloud bundle333132510bytes,SHA0c84768a6b6c2af433859a0c6740854d064992f23d703b38c04a5933f80a7b49.
 6785 regular-file payloads matched local25d2155a... (semantic049b554576e5c704e807d7fa89a501d2c75092b13cfa4f3bafd0b9f0de0ced09).
- Raw native archive SHA90f477e5ece895333987847eda865d1e8a2a5479a10c215723e2d8e203f20d0e.
- Consolidated Cloud Shell archive clipforge-ingestion-evidence-bf566dc058ac493f.zip,
 492429bytes,SHA05864225c2543266fa8b3771f13d0ca1ee72a3d0fa27b6cca051248a9575f9ef.
 Remote archives retained; no claim of a local ZIP download/hash verification.
- Provider lastStop2026-11-10T01:25:43.587-08:00; external STOP due09:29:04.863Z;
 independent parent confirmed TERMINATED09:25:47.152Z,well before480s. Nested verifier
 termination flag was false after failure; independent parent/live API confirmed STOP.
- Guest AcceptanceCleanup95.134763s is total driver elapsed,not teardown duration;
 cleaned=true,errors=[],mapping hashes unchanged. Mount/loop/owned nsfs cleanup passed.
- Original disk8575457467158465070,snapshot6228353909720123868; IAM hash
 b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50;
 firewall hash1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe preserved.
- Historical SIGKILL remains unresolved; it did not recur. Native sig9 trace/OOM
 evidence did not establish the suspected SIGABRT,which was not in that filter.
 New driver captures6+9 without weakening the mandatory trace/readiness checks.

Focused executed validation:
- node --test --test-skip-pattern='exact GCS guest|real Linux assembly|background child' tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs tests/native/acceptance-readiness.test.cjs:53 PASS. Docker-dependent cases not repeated.
- Python test_acceptance_artifact.py:46 PASS; includes exact prior-boot cleanup binding
 and canonical transfer-plan corruption/trailing-byte/missing-SCP-chunk negatives.
- Linux sudo unittest discover -p 'test_acceptance*.py':64 PASS; Node acceptance-diagnostics.test.mjs:3 PASS,simulated DB diagnostics.
- Postfix Linux sudo unittest discover -s control-fix/tests/native -p 'test_media_runtime*.py':70 PASS. Docker/XFS controls mocked; process/SQLite/pipe tests real.
- Linux raw buffered-reader reproduction:exit-6 after valid JSON,_enter_buffered_busy=true.
- Production compiled native-probe-executor.js subprocess A/B:oldRejected=true,
 fixedAccepted=true. Inactive MediaValidationError dependency stubbed,media output
 synthetic. This verifies subprocess lifetime behavior,not native media enforcement.
- Cached bundle refresh plus independent source/image/fixture verification:PASS for
 artifact-control-fixed. Source syntax,node --check and scoped Gitleaks passed.

Autonomous corrections in this task: retained exact assertion/expected/actual,
metadata geometry/duration and durable stage codes; added a real broker response
hash receipt. Positive diagnosed assertions may open a cleaned bounded correction
window; signal/watchdog/security-negative failures still stop immediately. GCS
preflight now hashes canonical bytes directly instead of retaining unnecessary333MB
chunk copies; SCP still requires actual chunks. Source authorization and full SHA,
object-generation and access-boundary checks remained mandatory. No second boot,
registry pull,local Docker start,dependency install or protection bypass.

Files modified (no new repository files; prior changes preserved):
- tests/native/acceptance-client.mjs
- tests/native/acceptance-diagnostics.mjs
- tests/native/acceptance-diagnostics.test.mjs
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/acceptance_storage.py
- tests/native/acceptance_residue.py
- tests/native/test_acceptance_artifact.py
- workers/media-isolation/runtime.py
- tests/native/test_media_runtime_process.py
- tests/native/acceptance_guest.py
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md


## Critical-path native acceptance 7c52327be65043b6 - 2026-11-10

S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE authorized startup consumed;
no further startup authorized. Supersedes the active preboot note above.
Native authenticated worker/broker/sealed-input FFprobe PASSED:4300-byte response,
64x64 metadata,duration2000ms; INSPECT_MEDIA and VALIDATE_MEDIA SUCCEEDED.
Full ingestion FAILED at GENERATE_PROXY:MEDIA_ISOLATION_UNAVAILABLE. Production
bridge retained EXECUTOR_FAILED,exit1,signal null,no timeout/cancellation/backstop.
Container exit245,OOMKilled=false; exact FFmpeg cause unresolved because the host
runtime discarded executor stderr before cleanup. No SIGABRT/SIGKILL recurrence;
historical SIGKILL issuer remains unresolved. Kernel/systemd-oomd evidence has no
OOM entries. Do not interpret245 as a proven signal or harmless failure.

Native prerequisites passed:offline artifact/images,host/cgroup/watchdog/broker
readiness,byte/inode enforcement,concurrent container absence,confinement,zero
quota counters and cleanup. Other protected FFmpeg operations and remaining
cancellation/timeout/recovery,authorization-negative and stale-publication gates
NOT RUN. Controller opened its50s correction window,then stopped; no second start.

Postrun correction captures container/CLI exit,CLI signal,OOM,stderr length/hash and
closed diagnostic categories BEFORE cleanup; no unrestricted parser text. Bridge
allows only those typed fields/categories. Security policy and public contracts
unchanged.72 Linux runtime/process regressions plus2 final buffer-snapshot tests,
7 bridge tests and worker typecheck PASS. Simulated Docker/XFS controls in those
local tests are not native acceptance. No exact FFmpeg root-cause fix claimed.

VM actual running timestamps10:40:03.583Z--10:44:43.932Z (280.349s); controller
confirmed TERMINATED after293.766s. Native cleanup clean,zero counters,mount/loop
released,daemon mounts gone,mapping hashes unchanged. Fresh13:57:08.917640Z read-only
verification:TERMINATED,7200sSTOP,no autorestart,key absent,bucket404; original
disk/snapshot/IAM/firewall unchanged. Original units remained masked. Estimated
incremental total aboutUSD0.06 (conservative below0.10,not final billing);0.50 limit.
HEAD/index and96 API/web source hashes preserved; Docker Desktop stopped.
No commit,push,deployment,new Linux environment or additional cloud startup.

Prepared postrun candidate330999565bytes SHA256
7a345e78ccda4c51b1f6157e62034cb66b5760299a1056fb84b71831bc559454.
7host/163application/4executor/2harness bindings and compiled bridge verified;
images unchanged. NOT native-validated; executed controller still pins7ef49a1a...
cloud artifact. Fresh preflight/source binding and new start authorization required.
Evidence:D:/CodexData/clipforge-bridge-native-7c52327be65043b6/.
Remote raw archive41f293f91d3e2a40ea1eb4642e244a36e717bf49c473692964fb26a7ee378472;
consolidated archive4203b9f5873a71bfc0664716ca64d05c5e23a44d226df37e490b73e4f310d447
(154936bytes),retained in Cloud Shell home. Hashes/results observed through console;
archives not downloaded. Next:use the prepared executor diagnostic candidate to
identify proxy exit245 under the same confinement,then complete remaining gates
in a separately authorized bounded run. Do not weaken quotas/sandbox/authentication.

Executed cloud artifact:333133539bytes SHA256
7ef49a1a732bb0c574ebdf2976a0ff0edbc85bb61c70ed943d26907fe10e61c9.
Semantic payload5e4d01ca2e5eb052fc46c6c307c454870fd6b01c6f3dd19d3bc1b12d50e4f48d
matched local verified854851f1... bundle (6785 files); compiledbridge e9d5246f...
bound to current TS3436ef58... . Offline image content unchanged,loaded natively.
Preboot upload333133539bytes committed; restricted CAB download resumed168820736
retained bytes after75s deadline,then full hash passed. Anonymous/list/other-object/
write denied. Wrapper corrected STORAGE_DOWNLOAD_* category and .partial path;
no reupload or startup consumed by preboot correction. Unique upload filenames
prevented accidental reuse of an earlier binding packet. Current Linux sources
synchronized before gate:66 harness+4 diagnostics PASS (earlier stale64 discarded).

Focused commands/evidence (all exact passing counts):
- pnpm exec vitest run tests/unit/native-probe-diagnostics.test.ts:6 preboot,7 postrun.
- pnpm exec tsc -p workers/jobs/tsconfig.json --noEmit:PASS preboot and postrun.
- node --test --test-skip-pattern='exact GCS guest|real Linux assembly|background child'
  tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs
  tests/native/acceptance-readiness.test.cjs:54 PASS,zero skipped.
- python -B -m unittest discover -s tests/native -p test_acceptance_artifact.py:48 PASS.
- Linux sudo python3 -B -m unittest discover -s tests/native -p 'test_acceptance*.py':66 PASS.
- node --test tests/native/acceptance-diagnostics.test.mjs:4 PASS.
- sudo node bridge-roundtrip.mjs:old buffered reader rejected with recorded SIGABRT,
  corrected ControlChannel accepted; static sanitized _enter_buffered_busy evidence.
  Same compiled production invocation,only inactive MediaValidationError stubbed;
  synthetic media,not native parser/security evidence.
- sudo python3 -B -m unittest discover -s postrun-fix/tests/native -p 'test_media_runtime*.py':72 PASS.
- PYTHONPATH=postrun-fix/tests/native python3 -B -m unittest
  test_media_runtime.ExecutorDiagnosticTests:2 PASS on final bytes-snapshot change.
- Windows portable ExecutorDiagnosticTests:2 PASS. Python AST / Node syntax:PASS.

Native precise first failed integrated gate:GENERATE_PROXY,not INSPECT_MEDIA.
Worker durable stages VALIDATE_OBJECT,HASH_SOURCE,INSPECT_MEDIA,VALIDATE_MEDIA all
SUCCEEDED; GENERATE_PROXY FAILED; GENERATE_THUMBNAIL/FINALIZE_MEDIA PENDING. Job
and asset FAILED; valid metadata retained. Fenced response SHA256
c86a8d6e19fe93fea94b97bab0fbc6f1aa3cfe04ea23b705c3ba1dc1bdf1a0b8.
Native executor event35:exit245,Running=false,Pid0,OOMKilled=false; started
10:42:51.282930782Z,finished10:42:51.795460216Z. Host bridge child4783 exited1,
no signal,cancelRequested=false,backstopIssued=false,stdout70bytes,stderr0bytes.
Error preserved as EXECUTOR_FAILED rather than a false null-metadata assertion.
Operation f1e621f4-39ae-463e-86ca-00b35fb84999 cleaned to absence/zero counters.
FFmpeg stderr was collected but discarded by runtime:postrun diagnostic fix now
preserves only closed categories and digest/size in journal and private bridge log.
No guessed FFmpeg/syscall/resource-limit fix and no security weakening.
Controller generic UNEXPECTED_CONTROLLER_ERROR was secondary to this retained
native failure after its correction window; actual cause above remains authoritative.
Recovery/negative gates not executed cannot be inferred from readiness.

Files created:tests/unit/native-probe-diagnostics.test.ts.
Files modified by this task (existing unrelated changes preserved):
workers/jobs/src/native-probe-executor.ts;workers/media-isolation/runtime.py;
scripts/prepare-native-acceptance.py;tests/native/acceptance-diagnostics.mjs;
tests/native/acceptance-diagnostics.test.mjs;tests/native/acceptance-client.mjs;
tests/native/acceptance_guest.py;tests/native/test_acceptance_artifact.py;
tests/native/test_media_runtime.py;tests/native/acceptance-controller.cjs;
tests/native/acceptance-controller.test.cjs;tests/native/acceptance_preflight.py;
tests/native/acceptance_storage.py;tests/native/acceptance_residue.py;
docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
External generated evidence/builds/bundles/scripts remain under the evidence root;
no generated binary or credential added to Git. Local evidence task-files.json,
local-validation.json,postrun-final-artifact.json and final-preservation.json.


## Final FFmpeg recovery cd48c4d3fbde49e3 - 2026-11-10

S2D PARTIAL;Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE startup consumed;no further
startup authorized. Native FFprobe passed again (64x64,2000ms). GENERATE_PROXY
failed:FFmpeg/container/Docker CLI exit245,host bridge exit1,no signal/timeout/
cancellation/OOM flag. Bounded stderr now preserved:372bytes,THREAD_CREATE_FAILED
and RESOURCE_UNAVAILABLE. No codec/path/permission guess:the same pinned-image
proxy command succeeded unconfined in Cloud Shell (42296byte MP4).
Existing seccomp clone(56) denial separately confirmed with errnoEPERM by a real
Linux seccomp-only negative test;no task created. Full Cloud Shell confinement was
LOCAL_CAPABILITY_UNAVAILABLE,not PASS. Native failing syscall and per-executor
pids.events/memory.events were not retained;do not assert those observations.
No sandbox permission was widened. A thread-capable execution-policy decision,
reviewed image and native validation are required before retrying protected FFmpeg.

Passed natively:offline image integrity/loading,FFprobe,quota enforcement/zero
counters,confinement,concurrent absence,host/watchdog/broker readiness and cleanup.
Other FFmpeg,process recovery/cancellation/timeout,authorization-negative matrix
and stale-publication gates NOT RUN. Postrun stricter controller classifier stops
on typed pthread failure instead of opening an unchanged-image correction window:
55 Node+48 Python regressions PASS. Preboot66 Linux+4 Node tests PASS;8 Linux
residue tests PASS after restoring originalLF bytes. Existing image permissions
and application source unchanged;Docker Desktop stayed stopped.

VM14:37:51.443Z--14:42:37.235Z (285.792s);termination confirmed306.813s after
start request. Estimated incrementalUSD0.06 (below0.10 estimate,not final billing).
Fresh14:45:26.116385Z verification:TERMINATED,7200sSTOP/no autorestart,key absent,
bucket404,original disk/snapshot/IAM/firewall unchanged. Original masks preserved;
mount/loop/private-daemon cleanup and quota zero counters passed. HEAD/index and
96 API/web hashes preserved;no commit,push or deployment.
Evidence:D:/CodexData/clipforge-proxy-native-cd48c4d3fbde49e3/.
Native raw ZIP670374710f62fcbc5d092e23c4e2977adeef5884d1aec75937ff24fe45cffddc;
consolidated ZIPc9322ce509bc4556c1cb00a1ce0add94aa2f92bd3158ab1ec2c78354a20fc35d,
135411bytes,retained in Cloud Shell;console-observed,not downloaded.
Next:review narrowly scoped pthread support while retaining process/namespace,
filesystem/network,quota and watchdog protections;rebuild/pin the offline image,
then obtain a fresh bounded-start grant and finish remaining gates. Do not repeat
the unchanged image or silently broaden syscall permissions. Details/changed-file
inventory:docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md.

Executed bundle333134736bytes SHA256
47c86fb5fb7dd0fd1e36f14839ed0d73fdeac17d32b390ae71dc64ad98d30455.
Semantic payload50a8ad24ee3c31babcdc52d148fb1ed4e004c9639d3530e4453559002e7a9706
matched the prepared330999565byte7a345e78... local candidate (6785 files). Exact
runtime/bridge diagnostics were included;executor image f645e4b7eb320591e6e5c4b97de9c852fa36493f21ce8018f9e37822d74a687a unchanged.

Component distinction:executor.py replaces itself using os.execve('/usr/bin/ffmpeg',
fixed compiled argv,closed environment). Native containerState and attached Docker
CLI both245;trusted Python runtime catches EXECUTOR_FAILED and exits1;Node bridge
reports RUNTIME_REJECTED/EXECUTOR_FAILED,exit1,signal null. No numeric reinterpretation
of245 as a signal,errno orOOM. Native stderr372bytes SHA256
21f5f484f4c0f02db45e21ec743e8e0e8a7fccb03063d4d352f273f5784e78a2,
static sanitized categories RESOURCE_UNAVAILABLE,THREAD_CREATE_FAILED. Broker
remained RUNNING;cancelRequested/backstopIssued false;runtime child stderr297bytes
contained the typed executor receipt. Original failure preserved before cleanup.
Worker VALIDATE_OBJECT,HASH_SOURCE,INSPECT_MEDIA,VALIDATE_MEDIA SUCCEEDED;proxy
FAILED;thumbnail/finalization PENDING;metadata present,job/asset FAILED.

P0 checks:fixed '/input/media' and '/scratch/result.mp4';closed proxy contract,
single FFmpeg/codec/filter thread settings,existing memory256MiB/PID16 policy.
The same image/fixture/command in an isolated disposable chroot produced42296bytes
with exit0,demonstrating codec/argv/paths/permissions in that diagnostic context.
That reproduction did not include native XFS/cgroup enforcement. Cloud Shell could
not establish the complete boundary;classified LOCAL_CAPABILITY_UNAVAILABLE and
not repeated or weakened. Temporary chroot/image copies were removed afterward.
Separate unchanged seccomp-only kernel test rejected syscall56 withEPERM;its
CLONE_SIGHAND|CLONE_THREAD request deliberately omittedCLONE_VM so it could never
create a task even without filtering. This proves the installed policy's clone
restriction;it is not a trace of the actual FFmpeg syscall or full native acceptance.
Native OOMKilled=false and kernel/systemd-oomd logs had no OOM entries;post-exit
per-container pressure counters unavailable. No memory/PID increase was guessed.

Security compatibility decision remains pending,not silently implemented:review
pthread-only clone support using the pinned libc's exact thread flags,with fork,
vfork,clone3,namespace and ptrace requests still denied. Keep inherited Landlock/
seccomp/capability restrictions and existing cgroupPID/memory limits. Require real
thread-positive/process-and-namespace-negative coverage plus cleanup/watchdog and
confinement validation before accepting a rebuilt image. General clone allowance,
privileged mode and security-profile disablement are not approved remedies.
RootAGENTS hard boundaries and userP3 prohibition on bypassing sandbox/resource
protections apply. The one-start grant is exhausted;further native execution would
also exceed authorization. No new roadmap phase or architecture decision applied.

Autonomous corrections this task:source/request/latest-clean-session bindings;
unique artifact uploads;portable byte-exact residue fix (WindowsCRLF introduced by
pin editing restored to originalLF,only intended session pin changed);bounded
resumable private staging reused303038464 verified bytes after75s deadline;no
repeat upload. Archived raw evidence and current canonical image cache retained;
only hash-verified older test-owned BF bundle cache removed to recover capacity.
Original VM disk/snapshot and release hashes untouched. Local controller invocation
was corrected to use the existing immutable adapter/core module layout after a
MODULE_NOT_FOUND error;54 actual tests passed before startup. No failed check was
counted as passing. Postrun confirmed pthread failure now returns
EXECUTOR_THREAD_RESOURCE_FAILURE and cannot open a blind correction window;
signal/watchdog/security failures retain stronger precedence. This stricter
classification is locally validated,native-unverified;no executor permission change.

Commands/results:
- node --test --test-skip-pattern='exact GCS guest|real Linux assembly|background child'
  tests/native/acceptance-controller.test.cjs tests/native/acceptance-transport.test.cjs
  tests/native/acceptance-readiness.test.cjs:54 preboot,55 postrun PASS,zero skipped.
- python -B -m unittest discover -s tests/native -p test_acceptance_artifact.py:48 PASS pre/post.
- Linux sudo python3 -B -m unittest discover -s tests/native -p 'test_acceptance*.py':66 PASS.
- node --test tests/native/acceptance-diagnostics.test.mjs:4 PASS.
- Linux sudo python3 -B -m unittest discover -s tests/native -p test_acceptance_residue.py:8 PASS.
  Windows same suite:2 PASS,6 skippedLinux-only;not8 Windows passes.
- Existing compiled production bridge A/B against old buffered/fixed raw reader:
  oldSIGABRT rejected with sanitized diagnostic;fixed accepted. Synthetic media and
  inactive dependency stubbed;not native FFmpeg/security evidence.
- Existing72 Linux runtime/process,7 bridge tests and worker typecheck reused only
  for unchanged source;not rerun/claimed as fresh executions in this task.
- python3 -B check-thread-policy.py:actual Linux seccomp-only clone negative PASS.
Native cleanup:quota byte/inode/boundary counters allused0/hard0,container absence
confirmed,mount unmounted,loop detached,private daemon mounts remaining0,normal
unmount only,mapping hashes unchanged,errors[]. Process recovery tests after the
integrated client were never reached. Correction window expired without replay;
STOP requested before8minute external deadline and TERMINATED within15minutes.
Runtime285.792s;compute estimateUSD0.01064 at previously recordedUSD0.13402284/hour;
total incremental estimateaboutUSD0.06 including staging/transfer,not final billing.

Repository files modified this task (no new repository files):
- tests/native/acceptance-controller.cjs
- tests/native/acceptance-controller.test.cjs
- tests/native/acceptance_preflight.py
- tests/native/acceptance_residue.py
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md
All existing user/worktree/index/API-web formatting changes preserved. External
scripts,packets,logs and receipts are under the evidence root;no binaries,keys or
credentials added toGit. No local Docker start,Linux installation,second VM start,
IAM/firewall change,commit,push or deployment.


## FFmpeg thread compatibility fix - 2026-11-11

FIXED_LOCALLY / READY_FOR_NATIVE_AUTHORIZATION. S2D remainsPARTIAL;Phase3H.3C
PREPARED_NOT_DEPLOYABLE. No new cloud authorization,startup,staging,IAM/firewall
change,deployment,commit or push in this task. Previous native evidence preserved.

Proven local root cause using the exact native baseline image (sourceStore62498b31...
/configf645e4b7...):trusted parent ptrace observed the FFmpeg process executing
clone(56,flags8195840=0x7d0f00) fromld-musl-x86_64.so.1,return-1/errno1(EPERM).
The inner closed seccomp profile denied that syscall. FFmpeg exited245;the tracer
supervisor exited0 after recording the failed child. Neither old nor corrected
trace observedclone3(435). No speculation that245 itself denotes a signal/errno.
Original native VM was not restarted/retraced;this is an exact-image local A/B.
At denial:pids.current2,pids.max16,pids.events max0;memory eventmax/oom/oom_kill0,
peak23.7MB on warm repeat(144MB on cold trace),memory.max256MiB;RLIMIT_NPROC and
RLIMIT_AS unlimited,stack8MiB. This excludes those limits in the reproduction.
Only the executor.py BPF guard changed in the rebuilt root filesystem;all base
layers andFFmpeg/musl binaries remain identical. Corrected trace:4 clone56 calls,
allflags0x7d0f00,all successful,peak6 tasks including the tracer,no limit events.
Actual proxy64x64,2.005s,42296bytes SHA256
878604fa26454efffe47942f432637dc0c5a1cdecd5052cc7ffaafb829095136.

Minimal policy:FFmpeg-only exact lowword0x7d0f00/highword0;namespace,ptrace,process
clone variants,fork/vfork,clone3 andall prior forbidden calls stay denied. Zero
exit signal andrequiredCLONE_VM/SIGHAND/THREAD prevent ordinary process creation.
FFprobe remains on its original filter. No capability addition,privileged mode,
unconfined profile,Landlock disablement,resource increase or input/network change.
Clone3-to-cloneENOSYS fallback evaluated as unnecessary for observed pinned musl;
clone3 remainsEPERM. Decision/inheritance/requalification recorded in existingADR.

Focused evidence:
- python -B -m unittest discover -s tests/native -p test_executor_threads.py:3 PASS.
  Behavioral BPF interpreter checks all64 flag-bit flips,500 deterministic random
  64bit flag values,namespace/process/privileged denial,other512 syscall outcomes,
  x32/non-nativeABI andoriginal no-clone behavior. No native security claim from simulation.
- Original/fixed real ptrace containers:cloneEPERM->successful pthreads with same
  outer Docker policy,UID65534:65534,cap-dropALL,NNP,networknone,readonly root,
  noexec/nosuid/nodev scratch,16PIDs and256MiB. Tracer is not in production image.
- python -B tests/native/local_preflight.py --thread-compatibility-only --artifact
  <evidence>/artifact --executor-image sha256:b5298b4badb340fa46b3c51c146eb223a48f13cd062e362211dcf41d6f64de2d
  --receipt <evidence>/thread-compatibility.json:4 real container cases PASS.
  Proxy success;ordinary pthread success;11 namespace/process/ptrace clone denials;
  clone3EPERM;network/filesystem/input-write denied;PID exhaustion reaches16 with
  pids.events0->1,15 threads reaped andfinalpids1;FFprobe thread creation denied;
  corrupt-media childexit183,no artifact. Supervisor0 records this expected negative.
  Output metadata checker is test-side,not a claim of broker/fenced acceptance.
- sudo-equivalent root/no-capability diagnostic container:
  python3 -B -m unittest discover -s /repo/tests/native -p 'test_media_runtime*.py':
  72 PASS,4.922s. Real POSIX/process/SQLite tests withDocker/XFS mocked. An immediate
  generic inspect assertion was ambiguous after removal;subsequent authoritative
  container inspect confirmed absence. New thread gate uses bounded typed polling.
- python -B -m unittest discover -s tests/native -p test_acceptance_artifact.py:51 PASS.
  Covers replacement archive/source/fixture binding andold/mismatched image/thread
  evidence rejection;missing/failed security cases andmemory-pressure rejection.
- Changed Python AST syntax andsource-bound real thread preflight validation:PASS.
Unchanged SSH/DB/MinIO/worker tests were reused,not broadly rerun or claimed fresh.

Artifact:331004848bytes SHA256
 a99fce2bf4059383d8c1ee54d1a3b361d22d3fc452c0477d87b11aed2a4f1c39
Native classic-store config digest:
 sha256:db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d
Docker Desktop containerd index/store ID:
 sha256:b5298b4badb340fa46b3c51c146eb223a48f13cd062e362211dcf41d6f64de2d
Image archive SHA25675adcd8f064ed20c440f8d81c28051bdbd0db0f14daafe77240aea82d30e934b.
Verified42 image blobs,7host/163application/4executor/2harness source bindings,
fixtures andcompiled bridge. Cached application/dependencies/database images unchanged.
Rebuild used an immutable cached native base plus one COPY ofexecutor.py;the sole
new layer file andits hash were independently checked. No dependency installation
or layer downloads. Initial ID-only FROM resolved as a registry repository andfailed
metadata lookup;corrected to a task-owned local base tag withpull=false/networknone.
The preexisting mutable local executor tag had a different digest andwas not used
as the native baseline. Correct baseline was hash-verified from prior offline archive.
Dockerload ofthe complete new archive succeeded. Target classic-vfs load remains native.
Existing prepare-native-acceptance.py now has an explicit --replacement-executor-image
path requiring actual image source probes,base-layer preservation,source-only overlay,
new immutable image mapping,andunchanged fixture IDs. Default host-only refresh
still rejects changed executor code. No silent reuse of the unchanged image.

Existing portable preflight now runs/requires thread compatibility;its focused
thread-only mode avoids repeating unrelated suites. Cloud preflight requires an
image/archive/source/case-bound receipt andnew manifest policyID. Old receipts
cannot authorize this candidate. Source-bound-preflight.json is local evidence,
NOT cloud authorization. Existing operational controller bundle pin/source-request
remain the last executed grant;fresh grant/session/transport/pin/infra/STOP checks
must bind this new artifact before any future start.

Docker session17.82minutes,thenDesktop fully stopped(no desktop/backend processes).
All test-owned containers absent;only test-owned containers removed. Existing named
volumes/data/unrelated containers retained;no prune/down-v/WSL shutdown/persistent
Docker settings change. Independent bounded local stop helper retired after stop.
No cloud operations/cost. Source/index/HEAD/API-web hashes preserved.

Remaining native-only gates:new image classic-vfs loading under isolated daemon,
real worker/mTLS/DB/sealed input->FFprobe/protectedFFmpeg paths,actualXFS quota
reclamation after multithread death,cancellation/timeout/watchdog/cgroup fallback,
authorization negatives,recovery,stale fencing andsafe publication. No overallPASS.
Next explicit grant:ONE clipforge-staging startup,12min nativeSTOP,externalSTOP
by8min,confirmedTERMINATED by15min,USD0.50 ceiling,noautorestart;temporaryOSLogin
andprivateGCS staging usingexistingpermissions. Keep original units masked and
infrastructure unchanged;disposable daemon only. No deployment authority requested.

Evidence:D:/CodexData/clipforge-thread-compat-dc5bb552bc5d4511/.
Key receipts:old-trace-final.json,fixed-trace.json,thread-compatibility.json,
linux-runtime-tests.log,thread-policy-unit.log,artifact-regressions.log,
artifact-verification.json,source-bound-preflight.json,docker-cleanup.json.
Files created:tests/native/trace_executor_threads.py;tests/native/test_executor_threads.py;
tests/native/executor_thread_checks.py;tests/native/run_executor_operation.py.
Files modified:workers/media-isolation/executor.py;scripts/prepare-native-acceptance.py;
tests/native/media_operation_gate.py;tests/native/local_preflight.py;
tests/native/acceptance_preflight.py;tests/native/test_acceptance_artifact.py;
docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md;
docs/SECURITY_MEDIA_ISOLATION_ADR.md. No generated binaries/credentials added toGit.


## Native FFmpeg acceptance - 2026-11-11, session 4a1e79c617054a81

S2D PARTIAL; Phase 3H.3C PREPARED_NOT_DEPLOYABLE. One authorized start consumed;
no remaining start authority, deployment, commit, push or daily scheduling.

Actual native results: corrected image classic-vfs/offline loading PASS; authenticated
worker ingestion, confined FFprobe, GENERATE_PROXY and thumbnail PASS (two ready
artifacts). Native thread probe PASS: pthread creation, 11 process/namespace clone
denials, clone3 EPERM, filesystem/network/sealed-input denials, pids.max16 exhaustion
(max events0->1), 15 threads reaped/final PID1. Real XFS byte/inode rejection,
concurrent container-removal authoritative absence, zero quota counters, original
service masks, target readiness and safe mount/loop/private-daemon cleanup PASS.
No unexpected registry access was required. No SIGKILL/OOM recurred; historical
SIGKILL origin remains unresolved.

IMPORTANT resource scope: the inherited acceptance_guest.py configured536870912
bytes, not the approved268435456. Preflight missed this discrepancy. Native proxy
success is at512MiB/PID16; native256MiB compatibility is NOT accepted. Local prior
image tests at256MiB remain valid local evidence only. The harness now derives
256MiB/16PID policy explicitly; a regression verifies real production Docker argument
construction, and the acceptance predicate rejects a512MiB target result. No
production seccomp/image/permission change was made during this task.

Remaining-gate failure: nativeClientFailure stage NATIVE_AUDIO_AND_WINDOW,
code NATIVE_CLIENT_CHECK_FAILED, reason/actual/expected null. The ingestion checkpoint
was SUCCEEDED with every stage including proxy/thumbnail/finalization SUCCEEDED.
The original client catch discarded non-assertion error type/message. Source diagnosis
found audio processingJob.create omitted schema-required input. Real local Prisma
reproduced PrismaClientValidationError: Argument `input` is missing, before connecting
to a database. This is a reproducible acceptance-fixture defect; the original native
exception text was not retained. Audio/window execution was not established. Later
clip/reframe/composition/enhanced-composition/clip-edit/import, broker authorization
negatives, cancellation/recovery, stale fencing and publication gates were NOT RUN.
The controller completed cleanup and STOP; no second startup or unchanged replay.

Local corrections: shared synthetic audio fixture includes input:{}, explicit audio
fixture/extract/artifact/window stages, fixed allowlisted error-class/missing-field
diagnostics (no raw Prisma requests/messages), fixture dependency bound into refresh
and full bundles. Targeted real-Prisma tests distinguish old pre-connection validation
failure from corrected data reaching the deliberately unavailable loopback DB(P1001).
This is not a successful database integration test. Actual bundled media contains
H264/AAC,2s; fixture bytes unchanged. Resource correction described above is native
pending. The same immutable executor image remains in the corrected candidate.

Preboot validation: Linux71(53 artifact+10 storage+8 residue), Node controller36,
Node diagnostics4 PASS. Transport tests now execute their actual POSIX shell/Python
paths in isolated temporary host directories on Linux, preserving existing Docker
branches elsewhere. Initial Windows/CloudShell Docker-image prerequisites prevented
two test branches; corrected Linux36/36 passed without starting local Docker.
Postrun: python -B -m unittest discover -s tests/native -p test_acceptance_artifact.py
54/54 PASS; Node acceptance-predicate name-filter2/2 PASS; node --test
 tests/native/acceptance-diagnostics.test.mjs5/5 PASS; pnpm exec tsx --test
 tests/native/acceptance-fixtures.test.ts2/2 PASS. These postrun checks are portable,
not native acceptance. No unaffected full suite or local Docker rerun.

Transfer/preflight: image delta reconstructed from hash-verified existing cache;
complete source-bound payload and exact new image archive verified before boot.
Storage reserve recovered from verified redundant test cache/chunks; original raw
native archives retained. Private333140262-byte GCS object fully downloaded/hash
verified; anonymous/list/other-object/write negatives PASS. Existing IAM permission,
original disk/snapshot/IAM/firewall/IAP/mask and watchdog/readiness checks passed.
Executed cloud bundle SHA256
b5256405d513a4884e9523483652b02cfff9fc530e7eb4ba35793cf5d7b382cf.
Image sha256:db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d.
Postrun corrected local bundle331007507bytes SHA256
747556f0b3c5d4e9f623fdaeebae41bc6d79cdc98f8b8f08440e35c09399755c;
165 application source hashes,4 harness dependencies, fixtures and image archive
verified. Updated guest driver is paired separately in postrun-source-bound.json.
Operational controller still binds the executed bundle; refresh grant/session/pins
and retained latest-boot preflight evidence before a future run. Not cloud-ready or
an authorization renewal.

VM start2026-11-11T04:51:16.898Z; stop04:55:15.015Z; runtime238.117s.
Independent supervisor confirmed TERMINATED04:55:17.426Z,266.575s from request.
Estimated total incremental USD0.06, below0.50 ceiling; estimate, not an invoice.
Native cleanup: cleaned=true/errors=[], original mappings unchanged, normal unmount,
loop detached, private-daemon mount released/mountsRemaining0. Fresh read-only
verification04:56:33Z:TERMINATED,7200sSTOP/no automatic restart,keyAbsent/bucketAbsent.
Original disk8575457467158465070 and snapshot6228353909720123868 preserved;
IAM b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50 and
firewall1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe unchanged.
Outer VM termination confirmed independently of failed inner verifier fields.
HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88, exact index and96 API/web file hashes
preserved; Docker Desktop/backend processes absent. No commit/push/deployment.

Evidence: D:/CodexData/clipforge-native-ffmpeg-4a1e79c617054a81/.
Local: native-observations.json, postrun-source-bound.json, postrun-artifact-tests.log,
postrun-controller-tests.log, postrun-acceptance_guest.py, vm-stopped.png.
Full machine evidence remains in Cloud Shell ~/native-acceptance-evidence-
4a1e79c617054a81.zip(131943bytes), SHA256
24a6f927c347c6e88143b7bb8e4851948c1fecb7b7a1b905a6958e5c0794c1c1.
Browser download selected a folder despite the file field; cancelled. No local raw
archive is claimed. Retained remote native-result-summary.json and verify-current.log
provide exact cleanup and infrastructure projections.

Files created: tests/native/acceptance-fixtures.mjs;
tests/native/acceptance-fixtures.test.ts.
Files modified: scripts/prepare-native-acceptance.py;
tests/native/acceptance_guest.py; tests/native/acceptance-controller.cjs;
tests/native/acceptance-controller.test.cjs; tests/native/acceptance_preflight.py;
tests/native/acceptance_storage.py; tests/native/acceptance_residue.py;
tests/native/test_acceptance_artifact.py; tests/native/acceptance-client.mjs;
tests/native/acceptance-diagnostics.mjs; tests/native/acceptance-diagnostics.test.mjs;
docs/PROJECT_STATE.md; docs/CODEX_HANDOFF.md; this report.

Next: a fresh explicit single bounded-start grant, then refreshed source/request,
latest stopped-boot evidence, corrected256MiB driver and fixture bundle preflight.
Finish audio/window and remaining protected-media/security/recovery gates. Preserve
all current evidence; do not repeat completed architecture or unrelated tests.


## Native 256 MiB acceptance - 2026-11-11, session 399fe83a3b02b29f

S2D PARTIAL: actual256MiB/PID16 enforcement established; basic composition FAILED
with confirmed cgroup OOM. Phase3H.3C PREPARED_NOT_DEPLOYABLE. ONE start consumed;
no further startup, deployment, commit, push or scheduling authority.

Source-bound preflight: exact guest driver now lives inside the bundle and is bound
by nativeAcceptancePolicy(memory268435456,pids16,driverSha256). Both preflight and
guest reject stale/mismatched drivers. Cloud bundle333160400bytes SHA256
636b6c58fd7d4f3c5f7563bed3d7892cdcbca354a62f7c0eff3226487d0b3d30;
local equivalent331025985bytes SHA256
f5c7f62685fd31100bfc6a04ccc4078359f188ce9a2b2fc35433bd30626ca188;
semantic payload d4c885d4a9a70975099ec27faaa54e8d10eeed1bdfc25201393cfb08173d7a35,
6788 regular files. Executed driver SHA256
8b7577df52871940276016d5b9eb37a5836b5c60fa8f4aaf173461e58b259157.
Image unchanged:sha256:db8a68bf23df5ed3d14ea81ede04521c3aeb5b88522fd4af93108d1b9772496d;
image archive75adcd8f064ed20c440f8d81c28051bdbd0db0f14daafe77240aea82d30e934b.
Audio input:{} fix and unchanged fixture/source identities verified. Complete private
GCS upload/readback, four access negatives, IAM/infra/mask/transport/STOP controls
passed. Resumed partial preboot readback; no VM time spent staging. Guest transfer
333160400bytes completed/hash-verified in5.474s, one attempt. No registry required.

Native PASS, at256MiB/16 tasks: target/cgroup readiness; authenticated worker->mTLS
broker->DB/sealed-input FFprobe; ingestion proxy/thumbnail; canonical audio and
window; derived proxy/thumbnail, clean clip and reframe-frame. URL-import broker/
probe path passed with HTTP download injected (not real provider/SSRF acceptance).
Native pthread/11 process-namespace clone/clone3/network/filesystem/input negatives
passed; PID16 exhaustion/reaping passed. Real XFS byte/inode rejection, zero-counter
reclamation and concurrent removal/authoritative absence passed. These are actual
native results, not the portable mocks.

Exact failure: operation composition, id1aea3c69-5865-4690-9710-fb5cec230925.
Trusted host samples from its authenticated journal cgroup:
 memory.max=268435456;memory.peak=268435456;last memory.current=221519872;
 memory.events max58,oom1,oom_kill1; pids.max16,last pids.current2;39 observations.
All22 observed executor cgroups had256MiB/16 limits. Runtime bridge diagnostic:
originalCause=RUNTIME_REJECTED,runtimeReason=EXECUTOR_FAILED,stage=execute,
containerExitCode137,cliExitCode137,oomKilled=true,bridge exit1/signal null;
cancelRequested=false,backstopIssued=false. Sanitized executor stderr48bytes,
SHA256e0a46db3e7d086b6ed55477f9c8cc5ec4dbe4b6ef804e1372e9a4a6dc5a6b01a.
Client stageDERIVED_MEDIA_WORKERS,reasonMEDIA_ISOLATION_UNAVAILABLE;
outer guest NATIVE_CLIENT_FAILED. This proves an executor cgroup memory kill,
not a clone denial or watchdog/host SIGKILL. Command compiler's composition is
1080x1920, single-threaded. The exact encoder/filter allocation causing the peak
has not been traced; do not assume lookahead/libass is proven responsible.
No memory limit, resolution, quality profile or isolation requirement was relaxed.

NOT RUN: enhanced composition, clip-edit; later certificate/workspace/asset/path/
substitution/corrupt-media negatives; cancellation/watchdog/owner/cgroup-fallback/
open-descriptor recovery; stale-result/publication fencing. Initial authorization
and readiness success does not substitute for those negative/recovery gates.
The controller failed closed and stopped; no second startup or unchanged replay.

Resource sampler captured22 cgroups but reported one OSError with no retained errno.
That observation defect remains separately scoped from proven OOM. Local correction
ignores only removed/dead cgroups and preserves live denial/I/O failures with bounded
errno/type. Unit fault injection covers vanished cgroup versus live permission denial;
this correction is cloud-unverified. Local controller now labels confirmed OOM
EXECUTOR_MEMORY_LIMIT; exit137 alone cannot establish OOM, and host-signal/watchdog
failures retain priority. Original raw verifier UNEXPECTED_FAILURE is preserved.
The portable command runner still had512MiB/64-task limits; corrected to256MiB/16,
with a simulated subprocess-argument regression. Its Docker command-compiler scope
still is not native sandbox/broker evidence. No real Docker rerun is claimed.

Executed checks: preboot Linux unittest test_acceptance*.py74/74, Node controller36,
Node diagnostics5 PASS; prior real-Prisma audio-fixture2 reused with exact source
hashes (not a DB integration test). Postrun python -B -m unittest discover -s
 tests/native -p test_acceptance_artifact.py58/58 PASS; Node name-filter
'confirmed executor OOM|native acceptance requires|complete acceptance requires'
3/3 PASS. No unrelated full suites. Docker Desktop stayed stopped.

VM start06:01:53.166Z;stop06:07:26.070Z,2026-11-11 UTC:332.904s runtime.
Independent TERMINATED confirmation06:07:30.232Z,359.355s from request, before8min.
Estimated incremental USD0.06, not final billing; ceiling0.50. Fresh read-only
verify-current.py PASS:TERMINATED,7200sSTOP/no automatic restart,key/bucket absent;
disk8575457467158465070,snapshot6228353909720123868 unchanged;
IAM b7005afa700146a9e804d8decb975acc8978d211803dd0d0b8c948003b440f50,
firewall1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe unchanged.
Native cleanup cleaned=true/errors=[], original mappings unchanged, normal unmount,
loop detached, private-daemon mountsRemaining0. Services remain masked. HEAD/index
and96 API/web file hashes preserved; no local Docker, commit, push or deployment.

Evidence:D:/CodexData/clipforge-native-256-399fe83a3b02b29f/.
Local native-observations.json, artifact-tests.log, postrun-artifact-tests.log,
postrun-controller-tests.log, postrun-acceptance_guest.py, task-files.json,
vm-stopped.png. Full native archive retained in Cloud Shell home:
native-acceptance-evidence-399fe83a3b02b29f.zip,136209bytes,SHA256
ab43357c86d1b6c795b8e49ddcc518fcd5ecf5611ffdee4edf5a92cf0648fdd2.
Remote native-result-summary.json and verify-current.log preserve complete samples
and fresh infrastructure projections. No local raw archive download is claimed.

Files modified:scripts/prepare-native-acceptance.py;
tests/native/acceptance_guest.py;tests/native/acceptance-controller.cjs;
tests/native/acceptance-controller.test.cjs;tests/native/acceptance_preflight.py;
tests/native/acceptance_storage.py;tests/native/acceptance_residue.py;
tests/native/test_acceptance_artifact.py;tests/native/media_operation_gate.py;
docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;this report. No repository files created.

Next: measure and optimize the existing composition encoder/filter path against
unchanged256MiB/16-task limits in the same image/runtime, then rebuild/pin and validate
all three1080x1920 operations before another native attempt. Essential local Docker
validation needs separate authorization: this task explicitly keeps Desktop stopped.
No blind cloud retry. A future native run additionally needs a fresh bounded-start
grant and refreshed source/request/latest-boot binding. Current postrun diagnostic
changes are not in the executed artifact and require a fresh source-bound bundle.


## Composition memory fix and consolidated checkpoint - 2026-11-11

LOCAL COMPOSITION FIX PASS; S2D PARTIAL; Phase3H.3C PREPARED_NOT_DEPLOYABLE.
No Google Cloud calls/startup, deployment, merge or force-push. Previous native
start grant remains exhausted. Evidence:D:/CodexData/clipforge-composition-870bd065aad5b4a8/.

Cause and minimal correction: real pinned-image FFmpeg execution with the existing
Landlock/seccomp entrypoint reproduced exit137/OOMKilled=true at268435456bytes,
oom_kill1,pids.events.max0,peak6 tasks. Decoder/filter/complex-filter/encoder
threads already1. The512MiB diagnostic reference reported x264 threads1,
lookahead_threads1,rc_lookahead30,CRF21,preset fast,B-frames3,ref2. Its peak was
452980736bytes(original fixture),330534912bytes(recreated clean-clip source).
Changing only rc-lookahead30->8 reduced retained full-resolution frame memory:
180809728bytes in same-image A/B; the rebuilt-image tests below confirm the fix.
This establishes lookahead buffering as the operative memory cause for this repro;
no claim about every allocation on arbitrary media. filter_buffered_frames is not
supported by this pinned FFmpeg build (diagnostic exit8), so it was not used.

The production compiler adds fixed -rc-lookahead8 only for composition,
enhanced-composition and clip-edit. Width1080/height1920,CRF/preset,B-frame/reference
settings,crop,caption filters,audio,thread bounds and file paths remain unchanged.
No caller lookahead override is accepted; no production cap or sandbox changed.
A sequential lossless/raw intermediate would introduce storage/quota and lineage
requirements; one1080x1920YUV420 frame alone is3110400bytes, exceeding the current
2MiB scratch fixture allowance. Bounded encoder buffering avoids that new stage.

Actual new-image production-executor cases at256MiB/16 tasks:
 basic composition180248576bytes;enhanced180744192;clip-edit177897472.
 Six-second1280x720 motion input composed successfully twice:188493824 and188211200.
 Worst measured candidate188493824bytes(179.76MiB),headroom79941632bytes(76.24MiB,
29.78%). All candidate success cases:exit0,zero OOM/PID-limit events,peak tasks<=6.
These are measurements for fast/CRF21 and synthetic fixtures, not a universal
memory guarantee for every allowed source codec/resolution or medium preset.
256MiB is sufficient for the measured release-profile cases; no cap increase proposed.

Output verification:new-image H264/yuv420p1080x1920,AAC48kHz;72 frames/3.008s for
basic/enhanced,48 frames/2.000s fortrimmed edit. Basic/reference512 SSIM0.999926
(threshold0.995);decoded audio PCM identical;captioned frame differs from caption-off
control. Exact binary native clean-clip output was not retained; the source was
recreated from the same640x360/24fps fixture with the production clean-clip compiler.
Caption ASS came from actual production serializers and the same synthetic cues.
Motion input was generated by existing Windows FFmpeg only as trusted synthetic
fixture creation; all constrained candidate execution was in the pinned Linux image.

Security/resource evidence: readonly observer in a separate64MiB cgroup reads only
the created target ID's numeric cgroup files using host-cgroup namespace; target
UID65534,capabilities none,no-new-privileges,network none,readonly root,real image
Landlock/seccomp,256MiB memory+swap and16 tasks unchanged. Candidate immutable image
kernel/proxy/corrupt/FFprobe-thread-denial gate4 cases PASS:ordinary pthreads,
11 namespace/process clone denials,clone3EPERM,network/filesystem/sealed-input denial,
actual PID16 exhaustion/reaping. Composition corrupt input rejected(exit183,no
artifact). Host-requested TERM cancellation produced exit255,not OOM; authoritative
absence and input hashes verified. No local XFS/native broker/watchdog/DB fencing
acceptance is claimed; prior native enforcement is reused only where unchanged.
Windows bind scratch is a local fixture, not XFS/noexec/quota proof.

Image build reused the immutable prior base, no registry pulls/package install:
only media_operations.py overlay. Artifact validator now accepts exactly changed
executor/compiler sources, with strict names/hashes/no extras/duplicates; P3/fonts
remain excluded. Unit8 media compiler+59 artifact tests PASS. New image kernel gate
4 cases PASS; Dockerload of full3-image archive PASS. Source/hash/fixture/image
verification PASS. Native image:
sha256:df7f53bec15ebadfd2aa3742c8a87cd3ee0dff3e3fb891d1aef5f18204e59860
Docker source-store image:
sha256:e8e81196fb8acce4492c85cb6739d41e72c7dce0f641a402501bd6213208f4c7
Offline bundle331029365bytes,SHA256
ade85a6dd4aef6f9bb7f2810af6d6a2ac193982c9a843c44a782e62982a70ede.
Main receipt source-bound-composition.json contains full image-archive hash,case
metrics,quality receipts and source hashes. Raw failed harness attempts are retained;
mountpoint,observer pre-start unlimited readings,fixture trim bounds and analyzer
thread/seek issues were corrected rather than treated as production failures.

Docker operational session14.50minutes; Desktop CLI stopped and processes absent
by17minutes. Independent18-minute cleanup helper retired after stop. All task-owned
containers absent;23 pre-existing containers and existing volumes retained. No
compose down-v,prune,persistent config change,WSL shutdown,new distro/VM or cloud spend.

Release scope: startProjectWorkflowSchema only permits ENHANCED; the project
orchestrator requires enhanced output. Basic is a separate shipped API/dev-UI path
and remains in the recorded release matrix. Disabling basic alone cannot unblock
the current workflow. Keep the composition family as native release blockers;
no reduced feature configuration or partial API/worker bypass was activated.

Consolidated next native plan is appended to CLOUD_E2E_ACCEPTANCE.md: one comprehensive
run of this new image,actual256MiB/PID16 and memory samples,essential isolation/quota
prerequisites,authenticated probe/proxy/audio/clip/reframe,all three portrait paths,
authorization negatives,cancellation/timeout/owner/watchdog/cgroup recovery,stale
fencing and safe publication,zero counters/mount/loop/daemon cleanup. Existing
portable passing evidence is reused; operational grant/latest399fe boot/artifact
pins and preflight must be refreshed after a NEW authorization. No blind retry.

Git checkpoint review:private origin main remainsb81abe652c5a9ab1922bb93d4d6e41b13f987a88.
All264 changed source paths reviewed for generated/binary/sensitive paths and real
key/token patterns;none found.78 API/web formatting files have structural/type and
emitted-code equivalence proofs;9 pre-existing web UI/stylesheet files are kept in
a separate snapshot commit (pure formatting equivalence not asserted). Remaining
S2D/runtime/test/doc source is a third checkpoint,not production release approval.
Use alternate index and local codex/s2d-composition-memory-870bd065 branch so checkout,
original staged entries and user file bytes remain unchanged. Receipt checkpoint.json
records actual commits/bundle after creation. No active repository Git hooks.

PUSH HELD:repository private/admin access and remote state verified; no active webhooks
or deployment-history entries. GitHub CI is main-only; publishing/transfer workflows
manual and staging deployment disabled. However GitHub checks show railway-app and
render integrations. Their external branch/preview autodeploy settings are not
available through GitHub metadata, so a push cannot yet satisfy the explicit
no-deployment condition. Do not assume a codex branch or skip-CI tag disables them.
Preserve reviewed local commits and external Git bundle; verify those services'
branch rules before the already-conditionally-authorized push. No push/merge/deploy.

Files created:tests/native/profile_composition_entry.py;
tests/native/profile_composition_cgroup.py.
Files modified:workers/media-isolation/media_operations.py;
tests/native/test_media_operations.py;scripts/prepare-native-acceptance.py;
tests/native/test_acceptance_artifact.py;docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;
docs/SECURITY_MEDIA_RUNTIME_INTEGRATION.md;docs/CLOUD_E2E_ACCEPTANCE.md.
Checkpoint also preserves existing user/milestone changes; see source-review.json.


## Accelerated readiness confirmation - 2026-11-11

No push:private remote main unchanged;reviewed branch8d6a1b4 and Git bundle verified.
Railway/Render integration suites remain queued;provider branch/preview rules are
not exposed by GitHub metadata and no provider access is configured. Existing
commits preserved;no new commit,merge or deployment.
Native candidate independently reverified offline:image df7f53bec15ebadfd2aa3742c8a87cd3ee0dff3e3fb891d1aef5f18204e59860,
bundle ade85a6dd4aef6f9bb7f2810af6d6a2ac193982c9a843c44a782e62982a70ede,
source/harness/driver256MiB/16-task binding and compiled lookahead8 checks PASS.
Unchanged passing67 units and real-image evidence reused;no unnecessary reruns.
Existing prepare-cloud-e2e.mjs refreshed current artifact and real108.583s fixture
successfully:PREPARED_NOT_DEPLOYABLE,cloudOperations0. Example runtime config is
not deployment-valid;broker TLS keys/routing,current immutable application release,
migration/rollback review and separate deployment authority remain prerequisites.
S2D remains PARTIAL. Corrected native portraits,auth negatives,cancellation/watchdog/
recovery,fencing/publication gates remain. No cloud/Docker startup authorized or run.
Readiness receipts and exact REQUEST_ONLY one-start text:
D:/CodexData/clipforge-final-ready-d6e9ceceb2311e4c/.
Next:request ONE staging start with720s nativeSTOP,externalSTOP480s,TERMINATED900s,
USD0.50,256MiB/16 tasks,temporary OSLogin/privateGCS existing permissions;fresh live
transport/infra/source-request preflight mandatory. No second start or deployment.
Files modified:this report,PROJECT_STATE.md,CODEX_HANDOFF.md,CLOUD_E2E_ACCEPTANCE.md.
Readiness notes remain outside the existing reviewed checkpoint commits.


## Final corrected-image native acceptance - 2026-11-11

S2D NATIVE ACCEPTANCE: PASS. This supersedes the earlier PARTIAL native checkpoint.
ONE authorized start, session abd5fd752a57fa9e; runtimeAccepted/lifecycleAccepted
and independent verifier verificationPassed all true. No second start or deployment.

Exact image: sha256:df7f53bec15ebadfd2aa3742c8a87cd3ee0dff3e3fb891d1aef5f18204e59860.
Cloud bundle: 333163702 bytes, SHA256 9cce6629346ba72f2ed028d9bafbba51c25527a7a200cf38303606306ec5ab2c.
Payload equals local ade85a6d bundle:6788 regular files, semantic SHA256
ce8066695dc89890a5a459ed2a1eb5376866f8c1686e401af1c6587d793abc9e.
Image archive583a8e42 and compiled source/driver/thread-policy hashes verified.
Lookahead8,256MiB,16 tasks; no resource/isolation policy increase.

Actual native PASS: authenticated worker/mTLS/broker/DB/sealed-input FFprobe;
proxy,thumbnail,audio/window,clean clip,reframe,import inspection,basic composition,
enhanced composition and clip-edit. All10 media-operation markers had real
workerChain/jobSucceeded=true. Across33 authenticated cgroups every memory.max
was268435456 and pids.max16; maximum retained memory.peak182030336 bytes(173.60MiB),
zero OOM kills,sampler stopped/errors[]. This is the acceptance fixture scope;
prior local motion/quality receipts remain valid,not a universal workload bound.
Import HTTP download is injected; confined inspection is real. Full product E2E
and arbitrary production-size/codec workloads were not executed here.

Native negatives PASS: outsider certificate,wrong workspace/asset,arbitrary path,
finalized-object substitution,corrupt media(no metadata/artifact),real completed
FFprobe result discarded after durable attempt revocation(no READY artifact).
Real protected FFmpeg publication succeeded in worker jobs. Pthread creation,
11 namespace/process clone denials,clone3 EPERM,PID16 exhaustion/reaping,sealed
input writes,outside filesystem and network restrictions all passed.
Real fault-injection recovery PASS: timeout,cancellation,owner interruption and
cgroup fallback; every PID reaped,container absence and scratch removal proven.
Host-control exit7 diagnostics preserved;held-descriptor QUOTA_NOT_RECLAIMED
injection retained failure until actual zero counters and idempotent retry passed.
XFS byte/inode/boundary/recovery counters used=hard=0;normal unmount,loop detach,
daemon mountsRemaining0,cleanup cleaned=true/errors[],mapping hashes unchanged.
Historical unexplained SIGKILL did not recur;its old cause remains unresolved.

Preboot autonomous corrections: task-only directory0755->0700 to satisfy the
private download guard;existing completed GCS object reused. Full checksum readback
resumed at193986560 bytes;no repeated upload. Anonymous/list/other-object/write
denials passed. Historical4a boot comparison separated from live latest399 binding;
initial rejection and corrected live PASS retained. Authentication refresh used
the existing Cloud Shell account. No authentication or security guard weakened.
Focused commands: sudo -n python3 -B -m unittest discover -s tests/native -p
test_acceptance*.py:77 PASS;node --test acceptance-controller.test.cjs:37 PASS;
node --test tests/native/acceptance-diagnostics.test.mjs:5 PASS. Those37 are local
controller simulations,not native evidence. Windows artifact unit command:59 PASS.
Prior real-image/portable evidence reused unchanged;Docker Desktop stayed stopped.

Provider start2026-11-11T04:37:15.611-08:00;stop04:43:10.465-08:00:
354.854s(5m54.854s). External STOP requested12:42:20.209Z,320.119s after request;
TERMINATED confirmed371.760s after request. Estimated incrementalUSD0.06 including
private staging/transfer,not an invoice;withinUSD0.50. Guest work225.807s.
Native720sSTOP was armed;7200sSTOP restored,automaticRestart=false. Separate
Compute readback12:45:09Z confirmed TERMINATED,key absent,bucket absent and the
original disk/snapshot/IAM/firewall hashes. Original service masks/metadata intact.
Existing verifier terminationConfirmed is a literal false contract;termination is
established by controller observation and the separate Compute readback.

Evidence: D:/CodexData/clipforge-final-native-abd5fd752a57fa9e/native-observations.json;
vm-stopped.png;frozen source/delta/payload/authorization receipts in that directory.
Full raw evidence retained in Cloud Shell:
~/native-acceptance-evidence-abd5fd752a57fa9e.zip
SHA256 e8f7c3f3510dc1a9d3573b429c557ad884c71ea5e3b0f397a07235793516f7d2.
Structured native-result-summary.json and verify-current.log remain under
~/clipforge-native-acceptance-abd5fd752a57fa9e/. Raw ZIP not downloaded locally.
HEAD/index byte-identical,96 API/web hashes and checkpoint branch/bundle preserved.
No commit,push,merge,deployment,scheduling activation or local Docker startup.

Phase3H.3C: PREPARED_NOT_DEPLOYABLE;S2D prerequisite is now met. Next:review current
immutable Web/API/Worker release,migrations/rollback,operator broker TLS/private
routing and obtain separate deployment/E2E authorization. Native grant consumed.

Repository files modified in this task: tests/native/acceptance_preflight.py;
tests/native/acceptance_residue.py;tests/native/acceptance_storage.py;
tests/native/acceptance-controller.cjs;tests/native/acceptance-controller.test.cjs;
docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;this report;docs/CLOUD_E2E_ACCEPTANCE.md.
Code changes are operational authorization/hash/latest-boot bindings only;
production runtime/image unchanged from the verified lookahead8 candidate.
External task-owned files are enumerated in the evidence directory/task-files.json.
