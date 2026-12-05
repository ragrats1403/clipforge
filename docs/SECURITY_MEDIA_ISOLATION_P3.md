# S2D-P3: native Linux persistent quota capability gate

Date: 2026-10-30. Repository HEAD remains
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.

**STOPPED at environment eligibility. No quota experiment or privileged filesystem
operation was performed. Production integration remains BLOCKED.**

## Authorization and preservation

Read the [ADR](SECURITY_MEDIA_ISOLATION_ADR.md),
[prototype report](SECURITY_MEDIA_ISOLATION_PROTOTYPE.md),
[P2 report](SECURITY_MEDIA_ISOLATION_P2.md), and inspected the prototype files.
P3 requires stopping if no eligible existing local Linux environment can safely
provide a disposable test filesystem. It explicitly excludes modifying Docker
Desktop's internal filesystem or global configuration.

All 23 protected dirty files and seven release-lock hashes matched their prior
SHA-256 inventories. A new inventory of all 34 pre-existing modified/untracked
project files was captured before the report. No prototype source, earlier report,
release receipt, rollback manifest or historical diagnostic evidence was changed.
No reset, cleanup, commit, push, database, Stripe or cloud operation occurred.

Ignored P3-only receipts: `.deploy-test-media-isolation-p3/`. Existing P1/P2 evidence
directories were not overwritten. The original historical cloud investigation
remains closed; the Google VM was not queried or started.

## Actual local capability inventory

| Capability | Observation |
|---|---|
| User host | Windows PowerShell workspace |
| WSL inventory | Only `docker-desktop`, WSL version 2; reported Stopped by `wsl --list --verbose` at inspection |
| WSL registry inventory | Only `docker-desktop`; no independent Ubuntu/Debian/user test distribution identified |
| Docker context | `desktop-linux`; engine responded to read-only information queries |
| Docker kernel | `6.18.33.2-microsoft-standard-WSL2` |
| Docker OS/storage | Docker Desktop; `overlayfs`; `io.containerd.snapshotter.v1` |
| Runtime CPU/RAM | 12 CPUs; 12,455,649,280 bytes allocated in queried Docker information |
| Runtime security options | Built-in seccomp and cgroup namespace support reported |
| Windows available memory | 5,205,924 KiB, approximately 4.96 GiB, at initial observation |
| Windows C: free storage | 52,683,493,376 bytes, approximately 49.06 GiB, at initial observation |
| Local VM management commands | Get-VM, VBoxManage, multipass, qemu-system-x86_64 and virsh were not found through command discovery |
| Eligible independent Linux filesystem/mount | None identified; therefore no scratch mount created |
| Native quota utilities/features | NOT VERIFIED: no eligible Linux host on which to inspect/use them |
| Required privileges | Future loop allocation, mkfs of a new backing file, private mount and quota administration require explicitly scoped Linux administrator authority; none used here |

The WSL distro status and responding Docker engine are separate observations, not
proof that a user-owned Linux environment exists. No attempt was made to enter,
boot or reconfigure Docker Desktop's managed distribution. Command discovery is
not proof that no unregistered/offline Linux VM exists anywhere on the PC; no
such eligible host was supplied or identified in the available inventory.

P2 previously observed a shared ext4 volume mount with `rw,relatime`, accepted but
unenforced storage options and no demonstrated per-operation persistent quotas.
Those filesystem observations are historical P2 evidence, not new P3 mount tests.
P3 did not inspect Docker's internal data-root filesystem or kernel configuration.
The kernel's quota compile options are **unverified**, not claimed absent.

## Commands executed

```powershell
wsl --list --verbose
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss\*'
Get-Command Get-VM,VBoxManage,multipass,qemu-system-x86_64,virsh -ErrorAction SilentlyContinue
docker context show
docker info --format '{{.KernelVersion}} {{.OperatingSystem}} {{.Driver}} {{json .DriverStatus}}'
docker info --format '{{json .SecurityOptions}} {{.NCPU}} {{.MemTotal}}'
Get-CimInstance Win32_OperatingSystem
Get-PSDrive C
git rev-parse HEAD
```

Additional local Python checks compared hashes of protected work, captured the
baseline inventory, and checked final preservation. Documentation secret/diff
checks are recorded separately. These are capability/preservation checks, not
quota, media-processing, crash-recovery or performance acceptance.

## Results and cleanup

| Required gate | Classification | Actual evidence |
|---|---|---|
| Persistent byte quota | BLOCKED | No eligible host; P3 enforcement NOT_TESTED. P2's 12 MiB write beyond a requested 8 MiB remains unchanged evidence. |
| Persistent inode quota | BLOCKED | No eligible host; P3 enforcement NOT_TESTED. P2's 128 files beyond a requested 32 remains unchanged evidence. |
| Container output isolation | BLOCKED | Quota-backed persistent mount cannot be provided under current restrictions; no bypass test performed. |
| Crash recovery | PARTIAL | P2's watchdog/durable-record tests passed historically; recovery with a native quota filesystem NOT_TESTED. |
| Local prototype | BLOCKED | Required persistent-output boundary still missing. |
| Production integration | BLOCKED | No adapter authorization or demonstrated native quota boundary. |

**P3 runtime quota/security tests: 0 executed, 0 passed, 0 failed.** Required byte,
inode, container, concurrency, failure-recovery and performance scenarios remain
NOT_TESTED at this gate; they are not successful skips. P2's 28 passed groups were
not rerun and are not presented as P3 results.

No loopback file/device, filesystem, mount, quota project, container, image,
network, volume or VM was created. Privileged operations: zero. Consequently no
test-resource cleanup/unmount/detach was necessary; no unrelated resources were
stopped or removed. No host/global configuration was changed.

There are no P3 latency, write-throughput, memory, quota-overhead or cleanup-time
measurements. P1's 0.893-second and P2's 1.190-second medians remain historical
Docker Desktop measurements. Neither proves native Linux or Google performance.

## Smallest next environment strategy â€” requires separate approval

First option to evaluate separately: a **dedicated user-owned Ubuntu 24.04 WSL2
distribution**, isolated from Docker Desktop's distribution/data root. This avoids
adding another continuously running VM if the existing WSL kernel actually exposes
the required project-quota, loop-device and filesystem support. Installation and
kernel/tool changes were not authorized or attempted here. A new distribution
alone does not prove those kernel capabilities; its read-only preflight must pass
before allocation or mounting.

If stock WSL cannot support that test safely, use a separately approved disposable
local Ubuntu Linux VM with its own Linux kernel, approximately 2 vCPU/2 GiB RAM
and a small bounded virtual system disk. Confirm virtualization availability,
installation source, licensing, exact disk cap and free space before provisioning.
No virtualization software or Windows feature should be installed/enabled silently.

In either environment, proposed initial scratch capacity is a **256 MiB bounded
loopback file** within a dedicated session directory, not an existing disk or
partition. Verify quota utilities and kernel/filesystem support first. Only that
new file may be formatted; private mounting, byte/inode limits and eventual
unmount/loop detach/unlink must be explicitly inventoried. No fstab edits, protected
mount changes or Docker data-root use. Test 8 MiB/32-inode project limits with
small bounded writers, independent operations and interruption/recovery cases.
The proposed size is a future test budget, not an allocation performed in P3.

