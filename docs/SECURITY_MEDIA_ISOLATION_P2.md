# S2D-P2: watchdog, persistent quotas and durable operation identity

Date: 2026-10-30. Local base:
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
Decision references: [ADR](SECURITY_MEDIA_ISOLATION_ADR.md),
[historical P1 prototype](SECURITY_MEDIA_ISOLATION_PROTOTYPE.md).

## Result

| Gate | Classification | Meaning |
|---|---|---|
| Independent watchdog | PASS, local tested scope | Separate Docker-supervised process survived broker death; deadline, stall and restart recovery executed. Subject to responsive host/daemon and scheduling delays below. |
| Persistent byte quota | BLOCKED locally | Requested 8 MiB storage option accepted but 12 MiB written without rejection. No reliable per-operation output volume quota demonstrated. |
| Persistent inode quota | BLOCKED locally | An inodes=32 option accepted but 128 files created. Shared ext4 volume reports host-wide inode supply, not a per-operation limit. |
| Durable operation identity | PASS, prototype scope | SQLite transactional identity, peer UID, input/policy/deadlines/container/outcome/output hashes; replay protection survives broker restart. |
| Overall prototype | BLOCKED for required persistent-output boundary | Other local hardening tests pass; do not treat unsupported quotas as mitigated by accounting or cleanup. |
| Production integration | BLOCKED | Native Linux quota and host-security verification required before a production adapter. Public beta remains NOT READY. |

No production Worker/API/Prisma/queue code, deployment configuration or release lock
was changed. No cloud, protected database, Stripe, AI, image publication, Git commit
or push operation occurred. Temporary image builds and synthetic fixtures were
local only. Original P1 evidence is preserved; P2 evidence has its own ignored
`.deploy-test-media-isolation-p2/` directory.

## Architecture and trust boundary

The fixed, authenticated Worker-side client protocol remains intact. Linux
SO_PEERCRED and the root-owned Unix socket require UID/GID 10001. No client-
supplied commands, image names, container options, host paths or mounts are valid.
Executor policy remains non-root, network=none, readonly root/input, no secrets,
no Docker socket, cap-drop ALL, no-new-privileges, default seccomp, 0.5 CPU,
96 MiB RAM/no additional swap, 16 PIDs, 8 MiB tmpfs scratch and 1 MiB shared memory.
Original tests execute these boundaries rather than infer them from configuration.

New watchdog: a separate container/PID namespace using Docker's unless-stopped
restart supervision. It does not share broker process lifetime, client RPC socket
or input mounts. It has no TCP ingress, readonly root, cap-drop ALL, no-new-
privileges, 128 MiB memory, 0.5 CPU, 32 PIDs, and only the trusted journal volume
plus Docker daemon socket. Broker and watchdog are both privileged trusted control
components through daemon access; neither is an untrusted media executor. No
SYS_ADMIN, privileged mode, host filesystem mount or Docker setting was enabled.

This is real fail-stop independence: tests kill or pause the broker and observe
the watchdog remove the executor before the broker is restarted/unpaused. It is
not independence from a compromised privileged broker, failed Docker daemon,
shared host kernel, or failed metadata disk. A malicious daemon-authorized broker
can interfere with the watchdog; rootful Docker authority remains host-critical.
No claim of complete kernel isolation is made.

## Durable journal and race handling

`operations.py` owns a prototype-only SQLite database on a fresh named volume.
WAL mode, synchronous=FULL and BEGIN IMMEDIATE transactions serialize reservation,
cancellation and terminal compare-and-set updates. This is not ClipForge
PostgreSQL, Prisma or BullMQ. State is never mounted in Worker-side client or
executor containers. It persists across broker/watchdog container replacement
within the session and is exported before the temporary volume is removed.

Each record contains:

- Broker-generated 128-bit operation ID, unique client nonce and verified peer UID.
- Session ID; immutable approved fixture identity/SHA-256 and input size bound.
- Immutable resource-policy JSON for broker-submitted operations.
- Creation, absolute deadline and heartbeat timestamps.
- Immutable broker container ID, expected executor name and registered container ID.
- RESERVED/RUNNING/terminal state, cancellation intent, terminal reason,
  serialized bounded response, output JSON hash/size and reconciliation marker.

