# S2D-P3: existing Google VM quota-verification plan

Date: 2026-10-30. Source HEAD:
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
References: [ADR](SECURITY_MEDIA_ISOLATION_ADR.md),
[P1](SECURITY_MEDIA_ISOLATION_PROTOTYPE.md),
[P2](SECURITY_MEDIA_ISOLATION_P2.md), [P3](SECURITY_MEDIA_ISOLATION_P3.md).

**Planning complete; cloud test NOT EXECUTED. Execution remains CONDITIONAL/BLOCKED
on the gates below. VM remains TERMINATED. No quota-enforcement PASS is claimed.**

## 1. Fresh read-only preflight

Authenticated Google Console and the existing Cloud Shell were used. Local gcloud
was not available. Commands described/read metadata only; no start, stop, update,
IAM change, image transfer, object access or guest command was performed.

| Check | Actual observation | Assessment |
|---|---|---|
| Project | inspiring-tower-423517-i6, number 434146764207 | Expected project |
| VM | clipforge-staging, us-central1-a, ID 1495688738560510510, TERMINATED | Confirmed via Compute API and Console |
| Shape/OS | e2-standard-4, 4 vCPU / 16 GiB; Ubuntu 24.04 x86_64 source image | Existing shape; no resize |
| Boot disk | clipforge-staging, ID 8575457467158465070, READY, 100 GB pd-standard, sole VM attachment, autoDelete=false / Keep disk | Disk identity and attachment preserved |
| Guest data integrity | No filesystem, PostgreSQL, Redis, MinIO objects or application volumes opened | UNVERIFIED; READY does not prove content integrity |
| Free Trial | Console: USD299.82 credit, 85 days remaining | Active trial observed; no billing upgrade |
| Saved budget | ClipForge staging trial planning, USD300, project-only filter | Confirmed API readback |
| Budget thresholds | CURRENT_SPEND USD25/75/150/225/275; EXCLUDE_ALL_CREDITS | Existing gross-consumption controls retained |
| Notification routing | notificationsRule={} uses enabled default IAM recipients | Billing administrators/users by API default; actual email delivery NOT_TESTED |
| Private access | OS Login enabled; project SSH keys blocked; IAP/OS Login APIs enabled; existing IAP TCP22 rule | Configuration present; end-to-end connection cannot be tested while stopped |
| Ingress | clipforge-staging-net allows TCP22 only from 35.235.240.0/20 to the runtime service account; HTTP/HTTPS off | No public application/SSH ingress observed on staging network |
| Runtime stop controls | maxRunDuration=7200s, STOP, automaticRestart=false | Two-hour cap is insufficient for proposed short test |
| Startup metadata | Instance has enable-oslogin; no instance/project startup keys; project has SSH-key metadata | Does NOT establish guest-service autostart safety |

