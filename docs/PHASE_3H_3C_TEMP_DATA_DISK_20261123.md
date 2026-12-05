# Phase 3H.3C temporary data disk preparation — November 23

## Offline result

The bounded disk contract is implemented for the existing native guest flow.
It binds authorization to the current code-manifest digest, VM/zone, exact
64 GiB `pd-balanced` resource ID and live API readback, attachment, guest
device serial, blank whole-device state, and boot-disk identities. Formatting
uses ext4 without force/wipe flags, only after explicit disk-format authority.
Interrupted reuse requires a matching receipt, disk UUID, label, source
binding, and capacity checks. Unknown signatures, stale receipts, occupied
mountpoints, or unproven cleanup fail closed.

Attempt storage mapping:

| Data | Backing location |
| --- | --- |
| Artifact staging and archives | `/mnt/clipforge-e2e-<authorityGroup>/staging` |
| Native runtime extraction | `/mnt/clipforge-e2e-<authorityGroup>/native` |
| Application Docker `overlay2` root and containerd root | Exclusive disk directory `application-daemon`, bind-mounted to the fresh application session under `/var/tmp` |
| Media Docker VFS root and containerd root | Exclusive disk directory `media-daemon`, bind-mounted to the fresh media session under `/var/tmp` |
| Model volumes | Application Docker root `docker-data/volumes` |
| Job temp files | `/mnt/clipforge-e2e-<authorityGroup>/job-tmp` (`TMPDIR`) |
| Video workspace and 512 MiB XFS backing | `/mnt/clipforge-e2e-<authorityGroup>/media-attempt-<mediaSession>` |
| XFS execution mount | Existing loop-backed XFS with `prjquota,nodev,nosuid,noexec`; S2D runtime, watchdog, quotas and 256 MiB/16-task limits unchanged |

Fresh `/var/tmp` daemon-session paths must be absent, are private bind targets,
and are never created over historical quarantine. Shutdown unmounts only after
owned containers are absent, daemon processes exit cleanly, XFS/loop cleanup
passes, and evidence is acknowledged. The operator cleanup gate rechecks the
exact disk ID/name, VM TERMINATED state, attachment and absence of foreign
users before detaching and deleting that one disk.

## Capacity

Native boot-filesystem evidence remains 19.0 GiB free, 31.004 GiB below the
50 GiB gate. No boot cleanup is authorized by measured allocation evidence.
The new path requires one 64 GiB zonal `pd-balanced` disk in `us-central1-a`.
Using the prior artifact inventory, a conservative estimated write budget is
37.881 GiB, including 16 GiB support-image expansion allowance, compressed
support layers, staged artifacts, model copies, native/application layers,
workspace, XFS backing and job storage. With the 12 GiB runtime reserve, the
gross theoretical residual is 14.119 GiB. Before Docker import, staging plus
archive/native expansion is estimated at 7.656 GiB, leaving about 56.344 GiB
from gross 64 GiB, or 6.344 GiB above the post-staging 50 GiB gate, before
ext4 metadata. These are planning calculations, not native free-block
measurements. The authorized session must verify at least 50 GiB free after
staging and continuously enforce at least 12 GiB free.

## Focused offline tests

- `python -m unittest tests/native/private_gce_data_disk_test.py tests/native/private_gce_preflight_test.py` — 49 passed, 1 Windows capability skip.
- `node --test tests/native/private-gce-controller.test.cjs` — 11 passed.
- `python -m py_compile scripts/private-gce-data-disk.py scripts/private-gce-control.py tests/native/private_gce_guest.py` — passed.
- Changed-source trailing-whitespace scan — clean.

No filesystem was formatted or mounted in this environment. Native ext4 capacity,
GCE device identity, OverlayFS copy-up on the new root, and native XFS/quota
admission remain unverified and must fail closed in the authorized session.
The existing source-bound archive remains unchanged at
`1ee0f501c848264e5beb72f6e8e0c027196dfbd88a0e32eb42f322f682c2b440`; it does
not include this correction and must not be deployed as the new candidate.

## Current cloud authorization boundary

VM startup grant remains unused. No GCE start, disk creation/attachment,
formatting, or other cloud mutation occurred. The VM remains TERMINATED per the
latest verified report. Firewall and S2D policy are unchanged.

Required next authorization: create one new blank 64 GiB `pd-balanced` disk in
`us-central1-a` named `clipforge-e2e-<authorityGroup>`, attach it only to the
existing `clipforge-staging` VM as a non-boot disk with `autoDelete=false`,
and permit exact-device ext4 format/mount inside the private attempt namespace.
Permit detach/delete only after the guest cleanup receipt, VM TERMINATED
readback, and exact identity checks. This does not renew or consume the
existing one-start grant; that grant remains subject to its own current safety
preflight. No public ingress, IAM/firewall changes, boot-disk changes, or
quarantine cleanup are included.
