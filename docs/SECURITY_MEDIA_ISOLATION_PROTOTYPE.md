# S2D: local Linux media-isolation prototype

Date: 2026-10-30. Approved source baseline:
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
Original decision: [media-isolation ADR](SECURITY_MEDIA_ISOLATION_ADR.md), preserved.

**Prototype: PARTIAL. Broker security: PARTIAL. Resource isolation: PARTIAL.
Production integration: BLOCKED. Public beta: NOT READY.**

The local tests demonstrate useful boundaries, not a deployable secure parser
service. Production integration is blocked pending an independent watchdog,
persistent output quotas, durable operation identity and native Linux verification.
No application, cloud, release lock, database, authentication or billing behavior
was changed. No AI inference, upload, real customer media, commit or push occurred.

## Architecture and scope

Trusted local test driver -> unprivileged Worker-side test client -> private Unix
domain socket -> trusted broker -> fresh input volume + disposable executor.

The broker runs inside a local Linux container to exercise SO_PEERCRED on Docker
Desktop's Linux kernel. It models, but does not install, the ADR's host broker.
Only this broker and the trusted test-driver/operator have Docker authority.
The Worker-side client and executor have no socket, daemon credential or network.
No TCP listener or host port is published.

The broker requires Linux kernel peer UID 10001, a root-owned socket with group
10001/mode 0660, and an exact protocol. A UID-0 caller was rejected by SO_PEERCRED;
UID 10002 was rejected by filesystem permissions. Privileged host users capable
of impersonating UID 10001 remain trusted. A production peer-credential mapping
must be tested with the actual Worker UID and host user namespaces.

Inputs are a fixed operator-approved, one-second mono 16 kHz PCM WAV (32,044 bytes)
and its SHA-256. A caller cannot submit paths, commands, images, mounts or network
options. Broker-generated identifiers scope resources to a random test session.
The broker opens the fixed source with O_NOFOLLOW, checks regular-file type and
64 KiB maximum, copies the bytes, verifies the expected hash and populates a fresh
per-operation input volume. The never-started helper used for volume population
does not parse media. Executor input is mounted read-only. A real symlink at the
source location was rejected before executor creation. The original fixture's
bytes were verified unchanged.

The executor runs only fixed probe/inspection/resource-test operations. These
diagnostic operations are experimental, not production RPC capabilities. FFprobe
uses local-file protocol only and returns JSON plus observed SHA-256. No FFmpeg
operation or full render was necessary for this bounded probe experiment.

Limits: one active operation, eight connection threads, 4096-byte requests, 128
accepted nonces per broker lifetime, 64 KiB per stdout/stderr stream, four-second
execution deadline. Simultaneous work is rejected BUSY; accepted nonces are
recorded while holding the operation lock. Cancellation/status use the same peer
authentication and an active operation nonce. No identity is accepted from JSON.

Executor policy: immutable local image ID; non-root UID/GID 10001; readonly root;
no network; all capabilities dropped; no-new-privileges; Docker default seccomp;
0.5 CPU; 96 MiB memory with memory-swap equal to memory; 16 PIDs; 8 MiB noexec,
nosuid,nodev tmpfs scratch; 1 MiB shared-memory tmpfs; restart=no; log-driver=none.
No application secrets, model volumes, host home or source tree is mounted.
The fixed image environment is not an inherited application environment.

## Security acceptance gates

