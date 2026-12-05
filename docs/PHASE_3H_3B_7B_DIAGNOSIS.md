# Phase 3H / 3B / 7B — semantic timeout diagnosis

Latest disposition: **historical benchmark INCONCLUSIVE; investigation stopped**
after the final authorized no-SSH recovery failed its read-only validation gate.
All temporary resources were removed. Earlier recovery proposals below are
historical and superseded; no further infrastructure recovery is proposed.

Date: 2026-10-27. Phase A, local read-only investigation. No cloud execution,
deployment, database writes, job retries, commits or pushes. The last provider
receipt records `clipforge-staging`, us-central1-a, TERMINATED; this investigation
does not make a new live provider-state claim.

## Evidence and conclusion

Sources: PHASE_3H_3B_7B.md, PHASE_3H_2A.md, the checksum-verified sanitized
20-report bundle in ignored `.deploy-test-3h3b7b/runtime-evidence.json`, its
operational helper sources, production provider and worker code, and Compose.
The original gzip checksum remains
`11be8287451b2de7311f756cb0cd466a3c337769dde6dcbd4707150004186dfa`.

**Viability remains unproven.** The application deadline failure is established;
the underlying Ollama failure is not fully diagnosed from the exported evidence.
There is insufficient evidence to justify a timeout, model, prompt or batch-size
change. No application code or runtime configuration was changed.

| Finding | Evidence / confidence |
|---|---|
| Client deadline surfaced as MODEL_TIMEOUT | Semantic job took 180.079s and recorded `Model provider request timed out`; provider catch emits that exact message when its AbortController is aborted. Confirmed classification path; it also maps external cancellation to this message, so the label alone does not distinguish cancellation reasons. |
| Ollama also encountered an error | Exported GIN entry: POST /v1/chat/completions, HTTP 500, 2m50s, ending 01:54:52 UTC. Error body and full server logs were not exported. Cannot conclude why it returned 500. |
| A proxy deadline is not evidenced | Worker configuration addresses Ollama directly on the private container network. Caddy is not in that configured inference path. |
| Cold loading is expensive | Successful native probe: 69.856s load out of 74.409s total. Staging sets OLLAMA_KEEP_ALIVE=0. A cold ranking load is plausible, not measured for the failed call. |
| Memory exhaustion is not evidenced | 195 host samples: peak used 11.08GiB, minimum available 4.53GiB, maximum swap used 0. Relevant cgroup OOM counters zero; Docker OOMKilled false. Sampling cannot exclude transient pressure or cache reclaim. |
| CPU-oriented deployment confirmed | No GPU device request; CUDA/HIP/Vulkan disabled; Ollama quota 3 CPUs on the shared 4-vCPU host. CPU quota is not an explicit inference thread count. |
| Post-abort inference cleanup is unknown | Client abort does not prove runner cancellation. No correlated request/runner cancellation receipt or raw time-series CPU tail was exported. Later service shutdown does not prove prompt-time cleanup. |

HTTP 500 is retryable in this provider, up to two retries, whereas an aborted
request is not retried. The timeout is **per attempt**, not an overall semantic
job budget. Only one HTTP completion line was exported for ranking. Do not infer
the number of transport attempts from the durable job retryCount=0; those are
different retry mechanisms. Server duration and job wall time cannot be merged
into a proven single-request timeline without request correlation.

## Request, input and model audit

Production paths: `packages/ai-engine/src/semantic-ranking.ts` and
`workers/jobs/src/semantic-ranking-services.ts`.

- Ranking prompt version semantic-ranking-prompt-v4. Sequential batches, configured
  batch size 8; shortlist default 15. No parallel scoring loop. Each candidate
  includes text, preceding context and following context, each separately bounded
  to default 4,000 characters; context defaults to 10 seconds on each side.
  Eight candidates can therefore contain up to 96,000 text characters before
  instructions/schema/identifiers. This is a bound, **not the actual payload**.
- Strict schema requires every requested ID exactly once, six scores in [0,1]
  and a bounded reason. Candidate text is explicitly untrusted. No change to the
  schema, prompts, ranking, shortlist or final-selection algorithms is proposed.
- Configured endpoint /v1/chat/completions; temperature 0, max_tokens 1024,
  reasoning_effort none, strict-json-schema, 180000ms. Seed is sent only if set;
  the template does not set one. No wire capture proves all effective fields.
- This adapter does not send native think, num_ctx, num_thread or keep_alive.
  Server context is configured 4096; actual resolved runner context and thinking
  behavior need server/version evidence. Text character bounds do not enforce a
  token budget, and context truncation cannot be excluded from this export.