The session caps records at 128. Repeated cancellation does not append duplicate
intent events. Duplicate nonces reject as REPLAY after broker restart; concurrent
submissions create one record/one execution. This prototype intentionally rejects
duplicates instead of offering an automatic retry/reconnection feature.

The broker's execution timer remains four seconds. The independent journal
deadline is eight seconds from reservation, including setup, and is not reset by
restart. Heartbeat staleness (>2.5 seconds), missing broker, cancellation, missing
executor, or deadline expiry produces a terminal failure/cancellation. Terminal
compare-and-set prevents a late broker success overwriting watchdog failure.
Cancellation committed before successful completion prevents success/output commit.
Successful output identity hashes the returned JSON; it is not a rendered artifact
or proof of arbitrary media schema/codec safety.

The watchdog requires BOTH the trusted record and exact container name, image ID,
operation/session labels and registered container ID (where present). It uses
generated names plus labels/image during the create/register crash window.
Helper containers and input volumes have independently checked ownership. Labels
or name prefixes alone never authorize deletion. An intentionally mismatched
record was quarantined as OWNERSHIP_MISMATCH while its unrelated fixture container
continued running. Its reconciliation marker means handled/quarantined, not that
the unowned object was deleted.

Broker-only RESERVED records without executors terminate as ABANDONED if the broker
is gone. Unknown objects with no trustworthy record are not deleted automatically.
Full SQLite corruption, host power loss, clock rollback, disk-full recovery and
daemon restart were NOT_TESTED. SQLite durability settings are not substituted for
those missing tests or a production operation registry design.

## Actual persistent quota investigation

Engine: Docker Desktop Linux, Docker 29.8.0, storage driver `overlayfs`,
`io.containerd.snapshotter.v1`. Ordinary named-volume mount inspection showed
`/dev/sdd`, ext4, `rw,relatime`, with about 926,615,996 KiB available and 65,467,804
available inodes at that observation. These are shared virtual filesystem totals;
they are not dedicated allocation or Windows physical capacity guarantees.

Tests used only disposable objects:

| Test | Observed | Disposition |
|---|---|---|
| docker create --storage-opt size=8m | Exit 0 | Acceptance of an option is not evidence of enforcement. |
| Actual bounded write with size=8m | 12,582,912 bytes written; no ENOSPC/EDQUOT | No 8 MiB enforcement observed. Test stopped at 12 MiB. |
| --storage-opt inodes=32 | 128 empty files created; no quota error | No 32-inode enforcement observed. This is not proof that inodes is a documented supported option. |
| Ordinary persistent volume | Shared ext4 mount and host-wide capacity/inodes | No demonstrated project quota or per-operation volume limit. |
| Existing hardened executor tmpfs | Original actual ENOSPC at 8,388,608 bytes, rerun PASS | RAM-backed scratch only; not persistent rendering output. |

Root-layer options cannot be assumed to bound named/bind-mounted outputs even on
a driver supporting them. Post-write size checks, available-space tests, input
byte ceilings, record caps and cleanup are not hard filesystem quotas. Persistent
quota/inode exhaustion was NOT demonstrated: bounded probes crossed their requested
limits without exhausting the shared host filesystem. No unbounded write or inode
exhaustion test was attempted.

Stopped quota exploration at this boundary. No repartitioning, new mount privilege,
loop mount, filesystem repair, storage-driver replacement, Docker Desktop setting
or existing-volume change was attempted. There is no unlimited rendering-output
fallback. Temporary quota-test containers/volumes were removed.

## Executed tests and commands

```powershell
docker info --format '{{json .Driver}} {{json .DriverStatus}} {{json .OSType}} {{.MemTotal}}'
docker build --pull=false -t clipforge-s2d-prototype:local prototypes/media-isolation
python prototypes/media-isolation/run.py
```

Quota probes were bounded Python subprocess drivers using Docker create/run with
the exact options above; raw sanitized results are in
`.deploy-test-media-isolation-p2/quota-capabilities.json`. They used the immutable
local image ID, network=none, cap-drop ALL, small memory/PID limits, at most 12 MiB
writes and 128 empty files. File-system mount/df inspection required no extra
capabilities. No Docker daemon or unrelated process was restarted.