Do not assume Docker Desktop can bind-mount that separate environment's loopback
mount while preserving quota semantics. A later container test must demonstrate
the actual mount boundary, or use a separate local Docker Engine on the isolated
test Linux host under separately reviewed authorization. Do not alter Docker
Desktop globals or weaken executor permissions to bridge this gap.

After native local proof, actual Google host kernel/AppArmor, quota mount options,
Worker UID mapping, independent watchdog latency, resource headroom and rendering
output must still be verified under a separate cloud authorization. WSL or local
VM evidence would not establish Google Compute Engine performance.

**Next milestone is environment approval and native quota verification, not a
production adapter.** Request separate authorization before setting up that local
Linux strategy. No additional implementation, production integration, commit,
publication or deployment is implied by this report.

## Exact project changes

Created: `docs/SECURITY_MEDIA_ISOLATION_P3.md` only.

Modified existing project files: none. The ADR, P1/P2 reports and all prototype
source remain unchanged. New ignored capability/inventory/validation receipts
are stored only under `.deploy-test-media-isolation-p3/`.

## Authorized Google native-XFS execution â€” 2026-10-31

The historical local-environment BLOCKED receipt above is preserved. R1 recovery
has since passed live containment; the current authorization permits one existing
staging VM startup, 15-minute target, native660s STOP, external540s STOP, no restart
or schedule, USD0.10 planning ceiling. These supersede the older cloud-plan timing
proposal for this session only. No additional VM/disk/snapshot/IAM/ingress is allowed.

Prepared prototypes/native-xfs/verify.py and offline guard/parser tests. One512MiB
new regular file under an exclusive /var/tmp/clipforge-p3-* directory is formatted,
never a device. The loop backing identity is checked independently before mkfs.
An isolated mount namespace uses prjquota,nodev,nosuid,noexec. Explicit numeric
project/path and /dev/null mapping inputs avoid changing /etc/projects or projid.
Hard limits remain8MiB and32 inodes, including project/child directory inodes.
Unprivileged UID65534 writers test synchronous, buffered, direct I/O and fsync;
positive EDQUOT plus quota accounting and ample filesystem free space is required.
Clean remounts test persistence; project-ID inheritance, cross-project hardlink/
rename and attempted unprivileged project-ID changes are negative checks.

The proven controller is extended with an explicit p3 runtime profile; existing R1
defaults stay unchanged. Native guest work has a360s alarm and45s cleanup budget;
the external parent watchdog is independent of SSH and remains until TERMINATED.
Ordinary setup corrections get at most one90s same-boot operator correction window,
only after positive containment and successful cleanup. Genuine quota-enforcement
or cleanup failure is never reclassified as a recoverable setup problem.

Minimum official Ubuntu xfsprogs installation is allowed only if required, with a
zero-upgrade simulation and an explicit small dependency allowlist. No Docker,
application pipeline, database, model, global root quota, fstab or release change.
Results below will distinguish real native proof from offline test coverage.

### Actual cloud execution result â€” PARTIAL

**S2D-P3 PARTIAL. The one authorized start was used; native byte/inode quota
acceptance remains unverified. Production isolation integration remains BLOCKED.**
Cloud shutdown/preservation succeeded, but the guest SSH command failed before
returning output. This is not evidence of a kernel quota failure or success.
No additional start, reboot, rescue resource, Docker activation or deployment
was performed. Historical R1 PASS and P1/P2 results remain unchanged.

#### Preflight and independent supervision

Google project inspiring-tower-423517-i6; original instance1495688738560510510,
disk8575457467158465070, 100GB, boot=true/autoDelete=false; rollback snapshot
clipforge-r1i-20261031-safety READY. VM was TERMINATED, automatic restart disabled,
no instance schedule. Only staging ingress was IAP TCP22 from35.235.240.0/20 to
the exact runtime service account. No startup-script metadata. One existing
VM/disk/snapshot, zero resource policies or reserved addresses; no new resources.
R1-M mask evidence and R1-V2 actual containment PASS were read and retained.

Free Trial showed USD299.82/84 days, expiry January24,2027. Existing USD300 project-
scoped budget/thresholds USD25/75/150/225/275 were read and asserted. Alerts are
not hard caps. Native maxRunDuration660s, STOP, automaticRestart=false, no schedule
was accepted and independently read back while TERMINATED before starting.

The actual tested controller called the repaired deadline validator with the
explicit p3 profile: session900s, external STOP540s, native660s. The parent process
owned control-plane polling/STOP while the child performed SSH. The parent kept
polling through child failure and prolonged STOPPING until actual TERMINATED.
The nine-minute timer was not needed; child failure triggered STOP earlier.
No detached process, guest-dependent watchdog or DELETE action was used.

Transferred bundle gzip SHA-256:
118d738c224d1e995609f703d45016d2810b8a7dd3e18cd51dea28910e6a3a8c.
Cloud Shell verified checksum, Node syntax and Python AST before startup. The
combined guest script was the unchanged R1 read-only containment probe, the new
native quota verifier, then the containment probe again. Formatting could only
target its checked new regular file, never an existing device. This is static
safety evidence, not proof that guest work actually executed.

#### Actual UTC lifecycle, October31,2026

| Event | Time |
|---|---|
| Single start request | 07:24:26.609 |
| Start acknowledgement | 07:24:27.137 |
| Compute lastStartTimestamp | 07:24:52.007 |
| RUNNING/provider deadline validated | 07:24:53.311 |
| Returned automatic termination deadline | 07:35:27.574830 |
| Last RUNNING sample | 07:25:06.788 |
| First STOPPING sample | 07:25:12.349 |
| Compute lastStopTimestamp | 07:27:20.545 |
| Actual TERMINATED confirmation | 07:27:25.887 |

Monotonic session179.278182s (2m59.278s), within900s. Provider start-to-stop spans
148.538s. Exact child STOP HTTP-send timestamp was not retained; it occurred
before the first STOPPING observation45.740s after start, well before540s.
Do not substitute that observation for an exact request timestamp.

final.json recorded runtimeAccepted=true, lifecycleAccepted=true, startCount=1,
startFailed=false, verifier.verificationPassed=false, failure=SSH_COMMAND_FAILED.
Operation acknowledgement was never treated as termination proof.

#### Guest outcome, root-cause uncertainty and cleanup limits

guest.json was absent. guest-partial.json contained an empty array. No successful
guest containment, kernel version, xfsprogs version, mount state, project ID,
allocation, inode count, errno, quota report, persistence or cleanup receipt was
returned. The controller reduced the client failure to SSH_COMMAND_FAILED and
did not retain sanitized exit-code/stderr categories. Therefore the underlying
cause cannot be established retrospectively from these receipts. SSH readiness,
transport/authentication and long-command handling are hypotheses, not findings.

An initial commentary said no quota test ran. The defensible conclusion is
narrower: **no quota execution/result was observed**. Empty SSH output does not
prove that no remote command ever ran. Package installation, scratch creation and
guest cleanup are consequently UNKNOWN. Potential residual scope is only the
prepared /var/tmp/clipforge-p3-* scratch tree and its512MiB backing image; an actual
generated path/loop ID was not received. Never claim zero guest residue from this
failure. No new cloud recovery resources were created to inspect the disk.