| Requirement | Result | Evidence / remaining gate |
|---|---|---|
| Broker authentication | PASS locally | SO_PEERCRED rejects root; filesystem ACL rejects another UID. Actual production UID mapping untested. |
| Operation allowlist | PASS | Invalid op, command, image, mount, network and caller-path fields rejected; hash mismatch and oversized request rejected. |
| No Docker socket in Worker/executor | PASS | Worker-side check and executor filesystem inspection. Trusted driver/broker retain daemon authority. |
| No executor secrets | PASS within fixture | Synthetic broker-only canary absent from client/executor environment; no application env supplied. No real secret used. |
| No executor network | PASS locally | Only loopback interface, network=none; connection to documentation-only address 192.0.2.1 fails. No external target attacked. IPv6-specific and metadata-address probes NOT_TESTED. |
| Restricted filesystem | PASS within fixture | Root/input writes denied, exact readonly volume, actual source symlink rejected, source hash preserved. General output-artifact FD validation NOT_TESTED. |
| CPU/memory/PID enforcement | PASS locally | Effective cgroup values; busy-loop CPU bound, actual memory OOM and PID EAGAIN. |
| Disk quota behavior established | PARTIAL | Actual 8 MiB scratch tmpfs ENOSPC, not application accounting. Persistent render-output/inode quota NOT_TESTED and not configured. |
| Deadline and cancellation | PARTIAL | Running broker kills executor/process tree; cancellation and stdout overflow tested. Docker control calls have their own bounded timeouts; independent watchdog missing. |
| Orphan cleanup | PARTIAL | Broker crash + restart reconciles session-owned resources. No guarantee of cleanup while broker remains down. |
| Safe retry/idempotency design | PARTIAL | Sequential duplicate nonce rejected; no durable nonce state across restart. Production DB/credit adapter is design only. |
| Acceptable staging overhead | PARTIAL | Measured tiny probe is inexpensive, but no cloud-equivalent CPU/RAM/render proof. |

Ordinary containers share the Linux kernel. Seccomp/capabilities do not provide
VM-grade isolation or prove resistance to kernel vulnerabilities. Rootful Docker
authority makes broker compromise host-critical. The prototype image includes
Docker CLI and Python for reuse across test roles; a production executor must be
split into a smaller independently reviewed/pinned image. APK package selection
is not fully reproducibly locked even though base digest and tested image ID are.

## Disk boundary and limitations

The scratch test writes until the kernel rejects the write with ENOSPC after
8,388,608 bytes. This is a real mount-enforced limit; no free-space heuristic or
application-side counter stops that test. Tmpfs consumes RAM and is unsuitable
for large media output on the proposed 16 GiB host. /dev/shm is separately bounded.
Input volumes contain only a verified <=64 KiB synthetic fixture in this protocol;
they do not establish a hard quota for arbitrary production inputs or outputs.

No storage-opt support, project quota, inode quota, host repartitioning or Docker
global-setting change was attempted. Disk quota is therefore **PARTIAL**, with a
mandatory persistent filesystem-quota gate before rendering or customer inputs.
No unlimited render-output fallback was introduced.

## Executed commands and evidence

```powershell
docker info --format '{{.OSType}} {{.NCPU}} {{.MemTotal}}'
docker system df
docker build --pull=false -t clipforge-s2d-prototype:local prototypes/media-isolation
python prototypes/media-isolation/run.py
python -m py_compile prototypes/media-isolation/broker.py prototypes/media-isolation/executor.py prototypes/media-isolation/client_tests.py prototypes/media-isolation/run.py
git diff --check
```

The driver produces ignored `.deploy-test-media-isolation/results.json`, build
logs, failure receipts, synthetic fixtures and a preservation inventory. Its
finally cleanup removes only its own random session-labelled containers/volumes.
The local prototype image is retained for inspection; no image was published.

Initial failures were preserved, not counted as passing:

1. Startup reconciliation initially selected its own broker. Selector narrowed
   to generated operation resources, preserving broker/socket/fixture resources.
2. Cancellation test's competing probe could acquire the slot first. Added a
   peer-authenticated status request to observe the intended active operation.
   Execution cancellation was also hardened against a start/kill timing race.
3. Fixture-driver expansion initially exceeded Windows command-line length;
   replaced the long hex argument with a fixed tiny WAV header + zero samples.

The final suite retains assertions for these cases. A passing test group can
contain several assertions; totals below are test groups, not invented assertion
counts. Existing application unit/integration/browser suites were not rerun:
production code and dependency lockfiles were unchanged.

## Proposed durable integration (not implemented)

Existing `workers/jobs/src/media-services.ts:138-209` heartbeats the fenced current
attempt, aborts on ownership loss, and polls cancellation. The future adapter must
leave those timers running during broker waits and forward AbortSignal to an
authenticated cancellation request. `ownsValidClaim` must still fence publication.
`packages/queue/src/index.ts` sets queue delivery attempts=1; existing durable
application retry policy must remain authoritative, with no broker auto-retry.