Final runtime results and resource observations follow below. All 17 original
prototype groups were rerun, not carried forward as historical PASS. Additional
watchdog tests use synthetic wait processes or explicitly identified trusted
record fixtures; none performs inference or production processing. The absolute
deadline fixture supplies a live broker identity and future heartbeat so the
broker's four-second timer/stall rule cannot mask the watchdog deadline test.

Earlier bounded execution failures are retained in P2 receipts:

1. The forced-termination test reused an earlier operation nonce after broker
   restart. Durable replay protection correctly rejected it. The independent
   forced-termination scenario now uses a fresh nonce; replay assertions remain.
2. Diagnostic `docker exec python -c` queries lacked the prototype module working
   directory. Fixed those test queries to use `/opt/prototype`; no authentication
   guard was disabled. Evidence export now also runs on assertion failure before
   session resource removal where the journal is still available.

A failed setup/query did not count as completed new acceptance. No failed security
assertion was removed. Runtime limits and the original isolation assertions remain.
Application unit/integration/browser suites were NOT_RUN because no application
source or dependency changed. Python AST syntax validation, Gitleaks and diff/
preservation checks are reported separately from Docker runtime tests.

## Native Linux verification and next milestone

Next milestone: **separately authorized native Linux quota/host verification**,
not a production adapter. No cloud restart or provisioning is authorized by this
report. Use a disposable approved native Linux test host and a filesystem already
known to support operator-managed project byte AND inode quotas, or seek explicit
approval for isolated host preparation. Do not alter protected application disks.

Proposed verification:

1. Verify actual kernel, AppArmor/seccomp, Docker configuration, Worker UID mapping
   and filesystem project-quota support/mount options. Stop if unavailable.
2. Trusted host operator assigns a unique project to a dedicated operation output
   directory, sets hard byte/inode limits and verifies quota inheritance. Executor
   receives only that mount and cannot change project IDs or mount anything.
3. Preserve readonly root/input. Test allocations, sparse/large files, inode
   exhaustion, concurrent writers, nested directories, hardlinks and attempted
   cross-operation writes using small bounded quotas before representative renders.
4. Test kill/restart cleanup and project-ID reuse without reclaiming another
   operation's storage. Re-check quota state and no-follow/regular-file output
   verification after executor exit. Never use disk usage counters as enforcement.
5. Validate watchdog absolute-deadline latency, clock behavior, crash registration
   windows, metadata-disk failure and per-container resource fit on the native host.
6. Benchmark representative render sizes larger than RAM within the hard output
   quota, including complete-stack memory/CPU/IO headroom. No inference needed to
   prove the filesystem boundary.

Only after those gates pass should a separately reviewed probe-only Worker adapter
forward existing AbortSignal/heartbeats, preserve finalized media identity and
re-check current job-attempt ownership before metadata publication. Broker errors
remain failures under existing durable retry policy; no hidden retry, state edit,
credit grant or direct in-process fallback. No BullMQ/Prisma changes occurred here.

Expected later artifacts remain Worker image + minimal executor image + reviewed
host broker/watchdog/quota policy. API changes are conditional on the actual shared
runtime dependency closure. No image release/deployment lock was changed.
Rollback for a future adapter must quiesce admission, cancel/reap owned operations,
retain DB/S3/queue state and revert paired approved control/executor versions;
never resume untrusted media through the old direct parser as a silent fallback.

## Exact changed-file manifest

Modified relative to P1:

- `prototypes/media-isolation/broker.py`
- `prototypes/media-isolation/run.py`
- `prototypes/media-isolation/README.md`
- `docs/SECURITY_MEDIA_ISOLATION_PROTOTYPE.md` (P2 status addendum only)

Added:

- `prototypes/media-isolation/operations.py`
- `prototypes/media-isolation/watchdog.py`
- `prototypes/media-isolation/p2_tests.py`
- `docs/SECURITY_MEDIA_ISOLATION_P2.md`

Dockerfile, executor, original client test file, ADR, all 23 protected dirty paths
and seven release-lock hashes remain unchanged. Existing P1 receipts remain in
their original ignored directory. New evidence, synthetic files and Python caches
are local generated artifacts under the prototype/P2 evidence paths, not commits.
No staged files or new commits. Separate authorization is required for production
integration, further implementation, commits, publication or deployment.

