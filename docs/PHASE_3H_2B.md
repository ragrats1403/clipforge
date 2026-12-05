# Phase3H.2B — Cloud configuration and local release preparation

## Approved push — remote standard CI PASS, 2026-10-25

This local-only receipt supersedes the historical unpushed status below. The three
approved commits were pushed normally to private `ragrats1403/clipforge/main`,
without amendment, rebase, squash, force or extra commits:

| Commit | Reviewed scope |
|---|---|
| `20ffcaf84059e52c9ee35bcea3ad29c890022534` |Prior GHCR release receipts,1file|
| `d39046e4f6dfccf8288ceb7cbd43b691883a3de6` |CPU benchmark evidence/helpers,4files|
| `7af916dc75b7911a0122215b99de346bcc1f7149` |Cloud deployment preparation,13files|

Preflight verified clean local `main`, intended HTTPS origin, exact parent chain
from `7d39f98d19874dc97a133ab2e5c0190950d74e04`, all18 reviewed paths against the
prepared manifest and no extra commits. GitHub REST and Git agreed on the remote
base before push, then on final SHA `7af916dc75b7911a0122215b99de346bcc1f7149`.
GitHub REST confirmed Private and independently returned all three exact commits,
parents and1/4/13file manifests after push. The GitHub connector returned404 for
this private repo, so sanitized read-only REST checks reused the existing Git
credential in memory. No PAT or broader credential scope was created.

Final diff checks passed. Gitleaks re-audited18text files (247,342bytes): zero
unexpected/actual secret findings; the one existing public API-image SHA-tag false
positive remains explicitly reviewed, not represented as a clean raw scan. No
media/model weights/backups, actual env, cookies or credentials were included.
The release evidence checksum and four application digests remain unchanged.
The active local staging worker still reports `SEMANTIC_MODEL=qwen3:8b`; local
Ollama reports its verified `500a1f06…2b8b41` manifest. Generic development env
placeholders were not mistaken for the active real-AI overlay. Optional cloud4B
was not activated and no environment file/service/data was changed.

