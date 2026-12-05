# S2D-P3-R1: offline pre-boot safety recovery

Date: 2026-10-31 (Asia/Shanghai). Source main:
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
References: [authoritative P3 plan](SECURITY_MEDIA_ISOLATION_P3_CLOUD_PLAN.md),
[ADR](SECURITY_MEDIA_ISOLATION_ADR.md), [P2](SECURITY_MEDIA_ISOLATION_P2.md),
[historical diagnosis](PHASE_3H_3B_7B_DIAGNOSIS.md).

**R1: PARTIAL — read-only inspection/design completed; execution not authorized.**
The original pre-boot gate remains BLOCKED. No original VM start, recovery resource,
disk detach/write, quota test, inference, deployment, IAM/network mutation, commit
or push occurred. Historical benchmark recovery remains closed and INCONCLUSIVE.

## 1. Fresh read-only evidence

Cloud operations used the authenticated Codex in-app browser and its Cloud Shell;
no personal browser or desktop automation. Google APIs were queried with explicit
project identity. Temporary access-token use for testIamPermissions stayed inside
Cloud Shell process memory; no token value was printed or written to the report.

| Check | Observation / limit |
|---|---|
| Project | inspiring-tower-423517-i6 |
| Original VM | clipforge-staging, us-central1-a, ID 1495688738560510510, TERMINATED, e2-standard-4 |
| Boot disk | clipforge-staging, ID 8575457467158465070, 100 GB pd-standard, READY, sole original-VM attachment; boot=true, autoDelete=false, deviceName=persistent-disk-0 |
| Encryption | No customer-supplied/CMEK diskEncryptionKey reported; Google-managed at-rest encryption. Guest filesystem encryption/type not established by Compute metadata |
| Source image | Ubuntu 24.04 amd64, ubuntu-2404-noble-amd64-v20261024; no guest binaries executed |
| Stop safeguard | maxRunDuration=7200s, instanceTerminationAction=STOP, automaticRestart=false; unchanged |
| Metadata | Instance keys block-project-ssh-keys / enable-oslogin; project key ssh-keys. No startup/user-data script keys observed; values not exported |
| Compute automation | No instance templates, instance groups, resource policies or attached schedule |
| Existing recovery material | Snapshots and machine-images lists empty; only the original VM/disk. No adequate offline backup was verified. Other private backup contents were not searched |
| Cloud Scheduler | us-central1 jobs read rejected SERVICE_DISABLED; API not enabled by this task. Not a successful empty inventory |
| APIs | compute, iap, oslogin, iam, iamcredentials, sts, artifactregistry, billingbudgets enabled |
| Trial | Console explicitly shows Free Trial, USD299.82 credit / 85 days remaining, expiry January 24, 2027; rounded welcome usage also shows USD0 used. Billing data can lag |
| Budget | Saved USD300 project-only budget; CURRENT_SPEND USD25/75/150/225/275, EXCLUDE_ALL_CREDITS, default notification routing. Alerts are not caps; mail delivery untested |
| Network | clipforge-staging-us-central1 subnet, privateIpGoogleAccess=true, 10.50.0.0/24 |
| IAP firewall | TCP22 from 35.235.240.0/20 targets staging runtime service account, not arbitrary rescue VMs. Public default SSH/RDP disabled; default ICMP/internal rules belong to default network |

Read-only project testIamPermissions returned all 19 requested permissions:
compute.instances.create/delete/stop/attachDisk/detachDisk/setMetadata/osAdminLogin;
compute.disks.create/delete/createSnapshot/use/useReadOnly;
compute.snapshots.create/delete/useReadOnly; compute.subnetworks.use;
compute.firewalls.create/delete; iap.tunnelInstances.accessViaIAP.
This tests the current caller at project scope, not a grant or a proof that every
future resource-specific/org-policy condition and SSH exchange will succeed.
No new roles or service-account impersonation were requested.

No all-service or cross-project orchestration assurance is claimed. GitHub/external
operators could still issue start/update requests; they must remain quiescent for
the future maintenance window. The observed lack of templates/schedules is not
proof of guest autostart suppression.

Command families: gcloud compute instances/disks describe/list, snapshots list,
machine-images list, instance-templates list, instance-groups list,
resource-policies list, project-info describe, firewall-rules list,
networks subnets describe; services list --enabled; billing projects describe;
billing budgets list; scheduler jobs list; project testIamPermissions.

## 2. Selected recovery method — proposal, NOT EXECUTED

Use Google's clean-OS rescue-host pattern, with stricter offline inspection than
the generic chroot procedure. Never boot the original OS or execute binaries from
its filesystem. A modified clone alone cannot satisfy the next-boot requirement.

Proposed resource ceiling, all uniquely session-labelled in us-central1:

- One standard snapshot of the stopped 100 GB original disk, stored in us-central1.
- One restored 100 GB pd-standard inspection disk, attached READ_ONLY at Compute
  level, never booted. Verify sourceSnapshotId, source disk ID and snapshot READY.
- One clean Google Ubuntu 24.04 e2-small rescue VM in us-central1-a, with one
  10 GB pd-standard boot disk; no external IP, no runtime service account or scopes.
- One temporary IAP-only TCP22 ingress rule, source 35.235.240.0/20, targeting an
  unpredictable rescue-only network tag in the staging VPC. Do not edit the
  existing staging rule. No HTTP/application ingress, NAT or public SSH.
- No new service account, IAM binding, bucket, model or application image.

The existing firewall does NOT support this no-service-account rescue host.
Creation of the narrowly targeted temporary rule requires explicit approval;
attaching the privileged runtime identity merely to match its rule is rejected.
Browser SSH supports IAP for internal-only VMs, but actual connection remains
NOT_TESTED until an approved host exists. Establish that connection BEFORE
detaching or writing the original disk. On failure, stop and clean up; no retry
by changing identity, adding external IP or broadening ingress.

Use OS Login and block project SSH keys. No startup scripts copied from the source.
The clean rescue guest must not auto-mount secondary disks, activate discovered
swap/LVM arrays, run fsck, install Docker, or launch any original service. Confirm
guest image/tool availability and effective firewall policies before creation;
missing prerequisites stop execution. Private Google Access is not general
Internet egress: no apt downloads are assumed necessary or authorized.

## 3. Future sequence and hard stop conditions

1. Reverify VM/disk IDs, TERMINATED state, attachments, trial, permissions, firewall
   and maintenance exclusivity. Record disk interface/deviceName/boot/Keep Disk,
   instance metadata fingerprint and original service/configuration evidence.
2. Create the one regional-location standard snapshot; require READY and exact
   sourceDiskId. Restore the inspection disk. Snapshot readiness alone does not
   prove mountability: inspect the restored copy before any original-disk change.
3. Arm independent Cloud Shell STOP control for the rescue VM, provider
   maxRunDuration=1800s/STOP with automaticRestart=false, and a guest shutdown
   fallback. Start rescue once; no original start. Admit work only while at least
   ten minutes remain for reattachment/cleanup; normal work ends by minute 20,
   request stop by minute 25. No automatic extension or retry.
4. Confirm SSH, clean host identity and no source services. Resolve the inspection
   disk by recorded Compute device identity, serial and filesystem UUID, not a
   guessed /dev/sdX. Verify read-only block flag and Compute attachment mode.
   Identify partition table/filesystem without executing source code. Mount only
   the identified root partition ro,noload,nosuid,nodev,noexec for ext4, or
   ro,norecovery,nouuid,nosuid,nodev,noexec for XFS. No journal replay, repair,
   chroot, bind-mounted /proc/dev/run, or automatic mount of /etc/fstab entries.
   Unknown filesystem/encryption, dirty filesystem requiring replay, unsafe links,
   separate uninspected boot/service partitions or mount failure => STOP.
5. Inventory all activation paths in section 4. Create a closed, path-specific
   reversible change manifest from actual findings. Unfamiliar executable boot
   hooks/supervisors prevent approval; do not guess. Read only necessary configs,
   unit definitions and selected Docker restart-state fields; never export raw
   Docker metadata/environment, private keys, databases, model data or credentials.
6. Only under explicit original-disk-write approval, unmount the clone. Detach
   original boot disk from the still-TERMINATED original VM. Attach it as a
   non-boot data disk to the rescue host. Reverify exact disk ID/serial/UUID, mount
   it read-only first, and compare approved configuration hashes to the clone.
   Any unexpected change stops the mutation phase.
7. After clean filesystem assurance, perform the approved narrow RW mount and
   apply only recorded filesystem configuration changes. Archive each original
   file/symlink, ownership/mode and hash on protected storage, with a sanitized
   receipt outside the source disk. Do not execute source binaries or scripts.
8. Verify masks and all discovered activation paths offline. Unmount cleanly,
   reattach original disk as the original VM's boot disk with original deviceName,
   interface, boot=true and autoDelete=false. Verify IDs/size/attachment again.
   Original VM must remain TERMINATED throughout.