A read-only serial-output request after shutdown failed and returned0 bytes;
only its failed-read summary was retained, without SSH or starting the VM. It
supplies no quota measurements, kernel markers or cleanup proof. Zero markers in
an empty failed response are not evidence of non-execution.
Any later authorized session must first inventory that exact scratch prefix,
its loop backing/mount identity and package state before further quota work.
No blind recursive deletion, formatting or reuse of unknown artifacts is allowed.

| Mandatory native result | Actual evidence/status |
|---|---|
| XFS accounting/enforcement ON | NOT_VERIFIED |
| 8MiB hard byte rejection | NOT_VERIFIED; no measured allocation/EDQUOT |
| 32-inode rejection | NOT_VERIFIED; no measured inode count/EDQUOT |
| Buffered/direct/fsync behavior | NOT_VERIFIED |
| Remount persistence/inheritance | NOT_VERIFIED |
| Cross-project operations | NOT_VERIFIED |
| Native guest cleanup | NOT_VERIFIED; potential residue as above |
| VM shutdown/resource preservation | PASS, actual API readback |

Native quota cases with verified results: **0**. The historical P2 12MiB/128-file
findings were not re-tested and remain unresolved. No mocks are counted as native
kernel acceptance. No observed kernel defect is asserted from a failed SSH call.

#### Autonomous corrections and local regression

Before boot, local work added the explicit P3 runtime profile, isolated quota
script/guards and a bounded same-boot correction window for ordinary setup errors.
That window requires received containment and successful cleanup evidence. It
correctly did not activate on an empty-output SSH failure; however, the initial
adapter lacked a separate transient-connection retry path and adequate diagnostic
classification. Its fail-closed behavior consumed this session without native
proof. Once STOPPING, no attempt was made to cancel shutdown or start again.

Post-run local fixes (NOT uploaded or live-tested):
- Record fixed SSH error categories, numeric/safe exit code, signal and output
  lengths without raw stderr, argv, credentials or command contents.
- Retry only empty-output connection refusal/timeout/IAP-backend unavailability,
  at most three SSH attempts within the original AbortSignal/runtime budget.
  Recheck actual RUNNING before each retry. Authorization failures, cancellation,
  guest output, unsafe cleanup and genuine quota failures cannot trigger retries.
- Stream the script through SSH stdin with a short fixed sudo-python command,
  avoiding large heredoc/quoting arguments. A real local child verified a60000-byte
  stdin transfer; actual Google/IAP stdin forwarding remains UNVERIFIED.

These fixes address confirmed harness gaps. They do not establish the original
SSH root cause or prove a subsequent cloud attempt would succeed. No production
authentication, IAM, firewall, quota limits or retry counters were weakened.

| Local executed checks | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Controller/adapter before startup | 72 | 0 | 0 |
| Controller/adapter/SSH after scoped fixes | 78 | 0 | 0 |
| Python guard/parser unit tests | 9 | 0 | 0 |

The78 include existing55 core,17 adapter/profile/process tests and6 SSH transport
tests. Python tests reject unsafe image identity, nonnumeric quota reports,
ENOSPC masquerading as EDQUOT and accounted usage beyond the hard cap. They are
offline unit tests, not filesystem enforcement. Full application/integration/
browser suites and production builds were not run: no application code changed.

Commands executed: pnpm exec vitest run tests/unit/controlled-startup.test.ts
tests/unit/controlled-startup-adapter.test.ts tests/unit/controlled-startup-ssh.test.ts;
python -m unittest discover -s prototypes/native-xfs -p test_verify.py -v;
strict targeted pnpm exec tsc --noEmit; targeted pnpm exec eslint --max-warnings=0;
Python AST validation; Gitleaks and git diff --check/preservation hashes.

#### Final cloud state, finances and preserved repository

After independent TERMINATED readback, native safeguard restored to7200s/STOP,
automaticRestart=false. VM stayed TERMINATED. Same original100GB disk remained
boot-attached with autoDelete=false; snapshot READY. Before/after canonical IAM
and firewall fingerprints matched. Final inventory remained one VM/disk/snapshot,
zero resource policies/reserved addresses. No public access or schedule added.
Disk identity is verified; filesystem content is not claimed byte-identical after
boot or forensically verified after the unknown guest-command outcome.

Fifteen-minute planning estimate approximately USD0.0364 for compute/IPv4 and
prorated storage, under USD0.05 with a small package-download allowance and below
the USD0.10 authorization. The observed179.3s time-based compute/IP/storage estimate
is approximately USD0.0073, excluding unmeasured package/network transfers;
actual billing is unavailable due to reporting latency. Rounded trial balance is
not proof of zero charge. Snapshot retention about USD0.024/day continues;
retain rollback snapshot and review November2,2026 at08:32 Philippine time.

Baseline44 dirty files recorded before edits. The40 outside the four authorized
existing modifications matched SHA-256, including all earlier R1/P1/P2 evidence;
seven protected release hashes matched. main/HEAD remain
b81abe652c5a9ab1922bb93d4d6e41b13f987a88; nothing staged, committed or pushed.

Modified existing files: prototypes/controlled-startup/controller.ts;
prototypes/controlled-startup/adapter.ts;
tests/unit/controlled-startup-adapter.test.ts; docs/SECURITY_MEDIA_ISOLATION_P3.md.
Added: prototypes/native-xfs/verify.py; prototypes/native-xfs/test_verify.py;
tests/unit/controlled-startup-ssh.test.ts. No release-lock/Compose/application/
dependency manifest or production image change.

Ignored local receipts/builds: p3-cloud-baseline.json, p3-controller-tests.json,
p3-tests-final.json, p3-build/controller.js, p3-build/adapter.js and p3.cjs under
.deploy-test-media-isolation-p3-schedule/, plus ignored Python bytecode caches.
Cloud Shell evidence under ~/clipforge-p3-20261031/: preflight.json, budget.json,
native-guard.json, start-request.json, supervisor.jsonl, guest-partial.json,
final.json, preservation.json, serial-summary.json, controller-cleanup.json,
iam-before.sha256/firewall-before.sha256, and prepared p3.cjs/quota.py/guest.py.
No raw tokens or full serial/SSH logs were exported.

**Next milestone decision: production integration cannot proceed.** Finish the
same P3 native proof using the diagnostic-enabled transport and positive cleanup
evidence before integration. A further VM start needs fresh explicit authorization
because this task's one-start allowance is consumed. No additional subphase,
resource creation, application deployment, inference or daily schedule is begun.

Final validation: strict TypeScript and ESLint exited0; Gitleaks scans of both
prototype directories, new SSH tests and this report exited0/no leaks. Diff check
passed with existing line-ending warnings; all seven source deliverables had zero
trailing whitespace. Forty preserved baseline files and all seven release hashes
matched; branch/HEAD unchanged, staging empty. Controller process inventory was
empty after shutdown. Guest-side filesystem cleanup remains UNKNOWN, independently
of successful controller cleanup and cloud resource preservation.


## Complete native verification authorization — 2026-10-31

The latest authorization permits up to two starts, with a second only after a
proved recoverable harness/transport defect and confirmed termination. This
supersedes the preceding one-start allowance, without rewriting its evidence.
Current inventory receipt contains 49 pre-existing files (including ignored
prototype caches); unrelated source, documents and release locks are preserved.