[Hosted standard CI run40151568368](https://github.com/ragrats1403/clipforge/actions/runs/40151568368)
completed **SUCCESS** for the final approved SHA. Duration **5m38s**, from
01:40:37 to01:46:15 UTC /09:40:37–09:46:15 Asia/Shanghai on2026-10-25.
[Validate job121044003124](https://github.com/ragrats1403/clipforge/actions/runs/40151568368/job/121044003124)
ran5m34s. Evidence comes from completed hosted steps and actual downloaded logs.

| Hosted check | Actual result |
|---|---|
| Prisma generation/schema validation |PASS; schema reported valid|
| TypeScript |PASS,30s step|
| ESLint |PASS,7s step|
| Entire unit suite |443passed,0failed/skipped;40files;15.01s Vitest|
| GHCR release-policy regression |44passed,136ms; included in443|
| Google staging safety |26passed,33ms; included in443|
| Optional cloud model-profile checks |34passed,13ms; included in443|
| CPU benchmark isolation/helper tests |10passed,22ms; included in443; no actual inference|
| Full isolated Linux integration |168passed,0failed,10intentional skips;29passed/4skipped files;159.68s Vitest,164s step|
| MFA security-concurrency file |22passed,2237ms; included in168|
| Production application/shared-package builds |PASS,48s step; Web/API/jobs worker and shared packages completed|
| Job-owned dependency cleanup |PASS|
| Unhandled promise rejections / unexpected skips |None reported|

The10opt-in skips are2semantic real-provider,2transcription real-provider,
4real reframe-provider,1final-selection real-provider and1optional case within
`reframe.test.ts`. This matches the established baseline. Deterministic integration
tests were not filtered. Both staging/model test files are included in normal
CI; no coverage gap for those unit checks. Actual merged Compose/Caddy validation
remains the local preparation evidence below: this CI workflow does not separately
run Caddy, full staging Compose, hosted browser or provider inference acceptance.

**Push and remote standard CI: PASS. Available offline staging checks: PASS**
(local Compose/Caddy and hosted unit validation). The application release lock
remains valid and non-authorizing. No GHCR publishing/diagnostic, deployment or
benchmark workflow was dispatched; no package settings, Google resources, Stripe,
MFA settings, canonical databases or existing staging data were modified.

External gates remain explicitly pending: unupgraded Google Free Trial eligibility;
actual remaining credit and expiry; project identity and quota; approved deployed
Ollama artifact/alias and complete context requirements; hostname/DNS; secure SMTP;
off-machine backup/restore verification; measured complete-stack RAM and actual
Google VM CPU performance. **Overall cloud activation remains PARTIAL.**

Only tracked local modification after this push is this receipt, uncommitted and
unpushed for review. Sanitized API/job metadata, redacted scans and raw hosted
logs remain ignored under `.deploy-test-3h2b/`. No further commit or push is
authorized/performed. Stop here; Phase3H.3 requires separate approval.

---

Date:2026-10-25. **No push, publication, Google provisioning/deployment, billing
upgrade, Stripe operation, canonical database access or staging-container change.**
Existing3H.2 work,3H.2A measurements and prior3H.1C receipt are preserved and
packaged separately below. No application/Prisma/auth/billing/worker code changed.

## Decision and classification

| Area | Result | Boundary |
|---|---|---|
| Cloud model configuration | READY — local preparation | Explicit optional4B profile, pinned revision alias, CPU/memory guards and tests; provider activation not executed |
| Local deployment configuration | READY — offline validation | Two merged Compose profiles, release locks and Caddy validate; no public TLS/runtime deployment acceptance claimed |
| Source-control preparation | READY — local commits | Exact local commit manifests below; push requires separate approval |
| Google Cloud account eligibility | UNVERIFIED | No authenticated Google billing/project evidence available |
| Cloud resource performance | UNTESTED | No Google VM exists/was tested by this phase; complete16GiB co-hosting not proven |

Overall external activation remains **PARTIAL**. Preparation readiness does not
authorize provisioning. Do not start3H.3, publish images or enable deployment jobs.

## Model identity and cache separation

Baseline template/local environment remains `qwen3:8b`. Optional cloud source:
`qwen3:4b-q4_K_M`, Q4_K_M. Exact Ollama manifest digest:
`2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.
This is the provider digest from3H.2A, not a hash of a potentially migrated local
manifest wrapper and not the separate GGUF layer hash.

Cloud runtime alias:
`clipforge-qwen3:4b-q4_K_M-sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.

`scripts/staging-model-profile.mjs` is the offline source of profile constraints.
The alias is a naming convention **plus mandatory provider inventory verification**,
not an inherently immutable Ollama tag. Source AND alias must have the expected
digest and Q4_K_M quantization. Missing/duplicate/drifted entries fail closed.
Do not overwrite this alias or automatically update a digest when a source tag
changes. Obtain separately reviewed model evidence instead; no automatic fallback.

Existing `semanticRankingFingerprint` and `finalSelectionFingerprint` include
model identity. The revision-bearing alias therefore separates cached8B results,
old plain-tag4B results and later4B revisions. API and worker receive the same
Compose model setting; merged-config checks reject identity drift. They also compare
effective API/worker/migration database, queue, storage, auth/MFA and origins with
the validated full env file, refusing a different APP_ENV_FILE/interpolation target.
Provider/model/
prompt metadata remains the existing persisted application contract.

No schema, ranking weights, candidate algorithm, final selection or retry logic
changed. Existing defaults are now explicit in the cloud template/overlay:
semantic batch8, refinement batch4, provider retries2, durable job retries3,
strict JSON schema, output1024,180s provider deadline. Other selection limits
retain application defaults. These are **not** the smaller batch2/top4/options3
benchmark workload; target acceptance must exercise the actual settings. Failures
must remain visible, not trigger model fallback or unrestricted timeout increases.
The initial4096-token context is also unproven for the larger production batches/
option sets. Before admitting cloud processing, verify complete prompt/evidence
fit and reject any truncation; otherwise require a separately reviewed bounded
batch/context decision. A schema-valid answer does not prove all evidence fit.

## Runtime pin and verified release inputs

The application lock/evidence files are unchanged, including evidence SHA-256
`b283c358f6c5f2622cb06d9a05c39746194d04cb4a5de7c506c967fb5c716bb2` and source
`7d39f98d19874dc97a133ab2e5c0190950d74e04`. All four application image indexes,
private-package/manual association evidence and historical failed publication-run
status are retained. Offline evidence validation is not fresh GHCR authentication.
The lock still has `deploymentAuthorized:false`; no new image release is needed
for these environment/operator-validation changes. Any later application-code
change requires new CI and image-release acceptance.

Public infrastructure metadata inspected read-only using `docker buildx imagetools
inspect ollama/ollama:0.40.11`:

- Index: `sha256:dea72d1e22270fe095b68fdf756d2b489d615643c5a2eaebbc5f569181e322d8`.
- Linux AMD64 child: `sha256:459985308d740b99071719baec2740a60f5b2b2d9b835c171991ae25690203da`.
- Config: `sha256:5aefd07598b55ea910b65abe42d1b5ad8ce3311d35b598c16586a318b5294459`.
- Four compressed layers:3,372,404,290bytes. Unpacked size/RSS not measured; no
  layers were pulled. Do not confuse this disk transfer with model RAM.

The template pins the index and Compose selects Linux AMD64. CPU-only controls
hide CUDA/HIP/Vulkan devices; no GPU reservation, model port or host network is
configured. Ollama/model and Whisper caches persist in private named volumes.
The image is not a model-weight bundle; controlled model acquisition and runtime
acceptance remain future gates. No dependency/library was added.

## Applying the optional profile — future approved host only

1. Copy `google-staging.env.example` outside checkout to the owner-controlled
   `/opt/clipforge/env/staging.env`, mode0600. Fill unique approved staging secrets,
   hostname and existing SMTP. Never reuse development MFA keys or `clip_platform`.
2. To opt into4B, replace ONLY the four keys listed in
   `google-staging.qwen3-4b.env.example` inside that complete file. The fragment is
   not a complete env file. Use the SAME full file for Compose `--env-file` and
   its `APP_ENV_FILE`. Baseline requires no fragment. Do not edit local `.env`.
3. Under separately approved infrastructure/model bootstrap, privately pull the
   exact reviewed source and check `/api/tags` digest/quantization before using
   `ollama cp <source> <exact-alias>`. If source drifted, STOP before alias creation.
   No pull/copy was performed in this phase. Do not regenerate a Modelfile that
   changes templates or parameters. [Ollama copy](https://docs.ollama.com/api/copy)
   and [inventory](https://docs.ollama.com/api/tags) describe those provider APIs.
4. Capture fresh `/api/tags` from the private Docker network using the approved
   Node/API image or authenticated operator path; do not publish11434 for access.
   Save the receipt outside Git. Validate source and alias after copy and before
   worker admission. Saved evidence alone cannot authenticate a provider.
5. Render merged Compose into an owner-only file (it contains secrets), then run
   the offline validator. Both inventory and merged-config gates are mandatory
   before any future deployment acceptance. No model fallback is implemented.

```sh
# Parsing only; does not start/pull anything. Template remains nonfunctional.
docker compose --env-file infrastructure/google-staging.env.example \
  -f infrastructure/compose.production.yml -f infrastructure/compose.google-staging.yml \
  config --no-env-resolution --quiet

# Future approved host: full env, provider inventory and secret-bearing render
# already captured under /opt/clipforge/evidence with mode0600. No cloud calls here.
node scripts/validate-staging-release.mjs \
  --evidence-file infrastructure/releases/staging-7d39f98.evidence.json \
  --env-file /opt/clipforge/env/staging.env \
  --model-inventory-file /opt/clipforge/evidence/model-inventory.json \
  --compose-config-file /opt/clipforge/evidence/compose.json
```

Without provider/Compose receipts, environment validation reports
`PROVIDER_CHECK_PENDING`; it does not imply model availability. Every result remains
non-authorizing. Future host wrapper must capture fresh evidence, enforce exact
host/project/VM identity and RUNNING state and fail closed. Current deployment and
benchmark workflows remain unconditionally disabled with empty permissions.

## 16GiB shared-stack budget — planning, not acceptance

| Consumer | Guard/reserve |
|---|---:|
| Ubuntu, Docker, kernel/filesystem cache |2GiB reserve outside containers|
| Next.js / NestJS |512MiB /768MiB|
| Node worker, FFmpeg, ONNX and media buffers together |1536MiB|
| PostgreSQL / Redis / MinIO |768MiB /256MiB /512MiB|
| Caddy |128MiB|
| Optional4B Ollama including weights/KV/compute/cache |6144MiB|
| Faster-Whisper CPU int8 |1536MiB|
| Steady container caps |11.875GiB|
| Caps plus OS reserve / remaining planning headroom |13.875GiB /2.125GiB|

Migration512MiB and bucket initialization128MiB are transient and must finish
before inference. Baseline8B's7.5GiB Ollama cap leaves only0.625GiB after the same
2GiB OS reserve. Neither cap sum proves workload fit: child FFmpeg/ONNX buffers,
Whisper model loading and concurrent uploads can still OOM their service budgets.
Ollama3CPU, worker3CPU and Whisper2CPU quotas are ceilings, not dedicated cores.

Exactly one worker instance/consumer, concurrency1, no replicas or autoscaling.
Keep transcription, semantic inference and rendering sequential; no parallel media
benchmark. Existing `OLLAMA_KEEP_ALIVE=0` unloads between requests; model/disk cache
persists. No `LLAMA_ARG_CACHE_RAM` change or blocked cache-cap experiment was run.
3H.2A's3.35GiB probe peak is not a cloud full-workflow peak; its long-lived4B
matrix reached6.65GiB.6GiB may reject a large job and must not be silently raised.
Record cgroup OOM/events, host available RAM, CPU, swap, disk, queue latency and
actual provider residency at target acceptance. Stop admission below1.5GiB free,
on OOM, timeout or repeated failures. Do not claim full16GiB compatibility yet.

## Account verification — owner manual, currently UNVERIFIED

No authenticated Google account/project was inspected. Complete this before asking
for provisioning approval; keep account identifiers/screenshots outside Git:

1. Open [Billing](https://console.cloud.google.com/billing), select the intended
   account, then **Overview**. Verify explicit **Free Trial**, not merely a promo
   credit on an upgraded Paid account. Do not click Activate/Upgrade.
2. Record remaining credit, remaining days and exact expiry timestamp/date from
   the Free Trial/credits panel. If needed inspect **Credits/Credit details** for
   start/end dates and scope. Compare signup/expiry; never assume a fresh$300/90d.
3. Use the Console project selector and **IAM & Admin → Settings** to record the
   exact project ID and number; verify its linked billing account matches step1.
4. Open **IAM & Admin → Quotas & System Limits**, filter service **Compute Engine
   API**, region `us-central1`, metric **CPUs (CPUS)**. E2 uses the shared regional
   CPU pool: require at least4 available vCPUs after other usage. Check **CPUs (All
   Regions)** too where present. Verify100GiB standard disk, one in-use external
   IPv4 and planned snapshot quotas. Viewing quota is not enabling services or
   requesting increases; trial quota increases cannot be assumed available.
5. Confirm `e2-standard-4` and Ubuntu24.04 LTS (not paid Ubuntu Pro) in the chosen
   `us-central1` zone, applicable trial/product restrictions and actual capacity.
   Do not click Create/Enable/Reserve or configure a resource to test eligibility.
6. Review disk, snapshot, associated/unassigned IPv4 and destination-specific
   egress rates. Shared trial consumption from other projects counts. Record
   budget evidence and owner approval separately; no payment information in Git.

Sources: [trial rules](https://docs.cloud.google.com/free/docs/free-cloud-features),
[billing account type](https://docs.cloud.google.com/billing/docs/how-to/billing-cycle),
[E2 CPU quotas/capacity](https://docs.cloud.google.com/compute/resource-usage),
[disk prices](https://cloud.google.com/compute/disks-image-pricing),
[IPv4/transfer prices](https://cloud.google.com/vpc/network-pricing).

## Cost, operation and recovery

Preserve the3H.2 estimate: **$76.74 per30days /$230.23 per90days**, USD, before
credits, not confirmed charges. It assumes16VM hours/day,100GiB retained standard
PD, one associated static IPv4,20GiB/month TOTAL output/backup transfer and50GiB
retained snapshots.4B does not reduce the VM hourly price. Disk/IP/backups continue
costing while stopped; detached static IPv4 is more expensive. No paid resources,
SMTP/domain purchase, billing setting, scheduler or automatic shutdown was created.

Owner schedule remains **08:00–24:00 Asia/Shanghai (00:00–16:00 UTC)**. Close new
job admission early enough to drain; inspect PostgreSQL durable jobs/reservations
and outbox, not Redis alone. Worker has300s shutdown grace and Compose310s. Stop
applications then data services gracefully, preserve every volume/key/model, take
and verify an encrypted off-machine checkpoint, then the owner may stop the VM
under separate approval. Never use `down -v`, pruning or a database reset.

Start only by separately approved owner action; a deployment workflow seeing a
stopped VM must REFUSE, never start/resize it. After authorized boot verify time/NTP,
disk and named-volume identities, data-service readiness, unchanged migration
state, model inventories, API/worker health and MFA before one job is admitted.
`restart: unless-stopped` supports daemon recovery, not a VM-start entitlement;
explicitly stopped containers require controlled operator start. No scheduler is
implemented. If drain exceeds the window, report rather than silently extend costs.

Use `/opt/clipforge/backups/<UTC-recovery-point>/` only as temporary encrypted
export staging; off-machine destination/key escrow and restore evidence are still
pending. Follow3H.2's isolated restore, retention, RPO/RTO and disk/egress bounds.
Private GHCR pulls require future short-lived package-read credentials and fresh
privacy checks. WIF is not a GHCR token. No PAT/service-account JSON is created.
SMTP/TLS465 and sender authorization, DNS/HTTPS, MFA key escrow and signed storage
smoke remain external gates. Only Caddy80/443 is public; observability is optional
and loopback-only. No PostgreSQL/Redis/MinIO admin/Ollama/Whisper public ports.

Billing stays off in the template; later TEST activation requires a separate
registered HTTPS destination at `/api/billing/webhooks/stripe` and its own signing
secret. Eight-hour downtime can outlast sandbox automatic retries. On restart
review delivery history and use approved signed resend/canonical reconciliation;
do not fabricate signatures, infer payment from redirects or touch protected
subscriptions. [Stripe retry guidance](https://docs.stripe.com/webhooks).

## Validation and commit review

Executed results and exact commit manifests are recorded below. Real provider/cloud,
model pull/alias creation and cache-cap execution are
NOT RUN by design. No production build is required for config/operator-script-only
changes to already verified images; future application-code changes require one.

| Executed check | Result |
|---|---|
| Final full unit suite, `pnpm test` |443/443,40files,54.90s; zero failed/skipped|
| Final focused staging/model selection |60/60 (26staging safety +34model profile),3.77s|
| Earlier staging/model/semantic/final-selection selection |79/79 before two extra capacity-drift cases were added|
| Workspace `pnpm typecheck` |PASS|
| Full `pnpm lint` and explicit new-script ESLint |PASS; initial unused test import corrected|
| `node --check` for both offline scripts |PASS|
| Actual merged Compose validation, baseline and optional4B |PASS using generated synthetic local credentials; four app digests unchanged, one worker, correct memory/model identities, no public provider/data ports|
| Quiet template Compose config |PASS; no env-file resolution/start/pull|
| Offline release/evidence revalidation |PASS; checksum unchanged; deploymentAuthorized false|
| Real secret-placeholder template as runtime config |Expected sanitized FAIL, exit1|
| Caddy validation |PASS, existing digest image, disposable network-disabled/read-only container, no ports or persistent mounts; formatting warning only|
| Gitleaks selected-file audit |No actual secrets/unexpected findings; one retained public-image SHA-tag false positive, explained below|
| Integration/browser/build/cloud/real provider/model inference |NOT RUN; config/operator validation only, application images and runtime code unchanged|

The first Caddy validation attempt with every capability dropped failed executing
the file-capability-bearing binary (`operation not permitted`). Retrying with only
`NET_BIND_SERVICE` restored to the bounding set validated successfully; networking
remained disabled and no listener/ACME service or existing container was started.
This is a disposable validation-sandbox issue, not an application security change.

The selected audit covers18text files. Gitleaks reports one `generic-api-key` at
the preserved release evidence line218: the API registry image name followed by
the approved40-character Git SHA tag. Exact line/context and unchanged evidence
checksum confirm it is a public release identifier, not a credential. The raw
scanner finding is retained under `.deploy-test-3h2b/`; no rule/allowlist was
weakened. Do not call that file's raw scan clean. All other selected files scanned
clean; the audit wrapper rejects any unexpected finding. Git ignore/safety tests
exclude local actual env, models, videos, backups, reports and diagnostic files.

Deployment-preparation manifest (13files): `.gitattributes`, this document,
`docs/PHASE_3H_2.md`, `infrastructure/Caddyfile.google-staging`,
`infrastructure/compose.google-staging.yml`, `infrastructure/google-staging.env.example`,
`infrastructure/google-staging.qwen3-4b.env.example`, both
`infrastructure/releases/staging-7d39f98.{lock,evidence}.json`,
`scripts/validate-staging-release.mjs`, `scripts/staging-model-profile.mjs`,
`tests/unit/google-staging-safety.test.ts`, `tests/unit/staging-model-profile.test.ts`.

Separate benchmark manifest (4files): `docs/PHASE_3H_2A.md`,
`tests/ai-evals/cpu-qwen-fixtures.ts`, `tests/ai-evals/run-cpu-qwen-benchmark.ts`,
`tests/unit/cpu-qwen-benchmark.test.ts`. Separate prior receipt: `docs/PHASE_3H_1C.md`.
Ignored synthetic renders/configs and local scan/validation receipts stay under
`.deploy-test-3h2b/`; raw benchmark data remains ignored under `.deploy-test-qwen-cpu/`.
Model weights/media/backups/runtime secrets are excluded. Do not push these commits
without separate review and approval.

### Local commit handoff

Commits are deliberately separated, on local `main`, with no history rewrite:

1. `20ffcaf84059e52c9ee35bcea3ad29c890022534` — prior GHCR receipt only (1file).
2. `d39046e4f6dfccf8288ceb7cbd43b691883a3de6` — benchmark manifest above (4files).
3. `chore: finalize offline cloud staging profiles and release preparation` —
   deployment manifest above (13files). Its own full SHA is supplied by the final
   handoff and `git log -1 --format=%H`; embedding a commit's own hash in its tree
   is not possible. Full machine-readable local commit/file receipt is retained
   outside Git at `.deploy-test-3h2b/prepared-commits.json`.

Git author configuration was absent in this shell. Per-command author/committer
settings reuse the same existing repository GitHub no-reply identity; no global
Git settings, remote, repository visibility or access scopes were changed.
Remote GitHub CI for these new local commits is **NOT RUN** (no push authorized).
The older application's verified CI/image release is not evidence these new
configuration commits passed remote CI. No publication or cloud workflow ran.