9. Export sanitized receipt, remove only owned temporary resources and rule after
   confirming no original disk can be auto-deleted. Explicitly retain rollback
   snapshot for the approved window; report every remaining resource and charge.

If the deadline arrives during a disk transition, STOP the rescue VM and keep the
original VM stopped; never auto-delete a VM that might hold the original disk.
Report the exact attachment state and request separate completion authorization.
No blind detach, forced/lazy unmount, filesystem repair or time extension.

## 4. Startup inspection and minimum suppression

All guest items below are UNVERIFIED; names are inspection targets, not discoveries.
Known source evidence: compose.production.yml, compose.google-staging.yml and
compose.staging-real-ai.yml contain restart: unless-stopped. The prior shutdown
receipt does not establish explicit container stops.

| Activation path | Required inspection and proposed response |
|---|---|
| Docker/containerd | Inspect docker.service, docker.socket, containerd.service, aliases/drop-ins, rootless user units and snap variants. Persistently mask actual daemon/socket activation units; do not edit Docker restart metadata |
| Compose/app/AI | Inspect all system/local/user unit files, wants/requires links, timers/path/socket units, ExecStartPre/ExecStartPost, Ollama/Whisper, API/worker/benchmark/watchdog and other supervisors. Mask discovered workload units and their triggers |
| User activation | Inspect linger users, user unit enablement, shell login hooks and scheduled user tasks. Stop on direct workload invocation not covered by approved suppression |
| Cron/legacy boot | Inspect cron/anacron, crontabs, cron.d/periodic directories, rc.local, SysV init/runlevel links and boot-time at jobs. Mask relevant scheduler/compatibility activation or reversibly quarantine exact workload hooks after review |
| Cloud-init | Inspect system units, data-source config and retained per-boot/per-instance scripts without exporting secrets. If necessary use a reversible cloud-init.disabled marker and approved masks; preserve originals |
| Google guest tooling | Inspect google-startup-scripts.service and custom guest hooks. Mask script-execution unit if present, preserving SSH/OS Login/network guest-agent functions; do not blindly mask all guest agents |
| Early boot/generators | Inspect systemd generators, initramfs/boot arguments, alternate default targets and mounts capable of directly starting workloads. Unknown early executable path => BLOCKED; no initramfs/bootloader rewrite inferred |
| External control | Recheck metadata, schedules, instance groups and known external controllers before handback. No mechanism may unmask/start workloads during the window |

Prefer the rescue OS's trusted systemctl --root=<verified mount> filesystem-only
mask/disable operations, without --now, never chroot. Record masks as persistent
/etc/systemd/system/<unit> -> /dev/null and confirm unit aliases cannot bypass them.
Validate every path/parent beneath the mounted root and reject symlink escapes.
If an existing local unit occupies a mask path, back it up and obtain approval for
its exact reversible replacement; no --force overwrite. Back up prior absence as
well as content so rollback does not accidentally enable previously disabled units.

Masks block systemd activation, not direct binary execution by arbitrary root
scripts. Acceptance requires the complete boot-hook review, not only three masks.
No honest guarantee against a malicious cloud owner/root or future config change
is made. Bind evidence to disk ID, configuration hashes and metadata fingerprints.

**P3 compatibility:** leaving Docker masked prevents container autostart on normal
boot but also prevents using its production daemon for quota tests. Merely starting
that daemon manually may restart existing containers. R1 must NOT unmask it for
P3. Any later isolated executor-daemon strategy needs its own reviewed design and
authorization; do not change existing Docker data root, volumes or container state.
R1 success alone therefore does not establish every P3 execution prerequisite.

## 5. Rollback and cleanup

The verified pre-change snapshot plus mountable inspection copy must exist before
original writes. Keep protected file-level before/after manifests. Restore exact
pre-change files/links offline if a narrow rollback is needed. If corruption or
unexplained writes occur, stop; whole-disk restoration/replacement needs explicit
approval and cannot silently change the original disk identity. Do not write a
snapshot over an attached disk or treat snapshot READY as a tested full restore.

After successful handback: stop/delete only the rescue VM and its own boot disk,
delete the unmounted inspection disk and temporary IAP rule, and verify original
Keep Disk/attachment/TERMINATED state. Request explicit retention of the snapshot
for 24 hours for rollback review. Deletion after that review requires the approved
cleanup action; no automatic deletion of the last rollback copy. If retained
longer, report continuing storage cost and seek a new retention bound. Do not
purge a snapshot recycle bin or alter its retention rules without approval.

## 6. Bounded cost proposal, not measured charges

Current phase created no resource and consumed zero VM runtime. Existing disk and
registry baseline charges continue. Proposed future ceiling: **USD5 incremental**,
30-minute rescue runtime, temporary disks removed within one hour, snapshot
retention reviewed within 24 hours. This is a planning ceiling, not a billing cap.

| Component | Conservative arithmetic / uncertainty |
|---|---|
| e2-small | Official Iowa on-demand USD0.016752855/hour; 30 minutes ~USD0.00838; no free-tier assumption |
| 110 GB temporary pd-standard | At USD0.04/GB-month, one hour ~USD0.00603 (730-hour convention) |
| Regional standard snapshot | Up to 100 GiB billed bytes at USD0.05/GiB-month: 24 hours ~USD0.16438; actual compressed size unknown |
| Possible recycle-bin retention | Additional 72 hours at same rate ~USD0.49315 worst-case; actual policy/discount must be verified before execution |
| Snapshot transfer allowance | Conservatively reserve USD4 for 100 GiB upload + 100 GiB restore at USD0.02/GiB each; exact same-location applicability must be confirmed before creating resources; no claim it will be charged |
| IP/NAT/storage export | No external IP, new NAT or bucket proposed; no snapshot/media export to the PC |

Combined allowance ~USD4.672 before taxes/other applicable costs; reserve the
balance up to USD5. Snapshot bytes and pricing applicability can change this:
recheck the actual console estimate and retention rules. Stop if the estimate or
required resource set exceeds the approved ceiling. No commitment purchase,
billing upgrade or paid subscription. Extended snapshot retention adds up to
~USD0.1644/day plus applicable recycle retention; it is not free rollback storage.

## 7. Validation, disposition and authorization required

Read-only identity/inventory/permission observations ran successfully except the
Cloud Scheduler SERVICE_DISABLED response, explicitly not counted as an empty
list. Guest startup, snapshot restore, IAP session, suppression, quota tests and
rollback execution: **0 executed**. No application regression suite was rerun for
this documentation-only task. Local preservation/diff/secret checks are recorded
with the final task receipt. No assertion of R1 PASS or public-beta readiness.

Before execution, obtain explicit approval for the exact resource ceiling and
cost/runtime bounds above, the rescue-only IAP rule, original-disk detach/reattach
and narrowly manifested configuration writes, and rollback snapshot retention.
The R1-C user instruction requires this separate approval; earlier P3 and historic
diagnostic recovery approvals do not carry over. Once clone inspection identifies
the exact hook changes, any unanticipated modification requires review before
original writes. Do not start the original VM or schedule it in R1.

Only after actual on-disk verification may R1 be PASS. Recommend resuming P3 under
a separate bounded authorization after its remaining Docker/harness gates pass.

## 8. Official references reviewed