## Final consolidated execution receipt

Test session: `2ef379f8591d49d5`. Immutable local Linux AMD64 image:
`sha256:b69cef757251b9a7cfec3aff23822b50f9e832e80eea5fc0a1bf3cb9d4de61aa`.

**28 runtime groups PASS, 0 FAIL, 0 SKIP**: all 17 original groups plus 11 new groups. The quota probes separately demonstrate BLOCKED requirements; they are not counted as successful enforcement tests.

| Executed runtime group | Result |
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
| `independent_watchdog_broker_death` | PASS |
| `broker_crash_startup_orphan_reconciliation` | PASS |
| `forced_executor_termination_reports_failure` | PASS |
| `durable_identity_output_and_duplicate_across_broker_restart` | PASS |
| `concurrent_duplicate_submission_creates_one_operation` | PASS |
| `unauthorized_and_concurrent_cancellation_transactionality` | PASS |
| `watchdog_restart_reconciles_broker_death_without_broker_restart` | PASS |
| `executor_disappearance_cannot_report_success` | PASS |
| `incomplete_reserved_record_recovery` | PASS |
| `record_container_ownership_mismatch_never_kills_unrelated_fixture` | PASS |
| `independent_absolute_deadline_enforced` | PASS |
| `stalled_broker_heartbeat_detected_independently` | PASS |
| `watchdog_repeated_cleanup_is_idempotent` | PASS |

### Five-probe resource sample

| Measurement | Minimum | Median | Maximum |
|---|---:|---:|---:|
| Broker round trip (s) | 0.9436 | 1.1895 | 1.2454 |
| Sealing/create setup (s) | 0.4270 | 0.5364 | 0.5568 |
| Start/attach/execution (s) | 0.4260 | 0.5152 | 0.6258 |
| FFprobe invocation (s) | 0.0758 | 0.0962 | 0.1018 |
| Executor cgroup peak (MiB) | 20.0820 | 20.3008 | 20.3438 |
| Probe scratch bytes | 0.0000 | 0.0000 | 0.0000 |

The previous rounded P1 median was 0.893 s. P2 median 1.1895 s is 0.2965 s (33.2%) higher in this small local sample. This is not a causal A/B estimate: journal work, watchdog/Docker CLI activity, scheduling and local noise differ. Images were already cached. No cloud or complete-stack equivalence is claimed.

During the 20.043-second original client-suite interval, watchdog cgroup CPU increased by 4.868 CPU seconds (average 0.243 CPU). Observed watchdog cgroup memory peak was 33.13 MiB. Measurements include diagnostic exec children, exclude Docker daemon CPU and do not isolate pure polling overhead. They are actual usage, not configured 128 MiB / 0.5 CPU caps. Batch Docker API inspection rather than repeated CLI subprocesses is a future performance consideration, not implemented here.

The final durable volume snapshot contained 1,372,160 allocated bytes (1.309 MiB) across SQLite database/WAL/shared-memory files, holding 26 records and 54 events. This is measured allocation, NOT a filesystem quota. It was exported as sanitized JSON before volume deletion. No persistent media output was produced.

Retained broker cleanup samples: n=16, min/median/max 0.0470s/0.0960s/0.1795s. These samples do not include every watchdog container-removal duration.

The independent deadline fixture had an 8.000 s absolute budget. TIMED_OUT was durably recorded at 8.0935 s; container removal and cleanup were observed complete by 9.2808 s. Precise kernel exit time was not captured. The watchdog does not promise real-time termination exactly at the deadline: poll intervals, scheduler delay and bounded Docker control calls add latency; daemon unresponsiveness remains an external failure boundary.

Final verification: zero session-labelled containers/volumes and zero quota-probe resources remain. All 19 unrelated stopped containers retain their IDs, names and image references. The local prototype image and build cache are retained. No Docker prune or global storage change.

Preservation verification: all 23 protected dirty files and seven release hashes match; all baseline paths outside the four approved P2 modifications match. HEAD remains the approved base; no staged changes or new commits. Original P1 evidence was not overwritten. AST syntax checks PASS for all seven Python files; Gitleaks and final diff checks are recorded in the local validation receipt.