| Broker outcome | Future Worker behavior, preserving current contracts |
|---|---|
| Valid probe + source identity | Validate metadata using existing rules; re-check current attempt before persisting metadata. |
| Source mismatch/invalid media | Existing integrity/validation rejection; never commit success. |
| BUSY/unavailable/crash/timeout/OOM/output overflow | Typed internal execution failure mapped to existing stage failure/retry policy; no extra retry counter or hidden render fallback. |
| Cancellation/lease loss | Cancel executor, discard outputs; existing cancel/stale-claim handling remains authoritative. |
| Completion after ownership lost | Ignore/discard; no S3 publication, successful stage or credit mutation. |
| Lost response after completion | Durable operation identity/result ledger needed before reconnection/retry can be safe. In-memory prototype nonce set is insufficient. |

Finalized input must preserve frozen storage size/ETag and any existing checksum,
then compute canonical SHA-256 from the exact downloaded bytes; the broker checks
that sealed copy. Do not require a checksum absent in historical first-ingestion
records or mutate/backfill them in the adapter. Rendering requires sealed output,
stop/reap before inspection, no-follow regular-file checks, another isolated probe,
hash/size verification and existing S3/DB/credit fences. None was implemented here.

No credit accounting is performed by the broker. Internal/customer entitlements,
workspace authorization, stage success and ledger idempotency remain in trusted
application code. Broker restarts must not mint a fresh billable operation.

## Next milestone and rollback

Smallest next change is **local prototype hardening**, not production integration:
independent host watchdog, persistent output quota proof, durable operation
registry, structured output validation, and actual Worker UID mapping on native
Linux. Then separately review a probe-only video-engine adapter plus Worker
dependency injection, with existing heartbeat/cancel tests and no direct-parser
fallback for untrusted traffic. No API/event/schema change is authorized here.

Expected later image changes: Worker and new minimal executor; separately deployed
host broker/watchdog/policies. API only if its actual runtime dependency closure
changes; Web/migrate do not need S2D-specific rebuilds. Earlier dependency-security
release requirements remain separate; existing image locks are untouched.

Rollback: stop new admission, cancel/reap owned operations, preserve DB/S3/queue
state, restore reviewed paired Worker/broker/executor versions. Do not revert to
in-process parsing while admitting untrusted media; no database down-migration or
retry-counter manipulation. The current experiment has no production integration
to roll back: remove its dedicated source files only after review, or keep them
for further authorized local hardening.

## Preservation and exact project files

The 22 older dirty files plus the original ADR (23 pre-existing dirty paths) were
hashed before work and verified unchanged. An ignored inventory also records
841,404 Git-enumerated ignored paths; Windows long-path traversal warnings mean
that inventory is not a completeness/integrity certificate for ignored trees.
No ignored historical evidence was deliberately altered; new evidence uses a
dedicated `.deploy-test-media-isolation/` directory. Release-lock hashes are
checked separately. No staging container or volume was started, stopped or pruned.

Added only:

- `prototypes/media-isolation/Dockerfile`
- `prototypes/media-isolation/broker.py`
- `prototypes/media-isolation/executor.py`
- `prototypes/media-isolation/client_tests.py`
- `prototypes/media-isolation/run.py`
- `prototypes/media-isolation/README.md`
- `docs/SECURITY_MEDIA_ISOLATION_PROTOTYPE.md`

Original ADR and all application/deployment files remain unchanged. Separate
approval is required for further implementation, commits, publication or deployment.

## Final measured run and receipts

Final test session: `571ac02dd9bf4d71`. Local immutable executor image:
`sha256:eb3380ec1b7cb4b8bd7d1bee10be834cf70cc80ecffc70271ba16939c95ac1eb`. Architecture Linux AMD64.

**17 test groups passed, 0 failed, 0 skipped in the final consolidated run.**
Five actual FFprobe operations are included in the repeated-probe group.

| Measurement (five probes) | Minimum | Median | Maximum |
|---|---:|---:|---:|
| Broker round trip (s) | 0.8525 | 0.8926 | 1.0297 |
| Seal/create setup (s) | 0.3335 | 0.3506 | 0.4425 |
| Start/attach/execution (s) | 0.4268 | 0.4643 | 0.5306 |
| FFprobe call (s) | 0.0915 | 0.0941 | 0.1020 |
| Executor cgroup memory peak (MiB) | 19.9219 | 20.0898 | 20.2266 |
| Probe scratch bytes | 0.0000 | 0.0000 | 0.0000 |

