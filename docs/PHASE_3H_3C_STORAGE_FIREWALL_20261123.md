# Phase 3H.3C storage and firewall preflight — November 23

## Capacity evidence

The last native root filesystem showed 102,888,095,744 bytes total,
82,474,528,768 used and 20,396,789,760 available. Both /var/lib and /var/tmp
share that ext4 filesystem. The deficit to 50 GiB is 33,290,301,440 bytes
(31.004 GiB). The older VFS recovery receipt had 66,266,914,816 used, so
16,207,613,952 bytes of net growth are measured. Intermediate used bytes
were 75,383,083,008, 80,762,310,656 and 82,470,428,672. These are historical
whole-filesystem figures. No retained receipt attributes allocated bytes to
individual directories, so the growth cannot be assigned exactly.

Known path consumers: /var/lib/clipforge-private-e2e-b1d18195201e90e3
has the staging and native extraction paths. The historical application
Docker root /var/tmp/clipforge-media-isolated-06d7dc85bac21eb1/docker-data
contains 13 image configs and three model-volume directories. The historical
media Docker root /var/tmp/clipforge-media-isolated-b1d18195201e90e3/docker-data
contains three image configs; both Docker roots are quarantined. No content
or block counts were inferred from config counts.

- Independently recoverable bytes: the 15 verified public artifacts have
  local copies, but corresponding guest files, duplicates and allocation
  have not been inventoried sufficiently to authorize reclamation.
- Active inputs: immutable archives, release, fixture, model files and evidence
  needed for the next attempt.
- Protected: both historical Docker roots, their metadata/volumes, unrelated
  files, original boot disk and rollback snapshot. No guest cleanup is proven
  sufficient to close the measured 31.004 GiB gap.

## Dedicated disk contract for an offline follow-up

Propose one temporary 64 GiB zonal pd-balanced in us-central1-a. At USD
0.10/GiB-month, 100 minutes costs about USD 0.015 and a three-hour lifecycle
about USD 0.026, disk only, from creation to deletion. The sizing is a planning
estimate. Actual free blocks and extraction overhead must be checked natively.

| Payload | Bytes / allowance |
| --- | --- |
| Raw generation-bound staged files | 6,552,059,982 measured |
| Full copied app archive and native archive plus native bundle expansion | 1,668,107,908 measured inputs |
| Distinct expanded application layer streams | 2,605,234,176 measured before filesystem overhead |
| Native executor/PostgreSQL/MinIO layer streams | approximately 656,061,681 expanded bytes before VFS duplication and application copies |
| Five remaining support images | 3,921,175,629 compressed; 16 GiB provisional allowance for support expansion, retained blobs and copy overhead |
| Fresh model volumes | 5,374,429,260 measured model bytes, in addition to staged originals |
| Video and workspace | 512 MiB XFS backing with existing 32 MiB executor scratch, plus 2 GiB planning allowance for one job, database/storage and logs |
| Runtime reserve | 12 GiB minimum, separate from the write allowance |

Require 50 GiB available after staging and before claiming the fresh Docker
roots, and continuously enforce the 12 GiB reserve on each writable filesystem.
Keep the boot disk separate. With ~19 GiB reported there, putting all fresh
staging, duplicate archives and native extraction on it could leave only
~11.34 GiB even before Docker writes. Move the new attempt's staging,
extracted native bundle, evidence work area, Docker and containerd data roots,
model volumes, job storage, and XFS backing together. /run sockets and small
IAP transfer files may remain with a separate boot-space check. The current
candidate hardcodes boot-backed layouts; attaching a disk alone is insufficient.

Before any future mounting, bind the disk resource ID and guest persistent
device identity, assert a new non-boot disk with no existing signatures or
mounts, and format only that authorized device as ext4. Use a private
attempt-scoped mount namespace and root-owned 0700 directories, with no
persistent fstab edits. Require successful native OverlayFS copy-up and the
unchanged separate loop-backed XFS project-quota and media checks. Preserve
old paths without overmounting their historical data. On exit, verify
container absence, normal daemon stop, XFS unmount and loop detachment,
then export evidence, unmount the data disk, confirm TERMINATED, detach and
delete that exact temporary disk. Preserve uncertain state for review.

## Firewall evidence

The controller's actual pin and fresh raw project list match exactly:
1aaf8fa83598a00fce8a19e3e8226d95d61e7e37eac955b441b2d87e5d19eefe.
The earlier manual comparison omitted the three characters 95d. Exact raw
difference against the controller pin is none. No trusted baseline updated.
The effective nic0 response contained one firewall and no other policy keys.
Rule clipforge-staging-iap-ssh, ID 184537688126491251, clipforge-staging-net,
INGRESS priority 1000, enabled, allows tcp/22 from 35.235.240.0/20, no denies
or target tags, targets the attached clipforge-staging-runtime service account.
The older effective projection used empty lists where the live result omits
targetTags and denied. The old projection did not record target accounts.
The stopped NIC has a ONE_TO_ONE_NAT config without a current assigned address
and no IPv6 external config. The verified effective policy has no public ingress
allowance. The default-network SSH/RDP rules remain disabled and do not target
this NIC. No cloud settings changed. VM TERMINATED, STOP 7200s, restart disabled.

## Durable continuation

Offline tests: python -m unittest discover -s tests/native -p private_firewall_diff_test.py
(4 passed). The diagnostic preserves the execution gate and requires a raw input
matching the trust pin before it emits structured differences. The existing
candidate, Git HEAD/index, backups and quarantine were preserved.

Next: implement and locally validate the dedicated-disk path binding and cleanup
contract before provisioning. Minimum additional cloud authorization is one
temporary 64 GiB zonal data disk, including exact create/attach and dedicated
device format/mount/unmount/detach/delete. No deployment grant requested and
the existing single-start grant remains unused.