Default notification semantics are documented in the
[Cloud Billing Budget API](https://docs.cloud.google.com/billing/docs/reference/budget/rest/v1/billingAccounts.budgets).
Budget alerts are not hard spending caps. The saved custom budget period runs
2026-10-25 through 2027-01-24 inclusive; its end is not independent proof of trial
expiry. Displayed credit/usage may be rounded or delayed. No alert was triggered
or email sent to test billing notifications.

### Resource inventory examined

- One VM and one disk, both the expected original resources.
- Zero snapshots, reserved addresses, forwarding rules, routers, backend services
  and Cloud Storage buckets. No temporary historical recovery resources appeared
  in those inventories; no bucket objects were read.
- Two expected VPCs: default and clipforge-staging-net. 43 subnets: the prior 42
  auto-mode defaults plus clipforge-staging-us-central1.
- Five expected firewall rules: IAP-only staging SSH, enabled default internal/
  ICMP, disabled default public SSH/RDP. Default rules belong to the default VPC,
  not the staging VPC.
- One expected us-central1 Docker Artifact Registry repository,
  clipforge-staging-images; immutable tags enabled; repository policy contains no
  allUsers/allAuthenticatedUsers principals. No images were pulled or changed.
- Project policy inspection identified the existing owner role. No IAM bindings,
  service accounts, access scopes or permissions were changed.

No unintended resources were found in these queried scopes. This is not a
cross-project or exhaustive all-service billing inventory. Disabled/unqueried
services and object contents were not inspected. The VM NIC uses the existing
ephemeral external-address configuration; a public address on a future start is
not equivalent to an open service. Firewall rules must remain unchanged.

Read-only command families executed with the exact project explicitly selected:

```text
gcloud compute instances describe clipforge-staging --zone=us-central1-a
gcloud compute instances/disks/snapshots/addresses/forwarding-rules list
gcloud compute firewall-rules/routers/backend-services/networks list
gcloud compute networks subnets list
gcloud compute project-info describe
gcloud services list --enabled
gcloud billing projects describe inspiring-tower-423517-i6
gcloud billing budgets list --billing-account=<existing account; not recorded here>
gcloud artifacts repositories list --location=us-central1
gcloud artifacts repositories get-iam-policy clipforge-staging-images --location=us-central1
gcloud storage buckets list
gcloud projects get-iam-policy inspiring-tower-423517-i6
```

Slash-separated command families above summarize separate list calls, not literal
copy-paste shell syntax. Selected JSON output suppressed SSH key values and raw
metadata; no credentials/tokens were requested or exported. Sanitized readback is
saved locally under ignored `.deploy-test-media-isolation-p3-cloud-plan/`.

## 2. Mandatory gates BEFORE any start

1. **Explicit authorization for one session**, not granted by this planning task.
2. **Pre-boot application quiescence.** The existing
   [diagnosis](PHASE_3H_3B_7B_DIAGNOSIS.md) records unknown persisted Docker restart
   state, restart=unless-stopped services, and no proof that Docker/socket/model
   units are suppressed before boot. Absence of startup metadata is insufficient.
   Starting normally could launch PostgreSQL, Redis, MinIO or Ollama and violate
   the data/no-inference boundary. A post-boot stop script cannot undo that.
   Require a verified, separately approved pre-boot suppression mechanism or an
   operator-supplied current shutdown/service-state receipt establishing safety.
   No such mechanism is verified or applied here. If unavailable, **do not start**;
   do not reopen historical recovery or create a helper VM/snapshot as a workaround.
3. **Shutdown safeguards.** Current provider cap is two hours. Seek explicit
   approval to temporarily shorten this existing VM's maxRunDuration to 900s,
   keeping STOP and automaticRestart=false, then read back before start. This
   changes VM scheduling and is NOT performed/authorized by today's read-only
   task. Restore the previous scheduling only after TERMINATED and only if the
   future approval covers restoration. Without the short cap and verified stop
   authority, do not rely solely on a browser/Cloud Shell connection.
4. **Prepared harness.** Cloud-specific bounded scripts and test cases must be
   locally reviewed/tested before the charged session. Current P2 assumes a
   Docker Desktop broker/container layout; it is not a ready native quota harness.
   No cloud script has been uploaded or executed in this planning phase.
5. Recheck VM/disk IDs, trial balance, budget, IAP/OS Login configuration and exact
   target before the start. Never broaden IAM/firewalls or add public SSH to fix
   a connection failure. Stop on any mismatch.

This plan is not permission to change boot flags, metadata, systemd startup,
restart policies or scheduling now. Any proposed pre-boot method needs its own
concrete review; unspecified startup-script automation is not an acceptable gate.

## 3. Proposed runtime, storage and cost bounds

| Budget | Proposed bound |
|---|---|
| VM | Existing instance/disk only; one start, no resize or retry |
| Session | At most 15 minutes runtime; controller clock starts at start request |
| Test admission | Stop admitting tests at minute 8; no extension for incomplete work |
| Normal cleanup/stop | Cleanup during minutes 8-10; request stop by minute 11 |
| Independent stop | Pre-armed separate Cloud Shell controller requests stop by minute 12 regardless of test result |
| Guest fallback | Transient root shutdown timer by minute 10, armed before allocation |
| Provider fallback | Proposed 900s maxRunDuration/STOP; termination latency still applies |
| XFS backing image | Exactly one 512 MiB preallocated file, never increased |
| Total added host allocation | <=1 GiB including backing file, harness, journal and bounded logs; no image build/download |
| Host admission | >=5 GiB free on backing filesystem, >=4 GiB MemAvailable; tools/loop support must already be available |
| Test payload | <=12 MiB attempted allocation per byte test, <=128 inode attempts, <=2 synthetic writers |
| Transfer | Small reviewed harness/synthetic fixture <=256 KiB; sanitized export <=16 MiB over existing IAP |
| Incremental credit planning ceiling | USD0.10; not a hard billing cap |

Google lists e2-standard-4 in us-central1 at USD0.13402284/hour; 15 minutes is about
USD0.03351 for compute at that public rate. Existing disk/registry storage keeps
its baseline costs even while stopped. No disk capacity is added by writing an
image inside the existing disk. Taxes, delayed billing and any network charges
are not treated as precisely measured here. If rechecked costs exceed USD0.10,
stop before start and report rather than extending authorization.
[Official VM pricing](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en).

The previous generic 256 MiB loopback suggestion is replaced by **512 MiB for
XFS**, because current upstream mkfs.xfs documents a 300 MiB minimum. This is a
justified plan-size correction, not a root filesystem or release change.
[Upstream mkfs.xfs manual](https://kernel.googlesource.com/pub/scm/fs/xfs/xfsprogs-dev/+/master/man/man8/mkfs.xfs.8.in).

## 4. First guest checks, only after the approved safe boot

Use existing IAP tunnel + OS Login, not a public listener. Confirm identity, sudo,
uname/kernel XFS/quota/loop features; locate mkfs.xfs, xfs_quota, xfs_io, losetup,
findmnt, fallocate, Python/SQLite, Docker CLI and the exact cached executor image.
Check filesystem type/mount options, free bytes/inodes, MemAvailable, Docker driver,
current containers and host listeners without opening application data or secrets.

No dependency installation, kernel-module installation, new package repository or
large image pull is assumed authorized. Missing tools/features/cached image mean
stop and report. Require no application containers, model services, data-volume
mounts or unapproved listeners to be running. A failed pre-boot guarantee is not
converted into permission to stop already-started services after the fact.

Run the Docker daemon only if necessary and explicitly included in future approval,
after independent pre-boot assurance that no existing containers can autostart.
Do not let socket activation bypass that assurance. No Compose up/down, application
entrypoint, migration, model loading or storage-object access is part of the test.

## 5. Disposable XFS filesystem — proposed operations, NOT RUN

Create a root-owned 0700 session directory under /var/tmp with a fresh UUID.
Resolve and verify its exact path; exclude Docker data root, deployment paths,
database directories, model/cache directories, existing volumes and symlinks.
Inventory every file, loop association, mount ID, filesystem UUID/label, project
ID and test-container ID before mutation. Controller must reject reuse or a
pre-existing backing file.

Allocate exactly 512 MiB using fallocate, verify a regular non-symlink file and
its logical/allocated size, then associate one unused loop device with that exact
file. Verify the association again. Format **only this new disposable image's
loop device**, with no external log device and no force-overwrite option. Never
pass the boot device, a partition, an existing loop association or a guessed path
to mkfs. If the tool rejects the fixed capacity, stop rather than enlarge it.

Mount the new XFS filesystem on the session's empty mountpoint with
prjquota,nosuid,nodev,noexec. Verify its unique UUID, loop backing file, XFS type
and active project accounting/enforcement before any writer. No fstab, root
remount, global quotaon, /etc/projects, /etc/projid or Docker storage configuration
change. XFS project paths can be supplied directly to the quota utility.
[XFS quota manual](https://man7.org/linux/man-pages/man8/xfs_quota.8.html),
[kernel mount options](https://docs.kernel.org/admin-guide/xfs.html).

Example shape only, subject to the safety assertions above:

```text
xfs_quota -x -c 'project -s -p <verified-session-mount>/op-a 31001' <verified-session-mount>
xfs_quota -x -c 'limit -p bsoft=8m bhard=8m isoft=32 ihard=32 31001' <verified-session-mount>
```

Use distinct project IDs/trees for op-a and op-b on this new filesystem. Verify
inheritance flags and active hard limits before chown to the executor's verified
unprivileged numeric UID. Do not assume that ownership or a directory name imposes
quota. Root control paths, journal and sibling tree must not be exposed to writers.

## 6. Planned enforcement and lifecycle tests — all NOT_EXECUTED

| Scenario | Required evidence |
|---|---|
| Native byte exhaustion | Small writer attempts <=12 MiB with fsync/allocation barriers; kernel rejects excess reservation/allocation with EDQUOT/ENOSPC; project report proves hard limit. Record logical vs allocated bytes. |
| Native inode exhaustion | Attempt <=128 empty files under ihard=32; creation rejected by kernel. Account for the existing project directory and nested directories in the threshold. |
| Nested tree | Descendants inherit project identity; allocation counts against same project. No privileged ID change by executor. |
| Independent quotas | op-a reaching a limit does not consume op-b's project allowance; two bounded synthetic writers, not parallel media jobs. |
| Persistent output/handoff | Valid under-limit file survives executor exit; authorized broker checks hash/size/regular-file identity after stop/reap. No application storage upload. |
| Container byte/inode enforcement | Repeat actual failures from non-root restricted executor against bind-mounted project directory. Mount must retain the same XFS UUID/quota semantics inside container. |
| Alternative paths | Root/input writes rejected; temp and shm have explicit small tmpfs byte/inode caps; no unrestricted fallback mount or writable layer. |
| Isolation | No network, Docker socket, credentials or sibling output visibility; correct UID/capabilities/NNP/seccomp and cgroup limits retained. |
| Forced executor termination | Partial file remains counted; failure cannot become success; only exact owned container terminated. |
| Broker interruption | Independent watchdog reaps executor using durable record plus labels/IDs, without restarting broker; output disposition recorded. |
| Watchdog restart | Reconcile durable active/expired records; never reset deadline or execute the operation again. |
| Duplicate identity | Concurrent/repeated submission produces one operation; terminal identity survives restart, no billing or queue activity. |
| Cleanup/accounting | Close writers, remove only owned partial files, sync and report quota release before reusing project; no cross-operation cleanup. |
| Probe sample/performance | Five fixed synthetic probes, actual startup/probe/round-trip times, memory peak, CPU and cleanup intervals; bounded under-limit write sample and exhaustion latency. |

Project reservations/metadata can cause rejection below the nominal file byte
ceiling. Report measured thresholds, baselines and kernel quota state; do not
require exactly 8 MiB of payload or confuse a whole-filesystem ENOSPC with an
independent project limit. A post-write size assertion is not enforcement proof.

## 7. Executor/broker plan compatibility

No production release or prototype image publication is necessary for a quota
test. Prefer a verified **already cached** worker image from the existing mixed
GAR lock as a tool carrier, with entrypoint explicitly replaced by a fixed
reviewed Node test program/FFprobe invocation. Never run its application entrypoint.
Inspect cached digest and safe environment keys first; do not pass APP_ENV_FILE.
If the approved cached image cannot supply required tools safely, stop; do not
pull a mutable replacement or build an application release on the VM.

The current P2 executor image is local-only and must not be assumed available in
GAR. A cloud-specific test harness/closed executor command adapter must be
prepared and locally validated separately before startup. Broker and watchdog
can use host Python/Docker tools under separately named transient supervision;
both remain trusted daemon-authorized components. Their SQLite journal is a new
prototype-local file, never ClipForge PostgreSQL. No production package changes.

Executor policy: fixed immutable image; UID/GID verified non-root; network=none;
readonly root; cap-drop ALL; no-new-privileges; default seccomp; <=0.5 CPU,
<=256 MiB memory/no extra swap, <=16 PIDs; restart=no; log-driver=none; stdout and
stderr <=64 KiB capture. Bind only sealed input/harness read-only and the exact
project output directory read/write with private propagation. No parent project
mount, Docker socket, model, application volume, host PID namespace or devices.
Use separately bounded /tmp and /dev/shm (e.g. 1 MiB/64 inodes each), accounted
inside memory cap. Test actual alternate writes instead of assuming readonly root
covers every runtime mount. Only trusted control process may administer quotas.

Before each launch, revalidate that the bind source is still the intended mounted
XFS project tree; an unmounted path must not fall back to the unbounded underlying
root directory. Stop on daemon mount-namespace visibility differences. Do not
change Docker mount propagation/global settings to make the test work.

Existing P2 durable identity, caller checks, fixed commands and terminal CAS must
remain; adapt operator-controlled storage paths only in prototype code. Job leases,
commercial credits, retry counters, BullMQ and application records stay untouched.

## 8. Shutdown and cleanup procedure

Before the future start, verify controller principal stop permission and arm an
independent, bounded stop controller outside the target VM. Use existing Cloud
Shell only; no new Scheduler job, service account, VM or other cloud resource.
Verify its PID/deadline before start. Guest fallback and provider cap supplement
it, not replace it. Cloud Shell/browser loss alone must not extend the session.

Finally-style teardown, regardless of result:

1. Close admission; cancel only owned operations; stop/reap exact recorded executor
   IDs. Keep watchdog active until executor exit is confirmed.
2. Verify/retain sanitized evidence before removing prototype journal/outputs.
   Never export credentials, application data, raw environment or private media.
3. Remove owned files in each quota tree; sync; record project block/inode usage.
   Confirm no open handles or owned containers retain the test mount.
4. Unmount only the verified session XFS mount; detach only its verified loop
   association; verify no mount/loop remains. Then unlink only the recorded image,
   root-owned harness and session artifacts. No broad rm, prune, force or lazy
   unmount, existing-volume removal or daemon restart.
5. Stop the existing VM and independently verify Compute status TERMINATED, same
   boot disk ID/100 GB/attachment/autoDelete=false, no extra cloud resources.

If cleanup cannot finish within the reserve, **stop the VM rather than extend the
session**. Do not unlink a mounted backing file or detach a busy/unverified device.
Report any retained session-owned file/loop state and request separate cleanup
authorization; do not silently claim full cleanup. No existing staging service
should need restarting because it must never have been started for this test.

## 9. Acceptance and current disposition

Today: no filesystem allocated, no mount/format, no executor/probe, no quota test,
no guest boot and no performance measurement. Guest free space, quota utilities,
kernel features, data integrity, cached image and service startup safety remain
unverified. Historical P1/P2/P3 results remain unchanged.

Future PASS requires both kernel-enforced project byte and inode limits, no
container bypass or unbounded write alternative, durable restart/cleanup evidence,
preserved staging resources and confirmed VM termination. Filesystem-only success
must be reported separately if container or recovery checks cannot run. Any missing
mandatory boundary leaves production integration BLOCKED.

**Request one explicitly bounded session only after the pre-boot and shutdown
gates are resolved/approved. Do not treat this plan as authorization to start.**

Project file created: `docs/SECURITY_MEDIA_ISOLATION_P3_CLOUD_PLAN.md` only.
Existing project files modified: none. All prior dirty files and release hashes
are checked locally; no commits or pushes. Ignored sanitized planning receipts
are in `.deploy-test-media-isolation-p3-cloud-plan/`.

## 10. Conditional execution and schedule preflight — 2026-10-31

**Phase A: BLOCKED. Phases B–D: NOT EXECUTED.** This is the result of the
conditionally authorized execution request, rather than a new request to boot.
Cloud access used Codex's authenticated in-app browser and Cloud Shell only.
No desktop or personal-browser automation was used during this resumed check.

### Repository integrity

Branch main and HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 are unchanged.
The current inventory contains 36 pre-existing dirty files, rather than the stale
21-file prompt count. All 36 matched the saved SHA-256 baseline before this
append. This document is the only project file changed by this task; its earlier
content remains intact. Nothing was staged, committed or pushed. Inventory is
stored locally in ignored .deploy-test-media-isolation-p3-schedule/baseline.json.

### Fresh cloud observations

- Project inspiring-tower-423517-i6; VM clipforge-staging, us-central1-a:
  TERMINATED, ID 1495688738560510510. No VM start or guest command was issued.
- Existing disk clipforge-staging, ID 8575457467158465070: 100 GB, READY,
  attached only to the original VM, autoDelete=false. These are metadata checks;
  filesystem and application-data integrity remain unverified offline.
- Existing runtime safeguard remains 7200 seconds, STOP, automaticRestart=false.
- Instances list contains only the terminated staging VM; snapshots, reserved
  addresses and resource policies lists are empty. This is a bounded Compute
  inventory, not a claim that every service in the project has been inventoried.
- Welcome Console explicitly reports Free Trial, expiry January 24, 2027, and
  "$0 out of $300 credits used". This rounded display does not supersede the
  earlier more precise USD299.82 balance or establish an exact current balance.
- Billing remains enabled; existing USD300 project-filtered budget is saved.
  CURRENT_SPEND thresholds remain USD25/75/150/225/275, EXCLUDE_ALL_CREDITS,
  default notification routing (notificationsRule={}). Actual delivery untested.
  Alerts are not spending caps. No billing or budget settings were changed.
- Staging IAP rule permits TCP22 from 35.235.240.0/20 to the runtime service
  account; default public SSH/RDP rules remain disabled. Default ICMP/internal
  rules remain present. No ingress or IAM rule was changed.
- Instance metadata keys are block-project-ssh-keys and enable-oslogin; project
  metadata contains ssh-keys only. Values were not exported. No startup-script
  metadata is present, but this does not prove guest startup suppression.
- Project IAM readback lists artifactregistry.serviceAgent,
  compute.instanceGroupManagerServiceAgent, compute.serviceAgent, editor and
  owner roles across five bindings. This role-only inventory does not verify
  effective principal permissions or schedule service-agent authorization.

Read-only commands used: gcloud compute instances describe/list, disks list,
resource-policies list, snapshots list, addresses list, firewall-rules list,
project-info describe; gcloud projects get-iam-policy; gcloud billing projects
 describe and budgets list. JSON was filtered to sanitized fields in Cloud Shell.
Initial nested gcloud projections returned null; full JSON was parsed in memory
and only metadata key names / IAM role names were printed to resolve that issue.

### Hard-gate finding and execution receipt

The recorded deployment uses restart: unless-stopped, including Ollama. The
existing diagnosis records failure before the explicit container-stop loop and
no saved proof that Docker/socket/containerd or independent model service units
were masked. Their persisted guest startup state is unknown. No metadata startup
script is insufficient evidence. Stopping services after boot would violate the
pre-boot gate. SSH cannot inspect this stopped guest; no existing independent
recovery host appears in the instance inventory. New helpers, snapshots and
clones are outside this plan. Historical benchmark recovery remains closed.

Therefore no authorized method currently establishes positive pre-boot suppression.
No VM boot, XFS allocation, formatting, mount, quota write, executor, inference,
watchdog experiment or application operation occurred. Native byte/inode quota,
containment, cleanup and performance tests: **0 executed**, all BLOCKED by Phase A.
No test results from earlier P1/P2 runs are presented as new results.
Cloud runtime consumed by this task: 0 minutes; incremental VM compute: USD0.
Existing disk/registry storage charges continue; no new resource was created.
No temporary cloud resources require cleanup. Original VM remains TERMINATED.

### Schedule disposition and next prerequisite

clipforge-daily-schedule does not exist and is not attached; resource ID and
expiration are not applicable. Proposed cron remains 0 7 * * * / 0 19 * * *,
Asia/Manila. There is no next scheduled start. The two-hour STOP cap is unchanged.
No schedule permissions were granted or exercised. Full spend forecast and
replacement runtime guard verification are deferred because P3 has not passed;
there is no assertion that the USD200 operating / USD100 reserve gate passes.
Previously reviewed Google documentation notes schedule execution can be delayed
up to 15 minutes; this must be accounted for before any future attachment.

Smallest next prerequisite: obtain trustworthy evidence of the current persisted
pre-boot guest service/container startup state and a separately reviewed way to
suppress it before normal boot. Reviewing an already-existing operator receipt
would incur no incremental cloud resource cost. No such receipt is available.
If it requires another access or recovery mechanism, its safety and cost are
UNVERIFIED and outside this authorization; no new recovery attempt is proposed.
Additional start approval alone does not resolve the stricter gate.

Next milestone: resolve the pre-boot startup-assurance gate, then execute the
already bounded P3 test only under satisfied authorization. Production adapter
integration and scheduling remain BLOCKED. Public-beta readiness is unchanged.
