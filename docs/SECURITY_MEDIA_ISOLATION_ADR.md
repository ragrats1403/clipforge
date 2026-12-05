# S2D ADR: media-parser isolation and release gate

Date: 2026-10-30 (Asia/Shanghai). Source main:
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
Status: **NEEDS_PROTOTYPE**. Recommendation: **8/10**, a qualitative design
judgment, not a measured security/performance score or deployment approval.

Decision: prefer **C, a single-slot, disposable per-operation OCI executor**,
using B's locked-down container boundary and a small trusted host broker. Reuse
the existing Docker host; no Kubernetes, extra cloud VM or paid service. This is
not a persistent sidecar with shared cross-workspace scratch. Do not implement
or install it under this ADR's authorization.

## 1. Evidence, scope and preserved state

Reviewed SECURITY.md, S2B, S2C-1/S2C-2 and production/Google Compose, Worker,
video-engine, storage, queue and AI/reframe sources. Inventory contains **22**
pre-existing dirty paths (the previous 21 plus S2C-2's local hosted-CI receipt),
with SHA-256 hashes under ignored `.deploy-test-security-s2d/`. Release locks and
prior diagnostic evidence are preserved. Only this ADR is added to source.

This assessment is static/local. No media job, container startup, database access,
application modification, dependency upgrade, commit, push, cloud request,
publication or inference was performed. VM TERMINATED is the previously verified
baseline, not a new cloud-state observation. Historical benchmark recovery remains
closed and INCONCLUSIVE; no missing measurements are reconstructed.

Historical source CI run [41039980629](https://github.com/ragrats1403/clipforge/actions/runs/41039980629)
passed 703 unit and 198 integration tests with 10 intentional provider skips.
Those tests establish existing regression evidence, not sandbox acceptance.
`docs/SECURITY.md` describes an isolation target; its general statement about
isolated ephemeral workers is not proof that today's subprocesses have that
boundary. S2B accurately records that limitation. Mandatory MFA is already
implemented despite older threat-plan wording referring to MFA later.

## 2. Existing execution and trust boundaries

```mermaid
flowchart LR
  U[Untrusted media and caption text] --> S[Private object storage]
  A[Authenticated API and workspace checks] --> D[(PostgreSQL jobs and attempts)]
  A --> Q[BullMQ delivery via outbox]
  Q --> W[Trusted Worker: DB Redis storage and provider credentials]
  D <--> W
  S <--> W
  W --> P[FFprobe and FFmpeg child processes: SAME worker UID filesystem and network]
  W --> N[In-process ONNX / PPM handling]
  W --> H[Private Whisper HTTP decoder]
  W --> L[Private Ollama ranking]
  P --> F[Worker-owned scratch and derived artifacts]
  F --> W
```

Worker owns durable state and credentials; queue messages are not authorization.
Parser input includes media/container/codec structures, embedded metadata and
references, user/model-derived caption text after serialization, and derived
artifacts. A SHA-256 identity does not certify that those bytes are safe to decode.

### Invocation map (current source, not hypothetical directories)

| Execution path | Source and boundary |
|---|---|
| Health/startup binary versions | packages/video-engine/src/index.ts:63; workers/jobs/src/main.ts:76; FFmpeg/FFprobe -version uses the same runner |
| Source FFprobe metadata | packages/video-engine/src/index.ts:141; media-services validates finalized identity then invokes probe |
| Proxy and thumbnail | packages/video-engine/src/index.ts:147,150; workers/jobs/src/media-services.ts:320 onward |
| Frame extraction | packages/video-engine/src/index.ts:154; workers/jobs/src/reframe-services.ts:11; bounded-count PPM frames feed reframe provider |
| Mono 16 kHz FLAC extraction | packages/video-engine/src/index.ts:162; workers/jobs/src/transcription-services.ts:21 |
| Whisper timestamp-recovery audio windows | workers/jobs/src/transcription-alignment.ts:29; additional FFmpeg atrim extraction must also move |
| Initial clip encoding | packages/video-engine/src/index.ts:171,178; workers/jobs/src/render-services.ts:10 |
| Final/social composition and ASS/libass | packages/video-engine/src/index.ts:97; workers/jobs/src/composition-services.ts:376 |
| Enhanced composition | workers/jobs/src/enhanced-composition-services.ts:420; same builder, encoder thread override |
| Clip-edit encoding/captions | packages/video-engine/src/index.ts:122; workers/jobs/src/clip-edit-services.ts:19; verification and version calls also included |
| WebVTT serialization | workers/jobs/src/caption-services.ts:13; in-process TypeScript timeline/size validation, no FFmpeg subprocess |
| Native ONNX inference | packages/reframe-engine/src/onnx-face-provider.ts:58-66; in Worker, checksum-pinned model; not isolated by an FFmpeg-only change |
| Whisper and Qwen | packages/ai-engine/src/index.ts:56-58 and semantic-ranking.ts; HTTP provider work stays with trusted Worker |

Production parser process creation is centralized at
`packages/video-engine/src/process-runner.ts:15-61`. The API's
`stripe-test-doctor.ts` also imports process utilities for operator diagnostics;
it is not a media execution route. Tests and operator scripts are not production
media entry points. No second production shell-command media runner was found.

### Identity, files, network and resource access

- `infrastructure/Dockerfile.worker` uses non-root **clip**, tini and fixed Node
  entrypoint. Numeric UID/GID are not pinned in that Dockerfile; inspect effective
  image identity before defining broker ACLs. No Docker socket or privileged/host
  network configuration is declared for Worker in inspected Compose.
- Worker loads APP_ENV_FILE and needs DB/Redis/S3/Whisper/Ollama connectivity. The shared env file may also supply session/MFA/Stripe material beyond an individual parser's needs; no effective secret values were dumped. Its
  children share UID, mount/PID namespace and default bridge connectivity. The
  environment allowlist removes application credentials from child env, but does
  not prevent reads of accessible files or same-UID process information where
  kernel/LSM rules permit. No secret-exfiltration exploit was executed.
- Worker has `/scratch` and model mounts; unique mkdtemp directories are not
  workspace security boundaries. Multiple jobs/default concurrency 2 and leftover
  scratch after abrupt death can expose unrelated media to a compromised parser.
- Compose does not set Worker read_only, cap_drop ALL, no-new-privileges, explicit
  PID quota, per-attempt disk quota or a parser-specific syscall policy. Docker's
  default seccomp is a general boundary, not an audited FFmpeg sandbox; effective
  kernel/daemon policy was not revalidated. [Docker seccomp](https://docs.docker.com/engine/security/seccomp/).
- Google overlay statically caps Worker at 1536 MiB / 3 CPUs, one instance and
  concurrency 1. These caps cover the whole Worker, not one parser. Base production
  Compose has no corresponding CPU/RAM caps. No portable quota is declared for
  the worker-scratch named volume. File output -fs controls are not aggregate
  scratch/inode limits, and captured stdout limits do not bound media files.

## 3. Existing protections to retain, and gaps

| Control | Current source/evidence | Required change or limitation |
|---|---|---|
| Local paths/protocol/demuxer filtering | video-engine/src/index.ts:130-140; file only, mov/matroska/webm/flac, rejects URI/UNC/traversal/option/NUL paths | Retain; parser flags do not prevent OS reads/network after native compromise |
| Shell avoidance | process-runner.ts:21,29; argument arrays, shell:false | Retain fixed executable selection; do not expose arbitrary argv through RPC |
| Child environment | process-runner.ts:6-9 allowlist | Keep, but add filesystem/process/network boundaries |
| Wall timeout/output bound | process-runner.ts:15-61; default 1 MiB per stdout/stderr, smaller caller limits; failure wins over code-zero exit | JavaScript timer is not independent of Worker failure/event-loop starvation |
| Process-tree kill | POSIX process group TERM then 1-second KILL; Windows trusted taskkill /T /F; shutdown abort | Namespace/cgroup kill must also remove escaped/session-detached descendants and survive broker crash |
| Scratch lifecycle | Unique attempt directories; finally rm | No cleanup guarantee after SIGKILL/host death, no hard quota; add owned restart reconciliation |
| Finalized source | media-services.ts:230-240, metadata stage; frozen size/ETag, optional supplied SHA, Worker-computed canonical SHA | Centralize checked materialization for every executor input |
| Later input checks | render-services.ts:10 and enhanced-composition-services.ts:369 rehash; transcription-services.ts:21 cached audio/source and reframe-services.ts:11 do not uniformly pass/read-verify integrity | Do not claim every existing read is hash-fenced; reject missing/mismatched expected identity, never silently trust an ETag as SHA |
| Output validation | Probe/type/duration checks, source/artifact SHA metadata, claim-gated persistence and workspace-scoped keys | Probe also processes untrusted output and must run isolated; treat returned JSON as untrusted |
| Cancellation | media-services.ts:180-205 aborts on failed heartbeat, polls cancel <=500 ms; render/composition/reframe/transcription have stage/lease guards | Keep broker watchdog independent; actual detection varies by processor, do not promise uniform 500 ms for all stages |
| Lease/idempotency | processingJob.currentAttemptId / attempt.workerId / lease expiry / transactional finalization; outbox/recovery processors | Executor may compute bytes but cannot authorize READY, retries, credit settlement or duplicate grants |

`packages/config/src/index.ts` defaults: upload 500 MiB (config ceiling 5 GiB),
source duration 10,800 s, parser/render/composition timeout 1,800,000 ms (30 min),
DB lease 30 s and heartbeat 10 s. These are source defaults, not a readout of the
stopped VM's effective environment. `workers/jobs/src/main.ts:62` sets BullMQ
concurrency but no explicit lockDuration/lockRenewTime override. Delivery locks
are BullMQ-owned; PostgreSQL attempt fencing remains the correctness boundary.
`packages/queue/src/index.ts` enqueues each outbox delivery with attempts:1;
application MAX_JOB_RETRIES defaults to 3. Do not turn executor retries into a
second, hidden attempt budget. Heartbeats must run independently of CPU decoding.

## 4. Compared designs

Scores are qualitative suitability judgments, 10 best. CPU/RAM costs are
**unmeasured**, deliberately not assigned fabricated numerical scores.

| Option | Security | Complexity/ease | Compose / 4-vCPU suitability | Recovery | FFmpeg compatibility | Operations / rollback | Overall |
|---|---:|---:|---|---:|---:|---|---:|
| A: further harden current subprocess | 3 | 9 | Existing arrangement; CPU/RAM delta unmeasured | 8 | 10 | Easiest, but retains same-UID files/secrets/network; cannot meet required boundary | 5 |
| B: long-lived locked-down executor container, shared spool | 6 | 7 | Good Compose fit; resident process/IPC costs unmeasured | 7 | 9 | Good app separation; shared data and compromised daemon persist across jobs unless redesigned | 6 |
| C: disposable single-slot per-operation executor + trusted host broker | 8 | 5 | Existing Docker host; no nested daemon; start/copy costs and 16 GiB fit require measurement | 8 | 9 | More control-plane work; pinned image and fail-closed rollback; fresh per-operation data namespace | **8** |
| D: bubblewrap/nsjail-style subprocess namespaces | 7 provisional | 6 | Kernel/AppArmor/seccomp/userns/cgroup delegation unresolved; costs unmeasured | 7 | 8 provisional | Could remove broker complexity, but no demonstrated equivalent disk/cgroup boundary here | 6 provisional |

A microVM or alternate kernel sandbox would offer a different host boundary but
adds runtime/host compatibility questions and unmeasured overhead; no such service
or nested-virtualization prerequisite is introduced. No equivalent smaller design
is currently demonstrated. Do not make A appear
isolated by denying the entire Worker network: it needs private services.
Do not make B acceptable by mounting every job directory or a Docker socket into
it. C is recommended because it provides a testable single-operation boundary
without requiring Kubernetes or cloud services, not because performance is known.

[Bubblewrap](https://github.com/containers/bubblewrap) is a policy-building tool,
not automatically a complete policy. Ubuntu 24.04 restricts unprivileged user
namespaces through AppArmor; do not globally disable those restrictions or add
SYS_ADMIN to Worker to force D to work. [Ubuntu release notes](https://documentation.ubuntu.com/release-notes/24.04/).

## 5. Proposed boundary (NOT implemented)

```mermaid
flowchart LR
  W[Trusted Worker: DB lease storage auth credit] -->|Authenticated local Unix socket; typed operation| B[Trusted host broker + independent watchdog]
  W -->|Bounded input byte stream + expected SHA| B
  B -->|Sealed per-operation read-only input| X[Disposable non-root executor: no network or credentials]
  X --> O[Only quota-limited output and scratch]
  B -->|Stop executor; inspect regular files; bounded result stream| W
  W -->|Revalidate current attempt and result; publish once| S[Private S3 + PostgreSQL finalization]
```

### Broker and authenticated handoff

1. Worker alone retains DB/Redis/S3/provider credentials and workspace/lease/
   accounting decisions. No new HTTP endpoint or public broker port. Submit and
   retrieve via a root-owned Unix-socket directory with restricted group access,
   verified Linux SO_PEERCRED (including actual container UID mapping), bounded
   frame sizes and connection deadlines. Identity fields in JSON are not proof.
2. Protocol v1 has a closed operation enum, canonical asset/job/attempt identity,
   opaque request ID/nonce, expected input SHA/size, finite operation parameters,
   approved deadline and output limits. No arbitrary shell, executable, argv,
   image, host path, mount, network, capability or runtime setting from callers.
3. Broker permits exactly an operator-approved immutable executor digest/policy,
   one slot, fixed generated mount locations and allowlisted operations. It
   derives host paths from its own private spool, not a request path. Replayed
   submissions refer to the same run/status; they cannot create extra work or
   renew the original deadline. Worker rejects results for stale attempt IDs.
4. Stream input into broker-owned staging; seal by copy/ownership and hash before
   execution. A read-only mount of a still-writable Worker file is insufficient.
   No Worker hardlink or open writable handle may modify sealed bytes. First
   ingestion preserves the existing optional client-checksum contract: Worker
   checks the finalized frozen object size/ETag, verifies any supplied checksum,
   and computes SHA while materializing those exact bytes before handing off.
   Requiring a broker SHA does not add a mandatory client checksum or require an
   already-populated asset.sha256 on first upload. Later cached artifacts must
   match their persisted SHA; missing provenance needs normal recovery/error
   handling, never invented metadata or blind backfill.
5. Worker and executor have **no Docker socket/API access**. Only the trusted host
   broker may control the existing runtime. No generic Docker API proxy. A
   rootful daemon makes broker compromise host-critical: small audited parser,
   fixed policy and negative privilege-escalation tests are release blockers.
   Prefer a dedicated rootless runtime if compatible, but do not assume its
   Ubuntu/cgroup/storage prerequisites. Runtime/language choice and peer-credential
   implementation must be settled by the prototype, not a new unreviewed addon.
   [Docker daemon security](https://docs.docker.com/engine/security/).

### Executor policy and Compose limits

The same policy must be asserted on the *actual runtime-created container*;
putting it in a Compose example alone does not enforce broker-created jobs.

| Required property | Proposed enforcement | Current / implementation dependency |
|---|---|---|
| Non-root, no elevation | Pinned numeric non-root UID; cap_drop ALL; no-new-privileges; no setuid helpers | Worker currently non-root, but these parser-specific controls are not installed |
| Syscalls/processes | Keep default seccomp; test a narrower reviewed profile; private PID/IPC namespaces; pids_limit; no host PID/devices | Do not use seccomp:unconfined to fix compatibility; profile/kernel validation needed |
| Files and secrets | Read-only minimal FFmpeg image/libs/fonts; no app tree, env_file, config, host home, model, proc namespace or credentials | Input bytes alone read-only; output/scratch only writable paths; sanitized env |
| Network | network_mode:none; no ports, host network, service bridges, DNS/metadata route or control socket in executor | Worker remains on existing private service network; reject policy drift |
| CPU/RAM | Per-executor cgroup CPU/memory, swap bounded; PID cap; bounded /dev/shm and small tmpfs | Host support must be inspected and exhaustion tests must verify enforcement |
| Disk/inodes | Host-enforced per-run bytes + inode quota including output/scratch and admission reservation | Named bind/volumes and -fs alone do not provide this; quota-backed storage is a prototype gate |
| Deadline | Independent host watchdog kills the exact owned container/cgroup at fixed expiry; inner process-group guard remains | Broker/Worker death must not leave work running indefinitely |
| Lifecycle | restart:no for executor; recreate and clean writable state per operation; labels/record ownership | No persistent parser service access to previous/future job data |

Compose supports the relevant security/resource configuration primitives, but
cannot authenticate a job protocol, seal per-request files, dynamically enforce
workspace authorization or implement per-operation reconciliation by itself.
[Compose service reference](https://docs.docker.com/reference/compose-file/services/).
Volumes outlive containers; deleting a container does not establish per-job data
destruction. [Docker volumes](https://docs.docker.com/engine/storage/volumes/).

Disk design: prefer verified filesystem/project quota on existing approved
storage. If unavailable, evaluate a fixed-size, per-run filesystem on existing
storage as an explicit privileged-host tradeoff. Do not assume Docker storage_opt
limits bind volumes. Do not put full video scratch in RAM-backed tmpfs on this
16 GiB host. If byte/inode isolation cannot be proved, remain NEEDS_PROTOTYPE;
do not quietly add a cloud disk, change filesystem or accept unbounded scratch.

### Outputs, leases, cancellation and recovery

- Broker stops/reaps executor before trusting output enumeration. Accept only
  fixed operation-owned regular files: reject traversal, symlinks, hardlinks,
  devices, FIFOs, excessive file counts and unexpected filenames. Inspect through
  safe no-follow opens and descriptor checks, avoiding stat/open races.
- Hash and size-check sealed input again as needed at handoff; Worker hash-checks
  output bytes independently. Parser output JSON is bounded/untrusted and cannot
  decide credit settlement or artifact ownership. All verification FFprobe calls
  run in a fresh isolated operation, not back in Worker. Hash proves identity,
  not content safety; second-pass decoding is not an infallible exploit detector.
- Worker continues current DB heartbeats while broker runs. On lost lease/cancel,
  cancel the owned run and discard late output. Broker watchdog still expires if
  Worker disappears. Kill whole container/cgroup, not just the parent PID.
- After Worker/broker/host restart, reconcile only owned run records and labels;
  stale work is terminated, never automatically resurrected. Keep a small atomic
  broker operation registry; no new application DB schema is required for the
  prototype. A separate watchdog must survive broker failure.
- Result replay is harmless only behind existing currentAttemptId/lease checks,
  storage artifact uniqueness and idempotent usage/credit finalization. A crash
  between upload and DB commit may leave an orphan, never authorize a second
  credit consumption. Keep existing outbox/reconciliation and retry limits.
- Bound retention/cleanup and total spool reservations; reserve emergency host
  free space. Cleanup cannot follow untrusted paths or erase unrelated projects.
  Never reset failed jobs or counters to make recovery appear successful.
- Log operation/attempt IDs, image/policy version, duration, resource high-water
  and typed failure codes. Do not log source filenames/content, captions, URLs,
  raw credentials or unrestricted FFmpeg stderr to user-facing errors.

## 6. Pipeline compatibility and implementation scope

Move **all** native media operations in the invocation map, including health
version calls, transcription recovery windows, output verification and caption
burn-in. A partial probe/proxy prototype is not full-pipeline containment.
Retain pure shared argument builders/validators; do not duplicate FFmpeg business
rules in broker, Worker and API. Share a versioned, bounded execution contract
and reuse pure builders inside the executor. Production fallback to direct local
parsing must fail closed, not silently bypass isolation when broker is unavailable.

Proposed new modules (not current repository files): a small execution-contract
package, Worker executor adapter, minimal executor image/entrypoint, and trusted
host broker/watchdog with installation/rollback policy. Existing touchpoints:
`packages/video-engine/src/index.ts`, `process-runner.ts`, Worker media/render/
composition/edit/transcription/alignment/reframe services and readiness wiring;
Compose/security profile tests and release tooling. Prefer worker-only transport
modules so API does not inherit broker access. No public API, auth, pricing,
subscription, schema, job state machine or prompt/model redesign is proposed.

- URL imports stay in trusted downloader with DNS/redirect/connection-peer SSRF
  protections, then pass sealed local bytes; executor cannot download URLs.
- Whisper receives the same derived mono FLAC via Worker. Qwen3:4B digest,
  quantization, prompt/context/generation and selection rules are unchanged.
- WebVTT timeline/size checks remain TypeScript; ASS/libass/font reads occur in
  executor with only approved fonts and the current operation's caption input.
- ONNX stays in Worker initially; PPM dimensions/length/count need explicit
  validation before tensor allocation. Whisper/PyAV and ONNX remain separate
  native-code boundaries; FFmpeg isolation is not blanket AI-service containment.
- Input rehash must be uniform across cached transcription/reframe paths; current
  ingestion/render protections are retained rather than replaced.

## 7. 4-vCPU / 16 GiB resource acceptance (not measurements)

Current optional Qwen profile allows Ollama 6144 MiB; Google overlay Whisper
1536 MiB, Worker 1536 MiB, API 768 MiB, Web 512 MiB, PostgreSQL 768 MiB, Redis
256 MiB, storage 512 MiB, proxy 128 MiB, plus one-shot services/OS/cache/other
sidecars. Caps are not measured residency and must not simply be summed as an
observed working set. There is no demonstrated free budget for another large
service. CPU caps also oversubscribe four vCPUs when components overlap.

Prototype starting envelope ONLY: one executor, 1 GiB memory, 2 CPU quota, 64 PIDs,
small bounded tmpfs, broker budget 128 MiB; no inference/model preload. These are
trial limits, not proven adequate for supported media, not inferred overhead and
not an approved staging configuration. Keep large media on quota-backed disk.
Do not lower customer upload/format/duration contracts to pass the experiment.

Measure baseline vs sandbox with the same fixtures, FFmpeg build/args/fonts and
limits. Record cold start, bytes copied, run/verify/cleanup latency, CPU-seconds,
peak RSS/cgroup memory, PID/inode/disk peaks, host MemAvailable, swap/OOM and
heartbeat delay. Suggested release target: host steady peak <=13 GiB, at least
3 GiB available, no swap growth/OOM, no lease misses; the target is a proposed
headroom policy, not an established benchmark. Require five bounded repetitions
per representative fixture before comparing medians/ranges; do not infer p95
from a few samples. Runtime/copy-overhead acceptance budget must be approved
from those measurements; no percentage improvement is predicted here.

Validate full configured size/duration/resolution, frame extraction and caption
modes, plus disk-full behavior. Account for source + sealed-copy + output +
object-store copies and inode use against the existing 100 GB disk. Deny admission
before violating reservations; do not expand cloud resources automatically.
One media slot does not prove that timed-out remote AI work has stopped: budget
provider overlap without reopening historical diagnostic recovery. Preserve
existing operation deadlines; no blind timeout increase to hide overhead.

## 8. Proposed test matrix (ALL PLANNED, NOT RUN)

| Test group | Required pass evidence |
|---|---|
| Identity/secrets | Non-root effective UID; no capabilities/elevation; canary files/env, Worker PID/proc, other-job files and models cannot be read |
| Network | IPv4/IPv6/DNS, metadata IP, service endpoints and host sockets inaccessible; no bridge/host network; controlled local fixtures only |
| Broker authorization | Wrong UID/group, fake peer identity, replay nonce, forged path/image/argv/mount/capability and oversized RPC rejected before launch |
| Storage/input | Sealed SHA/length mismatch, concurrent writer, symlink/hardlink/traversal and stale input identity rejected; valid finalized S3 copy unchanged |
| Output | FIFO/device/extra files, inode explosion, corrupt MP4/JSON, mismatch hash and symlink race rejected; no unsafe host-side decoder |
| Resources | CPU/RAM/PID/byte/inode/tmpfs limits actually enforced; quota exhaustion does not fill host or harm DB/Redis/AI; log caps verified |
| Lifecycle | Grandchild/new-session process killed; cancellation and deadline enforce hard bound; Worker/broker/runtime/watchdog restart tested separately |
| Durability | Duplicate delivery/result, lease loss, crash before/after upload/commit and stale output cannot create READY or double-charge; retry budget unchanged |
| Functional | Probe/proxy/thumbnail, FLAC and recovery windows, PPM frames, clip/final/enhanced/edit encoding, VTT/ASS fonts all retain contracts |
| Cross-workspace | One run never sees another workspace's bytes; per-run teardown verified with retained canaries and concurrent adversarial submissions |
| Caption regression | Existing clipping/position/highlight/trim golden cases and output preview playback preserved; sandbox paths/font setup don't alter ASS escaping |
| End-to-end regression | Maintained unit/integration, auth/MFA/admin/Stripe/usage/SSRF/upload and approved real-browser suites after actual implementation |
| Real AI / VM fit | Separate authorization: actual Whisper/Qwen acceptance with unchanged model profile and bounded single job; no mocked-provider production claim |

Compare media semantics and existing tolerances; do not demand identical encoded
MP4 hashes across nondeterministic encoders. Require upload/download integrity
for each produced object. Prototype fixtures are small synthetic local media;
no malicious external endpoint, customer media or live billing is needed.

## 9. High dependency gate for private staging

The following 18 high records come from the preserved S2C-2 final production
audit, not a new scan. No exploit attempt or new dependency upgrade is performed.
Private assessment assumes all of: closed ingress, explicitly provisioned disposable
identities, known synthetic media hashes, actual internal Mailpit/non-delivery,
strict .invalid policy, no customer data and separately approved bounded runtime.
These assumptions must be verified on the eventual image; source CI is not proof
of deployment. The table below covers every remaining high record.

| Remaining high advisory | Package | Reachability classification | Private fixture-session implication |
|---|---|---|---|
| [GHSA-xf7r-hgr6-v32p](https://github.com/advisories/GHSA-xf7r-hgr6-v32p) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-v52c-386h-88mc](https://github.com/advisories/GHSA-v52c-386h-88mc) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-5528-5vmv-3xc2](https://github.com/advisories/GHSA-5528-5vmv-3xc2) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-j3q9-mxjg-w52f](https://github.com/advisories/GHSA-j3q9-mxjg-w52f) | path-to-regexp | Required user-controlled/sequential-optional route pattern not found; further image route validation required | Not confirmed exploitable; keep static routes and deny untrusted dynamic pattern registration |
| [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) | lodash | Non-applicable to current server-owned Swagger metadata; no untrusted YAML/template import/path interface found | No immediate fixture blocker under present interfaces; no untrusted schema/YAML/template feature may be added |
| [GHSA-72gw-mp4g-v24j](https://github.com/advisories/GHSA-72gw-mp4g-v24j) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m) | js-yaml | Non-applicable to current server-owned Swagger metadata; no untrusted YAML/template import/path interface found | No immediate fixture blocker under present interfaces; no untrusted schema/YAML/template feature may be added |
| [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) | js-yaml | Non-applicable to current server-owned Swagger metadata; no untrusted YAML/template import/path interface found | No immediate fixture blocker under present interfaces; no untrusted schema/YAML/template feature may be added |
| [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | deepmerge-ts | Trusted Prisma config path, not a public cyclic-object merge; image/tooling invocation still needs validation | No immediate fixture blocker if config remains operator-owned and no new merge interface exists |
| [GHSA-3f6p-5ww8-9rcr](https://github.com/advisories/GHSA-3f6p-5ww8-9rcr) | mysql2 | MySQL-specific handshake not used by PostgreSQL adapter; optional tool packaging remains | No immediate fixture blocker with fixed PostgreSQL datasource; enabling MySQL requires patch review |
| [GHSA-p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f) | nodemailer | Non-applicable to inspected calls/configuration: raw/path options or OAuth2 mode absent; package remains vulnerable | Not an immediate blocker for fixed SMTP sink; enabling those features requires patch/reassessment |
| [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) | js-yaml | Non-applicable to current server-owned Swagger metadata; no untrusted YAML/template import/path interface found | No immediate fixture blocker under present interfaces; no untrusted schema/YAML/template feature may be added |
| [GHSA-2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2) | nodemailer | Plausibly reachable address parser; mitigated but not upgraded for fixed private fixtures; further validation required | Only simple operator-owned ASCII .invalid fixture recipients and no untrusted registration; public/general SMTP gate remains blocked pending compatibility/grammar tests |
| [GHSA-wc9g-mqfw-jrwm](https://github.com/advisories/GHSA-wc9g-mqfw-jrwm) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-535w-7cp7-47q4](https://github.com/advisories/GHSA-535w-7cp7-47q4) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |
| [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j) | nodemailer | Plausibly reachable address parser; mitigated but not upgraded for fixed private fixtures; further validation required | Only simple operator-owned ASCII .invalid fixture recipients and no untrusted registration; public/general SMTP gate remains blocked pending compatibility/grammar tests |
| [GHSA-r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2) | nodemailer | Non-applicable to inspected calls/configuration: raw/path options or OAuth2 mode absent; package remains vulnerable | Not an immediate blocker for fixed SMTP sink; enabling those features requires patch/reassessment |
| [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) | multer | Non-applicable to current direct-S3 upload routes; dormant dependency, not removed | No immediate fixture blocker if multipart stays absent; adding Multer handlers is gated |

No confirmed end-to-end exploitable high exposure is established by this static
assessment; none was tested against an external target. This is not proof of
non-exploitability. Registration's current 254-character regex permits some RFC
quoted/comment forms (`apps/api/src/auth.service.ts:14`), so do not label all mail
parser attacks impossible. Private sink validation is independently stricter in
`workers/jobs/src/email-services.ts:13`. Moderately rated SMTP-server reply/AUTH
parsing findings are outside the 18-high count but remain relevant if external
SMTP or a malicious upstream is enabled. Do not equate socket timeouts with a
CPU regex bound. Existing source policy/CI tests do not attest runtime egress or
that the stopped VM has patched images.

## 10. Release and rollback gates

### PRIVATE_STAGING_ACCEPTANCE_BLOCKERS

For **untrusted or cross-workspace media acceptance**, block until all executor
isolation, quota, authenticated broker, watchdog and stale-attempt tests pass.
Current source-native lifecycle controls alone are insufficient.

For a **separately approved trusted-synthetic-only private session**, the remaining
18 high records do not automatically block every operation. Require an explicit
scoped risk decision, current security-source image verification, closed ingress,
no customer data, fixed simple disposable addresses, real Mailpit non-delivery
with no external SMTP, fixed validated media hashes, one job, host resource/
shutdown budget and confirmed storage/lease integrity. These are conditions to
verify, not an authorization issued by this ADR. Unknown quotas, effective image
policy or transport exposure blocks a sandbox claim. No staging restart here.

### PUBLIC_BETA_BLOCKERS

- Native media parser still shares Worker authority until full executor coverage;
  a probe-only prototype cannot clear render/transcription/caption paths.
- Broker privilege/disk-quota/kernel containment and all negative tests unproven;
  shared-kernel escape remains a residual risk even after implementation.
- SMTP/address-parser and other applicable high findings need fixes, demonstrated
  mitigations and explicit risk review; dormant labels are not blanket acceptance.
- Uniform cached-input integrity, provider/PPM/ONNX/Whisper boundaries, aggregate
  scratch/resources, crash recovery and real target-host performance need proof.
- Current remote-CI security corrections are not in refreshed deployed images;
  no release approval follows solely from 703/198 historical passing tests.

### Migration / rollback sequence (proposed, not executed)

1. Local disposable Linux prototype: two operations (probe + proxy), tiny synthetic
   fixtures, no DB, AI, billing, source-state or existing Compose integration.
   Prove UID/secret/network/peer-auth/resource/quota/lifecycle gates before choosing
   broker language/runtime and filesystem strategy. No cloud VM permission implied.
2. Separately reviewed implementation: reusable typed contract, broker/watchdog,
   Worker adapter and complete invocation-map coverage. Add uniform input seals,
   strict results and root-owned policy; preserve queue/DB/usage contracts.
3. Isolated full regressions, image SBOM/scans/signatures/digest lock and approved
   browser/real-AI acceptance. Docker Desktop proves some Linux behavior but not
   Ubuntu 24.04 kernel/AppArmor and actual e2 host fit; validate separately later.
4. Approved private rollout only: stop admitting new media work, drain/abort via
   existing claims, record images/policy/config, deploy paired Worker/executor and
   install reviewed host broker. Do not assume a media-admission maintenance flag
   already exists: an audited gate/operational quiescence procedure is required.
5. Rollback preserves volumes, models, billing and DB migrations. Disable new
   media admission before reverting images, allow ordinary attempt expiry/recovery,
   terminate only owned executor runs, and discard stale output. Never silently
   revert to direct parsing while continuing untrusted/public processing. Schema
   down-migration and attempt-counter edits are not part of rollback.

### Images and host artifacts

Minimum S2D change: **clip-worker** plus a **new minimal media-executor image** and
host broker/watchdog/security/quota policy artifact. Whether **clip-api** must be
rebuilt depends on actual shared-package changes: if video-engine/shared runtime
contracts change in its closure, rebuild it too; a worker-only transport package
can avoid that new S2D dependency. **clip-web** and **clip-migrate** have no required
S2D runtime change unless implementation evidence changes this graph.

The already-required consolidated security release remains **Web + API + Worker**
for S1/S2A/S2B/S2C changes, with the compatible existing migration digest retained;
add executor and host artifacts only after their own acceptance. No existing lock,
registry package, digest, rollback receipt or deployment file is edited by this ADR.

## 11. Smallest next milestone and assessment result

**S2D-P1: local Linux disposable executor feasibility prototype**. Limit scope to
probe/proxy and a closed authenticated broker interface; test hard byte/inode
quota plus independent kill/recovery, no secret/network/other-job visibility and
root-control request rejection. Use test-only paths/identities and the existing
local Docker engine only after explicit approval. No cloud resource, real AI,
customer media, durable-job integration, public endpoint or production rollout.
If a secure quota or broker boundary cannot be demonstrated, return DESIGN_BLOCKED
rather than ship a static shared-spool sidecar. Full implementation remains gated.

Assessment result: **NEEDS_PROTOTYPE (8/10 recommendation)**. No new performance
result or sandbox-test pass is claimed. Only document/source-reference, inventory
preservation and secret-scan checks are appropriate in this documentation phase.

Files created in this task: `docs/SECURITY_MEDIA_ISOLATION_ADR.md` only in source;
ignored local inventory/reference receipts under `.deploy-test-security-s2d/`.
No application/test/Compose source changed; no test suite, media job, commit,
push, cloud operation or image action was performed. Separate approval is required
before any prototype/implementation.

## 2026-11-01 authorized runtime continuation

The user subsequently authorized local production runtime implementation and
testing. Historical prototype and cloud acceptance results above remain scoped
to their original executions. See [runtime implementation and native gates](SECURITY_MEDIA_RUNTIME_INTEGRATION.md).

Retain disposable OCI execution, trusted host control, independent watchdog and
kernel XFS project quotas. Extend the existing P2 journal with separate native
tables and reuse P3 capability, Landlock-rights, seccomp and quota-report helpers.
The fixture-only broker/protocol remains historical test code, not a fallback.

Transport decision: production uses private HTTPS with TLS 1.3 mutual certificate
authentication and exact leaf-certificate fingerprint-to-worker mapping. The
prototype's fixed UID 10001/SO_PEERCRED does not match the currently unpinned
numeric worker/container identity. Node's built-in TLS lets the existing
TypeScript database/storage authorization core enforce the principal without a
new native peer-credential dependency or sharing Docker authority with Worker.
This adds a private TLS listener and certificate provisioning/rotation requirement;
it does not authorize public ingress or any firewall/IAM/deployment changes.
Read-only client certificate mounts and exact server hostname/CA verification
are deployment prerequisites. Unpinned CA-valid clients are rejected.

All direct production decoding through video-engine's subprocess runner is now
closed except fixed binary version checks. Only secured upload FFprobe has a
runtime implementation; other operations remain unavailable until integrated.
This intentionally preserves the release gate. No S2D security PASS or cloud
deployment approval follows from local implementation/tests.

## 2026-11-09 allowlisted media operations

The authorized accelerated implementation retains v1 upload probing and adds a
separate, closed v2 mTLS contract (`s2d-media-operations-v2`). Audio extraction,
canonical-audio alignment windows, clean selected clips, proxies and thumbnails
share descriptor sealing and DB authorization. A worker supplies identities and
selection/artifact IDs. The host derives canonical ranges, encoder policy and
lineage from the live leased job; it never accepts worker argv, filters or paths.
Alignment windows are limited to 30 seconds and to matching canonical FLAC
artifacts from the same asset/workspace/source digest.

The native bridge receives input FD3 and private empty output FD4. Only the host
copies a bounded quota-owned scratch output to FD4; the container never inherits
that descriptor. A separate confined probe validates output, and the broker
rehashes/rechecks descriptor identity around probing and publication. Output keys
are immutable and attempt scoped. Reauthorization surrounds execution and
publication; the durable worker transaction remains the final result fence.
Cancellation propagates through HTTPS, native supervision and storage operations.
The existing cgroup, XFS, Landlock, seccomp and watchdog requirements are unchanged.

This extends the image's fixed binary allowlist to FFmpeg and requires a newly
source-bound executor image and current compiled host/worker artifacts. Host-only
refresh cannot replace image-owned code. Local Docker command tests deliberately
bypass the native entrypoint: they prove command/media behavior, not Linux native
security. Composition, enhanced composition, clip edits and reframe extraction
remain closed pending their derived-input/caption/crop contracts. Native and full
production acceptance remain pending; old direct-media images are not a fallback.

## 2026-11-09 remaining production paths

The final sprint extends the existing v2 capability list with reframe-frame,
composition, enhanced-composition and clip-edit. These are the actual existing
worker stages. Requests carry only the current attempt/source identity, plus a
bounded sample index for reframe. The broker derives the rendered-clip artifact,
caption/reframe sets, edit revision and trim/crop plans through the live leased job.
It rechecks workspace/asset lineage, readiness, digest, timeline, dimensions and
configuration around execution/publication. Caption presentation and edit
projection reuse the existing caption/video-engine functions, preserving APIs.

Generated ASS and numeric plans are bounded host-owned input files on the same XFS
project, readonly in the executor. Their combined bytes plus media must fit the
existing input allocation. Large plans never enter Docker argv. FFmpeg expressions
are compiled from closed numeric fields; worker paths/filters/argv/output choices
are rejected. A fixed readonly font directory is the sole additional Landlock read
path, with an explicit fontconfig file and quota-controlled scratch cache.
Reframe emits bounded 320x240 PPM for the existing visual provider. Each request
uses an independent operation ID and inherited cleanup/watchdog/quota lifecycle.
Default OCI command/integration tests do not prove the target's native protections.

The worker already uses DejaVu. Executor font support reuses this application
dependency; the [Alpine v3.22 package](https://pkgs.alpinelinux.org/package/v3.22/main/x86_64/font-dejavu)
is maintained in main, version 2.37-r6, Bitstream-Vera license, approximately 9.8MiB
installed plus fontconfig support. Local offline testing copies the existing pinned
worker's font files and copyright with hashes; no package installation is needed.
Fonts are static trusted image data, never uploaded fonts or customer paths.
Immutable image/source/font hashes and actual caption-pixel checks are required.

The audit also found URL-import inspection before asset creation. It reuses v1
probe with the import ID as the pre-asset identity, a DB-fenced downloaded digest
and finalized object identity, and an exact workspace/import/attempt/digest
quarantine key. The host authorizes the MEDIA_URL_IMPORT job and INSPECTING import,
then performs the same descriptor sealing and native probe. The worker removes
only its quarantine object after probing. Public API/event contracts and the later
MEDIA_INGESTION job remain unchanged; no direct production inspection fallback.

Final media transactions now obtain a conditional write lock on the current live
attempt/job before artifact/result changes. Immutable attempt-scoped storage keys
prevent stale publication from overwriting a canonical result. Clean-clip artifact
keys include both render-set and selection IDs to support repeated profiles for
the same asset without the prior uniqueness collision. Existing artifact FKs remain
valid; no migration or public API change is required. Full native acceptance,
resource reclamation and cloud inference performance remain separate release gates.


## FFmpeg pthread compatibility refinement - 2026-11-11

Implemented locally,native acceptance pending. Tracing the pinned Alpine executor
showed FFmpeg's musl library issuing clone56 withflags0x7d0f00;the prior inner BPF
returnedEPERM while PID/memory limits remained unexhausted. The unchanged limits
work after the minimal correction:the same FFmpeg operation creates4 threads and
produces the validated proxy. This is not a general clone or namespace allowance.

Only the FFmpeg boundary permits the exact measured lower32bit flag set with a
zero upper32bit word. It requires CLONE_VM|FS|FILES|SIGHAND|THREAD|SYSVSEM|SETTLS|
PARENT_SETTID|CHILD_CLEARTID|DETACHED andzero exit signal. No alternative flag set,
namespace/ptrace/PIDFD bits or process-creation fallback is allowed. Thread sharing
is confined to the same untrusted address space/thread group;threads inherit
Landlock,seccomp,no-new-privileges,credentials andthe existing16PID/256MiB cgroup.
FFprobe retains the prior no-clone policy. Other syscalls/ABI checks are unchanged.

Neither traced runtime usedclone3. It stays denied withEPERM;returningENOSYS to
solicit a clone fallback is unnecessary for this pinned musl image. A libc/image
change requires new qualification instead of silently broadening the profile.
Kernel tests verify ordinary pthreads,namespace/process denial,resource exhaustion,
network/filesystem/input confinement andreaping. Host XFS/watchdog/cgroup-fallback
andfull broker/fenced-publication checks remain native release gates. Deploy only
the tested immutable image after acceptance;no deployment approved here.
Evidence/image pins:SECURITY_MEDIA_RUNTIME_INTEGRATION.md and the linked checkpoint.