Historical diagnosis: the earlier bundle collapsed a remote failure into
SSH_COMMAND_FAILED. Its retained partial output was empty; exit status and stderr
were not retained. Therefore the exact historical root cause is UNKNOWN. New
fixed diagnostic indicators retain stage, numeric exit status, signal and byte
counts without arbitrary credential-bearing stderr. No historical failure is
claimed to be a proven SSH configuration defect.

Local changes separate readiness, containment, residue, quota and final
containment. Native verifier delivery uses SCP plus SHA-256 verification and a
short command; the large script is no longer delivered inline through a remote
shell. Guest code requires explicit stage selection. Unknown prior residue stops
execution without deletion. XFS execution has a 240-second alarm and a 35-second
cleanup alarm. Controller profile uses native 600-second STOP, external STOP by
420 seconds, and a 720-second termination acceptance window. The historical
profiles retain their own limits.

Offline validation before startup: 86 TypeScript tests across controller,
adapter, SSH and stage suites passed; 11 Python guard/parser/residue tests passed.
An additional explicit runtime-profile test passed separately. Strict targeted
TypeScript and ESLint passed. Gitleaks scans of both prototype directories and
new stage tests found no leaks. Two new Python mocks initially failed because
Windows has no os.geteuid; create=True corrected the test portability issue and
all 11 then passed. These tests are not evidence of kernel quota enforcement.

Cloud preflight: original VM TERMINATED; disk ID 8575457467158465070, 100 GB,
boot attached, autoDelete=false; retained safety snapshot READY. One VM, disk and
snapshot; zero schedules and reserved addresses. No startup-script metadata;
IAP-only TCP22 staging ingress unchanged. Trial UI $299.81 / 84 days remaining;
$300 project budget and five approved thresholds remain saved. Alerts are not
spending caps. Estimated two-session incremental cost $0.0682, including a small
network allowance; billing is delayed and this is not measured actual spend.

### Live outcome: FAILED security gate; safe shutdown PASS

Exactly one of the two newly authorized starts was consumed. The second was NOT
used: this was not a proved recoverable transport/harness defect. No further
cloud execution is performed under this task.

| Event | UTC timestamp / result |
|---|---|
| Controller start request | 2026-10-31T08:42:46.270Z |
| Start API acknowledged | 08:42:47.701Z |
| Provider lastStartTimestamp | 08:42:57.661Z |
| First observed RUNNING | 08:43:00.866Z |
| Native automatic STOP deadline | 08:52:48.007676Z |
| First readiness connection | 08:43:21.807Z, exit255, CONNECT_TIMEOUT, no stdout |
| Readiness same-boot retry | 08:43:32.764Z, exit0, unique marker, nonroot SSH user, sudo root, guest agent active |
| Initial containment | 08:43:42.201Z, PASS |
| SCP verifier upload | 08:43:52.087Z, exit0 |
| Residue inventory | 08:44:01.749Z, PASS, no previous paths/loops/mounts |
| Native verifier returns | 08:44:13.453Z, exit44, 2953 stdout bytes, 202 stderr bytes |
| Uploaded verifier removed | 08:44:22.987Z, exit0, removal verified |
| Last observed RUNNING | 08:44:20.311Z |
| First observed STOPPING | 08:44:26.747Z |
| Provider lastStopTimestamp | 08:45:14.576Z |
| Observed TERMINATED | 08:45:18.787Z |
| Total controller session | 152.51698226 seconds, runtime/lifecycle accepted |

The precise STOP API request timestamp is not retained by the child path;
STOPPING was observed well before the seven-minute threshold. Do not substitute
the provider lastStopTimestamp for a measured STOP-request timestamp. RUNNING was
observed for at least79.445seconds before the last RUNNING sample; the first
RUNNING-to-TERMINATED observation interval was137.921seconds.

Stage A containment captured all three persistent /dev/null masks, inactive
Docker/containerd, no protected processes or Docker sockets, active guest agent,
and no protected process events in the bounded boot-journal projection. Initial
free host disk79,676,014,592bytes; available memory15,786,600kB. Final containment
was NOT re-executed because the quota stage failed and the controller stopped;
no post-failure containment PASS is claimed.

Stage B found zero /var/tmp/clipforge-p3-* entries, zero matching loop devices,
and zero matching mounts. Both /etc/projects and /etc/projid were absent before
and after. No old residue was deleted by prefix. This positively resolves the
previous run's residue uncertainty for the inspected paths.

Stages C/D used kernel7.0.0-1014-gcp x86_64, xfs_quota/mkfs.xfs6.6.0. No packagePlan
was emitted: the tools were already installed. A new512MiB regular image was
formatted and mounted in a private mount namespace with project-quota accounting
and enforcement ON and nodev/nosuid/noexec. Project1900925820 had inheritance
set, hard8192KiB and hard32inodes; initial usage0KiB/1inode and436,420,608freebytes.
A6MiB synchronous write succeeded with no write/fsync error. Logical size6,291,456;
stat allocated8,323,072bytes; quota report6144KiB,2inodes,430,129,152freebytes.
These independently observed counters are preserved, not conflated.

The next assertion failed with UNPRIVILEGED_PROJECT_ESCAPE. The assertion combined
an unchanged project-ID requirement and an English stderr EPERM-message check.
The executed script emitted neither the attempted change result nor the post-change
identity before raising. Therefore the receipt proves the security assertion
FAILED, but does not by itself distinguish an actual ID change from a different
command/error outcome. No confirmed kernel vulnerability or successful escape is
claimed. The failed gate cannot be waived as an ordinary transport issue.