Observed cleanup samples: n=16; min/median/max 0.0403s/0.0798s/0.1216s.
Setup includes sealing and Docker create; execution includes start/attach overhead, not just FFprobe. Round trip also includes cleanup. These are separate elapsed intervals, not additive independent throughput measurements. CPU consumption from cgroup cpu.stat is retained per probe in the ignored receipt.

The CPU-busy test consumed 1.0044 CPU seconds in 2 wall seconds under a 0.5 CPU quota. The memory test returned OOMKilled=true and failure; PID exhaustion returned EAGAIN at the configured limit. Scratch exhaustion returned ENOSPC at exactly 8,388,608 bytes.

| Executed group | Result |
|---|---|
| `peercred_root_rejected` | PASS |
| `socket_filesystem_acl_rejected` | PASS |
| `worker_has_no_socket_or_secret` | PASS |
| `closed_protocol_and_identity` | PASS |
| `authorized_probe_repeated_identity_and_replay` | PASS |
| `effective_executor_identity_network_secrets_cgroup_seccomp` | PASS |
| `hard_tmpfs_disk_exhaustion` | PASS |
| `pid_limit_enforced` | PASS |
| `memory_limit_enforced` | PASS |
| `cpu_quota_enforced` | PASS |
| `hard_deadline_and_process_tree` | PASS |
| `stdout_overflow_terminated_and_response_bounded` | PASS |
| `bounded_concurrency_and_authorized_cancellation` | PASS |
| `actual_source_symlink_rejected_before_executor` | PASS |
| `original_finalized_fixture_bytes_preserved` | PASS |
| `broker_crash_startup_orphan_reconciliation` | PASS |
| `forced_executor_termination_reports_failure` | PASS |

Final cleanup: **zero session containers and volumes remaining**, no cleanup errors. A label-filtered inventory across all prototype sessions was also checked. The local image/build cache and ignored synthetic evidence remain; no unrelated prune occurred.

The stdout-flood expansion initially failed: stopping its reader at the capture ceiling blocked Docker attach backpressure and delayed termination/removal. The following source-symlink request observed the still-busy broker. Only that session broker was killed; its executor then disappeared and session volumes were removed. The correction continuously drains/discards beyond the bounded buffer while terminating the executor. Final flood, timeout, cancellation and cleanup tests all passed. This failure reinforces the independent-watchdog requirement rather than proving crash-safe deadlines.

Host at initial preflight: Docker Desktop Linux, 12 CPUs, 12,455,653,376 bytes allocated; approximately 5.8 GiB Windows physical RAM free and 49.8 GiB C: free. No pre-existing containers were running. Windows free memory later measured approximately 2 GiB; no AI work was attempted. These are not measurements of the proposed 4-vCPU/16-GiB complete cloud stack. No host-wide sustained memory benchmark, render throughput, cold image pull cost or cloud performance equivalence is claimed.

For this tiny fixture, roughly one-second total probe round trip supports further local work. It does not establish acceptable full-pipeline latency or 3 GiB host headroom. Broker peak RAM and aggregate host peaks were not continuously sampled; configured caps are not substituted for those missing measurements. Bounded concurrency was tested as one active operation plus BUSY rejection, not a multi-job throughput test.

Additional verification: Python compile checks PASS; git diff --check PASS; Gitleaks 8.30.1 on prototype source and this report PASS. Application unit/integration/browser suites NOT RUN. No staged changes or new commits. The final source is experimental only.

## S2D-P2 current-status addendum

The P1 report above remains historical evidence. See [S2D-P2 results](SECURITY_MEDIA_ISOLATION_P2.md) for the current hardening state: 28 runtime groups passed, including all original 17. Independent watchdog and prototype durable identity passed their local acceptance. Persistent byte/inode quotas are BLOCKED locally; overall required-output prototype and production integration remain BLOCKED. No production adapter, cloud operation, commit or publication occurred. The original ADR is unchanged.