- [Google rescue-host procedure](https://docs.cloud.google.com/compute/docs/troubleshooting/rescue-vm).
- [Recover a VM disk](https://docs.cloud.google.com/compute/docs/disks/recover-vm).
- [IAP SSH](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap).
- [Disk/snapshot pricing and retention](https://cloud.google.com/compute/disks-image-pricing).
- [General-purpose VM prices](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en).
- [systemctl offline root operations](https://www.freedesktop.org/software/systemd/man/257/systemctl.html).

New project file: docs/SECURITY_MEDIA_ISOLATION_P3_R1.md. Existing project files
modified: none. All prior 36 dirty-file hashes and seven release hashes preserved.
Executed local checks: all 36 baseline hashes match; all seven release hashes
match; git diff --check passed (existing line-ending warnings only); new-report
trailing-whitespace check found zero lines; Gitleaks found no leaks. HEAD unchanged
and staging area empty. These checks are not runtime recovery/security tests.

Ignored local inventory receipt:
.deploy-test-media-isolation-p3-schedule/r1-baseline.json. No secrets, source media
or raw guest configuration included.

## 9. R1-I authorized inspection execution — 2026-10-31

**Inspection stage: PASS. Overall R1: PARTIAL; original boot remains BLOCKED
pending separately approved suppression.** This section supersedes the earlier
planning-only execution status. Authorization was snapshot/rescue inspection ONLY;
no original-disk write, detach, VM start, quota test or daily schedule was allowed.

### A. Executed environment and controls

Cloud access used only Codex's authenticated in-app browser/Cloud Shell. Reconnected
the existing Cloud Shell and accepted its normal API authorization; no new IAM role,
service account, PAT, key file, external IP or public application port was created.
Original VM/disk IDs, sole attachment, Keep Disk, trial and all five budget thresholds
matched preflight. Regional quotas: E2 CPUs 0/8; disks 100/2048 GB; instances 1/8;
snapshots 0/1000. No unexpected VM, disk or snapshot existed before creation.
Effective staging firewall inspection showed only its existing IAP rule.

One clean Ubuntu 24.04 e2-small rescue VM was created without service account,
scopes, external IP or startup-script metadata. A unique rescue-only network tag
matched one temporary ingress rule: source 35.235.240.0/20, TCP22 only. No original
rule was changed. IAP SSH actually succeeded. Provider maxRunDuration=1500 seconds,
STOP, automaticRestart=false was read back. Independent Cloud Shell watchdog PID
3225 was observed alive before inspection, configured to stop at 22 minutes; guest
shutdown was scheduled for 01:00:15 UTC. These are stricter than the 30-minute bound.
Normal cleanup stopped the VM before any fallback needed to fire; fallback firing
was NOT tested. The owned watchdog was terminated only after rescue deletion.

Snapshot sourceDiskId matched 8575457467158465070 and became READY. The restored
disk's sourceSnapshotId matched 6228353909720123868. Compute attachment was verified
READ_ONLY, non-boot, autoDelete=false; guest blockdev --getro returned 1. The original
disk was never detached, attached to rescue, mounted, or written by this operation.

### B. Resource receipts and cleanup

All timestamps below are UTC on 2026-10-31, converted from Compute API timestamps.
VM and disks used us-central1-a; snapshot storage location was us-central1;
firewall is a global rule in the existing staging VPC.

| Resource | ID | Created UTC | Final disposition |
|---|---|---|---|
| clipforge-r1i-20261031-safety snapshot | 6228353909720123868 | 00:32:51.825 | READY, explicitly retained for 24-hour rollback review |
| clipforge-r1i-20261031-inspection disk | 5580602485624047319 | 00:37:12.631 | Unmounted, detached, deleted |
| clipforge-r1i-20261031-iap firewall | 6132129651399100019 | 00:38:52.421 | Deleted |
| clipforge-r1i-20261031-rescue VM | 1283330269654844999 | 00:39:04.444 | TERMINATED verified, then deleted |
| Rescue VM's own 10 GB boot disk | Separate numeric disk ID not captured | Created with rescue | Deleted with --delete-disks=boot; final disk inventory confirms absence |

Rescue lastStartTimestamp: 00:39:38.346 UTC; lastStopTimestamp: 00:46:28.295 UTC.
Observed start-to-stop interval: **409.949 seconds (6 minutes 49.949 seconds)**.
All root/boot/EFI inspection mounts were removed; separate SSH check returned
UNMOUNT_CHECK_EXIT=0 and NO_INSPECTION_MOUNTS_REMAIN before detachment.
No forced/lazy unmount or filesystem repair was used.

Final Compute inventory: only original clipforge-staging VM TERMINATED, original
100 GB disk READY, retained safety snapshot READY, and the five original firewall
rules. Pending Compute operations: 0. No unintended temporary compute/disk/rule
remains. Original last start/stop timestamps are unchanged from October 27 UTC;
original disk ID 8575457467158465070 remains attached, boot=true, autoDelete=false.
This proves metadata/operation preservation and absence of original guest execution;
no whole-disk before/after byte hash or application database integrity test is claimed.

### C. Read-only findings

Root: ext4, label cloudimg-rootfs, UUID 016a55ad-ee12-4ca2-ba46-31afd363950e,
99 GiB partition. Boot: ext4, UUID 09dea5d2-bc19-4076-9055-b7f9cc3d1e6b,
913 MiB. EFI: vfat, UUID 457C-68AA, 106 MiB. Both ext4 filesystems reported clean.
Root/boot were mounted ro,noload,nosuid,nodev,noexec; findmnt reported ro and
norecovery for root. EFI was mounted ro,nosuid,nodev,noexec. No source binary,
chroot, Docker daemon or application process was executed.

Copied root df: total 102,888,095,744 bytes; used 23,166,640,128; available
79,704,678,400 (about 74.23 GiB). This is snapshot-time capacity, not current runtime
headroom or proof of XFS/kernel/quota utilities on the original guest.

Inventory returned 121 configuration links, 107 configuration-file records,
20 relevant vendor-unit records, three boot-config records, 12 Docker-container
records and seven Compose records. Supplement: six user hooks, 84 legacy activation
links, 12 Docker state records, six unit-entry records and three bootloader configs.
No over-limit/uninspected record was emitted. Searches are bounded configuration
inspection, not an exhaustive malware audit or guarantee against privileged actors.

| Startup path | Actual evidence | Boot implication / proposed handling |
|---|---|---|
| Docker daemon | /etc/systemd/system/multi-user.target.wants/docker.service -> /usr/lib/systemd/system/docker.service; ExecStart /usr/bin/dockerd | Enabled daemon activation; propose persistent mask |
| Docker socket | /etc/systemd/system/sockets.target.wants/docker.socket -> /usr/lib/systemd/system/docker.socket; ListenStream /run/docker.sock | Enabled socket activation can start daemon; propose persistent mask |
| containerd | /etc/systemd/system/multi-user.target.wants/containerd.service -> /usr/lib/systemd/system/containerd.service; /usr/bin/containerd | Enabled runtime; propose persistent mask |
| PostgreSQL and Ollama containers | /var/lib/docker/containers/<id>/hostconfig.json RestartPolicy.Name=unless-stopped; config.v2.json HasBeenManuallyStopped=false | Concrete automatic-restart risk if Docker starts; Running=false alone is insufficient |
| Other containers | Redis, Web, API, Worker, MinIO, proxy, private Mailpit, Whisper also unless-stopped, manuallyStopped=true; migrate/minio-init restart=no | Preserve all metadata, containers, volumes and images; do not edit restart flags offline |
| Compose | /opt/clipforge/infrastructure/compose.production.yml plus seven recorded Compose files, including recovery/private-mail overlays | Defines unless-stopped policies; no separate custom application systemd unit detected |
| Cloud-init | cloud-init/local/config/final enablement and hotplug socket present; inspected /etc/cloud and scripts locations | Generic boot tooling exists; no application launch hook detected in inspected per-boot/per-instance script locations |
| Cron/user activation | cron.service enabled; inspected cron directories, crontab, user hooks, linger/user units and SysV links | No custom ClipForge/AI launch detected in inspected hooks; do not disable unrelated cron blindly |
| Google guest tooling | google-startup-scripts.service enabled; /usr/bin/google_metadata_script_runner; guest-agent, OS Config agent and shutdown-script units enabled | Metadata had no startup script; bind future approval to rechecked metadata. Preserve SSH/OS Login agents |
| Bootloader | Separate boot/EFI grub configs hashed; no custom init= or workload-name markers detected | No detected direct workload launch in these configs; initramfs binaries were not reverse engineered |

All 12 saved Docker State.Running values were false. That does NOT mean each
container was explicitly stopped. Crucially, PostgreSQL and Ollama each have the
manual-stop flag false, confirming the reason for the original hard gate. No
inference was run to test this risk. No independent host-installed Ollama/Whisper
unit or custom application unit was discovered in the inspected system/user paths.

### D. Exact minimum original-disk change proposal — NOT APPLIED

Under a separate bounded offline-modification authorization, create persistent
systemd masks on the ORIGINAL next-boot filesystem:

1. /etc/systemd/system/docker.service -> /dev/null
2. /etc/systemd/system/docker.socket -> /dev/null
3. /etc/systemd/system/containerd.service -> /dev/null

Verify absence or record existing type/content at those exact override paths before
writing; do not force-replace unexpected units. Preserve enabled wants links and
vendor units so rollback can remove only the three newly introduced masks. Verify
alias resolution, systemctl --root is-enabled=masked, and metadata/unit hashes
offline. Never use --now, chroot, source executables or Docker metadata edits.
Vendor unit SHA-256 evidence:

- docker.service: a12d90fd03761bf79659a185c4a2c40e08934d7ada9e05130e64bd5eb4d634aa
- docker.socket: 96cd0d89474816ddfb03893b44c36e7d744254aed1bf6d30eca65ff396114656
- containerd.service: bd1effcf6d9cd564c232b631b353b2758f174160e3d8c078a792363b59f113d0

Recheck all boot hooks and instance/project metadata against this inspection before
any write. A new direct invocation, override, external controller or changed disk
state stops that stage; the three masks are the minimum for the observed state,
not a blanket guarantee against future root/cloud configuration changes. No need
to disable cloud-init, cron, OS Login or Google guest agents was demonstrated.

Keep the original VM TERMINATED. Any later original-disk detach/RW attach/mount,
rescue-resource recreation, masks and reattachment require separate explicit
approval. Use the retained snapshot only if original state remains unchanged;
otherwise stop and review backup validity. Back up exact pre-change override state,
verify masks offline, unmount cleanly and reattach the same disk ID with original
boot/device/Keep Disk settings. Full snapshot restoration is not silently authorized.
No rollback was needed or executed in this inspection stage.

Starting the production Docker daemon later could still restart these containers.
Do not unmask it to run P3. The separately reviewed executor-daemon/harness gate
remains necessary before quota tests. No daily schedule is configured.

### E. Financial evidence and snapshot retention

Preflight bound was the approved USD5 ceiling: compute <=30 minutes, 110 GB
transient disks <=one hour, one regional snapshot for 24 hours, conservative USD4
snapshot upload/restore allowance and potential recycle-bin retention. Public
prices were rechecked for runtime control and snapshot storage; the same-day
reviewed Iowa e2-small rate is USD0.016752855/hour, pd-standard USD0.04/GB-month,
regional standard snapshot USD0.000068493/GiB-hour. No free-tier entitlement assumed.

Observed billed amount is unavailable (billing lag); these are estimates:

- Rescue start-to-stop compute: approximately USD0.001908 at the stated rate.
- Temporary disk allowance: <=USD0.00603 for 110 GB for one hour.
- Snapshot actual storageBytes: 15,834,408,576 = 14.74694 GiB; approximately
  USD0.024241 per 24 hours, USD0.001010/hour, while retained.
- Potential additional 72-hour recycle retention: about USD0.07272 at that size;
  actual applicability/discount not claimed. No recycle policy was altered.
- Even retaining the original conservative USD4 transfer allowance, these bounds
  total about USD4.105, below USD5. No claim of actual transfer billing or a hard
  spend cap. Existing staging disk/registry storage is outside this incremental run.
- Last displayed Free Trial balance: USD299.82; expiry January 24, 2027. This is
  not a measured post-operation invoice or a claim that the operation was free.

Retain clipforge-r1i-20261031-safety (6228353909720123868) for rollback review by
**2026-11-01 00:32:51 UTC / 08:32:51 Asia/Shanghai**, 24 hours after creation.
No indefinite retention or automatic deletion is asserted. Its only ongoing new
charge is snapshot storage; review retention before that deadline and record any
extension. Eventual approved cleanup command is:

    gcloud compute snapshots delete clipforge-r1i-20261031-safety --project=inspiring-tower-423517-i6

Verify exact ID and absence of a continuing rollback requirement before deletion;
never purge recycle retention or delete another snapshot. The snapshot is the only
intentionally retained new cloud resource.

### F. Evidence, validation and repository preservation

Sanitized evidence and controller scripts are retained in the existing Cloud Shell
home under clipforge-r1i-20261031/: snapshot.json, resource-receipts.json,
attachment.json, host-check.log, disk-check.log, inventory-result.txt,
supplement-result.jsonl, unmount-check.log, rescue-stopped.json and prepare.log.
Collector output contains selected config paths/hashes, activation links and
non-secret restart flags; no environment contents, private keys, tokens, databases,
model files or historical inference diagnostics were exported. Evidence remained
available in Cloud Shell before deleting the rescue host.

One collector-wrapper string quoting error occurred locally in Cloud Shell before
its remote command ran. It was corrected without a second resource creation,
source write or original guest execution. Both collectors then returned exit 0;
mount cleanup check returned exit 0. Python syntax checks passed for the prepared
collector and control scripts. Application unit/integration/quota suites were not
run and are not claimed as passing.

Only this existing R1 document was modified. The prior 36 protected dirty files
remain unchanged; current baseline contained 37 files including this report.
Seven release hashes, HEAD and staging area are checked separately at final
validation. Ignored local receipt: .deploy-test-media-isolation-p3-schedule/
r1i-baseline.json. No commit, push, publication, deployment or release change.

### G. Next authorization boundary

Request a separate R1 modification phase for the three exact masks above, with
explicit temporary rescue-resource permissions, original-disk detach/reattach and
narrow configuration-write approval, bounded runtime/cost and snapshot-retention
handling. Do not infer those permissions from inspection approval. Original boot,
P3 quota verification and daily scheduling remain unauthorized in this stage.

## 10. R1-M authorized offline startup suppression — 2026-10-31

**R1-M: PASS. R1-V controlled startup remains NOT EXECUTED.** This is the latest
execution receipt; earlier planning/inspection sections remain historical evidence.
Only the three explicitly approved persistent unit masks were applied. Original
staging was never started. No P3 test, inference, deployment or schedule occurred.

### A. Preflight and scope

Using Codex's authenticated browser and Cloud Shell only, verified project
inspiring-tower-423517-i6, original VM ID 1495688738560510510 TERMINATED, original
disk ID 8575457467158465070 READY/100 GB/sole boot attachment/autoDelete=false.
Snapshot clipforge-r1i-20261031-safety, ID 6228353909720123868, remained READY with
that exact sourceDiskId. Its restoration and clean read-only mount were actually
proved in R1-I; no new restore disk or snapshot was created for R1-M.

No pending Compute operation or unexpected VM/disk existed at preflight. No instance
schedule was attached. Instance/project metadata still had no startup/user-data/
container declaration keys. Existing effective IAP-only staging rule was verified;
no existing network or IAM policy was changed. Current project testIamPermissions
returned all 12 requested recovery/IAP permissions, including attach/detach and
setDiskAutoDelete. Existing quota headroom was checked by the creation guard.
Free Trial displayed USD299.82 / 84 days remaining, expiry January 24, 2027; saved
USD300 budget and all five prior alert thresholds remained configured.

Cost plan: at most 30 minutes e2-small compute (~USD0.00838), 10 GB temporary
pd-standard boot storage <=one hour (~USD0.00055), and 48 hours of the retained
14.74694 GiB snapshot (~USD0.04848). No new snapshot/restore transfer, external IP,
NAT or bucket was needed. A USD0.10 planning allowance covers these components
with margin, below the authorized USD5 ceiling. Neither is a hard billing cap.
No free-tier discount or billing upgrade was assumed.

### B. Temporary resources and runtime safeguards

| Resource | ID | Creation UTC, 2026-10-31 | Final state |
|---|---|---|---|
| clipforge-r1m-20261031-iap | 2435363772593401448 | 02:20:56.089 | Deleted |
| clipforge-r1m-20261031-rescue | 5465743154479689341 | 02:21:06.790 | TERMINATED verified, then deleted |
| Rescue's own 10 GB boot disk | Numeric disk ID not separately captured | Created with rescue | Deleted with explicit --delete-disks=boot; absent in final disk inventory |

The clean Ubuntu 24.04 e2-small VM used us-central1-a, the existing staging subnet,
no service account/scopes, no external IP and no startup script. The temporary rule
allowed only IAP source 35.235.240.0/20 TCP22 to its unique rescue-only tag. No
original firewall rule was broadened. IAP SSH actually succeeded.

Read back provider maxRunDuration=1500s / STOP / automaticRestart=false. Independent
Cloud Shell watchdog PID 3091 was observed alive before disk handoff (48 seconds
elapsed), with a 22-minute STOP deadline. Guest shutdown fallback was armed on
connection. Normal cleanup completed first; fallback firing was not tested.
After VM deletion, only this owned watchdog process was terminated.

### C. Exact offline procedure and changes

Detached the original disk only while staging was TERMINATED. Reverified exact ID
and no users, attached it as rescue's non-boot READ_WRITE disk, deviceName
r1m-original, autoDelete=false. Identified root through stable
/dev/disk/by-id/google-r1m-original-part1 and UUID
016a55ad-ee12-4ca2-ba46-31afd363950e; root and boot ext4 filesystems reported clean.
Mounted root and auxiliary boot/EFI read-only first, with ext4 journal replay
suppressed, nosuid/nodev/noexec. No chroot, source binary, daemon or filesystem
repair was used.

All **257 baseline records** and three bootloader hashes matched R1-I. Startup
path-set checks covered system/user units, cron, cloud-init, startup/generator
locations and profile hooks. No new per-instance script or user unit was allowed.
No additional startup risk requiring a fourth mask was found within this inspected
configuration. No claim is made against arbitrary future privileged configuration
changes; metadata and external automation must be rechecked before R1-V.

All three target override paths were absent, so there were no local unit files to
replace. Captured pre-change state and metadata on the rescue filesystem before
writing. Unmounted the read-only root and mounted that same root partition
rw,noatime,nosuid,nodev,noexec. Applied exactly:

    systemctl --root=/mnt/clipforge-r1m-root mask docker.service docker.socket containerd.service

No --runtime, --now, --force or plain rescue-host systemctl mask was used.
Persistent new filesystem entries:

| Original guest path | Before | After |
|---|---|---|
| /etc/systemd/system/docker.service | ABSENT; unit enabled | Symlink -> /dev/null; masked |
| /etc/systemd/system/docker.socket | ABSENT; unit enabled | Symlink -> /dev/null; masked |
| /etc/systemd/system/containerd.service | ABSENT; unit enabled | Symlink -> /dev/null; masked |

Vendor units, enabled wants links, Docker restart policies and container metadata
were left intact. These are persistent disk-backed overrides, not runtime masks.
Actual behavior on a boot has not yet been tested.

### D. Independent verification and evidence

Offline is-enabled returned enabled for each unit before and masked for each unit
afterward. Independently checked each exact symlink with readlink=/dev/null.
Compared **1,445 pre-existing /etc file/link records**, including content hashes,
mode, UID/GID and symlink targets: the only changed configuration paths were the
three approved new masks. No other recorded file/unit content or metadata changed.
All **24 Docker JSON metadata files** matched before/after by file set and hash.

Docker aggregate SHA-256, identical before and after:
`d63792b86a292f25bb3045984b51ff2c0d00a6ef208d7c32ddfa9482e41adfe1`.
Pre-change /etc aggregate SHA-256:
`1cc62fb8487976f728cf76a591b268e3b1e2146069adab9c2bb53d6998e76828`.

Offline command exit: 0. Verification emitted PRE_WRITE_GATE_PASS,
MASKS_VERIFIED and ALL_ORIGINAL_FILESYSTEMS_UNMOUNTED. Writes were synchronized
and all mounts cleanly unmounted without ignored failures before disk detachment.
Normal mount/journal/superblock/directory bookkeeping is not a bitwise whole-disk
identity guarantee; the exact-three assertion concerns configuration paths. No
application databases, volumes, models or media were opened/processed by services.

Sanitized records persisted in the existing Cloud Shell home under
clipforge-r1m-20261031/: verification.json, offline-result.txt, offline-error.txt,
handoff.log, restored-attachment.json, resource-receipts.json, stop-receipt.json,
prepare.log, and bounded controller/collector scripts. Before/after target absence,
states, hashes and changed-path receipt were exported before rescue deletion.
No raw environment values, credentials, tokens or application data were exported.

### E. Restored disk and final inventory

Reattached the same original disk to the same original VM using boot=true,
deviceName=persistent-disk-0, SCSI, READ_WRITE, autoDelete=false. Verified original
disk ID 8575457467158465070, READY, 100 GB. Staging remained TERMINATED, with its
original lastStartTimestamp 2026-10-26T23:40:47.059-07:00 and lastStopTimestamp
2026-10-26T23:46:36.809-07:00 unchanged. Its existing 7200-second STOP cap and
scheduling settings were preserved. No daily schedule exists or is attached.

Confirmed the original disk had left rescue before deleting anything. Rescue was
stopped and independently read back TERMINATED, then deleted with its own boot
disk. Temporary IAP rule was deleted; owned watchdog stopped. Final inventory
contains only original staging VM/disk, retained safety snapshot and original five
firewall rules. Pending Compute operations: 0. No R1-M temporary resource remains.

### F. Snapshot and rollback readiness

Retained snapshot: clipforge-r1i-20261031-safety, ID 6228353909720123868, created
2026-10-31 00:32:51.825 UTC, storage location us-central1, READY. It contains the
pre-mask configuration. Its R1-I restore/mount proof and exact source identity are
preserved. No automatic deletion at the earlier review deadline was configured.

Next retention review: **2026-11-02 08:32 Asia/Shanghai (00:32 UTC)**. Estimated
ongoing storage ~USD0.024241/day at the last measured 15,834,408,576 stored bytes.
That review is not an expiration or deletion job. Extensions must remain explicit
and cost-bounded; the snapshot must not be retained silently indefinitely.

For a narrowly authorized offline rollback, verify the three paths are still these
exact masks and remove only those new links; their original states were ABSENT.
This restores previously enabled daemon/socket activation and therefore must not
be performed automatically. Preserve vendor units and original wants links.
If full recovery is needed, restore the snapshot to a separate explicitly approved
disk, verify it offline, and seek approval for any disk replacement/identity change.
Never overwrite/reformat the attached original disk. No rollback was needed here.
Eventual snapshot deletion requires confirming it is no longer needed for recovery
and separate approved cleanup; do not purge retention/recycle controls.

### G. Runtime and financial evidence

Rescue last start: 2026-10-31 **02:21:15.822 UTC**.
Rescue last stop: 2026-10-31 **02:25:10.224 UTC**.
Start-to-stop interval: **234.402 seconds (3 minutes 54.402 seconds)**.
Estimated compute at the reviewed Iowa e2-small rate: **USD0.001091**.
Transient 10 GB boot-disk allowance <=one hour: ~USD0.00055. Retained snapshot
48-hour allowance ~USD0.04848 (conservative inclusion of its whole review period).
Actual invoice/operation-attributed billing is unavailable due to reporting lag;
no claim is made that no charge occurred. IAP diagnostic transfer was small, no
private media or model transfer occurred. These estimates remain well below USD5.
Last visible trial credit USD299.82 is not an exact post-operation bill balance.

### H. Repository integrity and validation

Only this existing report was changed. Current dirty-file baseline had 37 files
including this report; all other 36 are preserved. All seven release hashes and
HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 remain unchanged; nothing staged,
committed or pushed. Local baseline receipt is ignored
.deploy-test-media-isolation-p3-schedule/r1m-baseline.json.
Cloud-side Python syntax checks passed for the prepared scripts. Executed offline
state, path-set, hash, mount and attachment checks passed as recorded above.
No application unit/integration suite, inference, startup test or P3 test was run.
Final local checks: all other 36 baseline files matched; seven release hashes
matched; Gitleaks found no leaks; git diff --check passed (existing line-ending
warnings only); report trailing-whitespace count was zero; staging area was empty.

### I. Classification

**R1-M PASS:** three permanent masks verified, exact configuration-path difference,
Docker metadata preserved, original boot disk restored with Keep Disk, snapshot
READY, temporary resources removed, runtime/cost documented. R1-V remains pending;
no public-beta or production-isolation readiness claim follows from these masks.

### J. Exact next authorization required — R1-V, proposal only

One controlled start/stop of existing clipforge-staging to verify boot behavior,
maximum 10 minutes and proposed USD0.10 incremental planning ceiling. Explicitly
approve temporarily shortening its provider maxRunDuration to 600s/STOP, an
independent external stop controller by minute 8 and restoring the original
7200s/STOP setting only after TERMINATED. Recheck masks/evidence/metadata and stop
permissions before start; do not add resources, IAM or ingress.

Verify all three units remain masked/inactive, no dockerd/containerd/application/
Ollama/Whisper workload starts, and no application listeners appear; inspect via
systemctl/process/listener evidence, NOT docker CLI/socket activation. Never
unmask or start the production daemon. Stop immediately on unexpected workload
startup, preserve sanitized evidence, no automatic retry. Finally verify original
VM TERMINATED, same boot disk/Keep Disk and snapshot retained. No inference,
application processing, P3 quota test or schedule belongs to R1-V.

This paragraph is a concrete next-scope proposal, not permission to start now.
R1-M stops here.

## R1-V controlled first boot — 2026-10-31 — PARTIAL

### Authorization, preflight and independent shutdown

One authorized start was used; no restart or additional experiment was performed.
Project inspiring-tower-423517-i6, zone us-central1-a, instance
clipforge-staging (1495688738560510510) was TERMINATED before execution.
Original boot disk 8575457467158465070 was 100 GB, boot=true,
autoDelete=false. Rollback snapshot clipforge-r1i-20261031-safety
(6228353909720123868) was READY. R1-M's three /dev/null masks and unchanged
24 Docker metadata files were verified from existing offline evidence; this
was not substituted for new guest verification.

Instance/project metadata startup declarations, existing boot-hook evidence,
IAP-only SSH, private application ingress and control-plane permissions were
reviewed. No IAM/firewall changes were made. Free Trial displayed $299.82
remaining, 84 days, expiry January 24, 2027. Existing project-scoped $300 budget
and $25/$75/$150/$225/$275 alert thresholds were preserved. Alerts are not caps.

Before boot, Compute Engine accepted and returned maxRunDuration=480s,
instanceTerminationAction=STOP, automaticRestart=false, no resource policy.
A separate Cloud Shell controller process (PID 4107) was ready before start,
polled the Compute API independently of SSH, and supported early STOP at six
minutes or earlier on verifier failure. It remained active through termination;
watchdog-error.json was absent and watchdog-final.json recorded TERMINATED.
The main controller also had finally-style STOP and termination polling.
No strict ten-minute guarantee was inferred merely from the native runtime cap.

### Actual execution timeline (UTC)

| Event | Observed time |
|---|---|
| Single control-plane start request | 2026-10-31 03:03:18.220318 |
| Compute lastStartTimestamp | 2026-10-31 03:03:48.212 |
| First RUNNING observation | 2026-10-31 03:03:53.482163 |
| Returned automatic termination timestamp | 2026-10-31 03:11:19.166267 |
| Watchdog early STOP request | 2026-10-31 03:03:56.068319 |
| Main finally STOP request | 2026-10-31 03:03:56.286294 |
| Compute lastStopTimestamp | 2026-10-31 03:06:10.892 |
| Main TERMINATED confirmation | 2026-10-31 03:06:12.452458 |
| Watchdog TERMINATED confirmation | 2026-10-31 03:06:17.675278 |

Start-request to confirmed termination: 174.232 seconds (2m54.232s).
Compute start-to-stop timestamps span 142.680 seconds; first RUNNING observation
to confirmed TERMINATED spans 138.970 seconds. These are different observations,
not a measured continuous guest workload duration. Termination was confirmed
well within the authorized ten-minute window.

### Exact verifier failure and coverage limitation

The controller aborted with AUTOMATIC_TERMINATION_DEADLINE_MISMATCH before
attempting guest SSH. It compared resourceStatus.scheduling.terminationTimestamp
to lastStartTimestamp and required a 480-second difference within 15 seconds.
The actual difference was 450.954267 seconds. The deadline was instead
480.945949 seconds after the start request, reflecting an earlier lifecycle
anchor than the verifier assumed. The returned deadline was earlier, not later,
than the verifier's expected startTimestamp+480 deadline. This was a controller
validation assumption failure; it is not evidence that runtime suppression or
application containment failed. The fail-closed response was immediate STOP.

No guest.jsonl was produced. No guest SSH attempt, systemctl/process/listener
inspection, guest-agent check, filesystem capacity check or boot-log inspection
was completed. Therefore all three units' live LoadState, ActiveState, SubState,
UnitFileState and mask targets remain NOT_VERIFIED in R1-V. Likewise absence of
dockerd, containerd, Ollama, PostgreSQL, API/Worker, Whisper, FFmpeg and historical
benchmark workloads is NOT_VERIFIED. No claim of unexpected workload startup or
successful containment is supported. R1-M's offline PASS remains preserved.

Sanitized Cloud Shell receipts are retained under
~/clipforge-r1v-20261031/: guard-before-start.json, start-request.json,
start-operation.json, first-running.json, termination-timestamp.json,
stop-request.json, stop-operation.json, terminated.json, watchdog.jsonl,
watchdog-final.json and main.log. Temporary controller scripts were syntax-checked
before execution. Tokens were held in memory, not printed or saved.

### Final preservation and safeguards

After TERMINATED, set-scheduling restored the previously approved 7200s STOP
limit with automaticRestart=false. Readback verified TERMINATED, 7200 seconds,
STOP and no attached resource policies; this did not start the VM.
The same 100 GB disk remained READY, attached as boot with autoDelete=false.
The rollback snapshot remained READY. Canonical before/after project IAM and
firewall SHA-256 fingerprints matched. No IAM, firewall, release-lock, database,
application configuration, Docker metadata or systemd-mask changes were requested.
Normal OS boot writes are expected; the boot disk is not claimed byte-identical.
No new VM, disk, snapshot, service account or deployment was created.

### Cost and retention

Ten-minute planning allowance was approximately $0.024252 including e2-standard-4
compute ($0.13402284/hour), IPv4 ($0.005/hour), prorated 100 GB standard disk and
retained snapshot, comfortably below $1. This is an estimate, not observed billed
spend; final charges were unavailable due to billing latency. Existing disk and
snapshot retention continue while the VM is stopped. Snapshot retention is
approximately $0.02424/day; retain it for rollback and review November 2, 2026,
08:32 Philippine time. No billing upgrade or purchase occurred.

### Classification and next gate

**R1-V PARTIAL.** Shutdown/runtime containment controls worked, the VM reached
RUNNING once and returned to TERMINATED within the session, but required live
guest containment checks were not performed. R1 recovery is not closed and native
S2D-P3 XFS testing is not authorized by this result.

Before a separately authorized future R1-V attempt, correct and locally test the
controller's deadline comparison using the recorded start-request, returned
termination deadline and actual lifecycle timestamps; accept only a safely bounded
deadline rather than demanding an unsupported exact lastStartTimestamp offset.
Recheck all preflight gates, independent watchdog and snapshot, then obtain fresh
one-start authorization. No additional cloud start, quota test, schedule,
application workload, commit or push is included here.

Only docs/SECURITY_MEDIA_ISOLATION_P3_R1.md is updated for this workstream.

Final local validation: all other 36 baseline files matched their recorded SHA-256;
all seven protected release hashes matched; branch main and HEAD
b81abe652c5a9ab1922bb93d4d6e41b13f987a88 were preserved; staging area empty.
Gitleaks found no leaks; git diff --check passed with existing line-ending warnings;
report trailing-whitespace count was zero. Final cloud inventory was one VM,
one disk, one snapshot and zero resource policies. No application tests were run
because no application code was modified. Live guest checks remain unexecuted.

## R1-V-F — local controller deadline repair — 2026-10-31

**PASS for local repair/tests only. R1-V remains PARTIAL.** No cloud execution,
R1-V2 startup or S2D-P3 test was performed in this phase.

### Evidence and exact root cause

Read R1/cloud-plan documents and retained Cloud Shell main.py, watchdog.py, api.py,
main.log, guard-before-start.json, start-request.json, first-running.json,
termination-timestamp.json, terminated.json and watchdog-final.json. Only existing
files were read in Cloud Shell; no Compute API operation was invoked this phase.
Last verified VM state is the previous TERMINATED/7200s STOP receipt, not a new
cloud observation. No transient Cloud Shell script was changed.

Original ~/clipforge-r1v-20261031/main.py:34 failed on
`assert abs(delta-480)<=15,'AUTOMATIC_TERMINATION_DEADLINE_MISMATCH'`, where delta
was provider termination time minus parsed lastStartTimestamp. Lines 21–33 also
recursively searched terminationTimestamp OR terminationTime instead of the exact
output field. Lines 50–66 performed finally-style STOP/TERMINATED polling;
watchdog.py:13 used an independent six-minute trigger. Historical files remain
unchanged. The replacement local core is described below; old runner reuse is unsafe.

Reproduced delta=450.954267s; the predicate rejects the future, earlier deadline.
The deadline was 480.945949s after the request receipt. Timezone/precision do not
explain the approximately 29s difference. The captured field was correct, so the
recursive search did not cause this historical failure. Lifecycle delays are
consistent with the evidence; Google's exact internal anchor remains unknown.
Prior report wording about alignment must not imply proof of provider internals.

Official sources checked October 31, 2026:
- https://docs.cloud.google.com/compute/docs/instances/limit-vm-runtime
- https://docs.cloud.google.com/compute/docs/reference/rest/v1/instances

The provider defines a planned termination timestamp populated on RUNNING,
cleared on stop/suspend and recalculated from latest start for duration limits.
The REST output field is resourceStatus.scheduling.terminationTimestamp;
lastStartTimestamp separately represents the last start time in RFC3339.
Neither reference establishes the rejected +/-15s equality contract between those
observed fields. Automatic stopping may begin up to 30s late; this is not a
completed-shutdown bound.

### Repair, bounds and shutdown independence

Added prototypes/controlled-startup/controller.ts: typed offline controller core
with injected API/clock/watchdog/guest interfaces, using existing TypeScript/Vitest.
No new dependency or application architecture change. It has no network library,
credentials, subprocess, cloud SDK, CLI entry point or start method. It is NOT a
deployed runner. Future live adapter wiring/process supervision needs review;
the transient Python runner was not patched remotely and must not be reused.

Local source references: line 43 RFC3339/calendar/offset parser retaining nanos;
line 61 configuration validation; lines 72–88 provider deadline bounds; line 115
bounded abortable RPC; line 130 independent supervisor; line 190 guest verifier.

Configuration must be exact 480s/zero nanos, STOP, restart=false, correct instance,
no schedule or competing absolute termination time. Parse only the exact provider
output field. Require request <= latest-start <= observed-RUNNING <= check time,
without guessed clock skew. Require provider deadline > check time,
<= latest-start+480s and <= request+570s. The latter is a local policy derived from
600s minus Google's documented 30s possible stop-initiation delay, not a claim
about Google's request anchor. No equality, tolerance band or historical exception.
Earlier valid deadlines are preserved and returned unchanged, never recomputed.

The 570s ceiling constrains planned initiation, not shutdown completion. Independent
early STOP is mandatory. Proposed policy is 240s (four minutes), versus the prior
six minutes. Observed prior STOP-to-confirmed-TERMINATED was about 136.2s. Four
minutes plus 10s RPC/5s poll allowance plus that latency leaves approximately 209s
before 600s. This is headroom from one observation, not a worst-case guarantee.
Eight minutes plus 30s initiation delay and that shutdown latency could exceed ten.

Wall time is only for provider lifecycle comparisons. Monotonic time controls
elapsed limits, polling and retries. Failed STOP calls are recorded/retried at
bounded intervals. STOPPING is not termination proof. At 600s, runtime acceptance
fails but recovery polling continues. Only correct-instance GET=TERMINATED confirms
shutdown; operation DONE/STOP acknowledgement and guest exit do not.
Unexpected state regressions trigger STOP and fail lifecycle acceptance.

Guest/read/validation exceptions signal the already independent watchdog before
main STOP. IPC failure still permits main STOP. Verifier has no watchdog-disable
method. Mocks verify these contracts, not real OS process independence. A future
adapter must honor AbortSignal, fix target identity and independently provide
watchdog process liveness/heartbeat/IPC. No live adapter is claimed verified here.

### Executed tests and checks

Sanitized tests/fixtures/controlled-startup/r1v-20261031.json was cross-checked
against retained receipts; it is a selected-field projection, not a full response.
tests/unit/controlled-startup.test.ts executed:

| Group | Passed | Failed | Skipped |
|---|---:|---:|---:|
| Configuration/deadline/parser | 34 | 0 | 0 |
| In-memory controller/watchdog integration | 21 | 0 | 0 |
| Total | 55 | 0 | 0 |

All 20 requested scenarios covered: exact/request/latest-start aligned deadlines;
delayed observation; precision/timezones; missing/malformed/expired/late deadlines;
duration/DELETE/restart rejection; provider failures; watchdog survival; failed/hung
STOP; extended STOPPING; actual TERMINATED; unexpected transitions; valid earlier
deadline. Extra checks cover wrong target, schedules, stale times, IPC, guest
overrun, wall-clock change, envelope+1ns and a date-shifted historical fixture.
Old predicate rejects the historical fixture; repaired validator accepts the same
deadline because it satisfies independent bounds/lifecycle checks. No special case.

Successful commands after fixing an unused test argument and literal-default type:
- pnpm exec vitest run tests/unit/controlled-startup.test.ts
- pnpm exec vitest run tests/unit/controlled-startup.test.ts --reporter=json
  --outputFile=.deploy-test-media-isolation-p3-schedule/r1vf-tests.json
- pnpm exec eslint prototypes/controlled-startup/controller.ts
  tests/unit/controlled-startup.test.ts --max-warnings=0
- pnpm exec tsc --noEmit --strict --noUncheckedIndexedAccess
  --exactOptionalPropertyTypes --skipLibCheck --target ES2023 --module NodeNext
  --moduleResolution NodeNext --esModuleInterop
  prototypes/controlled-startup/controller.ts tests/unit/controlled-startup.test.ts

Both final test runs passed 55/55; first final run took 25ms of test execution.
Tests use in-memory ports/fake timers, no cloud transport/credentials/Docker/DB/AI.
Full application/database integration, production build, live adapter, VM boot and
quota tests were not run: outside controller-only scope. These mock integration
tests are not live cloud/guest containment proof.

### Preservation and proposed R1-V2 — NOT EXECUTED

Baseline main/HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88, 37 existing dirty files
including this report; preserve other 36 unchanged. Ignored baseline receipt:
.deploy-test-media-isolation-p3-schedule/r1vf-baseline.json. Seven protected release
hashes use the existing manifest. No commit, staging, push or cloud mutation.

Proposed next session requires separate explicit authorization:
1. Review/wire the repaired core into an external adapter with monotonic clocks,
   bounded API calls, independent process/IPC health and fixed target. Never reuse
   the old equality assertion.
2. Repeat VM/disk/snapshot/mask/metadata/access/billing/budget preflight; check clock
   consistency and preservation before allowing startup.
3. Separately authorize/read back native 480s STOP, no restart/schedule, four-minute
   external STOP and exactly one start only after watchdog readiness.
4. Only bounded read-only guest containment checks, within four minutes; guest
   RPC at most 30s. STOP on failure, uncertainty, completion or cutoff.
5. Poll actual TERMINATED; fail runtime acceptance at 600s but continue recovery.
6. Verify disk/snapshot/data preservation; restore 7200s STOP only after TERMINATED,
   retaining shorter guard if restoration fails.

Keep ten-minute/below-$1 planning limits. No absolute guarantee under control-plane
outage or abnormal shutdown delay. No workload/Docker/AI/quota/schedule/new resource.
Live containment remains unverified; R1 recovery/public-beta status is unchanged.

Deliverables: prototypes/controlled-startup/controller.ts;
tests/unit/controlled-startup.test.ts;
tests/fixtures/controlled-startup/r1v-20261031.json;
docs/SECURITY_MEDIA_ISOLATION_P3_R1.md (append only).
Ignored audit receipts: r1vf-baseline.json and r1vf-tests.json in
.deploy-test-media-isolation-p3-schedule/. No cloud script/resource changed.

Final integrity checks: all other 36 baseline files matched SHA-256; all seven
protected release hashes matched; branch/HEAD unchanged; staging area empty.
Targeted TypeScript and ESLint both exited 0. Gitleaks scans of controller,
test, fixture and report all exited 0 with no leaks. git diff --check passed
(existing line-ending warnings only); all four deliverable files had zero trailing
whitespace. No live test or application build is represented as executed.

## R1-V2 — controlled startup completed — 2026-10-31

**R1-V PASS. R1 startup-containment recovery is complete.** This supersedes the
earlier R1-V PARTIAL; it does not claim application, production isolation or P3
quota readiness. Exactly one new startup was used under the R1-V2 authorization.
No commit, push, deployment, inference, quota experiment or schedule was executed.

### Controller integration and independent shutdown

prototypes/controlled-startup/adapter.ts now supplies the fixed-target Google REST
adapter, single-use start guard, read-only IAP SSH verifier and external supervisor.
The actual execution calls the repaired validateConfiguration/validateDeadline,
parameterized with nativeSeconds=360. The historical 480s default and 55 core
tests remain intact. Guest timeout is 90s maximum, always bounded by the remaining
four-minute window; gcloud SSH itself is capped at 80s, ConnectTimeout=15s,
ConnectionAttempts=1, IAP only. No ordinary SSH/authentication protections changed.

The Cloud Shell parent is the independent watchdog, with a separate child for
guest verification: parent PID3140, PPID1057; child PID3170, PPID3140. The parent
owns the one start request and continues polling if the child crashes or hangs.
It has an independent 240s STOP timer in addition to polling-triggered STOP.
Neither depends on guest SSH or a guest daemon. Child readiness and token access
are established before start; credentials stay in memory. No detached process
was launched. Both owned processes were confirmed absent after termination.
The native six-minute STOP is the independent provider backstop, never DELETE.

Start claims use an exclusive persistent receipt, and the adapter refuses a
second start call. Initial TERMINATED observations while start is pending cannot
end supervision. STOP RPC success is not termination proof. Errors preserve the
finally-style STOP path; supervisor remains until actual TERMINATED. IPC transfers
monotonic elapsed duration across process clock origins rather than deriving
elapsed time from wall timestamps. Tokens and raw SSH errors/argv are never logged.

Before boot, the exact tested compiled bundle was transferred to Cloud Shell;
gzip SHA-256 feb5255a261e0e13658f7761cd887bed1870f2e96175068353d2b620bef7aebc
matched and node --check succeeded. It was built with installed esbuild0.25.12,
without new dependencies. The guest probe was an exact copy of the prior reviewed
read-only guest.py, SHA-256
0a2c81d71a2a655b4392b595fb5444c63375df93bf2b6358867dbe99e02d25e3.
No historical runner was executed. A guest kind/data parsing mismatch was caught
and fixed before live startup; a regression test protects its actual contract.
One local monitor initially encountered /proc/dma as a non-process directory;
the read-only monitor was corrected to skip nonnumeric entries. It did not affect
the supervisor, SSH probe, VM or acceptance result.

### Cloud preflight and native guard

Authenticated project inspiring-tower-423517-i6, instance ID1495688738560510510,
clipforge-staging/us-central1-a was TERMINATED. Original disk ID8575457467158465070,
100GB pd-standard, boot=true, autoDelete=false; snapshot
clipforge-r1i-20261031-safety ID6228353909720123868 READY. Existing R1-M evidence
established the three persistent /dev/null masks and 24 preserved Docker files.
No startup/user-data/cloud-config/container-declaration metadata existed at
instance/project level. Existing metadata keys were block-project-ssh-keys,
enable-oslogin and project ssh-keys; values were not exported.

The only enabled staging-network ingress was IAP TCP22 from35.235.240.0/20,
targeting the exact VM runtime service account; no application ingress. Default
public SSH/RDP remained disabled. IAM/firewall fingerprints were recorded before
the run and matched afterward. No schedule/resource policy attached.
Inventory: one VM, one disk, one retained snapshot, zero resource policies and
zero reserved addresses. No unexpected resources in these queried scopes.

Free Trial UI: USD299.82 remaining, 84 days, expires January24,2027. Billing enabled
under the trial; no upgrade. Saved project-only USD300 budget retained CURRENT_SPEND
thresholds USD25/75/150/225/275, EXCLUDE_ALL_CREDITS and default IAM notification
routing. Alerts are not spending caps; delivery was not retested.

Before boot, Compute Engine accepted and returned maxRunDuration=360s, nanos=0,
instanceTerminationAction=STOP, automaticRestart=false, no policies, VM TERMINATED.
The live adapter independently rechecked that configuration before its one start.

### Actual UTC timeline and shutdown proof

| Observation | Time on October31,2026 |
|---|---|
| One start request / exclusive claim | 06:21:21.625 |
| Start API acknowledgement | 06:21:22.236 |
| First observed STAGING | 06:21:29.318 |
| Compute lastStartTimestamp | 06:21:36.009 |
| RUNNING and repaired deadline validation | 06:21:42.426 |
| Returned planned native termination | 06:27:23.408154 |
| Recorded parent STOP request | 06:22:08.237 |
| Parent STOP acknowledgement | 06:22:09.584 |
| First observed STOPPING | 06:22:16.021 |
| Compute lastStopTimestamp | 06:22:58.565 |
| Supervisor confirmed TERMINATED | 06:23:01.032 |

Monotonic start-request-to-confirmed-termination: 99.407353s (1m39.407s), well inside
600s. Provider start/stop timestamps span82.556s. RUNNING observation to confirmed
termination spans78.606s; these are different lifecycle measurements, not continuous
CPU/workload durations. Recorded parent STOP was46.612s after start, before240s.
The child also issues finally-style STOP; its exact earlier HTTP-send time was not
separately logged. The table deliberately identifies the parent request rather
than inventing a first-all-call timestamp. No second start occurred.

final.json: state=TERMINATED, runtimeAccepted=true, lifecycleAccepted=true,
verifier.verificationPassed=true, startFailed=false, startCount=1. The child's
terminationConfirmed=false is intentional: only the parent control-plane observer
confirms termination. The four-minute emergency timer was not needed; completion
triggered STOP early. It was cleared only after confirmed termination.

### Actual guest evidence

| Unit | LoadState | ActiveState | SubState | UnitFileState | Persistent target |
|---|---|---|---|---|---|
| docker.service | masked | inactive | dead | masked | /dev/null |
| docker.socket | masked | inactive | dead | masked | /dev/null |
| containerd.service | masked | inactive | dead | masked | /dev/null |

Docker/containerd ExecMainPID=0 and ExecMainStartTimestampMonotonic=0.
Protected process scan returned empty: no dockerd/containerd, Ollama/PostgreSQL,
API/Worker, Whisper/Qwen/FFmpeg/FFprobe or prior benchmark workload detected.
TCP listeners were22 and53 only; unexpectedTcpPorts=[]; protectedUnixListeners=[].
No Docker CLI/socket request was made. All24 Docker metadata files matched R1-M
aggregate d63792b86a292f25bb3045984b51ff2c0d00a6ef208d7c32ddfa9482e41adfe1.

IAP SSH succeeded. ssh.service, google-guest-agent.service and
google-osconfig-agent.service were loaded/active/running. multi-user.target was
active; cloud-final.service active/exited; systemState=running. Root filesystem
/dev/sda1 was ext4/rw. Disk free79,690,285,056 bytes (about74.22GiB), used
23,181,033,472 bytes; MemAvailable15,756,628kB. Guest uptime21.55s at observation.
No filesystem/quota configuration was changed.

Boot-log scan inspected the last2000 current-boot records: protectedProcessEvents=[];
one relevant-unit record was snapd.apparmor.service, masked=false/failed=false.
No unexpected startup activity was detected in that bounded evidence. This is not
an exhaustive historical forensic audit or a claim that no transient process could
ever have existed. Metadata/boot-hook preflight and unit activation counters also
support containment. Final guest containmentChecksPassed=true, command succeeded.

### Restoration, resources, cost and evidence

After TERMINATED was independently re-read, set-scheduling restored7200s/STOP,
automaticRestart=false. Readback confirmed the VM remained TERMINATED and no policy
was attached. Same original100GB disk remained READY, attached as boot with Keep
Disk. Rollback snapshot remained READY. Canonical IAM/firewall hashes unchanged;
one VM/disk/snapshot, zero schedules/reserved IPs. Parent/child controller cleanup
confirmed. No new persistent cloud resource or application configuration change.
Normal guest OS boot writes occurred; no byte-identical disk claim.

Ten-minute planning estimate remains approximately USD0.0243 including compute,
IPv4 and prorated disk/snapshot storage; below USD1. Observed session was99.4s.
Actual billed amount is unavailable due to reporting latency; do not infer zero
spend from rounded Free Trial UI. Snapshot retention remains about USD0.024/day;
retain for rollback, review November2,2026 at08:32 Philippine time.

Sanitized receipts retained in Cloud Shell ~/clipforge-r1v2-20261031/: preflight.json,
native-guard.json, start-request.json, supervisor.jsonl, process-boundary.json,
guest.json, final.json, preservation.json, IAM/firewall before hashes. No raw tokens
or raw SSH stderr persisted. No protected DB records or media were accessed.

### Tests, preservation and next milestone

Before startup: 68/68 tests passed (55 core +13 adapter/process tests), strict
TypeScript, ESLint, Gitleaks and diff checks passed. Process tests used actual
fork/IPC children with offline transports to inject crash, hang, SSH failure,
GET errors and failed STOP, and verified continued parent supervision.
Afterward the actual six-minute provider response was added as a sanitized fixture
and replayed through the adapter/validator: final69/69 passed, zero failed/skipped
(55 core +14 adapter/process tests). No full application suite/build was run;
application code was not changed. No fake result substitutes for the live guest
and actual termination evidence above.

Commands: pnpm exec vitest run tests/unit/controlled-startup.test.ts
tests/unit/controlled-startup-adapter.test.ts; strict targeted pnpm exec tsc
--noEmit and compiler output for the same controller/adapter; targeted pnpm exec
eslint --max-warnings=0; Gitleaks dir scans; git diff --check and preservation hashes.
Ignored receipts/builds are under .deploy-test-media-isolation-p3-schedule/.

Deliverable files added/modified this milestone:
- prototypes/controlled-startup/controller.ts (parameterized native/guest budgets,
  pending-start termination eligibility).
- prototypes/controlled-startup/adapter.ts (live adapter, supervised child, IAP).
- tests/unit/controlled-startup-adapter.test.ts.
- tests/fixtures/controlled-startup/verifier-process.cjs.
- tests/fixtures/controlled-startup/r1v2-20261031.json.
- docs/SECURITY_MEDIA_ISOLATION_P3_R1.md (this appended section).

Baseline main/HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88 retained. All other36
pre-existing project files and seven protected release hashes preserved; previous
R1-V-F test/fixture/evidence preserved. Nothing staged, committed or pushed.

**Next: S2D-P3 native filesystem quota verification may now be separately
authorized.** Recheck current billing, disk capacity, stopped-state identity and
shutdown safeguards; approve only the disposable bounded XFS-loopback plan with
byte/inode/project quotas, restricted mounts, watchdog and cleanup. Keep Docker/
containerd masks and existing application data intact; explicitly resolve any
executor-runtime dependency under that authorization. No P3 test, normal workload,
daily schedule or production integration is automatically authorized by this PASS.

Final post-run checks: strict targeted TypeScript and ESLint exited0, including
the process fixture. All four Gitleaks scope scans exited0 with no leaks. Diff
check exited0 (existing line-ending warnings), all six deliverables had zero
trailing whitespace, staging area empty, zero preserved-file/release-hash
mismatches. No remote CI or application-suite result is claimed.

Exact additional ignored local files: r1v2-baseline.json, r1v2-tests.json,
r1v2-tests-final.json, r1v2-build/controller.js, r1v2-build/adapter.js and r1v2.cjs,
all below .deploy-test-media-isolation-p3-schedule/. Cloud Shell transient files
below ~/clipforge-r1v2-20261031/: r1v2.cjs, guest.py, preflight.json,
native-guard.json, start-request.json, supervisor.jsonl, process-boundary.json,
guest.json, final.json, preservation.json, iam-before.sha256, firewall-before.sha256.
These are controller/evidence files, not deployed application releases.