Relevant source review: Linux VFS checks inode ownership and restricts project-ID
changes across user namespaces; dropping UID alone in the initial user namespace
is not an independent guarantee that an owner cannot change project attributes.
See upstream [fileattr_set_prepare/vfs_fileattr_set](https://github.com/torvalds/linux/blob/v6.8/fs/ioctl.c#L553).
This is supporting architectural evidence, not an exact source verification of
the deployed7.0.0-1014-gcp kernel. A native nonroot process outside an executor
user namespace/seccomp profile does not establish the final executor boundary.

Byte-limit exhaustion/EDQUOT,32-inode exhaustion, remount persistence, buffered/
direct-write limits and cross-project link/rename checks were NOT REACHED. Their
configuration readback must not be presented as enforcement acceptance.

Finally-style guest cleanup PASSED in0.053745395seconds: no mount, loop or scratch
remaining; global mapping hashes unchanged. Uploaded /tmp script removal PASSED.
Cloud controller remained active through confirmed TERMINATED. The restored guard
is7200seconds STOP, automaticRestart=false, no instance schedule. Original disk
ID8575457467158465070 remains attached,100GB,autoDelete=false; retained rollback
snapshot READY. Canonical IAM/firewall hashes match preflight. Final inventory:
1VM,1disk,1snapshot,0schedules,0reserved addresses. Normal boot logs/state are
expected; no byte-identical boot-disk claim is made.

### Post-run local instrumentation and remaining boundary

A minimal LOCAL-ONLY correction now emits attempted project change, original
project ID and post-operation identity BEFORE its unchanged security assertion.
It does not alter permissions, quota limits, or make the failed assertion pass.
A behavioral regression verifies that evidence survives the rejection. This
instrumentation was NOT uploaded, run on the guest, committed or pushed.

Native quota proof remains FAILED / production integration BLOCKED. Smallest next
action: review the executor user-namespace and ioctl/seccomp boundary offline,
replace locale-dependent diagnostic interpretation with direct errno and explicit
before/after identity, and obtain a separately authorized test only after the
security model is resolved. Do not consume the remaining start on the unexplained
security result. No deployment, AI work, image change, schedule, IAM/firewall
change, database access, commit or push occurred.

Cloud Shell receipt directory: ~/clipforge-p3-complete-20261031/attempt-1/ contains
preflight.json,budget.json,native-guard.json,start-request.json,supervisor.jsonl,
stages.jsonl,final.json,preservation.json,sanitized-summary.json and hash-verified
source files. Historical evidence is unchanged. Actual billed cost is unavailable
owing to billing delay. Observed session prorated compute about$0.00568 plus small
IP/storage/network charges; this is an estimate, not a billing receipt. Snapshot
retention remains about$0.02424/day; retained safety snapshot review stays due
November2,2026,08:32Philippine time. Trial UI before run:$299.81/84days.

Files modified/added in this task:
- prototypes/controlled-startup/controller.ts
- prototypes/controlled-startup/adapter.ts
- prototypes/controlled-startup/stages.ts (new)
- prototypes/native-xfs/verify.py
- prototypes/native-xfs/test_verify.py
- tests/unit/controlled-startup-stages.test.ts (new)
- tests/unit/controlled-startup-complete-profile.test.ts (new)
- docs/SECURITY_MEDIA_ISOLATION_P3.md

Ignored generated controller build/transfer receipts and Python bytecode caches
also changed. These are local test products, not committed deliverables.


### Final local verification receipt

Final rerun:87/87 TypeScript tests across five files;12/12 Python tests; zero
failed or skipped. Strict targeted TypeScript and ESLint exited0. Five targeted
Gitleaks scans exited0/no leaks. git diff --check exited0 (existing CRLF warnings
only); all eight source deliverables had zero trailing whitespace. Of49 baseline
entries, no unrelated source/document changed; two generated Python bytecode
caches changed as expected. All seven protected release hashes match. Branchmain,
HEADb81abe652c5a9ab1922bb93d4d6e41b13f987a88, staging empty; no commit/push.

Commands executed:

```text
pnpm exec vitest run tests/unit/controlled-startup.test.ts tests/unit/controlled-startup-adapter.test.ts tests/unit/controlled-startup-ssh.test.ts tests/unit/controlled-startup-stages.test.ts tests/unit/controlled-startup-complete-profile.test.ts
python -m unittest discover -s prototypes/native-xfs -p test_verify.py
pnpm exec tsc --strict --noUncheckedIndexedAccess --exactOptionalPropertyTypes --skipLibCheck --target ES2023 --module NodeNext --moduleResolution NodeNext --esModuleInterop --noEmit prototypes/controlled-startup/controller.ts prototypes/controlled-startup/adapter.ts prototypes/controlled-startup/stages.ts
pnpm exec eslint prototypes/controlled-startup/controller.ts prototypes/controlled-startup/adapter.ts prototypes/controlled-startup/stages.ts tests/unit/controlled-startup-stages.test.ts tests/unit/controlled-startup-complete-profile.test.ts
.deploy-test-git-audit/tools/gitleaks.exe dir <each documented source/report target> --no-banner --redact
git diff --check
```

Actual cloud execution command:
`node ~/clipforge-p3-complete-20261031/attempt-1/controller.cjs --execute-p3-complete-1`

Sanitized summary SHA256:
`e3553458bcd034982708531b66d385506b480ef2ec6856e956acff67518ceb48`.
Executed controller SHA256:
`f635642b091c0a7772b008fafba81d74bade7b6599c0c3af8fd8f8279db50945`.
Executed quota source SHA256 (before local-only diagnostic correction):
`05298bd97564e91b4e871487ad86f923e38ac226989c0a95933eaaa8d104cbae`.
Frozen containment source remains
`0a2c81d71a2a655b4392b595fb5444c63375df93bf2b6358867dbe99e02d25e3`.
Post-session Cloud Shell process inventory found zero controller processes.
Full application unit/integration/build/browser suites were NOT RUN; this task
changed only experimental tooling/tests/documentation, not application code.


## Project-ID boundary correction — new conditional one-start authorization

Historical failure classification: **incorrect privilege/isolation model**, with
an **inconclusive historical syscall outcome** because the former assertion did
not retain post-mutation ID or command errno. Nonroot ownership in the initial
user namespace does not independently prevent project-ID changes. The correction
must enforce a boundary, not relabel the old assertion as passing.

Sources reviewed: [Linux file_attr.c](https://github.com/torvalds/linux/blob/master/fs/file_attr.c),
[Landlock kernel documentation](https://docs.kernel.org/userspace-api/landlock.html),
[seccomp manual](https://man7.org/linux/man-pages/man2/seccomp.2.html), and
[Moby default seccomp profile](https://github.com/moby/profiles/blob/main/seccomp/default.json).
The default Moby policy permits ioctl; no claim is made that Docker defaults alone
prevent FS_IOC_FSSETXATTR. These primary-source observations do not reconstruct the
missing historical return value or verify the exact Ubuntu kernel build source.

Chosen experimental boundary: a root provisioning/broker process creates and
assigns the quota tree; a forked operation closes inherited descriptors except
null standard streams and one bounded result pipe, clears its environment,
changes to UID/GID65534 with no supplementary groups, verifies zero effective/
permitted/inheritable capabilities and sets no_new_privs. It applies Landlock
ABI>=3 allowing file contents/directory operations only inside that operation's
quota tree, then an architecture-checked x86_64 default-EPERM seccomp allowlist.
All ioctl calls (including project ID and inheritance mutation), chmod variants,
mount/namespace changes, raw-handle opens, block-device creation, process creation,
exec, ptrace, io_uring and network socket creation are excluded. Unknown syscalls
and x32 syscall numbers fail closed; a different audit architecture kills the
helper. Installation errors/unsupported Landlock never fall back to UID-only.

A non-initial user namespace was evaluated: it can reject project-ID/inheritance
changes in VFS, but UID maps, capabilities and Ubuntu policy would need independent
verification. The prototype instead verifies explicit syscall denial plus filesystem
confinement. The actual namespace identifier is recorded, never inferred from UID.
Root-owned parent provisioning alone cannot protect writable files owned by the
untrusted user. No host Docker/user-namespace/LSM setting is changed.

This is a native operation helper, not a production FFmpeg sandbox implementation.
Landlock file-content restrictions are not a claim that all host metadata is
hidden. A future container still needs restricted mounts/PID isolation, resource
limits, broker authentication and reviewed FFmpeg-specific syscall compatibility.
There is no generic arbitrary-command endpoint or Docker daemon in this test.
Production integration remains separately gated and unauthorized.

Negative tests now issue FS_IOC_FSSETXATTR directly, avoiding locale-dependent
xfs_io stderr matching. Evidence includes numeric errno, return/signal, operation,
file owner/mode, effective/real UID/GID, capabilities, user namespace, Landlock ABI,
seccomp and no_new_privs. Broker-side xfs_io independently reads project ID and
inheritance before and after each attempt. An unexpected errno, changed identity,
missing evidence or unsupported protection fails acceptance. All quota writers
and inode creators use the same hardened boundary. Kernel cross-project link/
rename checks remain explicitly trusted broker-side filesystem checks.

Initial local review:21 Python cases pass, including a BPF interpreter checking
allowed/denied syscalls and wrong-ABI/x32 rejection; unsupported architecture/ABI,
unauthorized success, rejected mutation, unexpected errors, malformed evidence,
identity/capability differences and finally cleanup.87 controller/transport tests
passed before the final failure-containment addition; targeted stage tests passed
after it. No local test is represented as live XFS enforcement.

Live verification: PENDING. Authorization is ONE additional startup with the
same600-second native STOP,420-second external STOP and720-second termination
acceptance profile. New exclusive evidence directory and start-claim prevent
accidental reuse of the prior attempt. No application or Docker startup permitted.### Latest live result: PARTIAL; project-ID security boundary PASSONE startup was consumed. Production integration is NOT AUTHORIZED. Historicalclassification: **2, incorrect privilege/isolation model**; the actual old syscalloutcome remains inconclusive because its errno/post-ID were lost. No historicalbypass result is invented.Before boot,21 Python and87 controller/transport tests passed. A source-transferchecksum rejected a corrupted copy before execution; the corrected sources matchedthe expected hashes. A tiny disposable policy self-test on existing Cloud Shellfailed closed at LANDLOCK_UNSUPPORTED:-1 and cleaned its fixture. No weakerfallback or host-wide change was made. Staging kernel support was then verifiedunder the conditional one-start authorization after offline review.| Event | UTC / observed result ||---|---|| Start request |2026-10-31T10:02:38.877Z|| API acknowledgement |10:02:39.436Z|| Provider start |10:02:52.875Z|| First RUNNING / guard validation |10:03:00.088Z|| Native STOP deadline |10:12:39.631795Z|| First readiness failure |10:03:20.884Z,IAP_BACKEND_UNAVAILABLE,exit255,no stdout|| Bounded same-boot readiness retry |10:03:31.658Z,PASS|| Initial containment |10:03:41.668Z,PASS|| Script upload |10:03:50.823Z,exit0|| Residue inventory |10:04:00.440Z,none|| Quota verifier returned |10:04:10.878Z,exit44,5578stdoutbytes,202stderrbytes|| Failure-path containment |10:04:20.262Z,PASS|| Uploaded script removed |10:04:28.719Z,PASS|| Last RUNNING / first STOPPING samples |10:04:24.306Z /10:04:30.784Z|| Provider stop |10:05:20.285Z|| Observed TERMINATED |10:05:21.277Z|| Total supervised session |162.399121991seconds|The exact child STOP API request timestamp is not retained. Provider stop andpoll timestamps are distinct. STOPPING was observed before the420-second deadline;the independent parent supervised through actual TERMINATED. No controllerprocess remained afterward.**Actual hardened context:** real/effective UID/GID65534,capabilitieseffective/permitted/inheritable all0,Landlock ABI8,seccomp mode2,no_new_privs1,namespaceuser:[4026531837],initialUserNamespace=true. Output owner65534 andprovisioning parent owner0. Denial is not attributed to root-owned output or anonexistent user-namespace boundary.Both direct FS_IOC_FSSETXATTR calls(request1075599392/0x401c5820) returned-1,errnoEPERM(1),no signal,empty stdout/stderr. They are in-process syscalls in ahardened fork,not shell subprocesses; wrapper exit was0. Trusted broker readbackused `xfs_io -r -c stat <controlled fixture path>`:- File UID/GID65534,mode0600,target project0: project1900311252 remained unchanged,  inheritance=false before/after.- Directory UID/GID65534,mode0700,attempted inheritance clear: project1900311252  and inheritance=true remained unchanged.Mount,unshare,setns,socket,mknod and open-by-handle attempts all returned EPERM.Reading /etc/passwd,/dev/loop0 and the existing broker-only fixture returnedEACCES(13); Docker socket lookup returned ENOENT(2). This proves the native-helperpolicy,not that a future Docker image already installs it. Initial/final R1 probesconfirmed all three persistent /dev/null masks,inactive/dead services,no protectedprocesses/listeners,and unchanged24-file Docker metadata. TCP22/53 only. Initialhost free79,670,501,376bytes,available memory15,789,692kB.**Quota observations:** project1900311252,hard8192KiB/32inodes,inheritance=true,initial usage0KiB/1inode,global free436,420,608bytes. A6MiB synchronous writesucceeded:6,291,456logical/acceptedbytes,no write/fsync error,8,323,072allocatedbytes,quota6144KiB/2inodes,430,129,152global freebytes. Counters remain distinct.The next assertion raised NO_KERNEL_EDQUOT. The test incorrectly required EDQUOTfor project quotas. Upstream [XFS reservation code](https://github.com/torvalds/linux/blob/master/fs/xfs/xfs_trans_dquot.c#L836)returns ENOSPC for project-quota exhaustion. This is a confirmed source-levelharness defect; the actual live boundary-write errno/counters were not emittedbefore the assertion. ENOSPC is therefore the likely explanation,not a retainedlive value. No successful over-limit write or quota bypass is proven.LOCAL-ONLY fixes emit all raw bounded-write/boundary results before validation.The corrected validator accepts XFS ENOSPC only with bounded allocation,near-limitquota counters,ample global free space,and successful independent project0control-file creation/write/fsync. Generic ENOSPC without those proofs stillfails. Inode acceptance requires exact32-inode accounting plus successfuloutside-project inode creation. No limit increased or assertion was disabled.These post-run repairs were NOT uploaded/executed; safe shutdown had begun andthe one-start approval was consumed. No restart was attempted.| Required gate | Result ||---|---|| Project-ID and inheritance mutation rejection |PASS|| Privilege/syscall/file-content negatives |PASS for native helper||8MiB configuration and below-limit allocation |PASS|| Proven byte exhaustion and buffered/direct/fsync outcomes |INCOMPLETE||32-inode exhaustion / directory accounting |NOT REACHED|| Remount persistence |NOT REACHED|| Residue inventory |PASS,none|| Mount/loop/image cleanup |PASS|| Final containment |PASS|| Watchdog/native STOP/termination |PASS|| Protected infrastructure |PASS|Cleanup took0.036613998seconds:cleaned=true,mountPresent=false,loopAttached=false,scratchPresent=false,globalMappingsUnchanged=true. Uploaded script removal andabsence verified. DiskID8575457467158465070 remains100GB,boot attached,autoDelete=false;safety snapshot READY. IAM/firewall hashes unchanged. Inventory:1VM,1disk,1snapshot,0schedules,0reserved addresses. Restored7200-second STOP withautomaticRestart=false. Normal OS boot state changes are expected.Trial before run:$299.81/84days; saved project-only$300budget/five thresholdsverified. Planned increment$0.0391; runtime compute estimate about$0.0061 plussmall IP/storage/network charges. Actual billing is delayed/unavailable. Snapshotretained at about$0.02424/day; reviewNovember2,08:32Philippine time. Alerts andplanning ceilings are not hard caps.Receipts in `~/clipforge-p3-security-20261031/`: preflight.json,budget.json,native-guard.json,start-request.json,supervisor.jsonl,stages.jsonl,final.json,preservation.json,sanitized-summary.json,and exact executed sources.Summary SHA256:`8d3f343370539fdb412754584208a60cd47fe2f8c9126c04ed645b7972ca62e6`.Executed controller SHA256:`72c054de519be06c1848139fc5f1323f5ad19a959a0bd8ae17c26c1fc91bbbbf`.Executed quota SHA256(before LOCAL-ONLY corrections):`3a19a16b1aa16d96de7bf8f4d02da29df57c331c5e0cbabf76c03e9af82ac6cf`.Containment retains the frozen0a2c81d7...e3hash.Next: separately authorized native verification with corrected errno semanticsand pre-assertion telemetry; complete byte/inode/remount proofs before P3PASS.Production integration and Phase3H.3C remain unauthorized.Files changed in this authorization:- prototypes/native-xfs/verify.py- prototypes/native-xfs/test_verify.py- prototypes/controlled-startup/adapter.ts- prototypes/controlled-startup/stages.ts- tests/unit/controlled-startup-stages.test.ts- docs/SECURITY_MEDIA_ISOLATION_P3.mdIgnored inventory/build/delta receipts and Python caches changed as test products.This report's legacy Windows text encoding was normalized to UTF-8 for safepatching. No dependencies,application source,Dockerfiles,release locks,registryimages,cloud IAM/firewalls,schedules,commits or pushes changed.Final validation:87/87 TypeScript tests across the five controlled-startup suitespassed;23/23 Python tests passed,zero skipped/failed. Strict targeted tsc andESLint exited0. Four targeted Gitleaks scans exited0/no leaks;git diff --checkexited0(existing CRLF warnings only). All six deliverables have zero trailingwhitespace. Inventory52 preserved entries: six authorized source/report changes,two regenerated Python bytecode caches,no unrelated mismatches. All sevenprotected release hashes match. HEAD remains`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`,main,staging empty.Post-run LOCAL-ONLY quota source SHA256:`427477fbd3f791c7467cc56b44dbff4d913e573cb23347f18882ed25d4baef93`.It differs intentionally from the executed guest source and is NOT live-verified.Regression includes successful/failed/malformed mutation outcomes,ownership andcapability mismatches,unsupported architecture/ABI,BPF control-surface denial,finally cleanup,raw write evidence retention,and ENOSPC controls that reject afull filesystem,missing control I/O,unrelated low quota usage or over-allocation.Commands: the five-file `pnpm exec vitest run` invocation recorded above;`python -m unittest discover -s prototypes/native-xfs -p test_verify.py`;the same strict targeted `pnpm exec tsc --noEmit` flags and targeted ESLint pathsrecorded above;Gitleaks dir scans of both prototype directories,the stage testand this report;git diff --check; baseline/release SHA256 comparisons.Full application unit/integration/browser/build suites were NOT RUN: productioncode and dependency manifests did not change. No GitHub CI or deployment claim.## Final native acceptance authorization (one start)Prior evidence above is preserved. This authorization permits one further nativeverification,not production integration. Current source emits failed syscall,numeric errno,partial count,fsync status,allocation,quota counters and global freecapacity before assertions. XFS ENOSPC requires independent project0 control I/O,near-limit project accounting and ample global capacity; generic ENOSPC is notsufficient. Initial inode count must be1(directory itself),then one nesteddirectory plus30 regular files totals32. Raw inode attempts are emitted too.Streaming improvement: each NDJSON line is appended with fsync by the externalcontroller. Before guest cleanup,the guest emits quotaEvidenceReady and waitsup to8seconds for a matching per-invocation acknowledgment. The controller sendsACK only after prior lines and the ready marker are durably recorded. Wrong,missing or malformed evidence cannot pass. Cleaned=true plus final summary aloneis insufficient: every mandatory byte/inode/persistence/security marker is needed.A maximum75-second same-boot correction window is available only for a smalltechnical-error allowlist after two mutation checks and positive guest cleanup.No security failure,unknown residue or failed cleanup opens it. Corrected sourcerequires recorded diagnosis,passing local tests,and previous/new SHA256 matches;only one corrected execution is allowed. Independent420-second STOP and360-secondverifier budget remain active; this mechanism cannot extend them or start a VM.Offline validation so far:93 TypeScript tests across six suites and26 Pythontests passed. Includes real subprocess evidence/ACK exchange and abort,malformed/incomplete evidence,cleanup failure,interruption,and security-failure no-retry.Strict targeted TypeScript,ESLint and targeted Gitleaks passed. Native executionis PENDING; local tests do not establish kernel quota acceptance.

## Final native quota acceptance — 2026-10-31: PASS

This section supersedes the preceding PENDING acceptance status; historical
failures and their missing measurements remain unchanged. Exactly one VM startup
was used. No same-boot correction or extra quota execution was needed.

### Actual native evidence

Host: existing e2-standard-4, Ubuntu, Linux 7.0.0-1014-gcp x86_64;
xfsprogs 6.6.0. Only a new 536,870,912-byte regular-file loopback filesystem
was formatted, in a private mount namespace, with nosuid,nodev,noexec,prjquota.
Project 1900719566 had accounting/enforcement ON, hard 8192 KiB and 32 inodes.
Initial usage was 0 KiB / 1 inode (the project directory).

| Live check | Observed result | Result |
|---|---|---|
| Execution identity | UID/EUID/GID/EGID 65534, initial user namespace, effective/permitted/inheritable capabilities 0, no_new_privs 1, seccomp mode 2, Landlock ABI 8 | PASS |
| Project-ID change / inheritance clearing | Both FS_IOC_FSSETXATTR calls returned -1, EPERM(1); independently read IDs unchanged; directory inheritance remained set | PASS |
| Restricted surfaces | mount, unshare, setns, socket, mknod, open_by_handle EPERM; outside files/raw device/broker-only file EACCES; Docker socket absent | PASS |
| Below-limit write | 6,291,456 bytes accepted and fsynced, no error; project usage 6144 KiB | PASS |
| Reach hard byte limit | Additional 2,097,152 bytes accepted; logical/allocated size 8,388,608 bytes | PASS |
| Exceed byte limit | write attempted 2,097,152, accepted 0, ENOSPC(28), fsync no error; allocated 8,388,608, project usage/hard 8192/8192 KiB | PASS |
| Byte persistence | Clean unmount/remount; same append rejected with ENOSPC, 0 bytes accepted; usage/hard still 8192/8192 KiB | PASS |
| Buffered allocation | Of 12,582,912 attempted bytes, 8,388,608 accepted/allocated; write ENOSPC, fsync no error; usage 8192 KiB | PASS |
| Direct allocation | Of 12,582,912 attempted bytes, 8,323,072 accepted/allocated; write ENOSPC, fsync no error; usage 8128 KiB, below 8192 hard limit | PASS |
| Inode exhaustion | Root directory + nested directory + 30 regular files = 32 independently counted entries; next open(O_CREAT\|O_EXCL), f030, failed ENOSPC(28); quota usage/hard 32/32 | PASS |
| Inode persistence/inheritance | After second remount, next creation rejected ENOSPC; quota still 32/32; nested directory ID correct and inheritance true | PASS |
| Project boundary | Cross-project link and rename rejected EXDEV(18); outside write did not consume target quota | PASS |
| Evidence delivery | All required NDJSON markers durably appended/fsynced externally before matching acknowledgment and guest cleanup | PASS |
| Cleanup | cleaned=true; no scratch directory, mount or attached loop; no errors; 0.028459947 seconds; global project mappings unchanged | PASS |

ENOSPC was proved to be project-quota exhaustion, not accepted merely by errno:
at byte rejection the filesystem retained 104,499 free 4096-byte blocks
(428,027,904 bytes) and 262,137 free inodes. At inode rejection it retained
106,482 free blocks (436,150,272 bytes), 262,106 free inodes and target block
usage only 4 KiB. Independent project-0 control file creation, 4096-byte write
and fsync succeeded on the SAME filesystem at every exhaustion/persistence
boundary. Direct I/O can reject before using the final allocation unit; it must
remain bounded and reject excess allocation, not artificially reach exactly 8 MiB.

### Runtime, shutdown and resource preservation

All times UTC, 2026-10-31:

- Start requested 12:22:29.400; acknowledged 12:22:29.998.
- Provider lastStart 12:22:43.543; first observed RUNNING 12:22:49.563.
- Provider automatic STOP deadline 12:32:30.406132, verified before dispatch.
- Native guard: 600 seconds STOP, automaticRestart=false, no schedule.
  Independent external controller/watchdog active; 420-second STOP backstop.
- Readiness passed 12:23:16.034; initial containment passed 12:23:27.396.
- Stream interval 12:23:55.554–12:23:57.591. Acknowledgment recorded
  12:23:57.560, cleanup 12:23:57.588, quotaChecksPassed 12:23:57.591.
- Final containment passed 12:24:07.278; all-stages passed 12:24:07.281;
  uploaded verifier removal confirmed 12:24:16.443.
- Last observed RUNNING 12:24:14.244; first STOPPING 12:24:20.669.
  Exact STOP API dispatch timestamp was not separately recorded.
- Provider lastStop 12:25:08.145; observed TERMINATED 12:25:11.160.
- Start-request-to-confirmed-termination: 161.760085 seconds, below 720-second
  target. First RUNNING observation to first STOPPING: 91.106 seconds; these
  observations are not an exact CPU billing duration.
- Parent result: runtimeAccepted=true, lifecycleAccepted=true,
  verificationPassed=true, startCount=1, startFailed=false. Child field
  terminationConfirmed=false describes the guest verifier, which does not
  supervise VM shutdown; the independent parent explicitly confirmed TERMINATED.
- After termination restored 7200-second STOP, no automatic restart; verified
  restoration did not start VM. No attached instance schedule.
- Original VM ID 1495688738560510510 and original 100 GB boot disk ID
  8575457467158465070 preserved; boot attachment and autoDelete=false verified.
- Rollback snapshot clipforge-r1i-20261031-safety remains READY.
- IAM and firewall canonical JSON hashes match preflight. Inventory remains
  1 VM, 1 disk, 1 snapshot, 0 resource policies, 0 reserved addresses.
- Initial AND final containment proved docker.service, docker.socket,
  containerd.service masked to /dev/null, inactive/dead; protected processes and
  listeners absent. Docker metadata 24-file aggregate remains
  d63792b86a292f25bb3045984b51ff2c0d00a6ef208d7c32ddfa9482e41adfe1.
- No application/container/model startup, database access, image deployment,
  IAM/firewall change, cloud resource creation, commit or push.

Trial UI still showed $299.81 and 84 days, expires January 24, 2027.
Project-scoped $300 planning budget retained $25/$75/$150/$225/$275 alerts,
excluding credits. Alerts are not a hard cap. Conservative 12-minute planning
estimate about $0.0391, below $0.25; observed 161.76-second session corresponds
to approximately $0.00625 compute/IP at recorded rates, excluding continuing
storage. Exact new billed charge unavailable because billing is delayed.
Existing disk/snapshot costs continue; snapshot approximately $0.02424/day,
retain for rollback and review November 2 at 08:32 Philippine time.

### Evidence and tested source identity

Cloud Shell evidence: ~/clipforge-p3-final-20261031/ contains native-guard.json,
stages.jsonl (raw streamed results), supervisor.jsonl, final.json,
preservation.json and sanitized-summary.json. The summary omits the transient
protocol acknowledgment nonce and has SHA256:
6730f8d8370906f7e3b497fd35eab792a866ac6d92cf754cb4d0fdd323360733.
This is an integrity hash, not a cryptographic signature.

Executed source SHA256:

- controller.cjs: 936316d9775de58bc1c25180e6791f1e16f1e814887f8992cfb70c09d3ced760
- quota.py: 768b620f3a673e7c9cb56ddd6af3b77ac17e6fedf71699b6e416b1a2f15e1526
- unchanged guest.py: 0a2c81d71a2a655b4392b595fb5444c63375df93bf2b6358867dbe99e02d25e3

### Local verification and scope

Executed successfully (not inferred):

- pnpm exec vitest run tests/unit/controlled-startup.test.ts tests/unit/controlled-startup-adapter.test.ts tests/unit/controlled-startup-ssh.test.ts tests/unit/controlled-startup-stages.test.ts tests/unit/controlled-startup-complete-profile.test.ts tests/unit/controlled-startup-evidence.test.ts — 93/93, six files, zero skips; final run 10.66 seconds.
- python -m unittest discover -s prototypes/native-xfs -p test_verify.py — 26/26.
- pnpm exec tsc --noEmit --strict --skipLibCheck --target ES2022 --module NodeNext --moduleResolution NodeNext --types node prototypes/controlled-startup/controller.ts prototypes/controlled-startup/adapter.ts prototypes/controlled-startup/stages.ts — PASS.
- ESLint on modified controller/stage modules and TypeScript tests — PASS.
- Targeted Gitleaks on prototype sources and new evidence test — no leaks.

One verification command initially named a nonexistent ssh.ts; it failed TS6053.
The corrected command above checks all three actual controller source files and
passes. This was a command error, not an omitted failing source check.
Full application unit/integration/browser/build suites were not run for this
prototype-only change. No production application behavior changed.

Changed this task: prototypes/controlled-startup/adapter.ts,
prototypes/controlled-startup/stages.ts, prototypes/native-xfs/verify.py,
prototypes/native-xfs/test_verify.py, tests/unit/controlled-startup-stages.test.ts,
new tests/unit/controlled-startup-evidence.test.ts, and this document. Ignored
local build/delta/inventory products and Python bytecode are test artifacts.
Pre-existing report history and unrelated dirty files remain preserved.

**S2D-P3: PASS — native quota prerequisite established.** This is not production
integration or public-beta approval. The isolated Python test process establishes
the native enforcement primitive; it does not prove an FFmpeg executor preserves
this policy. Recommended next separately authorized milestone: a production
adapter design/implementation that combines the broker, authenticated operation
identity, XFS quota provisioning, executor confinement, independent watchdog and
cleanup with durable BullMQ cancellation/retry/idempotency. Real executor
negative tests and end-to-end production-path verification remain release gates.
No production integration, further startup or scheduling is authorized here.

Final integrity receipt: all 52 pre-task inventory paths remain present;
only the six expected existing task files and two generated Python caches
changed. The new evidence test is additional. All seven protected release
SHA256 hashes match, branch/HEAD unchanged, index empty, git diff --check passed.
Final report and modified stage-test Gitleaks scans also found no leaks.
