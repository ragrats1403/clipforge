# S2D local-only media isolation experiment

Not a production service or a general media API. Requires Linux Docker engine and
Python 3 on the trusted local test-driver host. No pip/npm dependencies.

```powershell
docker build --pull=false -t clipforge-s2d-prototype:local prototypes/media-isolation
python prototypes/media-isolation/run.py
```

The driver resolves the built image to an immutable local image ID. Builds use a
pinned Alpine base; APK package versions are recorded by build logs, not fully
reproducibly locked. The executor image includes Python and Docker CLI for this
shared experimental build; a production executor must be a smaller separate image.
No daemon socket is mounted in the executor or Worker-side client.

The trusted driver starts separate broker and Docker-supervised watchdog
containers representing Linux host services. Only this trusted pair and the
operator driver have Docker daemon access. This grants host-level
authority despite cap-drop and non-root executor policy. Test-fixture preparation
and cleanup use the trusted driver's Docker access. Nothing is installed on the
Windows host or the Docker Desktop Linux VM.

The broker accepts UID 10001 via Linux SO_PEERCRED on a root-owned 0660 Unix
socket, group 10001. The caller must not be privileged or able to impersonate that
UID. It accepts only fixed test operations and the synthetic fixture's expected
SHA-256. No caller filesystem path, container/image option or executable is valid.
Session labels and generated names bound reconciliation and cleanup. A cancelled
or interrupted operation is never returned as successful.

One operation at a time; maximum 8 connection threads, 4096-byte requests, 128
durable operation records per test-session journal. Execution deadline 4 seconds
in the broker and an absolute 8-second creation-to-deadline budget in the
independent watchdog, 64 KiB per
output stream. Input at most 64 KiB, sealed in a new per-operation read-only volume.
Executor: UID/GID 10001, no network, readonly root, cap-drop ALL, no-new-privileges,
default seccomp, 0.5 CPU, 96 MiB RAM/no extra swap, 16 PIDs, 8 MiB tmpfs scratch,
1 MiB /dev/shm, no Docker logs. Tmpfs pages count toward RAM.

The watchdog is a separate process/PID namespace, supervised with Docker's
unless-stopped restart policy. It shares only trusted metadata and daemon access,
not the broker lifecycle or public RPC socket. A prototype-only SQLite WAL journal
records operation IDs, peer UID, input and output identities, resource policy,
container identity, deadlines, cancellation and terminal outcomes. Duplicate
nonces remain rejected across broker restarts. There is no automatic media retry.

**Known incomplete controls:** Docker control calls and scheduler stalls can
delay deadline enforcement; broker/watchdog trust the same Docker host and journal.
No persistent output disk/inode quota; no production job lease/credit adapter or
browser integration. Clock rollback, full host/disk failure and corrupt SQLite
files are not covered by this experiment. Unknown containers lacking a matching
durable identity are not deleted. The
single fixed source fixture avoids a general path-based file-serving API.
The tmpfs test is not proof for long FFmpeg rendering. Do not use customer media.

P1 evidence is preserved under `.deploy-test-media-isolation/`. P2 evidence is
ignored under `.deploy-test-media-isolation-p2/`; the runner cleans only
its session-labelled containers and volumes. The local prototype image is retained
for inspection. No global prune, application restart, database access or AI work.
See `docs/SECURITY_MEDIA_ISOLATION_PROTOTYPE.md` and
`docs/SECURITY_MEDIA_ISOLATION_P2.md` for actual results and gates.