- Model inventory previously verified Q4_K_M and digest
  `2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`;
  alias `clipforge-qwen4b-q4km:sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.
  Ollama image is pinned to
  `sha256:dea72d1e22270fe095b68fdf756d2b489d615643c5a2eaebbc5f569181e322d8`.
  Export lacks /api/version: the previous Windows benchmark's 0.40.11 is not
  proof of this cloud container's runtime version. Do not infer version equality.
- Ollama memory limit 6GiB; one loaded model and one parallel request. Worker
  concurrency 1, worker quota 3 CPUs; Whisper quota 2 CPUs. Sampled CPU maxima
  alone cannot establish simultaneous contention. Raw timestamped samples remain
  on the stopped disk. No evidence of swapping; CPU throttling counters missing.

The exact failed dataset is candidateSetId
`2a59159b-fa36-4f29-87ab-d62cb5e33bc9`, transcriptId
`eed0e50e-0ae5-4400-9d06-11cb0710396a`, workflow
`81e49e94-12e7-4d9e-b3d0-cdd6977dbcd6`. The export contains identities and status,
not candidate rows, count, serialized requests or input token counts. Therefore
exact batch count, payload bytes and context fit cannot be established offline.
Recreating candidates from a similar local transcript would not be an exact replay.

## Timing comparison and hypotheses

| Native tiny probe metric | Measured value |
|---|---:|
| Total / wall | 74.409s / 74.541s |
| Load | 69.856s |
| Prompt count / evaluation | 37 tokens / 2.458s |
| Output count / generation | 13 tokens / 2.089s |
| Output throughput | 6.222 tokens/s |
| Ollama cgroup memory peak | 6,022,537,216 bytes, includes cache |

These native metrics are unavailable for the failed ranking request. The adapter
only retains successful OpenAI usage counts and elapsed time, not Ollama phase
durations. The successful probe explicitly used native think=false, 3 threads,
4096 context, seed123 and 128 output limit. Earlier local CPU benchmark also
used a native translation adapter, not the unchanged cloud OpenAI transport.
Neither proves equivalent reasoning behavior or ranking latency in staging.

Illustrative capacity calculation only: at the tiny probe's throughput, 1024
generated tokens take about 165s; adding its cold load gives about 234s before
ranking prompt evaluation. The model need not generate the full ceiling, and
13-token throughput is a weak estimator. This supports investigating cold-load
overhead and output demand; it does not prove the timeout's root cause.
Other open hypotheses: larger prompt/context truncation, reasoning translation,
runner startup error, CPU throttling/contention, or cancellation-induced HTTP500.
No hypothesis is reported as a confirmed defect.

Official documentation distinguishes native thinking/keep-alive options and
timing fields: [Generate API](https://docs.ollama.com/api/generate),
[context and residency](https://docs.ollama.com/faq),
[OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility).
Current docs are guidance, not proof of the pinned container's implementation.

## Proposed single-attempt validation — NOT AUTHORIZED OR EXECUTED

1. One approved start of the existing VM; no new resources. Bound session to
   15 minutes including shutdown; reserve time for graceful stop. Using the last
   report's planning rate (~$0.1445/hour), active-session estimate ~$0.037, with
   a $0.10 planning ceiling including uncertainty. Rates/trial must be rechecked
   before approval; persistent disk/registry costs continue separately.
2. Before any inference, read full retained Ollama logs and /api/version, model
   show/parameters, raw resource samples and effective non-secret inference
   configuration. Record exact 500 error if retained. Do not launch inference if
   these reveal an unsafe configuration or missing model/dataset.
3. Read the existing candidate/transcript rows without changing job state.
   Reconstruct the **first failed scoring batch** with the existing shared prompt
   and schema builders. Record count, UTF-8 byte length, payload hash, model and
   prompt versions; preserve candidate identifiers and text privately. This
   isolates the failing boundary, not a full semantic/final-selection acceptance.
4. One request only, original OpenAI-compatible endpoint/settings, no retries,
   no warm-up inference, no timeout increase and no automatic continuation.
   A benchmark-local wrapper may capture status, bounded sanitized error,
   finish_reason and usage; do not log candidate text or credentials. Capture
   native runner timing logs where available, /api/ps, CPU/cgroup throttling,
   RSS/cache, MemAvailable, swap and memory.events every second. Do not issue a
   second native request merely to obtain missing metrics. Mark unavailable
   phase timings explicitly if this version cannot expose them safely.
5. Abort at 180s; observe cancellation/CPU tail for at most 30s, then stop the
   owned inference service if still busy. Stop on first error/timeout. No job
   retry, upload, DB writes, grants, render, prompt changes or model replacement.
   Export sanitized evidence and stop the VM within the session bound.

Acceptance: response within unchanged 180s deadline; successful HTTP; complete
non-truncated JSON; all and only requested IDs, finite bounded scores, reasons
within contract; no context truncation or unverified fallback. Review against
the existing rubric for standalone payoff, fidelity, coherent highlights and
diversity; different valid choices from 8B are allowed. Scores never invent
timestamps; selection/render quality remains a separate unexecuted gate.
Record actual throughput and all available timing metrics, no estimated fields
as measured. No OOM, no swap growth, minimum 2GiB host available memory (proposed
abort floor), and no inference resource tail beyond the cancellation observation
window. A pass establishes one-batch feasibility only, not long-source reliability
or multi-batch/final-selection readiness. A failure ends this attempt.

## Changes and local verification

Only this document is new. All prior uncommitted documentation/evidence preserved.
No production code fix is justified before identifying the server error and exact
payload. Potential later instrumentation: per-attempt correlation/status/elapsed
time, abort source and sanitized finish reason; no prompt/secret logging. Such a
patch needs targeted transport tests and deployment review before cloud use.

Executed local checks:

- Initial `pnpm exec vitest run tests/unit/semantic-ranking.test.ts
  tests/unit/staging-model-profile.test.ts`: maintained files passed 68 tests,
  but command failed by also collecting two incomplete copies in ignored
  historical `.deploy-test-*` audit snapshots (missing copied dependencies).
  This is local test discovery contamination, not a model/authentication defect.
- Rerun with `--exclude '**/.deploy-test-*/**'`: **2 files, 68 tests passed**,
  0 failed, 0 skipped, 2.74s. Includes 15 semantic contract/transport tests and
  53 model-profile tests. No maintained test was excluded.
- `git diff --check`: PASS (existing Windows line-ending warnings only).
- Gitleaks 8.x `dir docs/PHASE_3H_3B_7B_DIAGNOSIS.md --redact --no-banner`:
  PASS, no leaks; repeated successfully after recording test results.
- Recomputed saved gzip SHA256: exact match to the checksum above.

No integration, cloud inference, browser, production build or full regression
run was performed in this documentation-only investigation.

Remaining readiness risks: unresolved HTTP500 and cancellation behavior; unknown
actual input/context fit; cold-load latency; shared CPU/memory pressure across
longer batches; no successful final MP4; Whisper shutdown grace limitation;
scratch-permission preflight; commercial credit acceptance and off-machine restore
remain separately pending. Qwen3:8B local baseline and all release locks untouched.

## Authorized single replay — 2026-10-27 execution

**BENCHMARK ACCEPTANCE: INCONCLUSIVE — telemetry export failed.** One inference
request was sent. No second inference, automatic retry, upload, transcription or
job-state change was performed. A benchmark instrumentation defect prevented
exporting the final request outcome. It would be incorrect to report either
successful ranking or another confirmed MODEL_TIMEOUT from the available export.

The user's subsequent approval authorized one first-batch replay and a maximum
15-minute session. The original proposal above is retained as historical scope;
this section records actual execution, not a pending proposal.

### Confirmed preflight and request

- Provider identity: existing VM ID1495688738560510510, e2-standard-4,
  us-central1-a, initially TERMINATED; only one project VM, existing100GB disk,
  autoDelete=false. No new VM, disk, IP, cloud service, permission or deployment.
- Initial console trial display$299.95/88days; no billing upgrade.
- One start, independent Cloud Shell stop watchdog at720s, guest shutdown timer
  at660s after installation. Existing API, worker queue consumers and other
  application services were left stopped to prevent background application
  writes. Only existing PostgreSQL/Ollama and a temporary bounded Node replay
  process were used. This reduces contention and does not validate full-stack load.
- Replay uses the actual compiled @clip/ai-engine provider from the unchanged
  verified worker image. Candidate reconstruction follows the existing worker's
  ordering/context/boundedText logic. SQL reads set default_transaction_read_only
  and target only clip_google_staging. No worker processing/claim method runs.
- Retained model alias/digest, Q4_K_M, CPU quota3, memory cap6GiB, parallelism1,
  context4096, keep_alive0 and no GPU devices are asserted before inference.
  /api/version, tags, show and ps are read without inference. The script refuses
  a nonempty model residency list before the request. Final actual values remain
  in the VM-local pre-request summary; they were not exported successfully.
- Captured request receipt: 5 total candidates, 1 total batch, 5 candidates in
  replay, 3,233 candidate/context characters. Exactly one transport attempt,
  zero automatic retries; prompt semantic-ranking-prompt-v4.
- Request started **2026-10-27T06:41:59.510Z**. Payload6,050bytes,
  messages4,770bytes, response-format/schema1,084bytes. SHA256:
  `347c7ae335d50856457ecda3276e53d630fcb25bbdeb873e3f3beb2c155f5cb3`.
- Actual serialized parameters: original digest-bound alias, temperature0,
  max_tokens1024, reasoning_effort none, strict JSON schema, seed omitted.
  Deadline180000ms; the one-request latch is created before fetch. The initial
  read-only receipt showed REQUEST_STARTED; it is not a completion receipt.

### Instrumentation failure and evidence boundary

The VM helper's final resource-summary formatter assumed Docker memory values
contained a space between number and unit (`q,u=v.strip().split()`). Docker's
compact value has one token, causing:

`ValueError: not enough values to unpack (expected 2, got 1)`

This exception occurred in the outer finally block, before the final summary
save/export and its container-cleanup loop. The controller caught the SSH failure
and **stopped the VM regardless**. This is a benchmark-helper defect, not evidence
of an application authentication or model defect. The shutdown safety boundary
worked; graceful container-cleanup completion cannot be claimed from this run.
No helper correction was deployed and no retry was attempted after this failure.

Private files were written progressively on the retained disk under
`/opt/clipforge/benchmark-semantic-20261027/`: dataset.private.json,
request.private.json, attempt.started, replay-report.json,
samples.private.jsonl, retained-ollama.private.log, model-show.private.json,
worker-env.private, summary.json, and any completed response/process/attempt logs.
File names beyond those directly observed are based on the executed script;
their final presence/completeness must be checked before using them as evidence.
The env file is root-private and must never be exported. Raw candidate text and
model output also remain private. No sensitive files were committed or pushed.

The final replay-report, raw samples, error body, runner timings and table
fingerprint comparison were not copied out before shutdown. The provider receipt
**was** exported from Cloud Shell to ignored local provider-session.json.
A later read-only SSH attempt failed because the VM was already stopped; it did
not start the VM. No further access/restart was attempted.

| Requested result | Actual evidence |
|---|---|
| Single first-batch request | CONFIRMED, transportAttempts1, retries0 |
| Completion within180s / strict JSON quality | INCONCLUSIVE, final receipt not exported |
| Cold residency and effective server settings | Guarded in script; actual preflight receipt remains on disk |
| Effective thinking behavior | Requested none confirmed; resolved runtime behavior unverified |
| Load/prefill/output timing and token counts | UNAVAILABLE in exported evidence |
| Peak RAM/CPU, swap/OOM counters | Sample files retained on disk; summary export failed |
| Caller timeout vs provider500 / resource tail | INCONCLUSIVE pending saved logs/receipt recovery |
| Application persistence | No application write path invoked; post-run fingerprints not independently exported/verified |
| VM termination | PASS — actual provider receipt and refreshed Console Stopped |

Do not substitute the previous run's memory or probe metrics for this run's
missing telemetry. In particular, the180s configured deadline is not proof that
this specific replay timed out. No second model attempt is needed to recover the
already-written diagnostic files.

### Termination and cost

Provider receipt:

- Start: **2026-10-26T23:40:47.059-07:00**, i.e.
  **2026-10-27T06:40:47.059Z / 14:40:47.059 Asia/Shanghai**.
- Stop: **2026-10-26T23:46:36.809-07:00**, i.e.
  **2026-10-27T06:46:36.809Z / 14:46:36.809 Asia/Shanghai**.
- Provider interval349.750s = **5m49.750s**. Controller wall371.610s,
  including API/control overhead. Final status **TERMINATED**, same VM identity.
- Refreshed Console: Stopped; trial **$299.88**,88days remaining. Displayed
  credit change$0.07 includes delayed usage and cannot be attributed exclusively
  to this session. Planning estimate using prior~$0.1445/hour assumptions is
  ~$0.014 for the provider interval; this is not a posted charge or new price
  verification. Disk and registry retention continue to accrue separately.
- Local screenshot: ignored `.deploy-test-semantic-replay/vm-terminated.png`.

### Recommendation and next boundary

Qwen3:4B is **not yet approved as viable** for this deployment. The prior confirmed
timeout and expensive cold load remain concerns; this run supplies exact payload
size/count but no defensible new throughput or quality conclusion. Do not change
the model, timeout, keep_alive or prompts on the basis of this incomplete export.

Any further VM start needs separate approval because this authorized session
ended. The smallest next action is a short **read-only evidence recovery**, with
no inference and no application containers: export only the existing sanitized
request result, old/current Ollama errors, resource aggregates and hash comparison.
The raw resources can be summarized with a parser accepting compact/spaced units;
persist/export the result before optional formatting so one formatting failure
cannot hide the receipt again. Never export worker-env.private. This is not
authorization for another benchmark or another model request.

Files created/modified in this execution: this report updated; ignored local
`.deploy-test-semantic-replay/` contains replay.mjs, on-vm.py, controller.py,
payload.json.gz, handoff.b64, Python __pycache__, provider-session.json and
vm-terminated.png. Cloud Shell retains controller/watchdog logs, payload, provider
receipt and start/termination markers in ~/clip-semantic-replay-20261027/.
Operational script syntax checks: node --check replay.mjs and Python py_compile
on-vm.py/controller.py passed **before execution**; these did not detect the
runtime memory-format defect. No production source/config changed. No new
application tests, integration, browser workflows or builds were run in this
cloud-only benchmark session. Existing68 targeted test results above are prior
Phase A evidence, not a successful cloud benchmark claim.

## Diagnostic-recovery preflight — 2026-10-27, no VM start

**RECOVERY: BLOCKED AT PREFLIGHT. BENCHMARK: INCONCLUSIVE.** The subsequent
authorization explicitly required assurance of zero application startup before
starting the VM. That prerequisite could not be established, so the VM was not
started and the five-minute recovery allowance was not consumed.

Read-only Google Cloud checks, through the authenticated Cloud Shell:

- `gcloud compute instances describe clipforge-staging --zone=us-central1-a
  --project=inspiring-tower-423517-i6 --format=json`.
- `gcloud compute project-info describe --project=inspiring-tower-423517-i6
  --format=json`.
- Sanitized inspection found **no instance or project metadata keys** matching
  startup/shutdown scripts, user-data/cloud-config, or container declarations.
  SSH metadata and other raw metadata values were not printed or exported.
- Compute Engine reported **TERMINATED**, same VM1495688738560510510, one existing
  persistent disk, autoDelete=false. Start/stop timestamps remained
  2026-10-26T23:40:47.059-07:00 / 23:46:36.809-07:00: no new session.

Absence of startup metadata does **not** establish absence of guest systemd units,
Docker socket activation, cron or installed service startup. Those guest files
cannot be inspected directly over SSH while this VM is terminated. The available
deployment config sets `restart: unless-stopped`, including Ollama; there is no
saved receipt proving docker.service/docker.socket/containerd or independent
model units are masked before boot. The previous benchmark's final formatter
failed **before** its explicit PostgreSQL/Ollama `docker stop` loop. Therefore
there is no defensible record that those containers were explicitly stopped
before the host shutdown. Their exact Docker persisted restart state is unknown.

The [Docker restart-policy documentation](https://docs.docker.com/engine/containers/start-containers-automatically/)
describes restart behavior and the significance of explicitly stopping a
container. It does not make a post-boot stop check a zero-startup guarantee.
No claim is made that an auto-start definitely occurred; the issue is that it
cannot be excluded **before** boot, as the authorization requires.

No startup metadata, boot flags, IAM, networking, guest service or restart policy
was modified. No post-boot stop workaround was attempted. No watchdog was armed
because no VM start was permitted. The prior Cloud Shell external-stop controller
is evidence that provider stop control works, but its720s budget must not be reused
for this five-minute authorization. A future permitted recovery would need an
independent pre-armed provider stop, conservatively requested by120s from start
request, leaving180s for shutdown and termination verification, plus finally
cleanup; this design has not been executed as a five-minute recovery.

### Safer recovery alternative — proposal only

Do not boot the preserved application OS normally. First arrange an explicitly
approved offline disk inspection/export on a trusted isolated recovery host,
with application disk data mounted read-only and filesystem journal replay
disabled where applicable. Boot the recovery host's own OS, never the application
disk; read only the benchmark directory and relevant saved service configuration.
Verify Google disk attachment constraints, trusted-host availability, permissions
and costs before any action. This may require disk detachment or temporary
resources and is **outside this authorization**. Nothing was attached, detached,
snapshotted or provisioned here. An alternative is separately reviewed boot-loader
recovery with before-init service masks, but no such boot path is currently
verified or authorized. A startup script that stops Docker after boot is not an
acceptable replacement for pre-boot assurance.

### Offline parser correction completed

Added `scripts/summarize-semantic-telemetry.mjs`. It is a pure offline JSONL
resource summarizer with a file-only CLI: no network, subprocess, Docker, model,
cloud or database calls. It does not modify the executed historical helper or
claim its original resource output was recovered.

- Accepts compact and spaced units, binary KiB/MiB/GiB/TiB and decimal
  kB/KB/MB/GB/TB, including fractional forms such as3.299GiB, .5GiB and1.GiB.
- Rejects malformed, negative, nonfinite, unknown-unit and unsafe-range values.
- Separates container used memory from its limit; retains multicore CPU values
  above100%. Missing values stay null, not fabricated zeros.
- Records malformed lines/readings without discarding valid other samples.
  Output is an explicit resource-field allowlist, not a raw-input dump.
- Requires a new output file (exclusive creation), refuses input=output, and
  never overwrites raw evidence or a previous summary.

Command for **already exported** JSONL, after safe evidence recovery:

```text
node scripts/summarize-semantic-telemetry.mjs <private-samples.jsonl> <new-summary.json>
```

Executed local validation:

- `pnpm exec vitest run tests/unit/semantic-telemetry.test.ts
  --exclude '**/.deploy-test-*/**'`: **34/34 PASS**,1 file,0 failures/skips,
  1.74s. Synthetic formatting fixtures only, not recovered model measurements.
- `pnpm exec eslint tests/unit/semantic-telemetry.test.ts --max-warnings=0`:
  PASS. `node --check scripts/summarize-semantic-telemetry.mjs`: PASS.
- `git diff --check`: PASS, pre-existing Windows line-ending warnings only.

Raw benchmark result, HTTP/error body, per-phase token/timing metrics, resource
tail and after-run table fingerprints remain unrecovered. No new inference,
resource peak, throughput, JSON-quality or ranking outcome is reported. The
known formatter bug is fixed offline; the underlying model failure remains
unresolved. Qwen3:4B viability remains unproven.

This recovery task changed exactly:
`scripts/summarize-semantic-telemetry.mjs` (new),
`tests/unit/semantic-telemetry.test.ts` (new), and this report (updated).
All previous uncommitted files preserved. No application runtime/security/model
configuration change, deployment, database operation, commit or push. No new VM
runtime charge was incurred by a recovery start because zero starts occurred;
existing disk/registry retention costs still continue. Last refreshed trial
display remains the prior$299.88/88days observation, not a new billing statement.

## Approved isolated snapshot recovery — 2026-10-27

**Original benchmark: INCONCLUSIVE. Recovery operation: FAILURE (SSH access),
cleanup: PASS.** No inference was repeated. The filesystem extraction did not run,
so there is no new evidence establishing model success, HTTP outcome, token
throughput, phase timing, resource peaks or post-timeout activity.

### Read-only preflight and bounded resource plan

Original VM1495688738560510510 was TERMINATED throughout. Its exact source disk
is `clipforge-staging`, ID8575457467158465070, us-central1-a,100GB pd-standard,
READY, Google-managed encryption (no customer encryption-key fields), attached
only to that VM. Source image ubuntu-2404-noble-amd64-v20261024. Filesystem type
was not known from provider metadata; the plan required verifying ext4 before
mounting read-only/noload and refusing repair. Snapshot compatibility was later
established by successful creation/restoration. No trusted separate recovery VM
existed; there were initially one VM, one disk and zero snapshots.

Regional quota and requested Compute resource-create/read/delete permissions
passed. The existing private network/subnet and IAP source range were inspected.
**Preflight was incomplete:** its firewall field selection omitted
targetServiceAccounts, so it did not establish that the recovery host would
actually match the existing SSH allow rule. The earlier commentary's permission
success must not be interpreted as complete network-access validation.

Clean recovery OS: Google's pinned public image
`debian-cloud/debian-12-bookworm-v20261027`, imageID1253207937433879378. Temporary
host e2-micro,10GB auto-delete pd-standard boot disk, no service account, no API
scopes, no external IP. No new firewall/IAM rule. The original OS was never booted.
The restored application disk was attached as a non-boot READ_ONLY disk.

Pricing checked against Google's
[general-purpose VM pricing](https://cloud.google.com/products/compute/pricing/general-purpose)
and [disk/snapshot pricing](https://cloud.google.com/compute/disks-image-pricing):
e2-micro~$0.008376428/hour; pd-standard~$0.000054795/GiB-hour; regional standard
snapshot~$0.000068493/GiB-hour, minimum1hour. Same-region snapshot/restore avoids
cross-location snapshot transfer fees. A conservative preflight ceiling$0.60
included possible3-day recycle-bin retention at the full100GB source capacity;
planned short-lived active resources were estimated below$0.03. Both were below
the authorized$1. This is an estimate, not a billing cap or posted charge.

### Exactly one snapshot, restored disk and clean host

| Resource | Identity / verified result |
|---|---|
| Snapshot | clip-diag-7b-snap-20261027, ID504249440116008688, READY, sourceDiskId8575457467158465070, storageLocation us-central1, storageBytes15,834,408,576 (~14.75GiB) |
| Restored disk | clip-diag-7b-disk-20261027, ID3410412638315603933,100GB pd-standard, snapshot identity matched |
| Recovery VM | clip-diag-7b-host-20261027, ID3063819214298933099, clean Debian e2-micro |
| Attachment | deviceName clip-recovery-source, READ_ONLY, boot=false, autoDelete=false; original disk was never detached or attached to this host |

Independent runtime controls were armed before host creation: provider scheduling
maxRunDuration720s/STOP and automaticRestart=false; separate Cloud Shell watchdog
at720s from create request; guest startup shutdown timer10minutes. Controller
finally stopped the host much earlier. The guest extraction/telemetry scripts
were syntax-checked locally before execution, but the extractor was never reached.

### Exact access failure and confirmed configuration mismatch

The controller's bounded SSH readiness attempts ended with
`Recovery SSH unavailable`. Retained Cloud SDK IAP logs show:

- 2026-10-27T08:00:00.555Z:4003, failed to connect to backend, port22.
- 2026-10-27T08:00:23.867Z:4003, failed to connect to backend, port22.

Read-only firewall inspection then established:
`clipforge-staging-iap-ssh` permits tcp22 from35.235.240.0/20 **only** for target
service account `clipforge-staging-runtime@inspiring-tower-423517-i6.iam.gserviceaccount.com`.
The new recovery host deliberately had no service account, so this rule did not
apply. Project-wide iap.tunnelInstances.accessViaIAP permission was separately
confirmed present. This is a confirmed network-target mismatch consistent with
the backend errors, not proof of a model defect or authentication-token failure.
Guest SSH/boot readiness was not independently observable; it cannot be claimed
as validated, nor can every possible additional access issue be excluded.

The mismatch should have been caught before resource creation. No firewall,
service account, IAM permission or access scope was changed to work around it.
No second recovery operation was attempted.

No filesystem mount occurred, no fsck/repair/chroot ran, no Docker daemon or
application/model service was started by recovery, and no database was opened.
Existing benchmark diagnostics remain on the untouched original application disk.
No model request was made. The corrected offline summarizer could not be run on
actual benchmark samples because none were extracted; its34 tests are synthetic
unit evidence, not an inference-acceptance result.

### Termination, deletion and preservation evidence

Recovery VM provider timestamps:

- Start **2026-10-27T00:58:10.788-07:00**, i.e.
  **07:58:10.788Z / 15:58:10.788 Asia/Shanghai**.
- Stop **2026-10-27T01:00:31.846-07:00**, i.e.
  **08:00:31.846Z / 16:00:31.846 Asia/Shanghai**.
- Runtime **141.058seconds (2m21.058s)**, below15minutes; provider TERMINATED
  was verified before deleting the temporary host and its clean boot disk.
- Temporary restored disk and snapshot deleted; matching recoverable snapshot
  purged from the recycle bin. Final inventory: no temporary instances, disks,
  snapshots or recoverable snapshots. CleanupErrors empty.
- Final project inventory contains only original `clipforge-staging` TERMINATED
  and its100GB diskID8575457467158465070 with the original sole attachment.
  Original start/stop timestamps remain23:40:47.059/23:46:36.809-07:00 from the
  preceding benchmark. No original VM start, detach, resize or data write.
  Snapshot creation necessarily records provider snapshot bookkeeping; this
  preservation claim concerns original disk data, identity and attachment, not
  an assertion that all provider bookkeeping fields are bit-for-bit identical.

Because SSH extraction failed, no benchmark file was removed from temporary
storage based on an unverified export. The source data remains preserved on the
original disk. Only temporary snapshot copies were deleted under the explicit
cleanup authorization. Recovery failure/cleanup receipts were saved in Cloud
Shell before cleanup and a sanitized closeout was exported locally afterward.

Trial display before/after: **$299.83,88days**, no paid upgrade. Posted charge for
this specific operation is unavailable; equal rounded balances do not prove zero
cost. Actual short runtime/storage suggests below$0.02 at the reviewed rates,
including snapshot/recycle-bin minimums, before allowances; original disk and
registry retention costs continue independently. No billable recovery resources
remain.

### Local evidence, tests and next boundary

Ignored `.deploy-test-offline-recovery/` contains controller.py, extract.py,
Python __pycache__, handoff.b64, preflight.json, closeout.sanitized.json,
access-failure.sanitized.json (explicit analyst receipt of observed firewall/log
output), and final-inventory.png. Cloud Shell retains operation/controller and
watchdog logs plus sanitized closeout under ~/clip-offline-recovery-20261027/.
No credentials, raw environment files, private application source or model
weights were exported. Preflight JSON SHA256:
`6fe1de214e62ab2159b679a1a4f340bb7c07fa418342a4ee0a5efe5c197b5f5a`.

Executed this task: Python py_compile on controller/extractor PASS;
`pnpm exec vitest run tests/unit/semantic-telemetry.test.ts
--exclude '**/.deploy-test-*/**'` **34/34 PASS**,1file,0failures/skips,2.51s.
No production application code or maintained parser changed in this operation;
repository-visible change is this report. Previous uncommitted work preserved;
no commits, pushes, deployments or application tests against cloud data.

The inference root cause and Qwen3:4B viability remain unresolved. A future
separately approved recovery could avoid the SSH dependency entirely: a reviewed
clean-host startup extractor reads the read-only secondary disk and emits only
sanitized, hash-framed evidence through serial-console output, which the
controller reads through Compute Engine. This would require preflight permission
for getSerialPortOutput and reviewed extraction/redaction/size bounds, without
granting the recovery host the staging runtime identity or opening new ingress.
It is a proposal only; no further resources or experiment are authorized here.

## Final authorized no-SSH recovery — 2026-10-27

**Benchmark: INCONCLUSIVE. Diagnostic extraction: FAILURE. Private export and
cleanup mechanisms: PASS. Historical investigation stopped as instructed.**

The private object successfully exported in this operation contains a123-byte
**recovery-failure receipt**, not the five-candidate benchmark evidence. An
intermediate commentary called the export a successful recovery before checking
the payload type; that statement was corrected. `exportVerified=true` proves
transport/integrity of this failure receipt only. It does not prove that original
ranking diagnostics were recovered or that ranking succeeded.

### Preflight and controls actually verified

- Original VM remained TERMINATED, ID1495688738560510510, source disk
  ID8575457467158465070,100GB pd-standard, Google-managed encryption, unchanged
  sole attachment. No original OS boot or disk detach.
- Existing subnet Private Google Access=true; default Google gateway route,
  no applicable egress deny found; no network/firewall change, external IP or
  SSH dependency. The recovery identity did not match the staging SSH rule.
  [Private Google Access](https://docs.cloud.google.com/vpc/docs/private-google-access)
  supports API access without an external address.
- Compute, IAM, serial-output and service-account actAs/create/delete permission
  checks passed. Operator had unconditional project Owner, no public project
  bindings or broad inherited recovery-principal grants. Project had no parent
  organization and no project organization policies were listed.
- A Resource Manager project permission test did not return bucket-scoped Storage
  permissions. It was not treated as proof of bucket access denial or success:
  Google's documented Owner convenience grants on new uniform-access buckets
  supplied the preflight basis, then actual bucket-scoped testIamPermissions
  verified read/delete/IAM capabilities **before snapshot/VM creation**.
  See [Storage IAM roles](https://docs.cloud.google.com/storage/docs/access-control/iam-roles).
- Storage API was initially DISABLED. Permission to enable it was checked; only
  storage.googleapis.com was activated as required Storage setup, then its enabled
  state was checked. It was restored to DISABLED after resource cleanup without
  forcing any dependency off. No billing plan/account upgrade.
- Dedicated temporary service account: `clip-diag-export-20261027`, uniqueID
  111216192273755619513. No keys or project-wide roles. Only
  roles/storage.objectCreator on the one temporary bucket, with condition for
  exact object diagnostics.json.gz and expiry2026-10-27T09:36:04.242439Z.
  This role does not permit reading, deleting or overwriting objects; see
  [Object Creator](https://docs.cloud.google.com/storage/docs/access-control/iam-roles).
- Bucket `clipforge-final-diag-inspiring-tower-423517-i6-20261027`, US-CENTRAL1,
  Standard class, uniform access, publicAccessPrevention=enforced, soft-delete0,
  versioning=false, no retention lock. Its policy had only the operator's bucket
  administrator access and the conditional recovery writer. Actual authenticated
  read/integrity verification passed; anonymous object read returned **401**.
- No credentials, tokens, model weights, application source, source media or
  database files were exported. Credentials were obtained transiently through
  metadata/CLI OAuth and not printed or written into scripts or evidence.

Preflight estimate remained below$0.60 including conservative snapshot retention,
within$1. Standard regional snapshot minimums, pd-standard, e2-micro and tiny
Storage operations were accounted for; no paid OS or reserved IP.

### One execution and exact failure evidence

| Resource/control | Verified evidence |
|---|---|
| Snapshot | clip-final-diag-snap-20261027, ID2705043686777805974, READY, us-central1, sourceDiskId8575457467158465070,15,834,408,576 storage bytes |
| Restored disk | clip-final-diag-disk-20261027, ID6683800651334278502,100GB pd-standard |
| Clean host | clip-final-diag-host-20261027, ID2955073184984849666; pinned clean Debian12 image, e2-micro,10GB separate boot disk, dedicated writer identity |
| Copy attachment | READ_ONLY, boot=false, autoDelete=false, deviceName clip-final-source |
| Before-guest runtime limit | Compute maxRunDuration480s, STOP, automaticRestart=false |
| Independent controller watchdog | Stop at420s from create request, reserved margin under600s maximum |
| Guest safeguard | Shutdown scheduled at7minutes before collector starts; immediate shutdown after its one upload attempt |
| Startup metadata identity | SHA2563e05a0575b1fe488ace3b5e87ee01db6dde75545437883d36f7f37e5c7611a50; independently reproduced locally from tested sources |

The deterministic startup script requests a block-device read-only check, ext4
layout validation and `mount -o ro,noload,nodev,nosuid,noexec`, followed by direct
allowlisted diagnostic extraction. No Docker/Compose/Ollama/application command,
fsck, repair, chroot or model request is present. It performs at most one upload,
using ifGenerationMatch=0, with no extraction/upload retry.

The actual uploaded receipt is exactly:

```json
{"evidenceType":"RECOVERY_FAILURE","phase":"READ_ONLY_CHECK","errorClass":"ValueError","inferenceRequestsDuringRecovery":0}
```

The receipt does not retain the actual lsblk layout, mount options or exception
message. Therefore it cannot distinguish layout rejection from mount-option
validation rejection. Whether the mount command had been reached cannot be
established from this receipt. It proves **extraction was not reached**; it does
not prove filesystem corruption or an inference failure. GCE's READ_ONLY
attachment remained enforced, and the source disk was not attached to this VM.
No validation was weakened and no repair or retry was attempted.

Guest status emission was implemented and mock-tested, but the controller's saved
serialEvents list was empty before it detected the object and cleaned up. No
verified serial-event capture is claimed. The authoritative failure evidence is
the authenticated private object, with MD5 integrity checked before deletion:

- Uncompressed123bytes SHA256:
  `de817eeebe9d0f785665653934a1f348c8b5b250bf094a54b0e59c870b425796`.
- Gzip131bytes SHA256:
  `4ba55b4466438044f6c555fa9a023615160ba7aa7a73e4cfb4abc1ee5c048b82`.
- Object generation1793090575919193. Exported to persistent Cloud Shell home
  before deleting the object, bucket or temporary resources.
- Local combined sanitized receipt SHA256:
  `9a841f46b5476e790ad3f51eceb0390a79c807c591e37d0de192a2b6534457b2`,
  verified after UI transfer and decompression.

### Outcome boundary

| Requested benchmark finding | Status |
|---|---|
| Original five-candidate response and HTTP/error body | NOT RECOVERED |
| Completion inside180s and strict schema validation | NOT VERIFIED |
| Load/prompt/generation token counts and timings | NOT RECOVERED |
| CPU/RAM, swap/OOM and post-timeout activity | NOT RECOVERED |
| Corrected summarizer against actual samples | NOT RUN — no samples extracted |
| New inference/model requests during recovery | ZERO |
| Original benchmark classification | INCONCLUSIVE |

The previously confirmed application-workflow MODEL_TIMEOUT remains historical
evidence. It cannot determine the outcome of the separate controlled first-batch
replay. No throughput or quality result is fabricated from the failure receipt.
Qwen3:4B production viability on this16GiB CPU deployment remains unestablished.

### Termination, cleanup and cost observations

Recovery provider timestamps:

- Start2026-10-27T01:42:30.271-07:00 = **08:42:30.271Z /
  16:42:30.271 Asia/Shanghai**.
- Stop2026-10-27T01:43:34.487-07:00 = **08:43:34.487Z /
  16:43:34.487 Asia/Shanghai**.
- Runtime **64.216seconds**, under10minutes. TERMINATED verified before host
  deletion. No SSH used, no automatic recovery retry.
- Failure object safely exported and verified first; exact object generation
  deleted, then bucket deleted. Temporary snapshot and recycle-bin entry,
  restored disk, VM and clean boot disk removed. Temporary service account
  deleted; its bucket grants disappeared with the bucket. No SA keys created.
  Google may retain a non-active, non-billable deleted-account tombstone.
- Remaining temporary VMs/disks/snapshots/recycle-bin lists empty; bucketExists
  false, serviceAccountExists false; cleanupErrors empty. Storage API restored
  to its initial disabled state.
- Original VM still TERMINATED with start/stop timestamps unchanged from
  2026-10-26T23:40:47.059/23:46:36.809-07:00; diskID8575457467158465070 still
  READY,100GB, attached only to clipforge-staging. Disk data/attachment preserved;
  ordinary provider snapshot bookkeeping is not a disk-data mutation.
- Refreshed trial display **$299.83,88days**, same rounded display as preflight.
  Incremental posted charges are not available; billing can lag. Planning cost
  for this short operation remains below$0.02 at the reviewed rates, not a posted
  bill. No temporary billable recovery resources remain; original retention
  costs continue independently.

### Local verification and modified files

Executed:13/13 Python startup/extraction safety tests, including read-only/layout
rejection, no credential export, single upload, upload failure without retry and
shutdown; Python syntax checks on controller/guest/extractor PASS. These use
synthetic layouts and mocked HTTP/subprocess responses, not live mount proof.
The actual guest failed its validation gate despite those local checks.

`pnpm exec vitest run tests/unit/semantic-telemetry.test.ts
--exclude '**/.deploy-test-*/**'`: **34/34 PASS**,1file,0failures/skips,2.79s.
The existing corrected summarizer was not changed or run on real inference data.
Local reproduction of delivered startup-script SHA256: PASS.

Repository-visible modification in this task: this report. New ignored
`.deploy-test-final-recovery/` files: controller.py, guest.py, extractor.py,
test_guest.py, Python __pycache__, handoff.b64, closeout.sanitized.json and
final-inventory.png. Cloud Shell retains private operational scripts, preflight,
API/ownership checks, sanitized failure receipt and cleanup records in
~/clip-final-recovery-20261027/. No credentials or original application source
were committed/exported; previous uncommitted work preserved; no commit or push.

**Historical investigation ends here. No further infrastructure recovery attempt
is proposed.** The failed collector's sparse failure message is insufficient to
resolve the original ranking timeout; remaining uncertainty is explicitly retained.
