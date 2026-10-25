# Phase 3H.2 — Hybrid hosting decision and deployment preparation

Decision/evidence date: **2026-10-25**. Repository-side preparation only. No cloud
resource, paid account, DNS record, external frontend, networking tunnel, Stripe
operation or deployment was created. Local development/staging volumes and keys
were not changed. Prior uncommitted `PHASE_3H_1C.md` evidence is preserved.

## 1. Recommendation and readiness

Use **one Ubuntu 24.04 LTS (not Ubuntu Pro), Linux AMD64 Google VM**, initially
`e2-standard-4` in `us-central1`, 100 GiB standard Persistent Disk, Docker Compose,
one worker consumer, and Caddy serving Web, `/api` and signed object paths on the
same HTTPS origin. This is a *conditional trial staging rehearsal*, not a public
launch, SLA or always-free service. No load balancer, Kubernetes, managed database,
NAT gateway, CDN, paid inference API or new registry is justified at this stage.

**Google Free Trial eligibility, billing-account type, remaining credit/days,
regional quota and actual instance availability: UNVERIFIED.** No billing account
was accessed or upgraded. Do not provision until the owner confirms an eligible,
unupgraded trial and separately approves the exact target/cost envelope. If trial
eligibility fails, the zero-actual-cloud-charge requirement blocks Google staging;
continue local rehearsal, not paid billing.

| Area | Classification | Meaning |
|---|---|---|
| Frontend hosting | READY — design | Existing Next standalone image fits same-origin Caddy; no static rewrite needed |
| Backend hosting design | READY — design | Existing private Compose services/volumes, session/MFA, TEST billing and outbox model retained |
| Resource feasibility | PARTIAL | 16 GiB CPU-only is bounded but unmeasured; Qwen latency/context and memory must pass real rehearsal |
| Cost safety | PARTIAL | Account trial/credits/quotas, existing DNS and free SMTP availability not confirmed |
| Deployment configuration | PARTIAL | Offline lock/config tests pass; host identity, infrastructure-image/model review, real secrets, backup restore and public TLS not accepted |
| CI/CD deployment preparation | PARTIAL | Digest handoff designed and validated offline; WIF/IAM/host wrapper/smoke execution intentionally absent |

Overall: **PARTIAL — preparation implemented; external activation not authorized**.
No deployed infrastructure or measured cloud AI performance is claimed.

## 2. Preserved release and reproducibility

Source: `7d39f98d19874dc97a133ab2e5c0190950d74e04`.
[Publication run](https://github.com/ragrats1403/clipforge/actions/runs/40123846920)
is historically **Failure** because its final gates had no post-run manual review
records. The post-review four-image manifest is **RELEASE_VERIFIED**. Neither
history was changed. No image build, pull, republish or new workflow run occurred
in this preparation phase.

- `infrastructure/releases/staging-7d39f98.evidence.json` preserves the full actual
  manifest (including compressed layers and exact-digest owner-session settings
  reviews), formerly only in the ignored audit directory.
- `infrastructure/releases/staging-7d39f98.lock.json` pins exactly Web/API/worker/
  migrate by their OCI index digests and binds the evidence SHA-256:
  `b283c358f6c5f2622cb06d9a05c39746194d04cb4a5de7c506c967fb5c716bb2`.
- A narrow `.gitattributes` rule keeps release JSON UTF-8/LF on Windows and Linux,
  preventing automatic CRLF checkout conversion from invalidating the byte hash.
- `scripts/validate-staging-release.mjs` verifies the evidence checksum, source,
  package allowlist and exact image references, then reuses the existing release
  policy assembler to re-evaluate automated and manual gates. It performs **no**
  registry/cloud/Docker call or deployment. `deploymentAuthorized` must be false.
  A checksum protects evidence consistency, not independent authenticity; source
  review and authenticated registry revalidation remain future deployment gates.

Canonical locked index digests (full child digests/reviews are in the evidence):

| Component | Index digest | Registry compressed layer bytes | Reported unpacked bytes |
|---|---|---:|---:|
| Web | `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946` | 96,823,344 | 288,091,343 |
| API | `sha256:6a993a1990f9845885b6c6da63c1768adc89a89d8c090fd2304971a6f094b6d6` | 317,562,439 | 980,989,392 |
| Worker | `sha256:c92c98595d69312c8fbd360fb7fc28d504b83ac1dd7a8aa89d29c9440e131931` | 476,661,089 | 1,373,422,803 |
| Migrate | `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2` | 183,706,562 | 579,937,022 |

All packages are private and Linux AMD64 with correct source labels and successful
authenticated pulls from the prior run. REST association remains INCONCLUSIVE
(HTTP 200, absent repository field); actual settings-page reviews independently
confirmed linkage/inheritance/Actions access. Offline validation is not a fresh
registry privacy or availability check. Those must be rechecked at deployment.

## 3. Actual Next.js requirements and alternatives

Inspected `apps/web/next.config.ts`, App Router pages/layouts, auth/provider/client
code, Dockerfiles, API startup, session cookies and storage signing. Linux builds
set `output: standalone`; the published Web image runs Node
`apps/web/server.js`. It is **not** a Vite bundle or an existing static export.
Pages use client fetches and App Router rendering; no existing Worker adapter,
static-export compatibility acceptance, or external-host proxy acceptance exists.
Protected authorization is canonical in the NestJS API, not Next route redirects.

The published Web bundle has `NEXT_PUBLIC_API_URL=/api` and session mode baked in.
Changing a runtime env variable cannot retarget those browser references. Caddy's
`handle_path /api/*` strips that prefix; `/api/auth/me` reaches `/auth/me`.
Session cookies are HttpOnly, Secure in production, SameSite=Lax, Path=/, host-only.
API CORS permits exactly WEB_ORIGIN with credentials; unsafe operations enforce
trusted Origin/CSRF, and mandatory MFA/OWNER/admin assurance remains unchanged.

| Frontend choice | Compatibility / commercial and cost assessment |
|---|---|
| Same Google VM | Recommended. Existing verified image and one host-only cookie origin; no extra monthly frontend product |
| Netlify | Commercial Free usage is documented; current Free credit plan has a 300-credit hard limit. Supports Next via its adapter, but does not consume this OCI image unchanged. Requires a separate reviewed build/adapter and same-origin `/api` reverse-proxy acceptance, including Set-Cookie, streaming and uploads. Not selected or deployed |
| Vercel Pro | Next-compatible paid alternative; advertised $20/month plus usage. Hobby is noncommercial only, unsuitable for this SaaS. Violates zero-new-spend objective without separate approval |
| Cloudflare Workers | Current docs describe Next compatibility via vinext and provide compatibility checking. This is not a drop-in execution target for our Linux Node OCI image; adapter/runtime/build changes and feature tests required. No Workers/Pages adapter currently exists here. Do not assume static Pages or OpenNext/vinext compatibility from another app |

For any split frontend, preserve same-origin API proxying and exact forwarding of
cookies/Origin/Host; do not simply point the browser at an unrelated API site.
Cross-site fetches conflict with the current Lax cookie model and third-party
cookie policies. Same-site subdomains still need CORS/origin and host-only cookie
testing. Never widen cookie Domain, switch to localStorage tokens, or relax MFA/
CSRF to make a host work. Signed media uses S3_PUBLIC_ENDPOINT and original bucket
paths; it must stay HTTPS and signature-preserving.

Sources: [Netlify commercial use](https://www.netlify.com/blog/introducing-netlify-free-plan/),
[Netlify plans](https://www.netlify.com/pricing/),
[credit limits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/),
[Next on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/),
[Vercel plans](https://vercel.com/pricing/),
[Vercel commercial-use rules](https://vercel.com/docs/limits/fair-use-guidelines),
[Cloudflare Next compatibility](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/).

## 4. Trial model, prices and financial boundaries

Official public USD list prices checked 2026-10-25; not an account quote or invoice.
`us-central1` keeps a documented low-cost x86 baseline; Asia latency is a tradeoff,
not a claim it is the best user-facing region. Confirm capacity, residency and
traffic destinations before approval. No spot discounts, commitments or account
Free Tier allowances are subtracted in the conservative calculation.

| Item / planning assumption | 30 days | 90 days |
|---|---:|---:|
| e2-standard-4: $0.13402284/h × 16h/day | $64.33 | $192.99 |
| 100 GiB standard PD: $0.000054795/GiB-hour, retained continuously | $3.95 | $11.84 |
| One associated static public IPv4: $0.005/h, 24h/day | $3.60 | $10.80 |
| 20 GiB/month Premium egress at $0.12/GiB, applicable common destinations | $2.40 | $7.20 |
| 50 GiB retained regional standard snapshots at $0.000068493/GiB-hour | $2.47 | $7.40 |
| **Estimated consumption, before trial credits** | **$76.74** | **$230.23** |

30-day months use 720 storage/address hours and 480 VM hours; totals use unrounded
values. Backup line is a retained-capacity allowance, not a snapshot created here.
The final plan uses 50 GiB retained snapshots rather than the initial 20 GiB
illustration ($225.79/90 days); this allows more room for OS/model blocks and
incremental changes. Actual retained snapshot size still requires measurement.
The 20 GiB egress allowance is the **total** of browser downloads, hybrid transfers
and off-machine backup exports. Daily full 20 GiB off-machine exports would use
600 GiB/month, raising this model to roughly $439.03/90 days and exhausting the
trial. Use bounded fixtures/incremental encrypted exports and stop if the measured
budget is exceeded; do not assume the proposed daily RPO implies free transfer.
Ingress/image downloads do not imply output egress is free. Other destinations,
cross-region transfer, excessive media downloads and restoration can add costs.
Domain and SMTP are $0 *only if* suitable already-owned/approved free resources
exist; both are unverified. No paid DNS zone, SMTP plan, load balancer, NAT,
managed DB or paid observability product is assumed.

The official trial offers $300/90 days, with no usage charges while the account
remains an unupgraded eligible Free Trial. Exhaustion/expiry stops resources and
risks eventual data deletion; do not rely on the grace period as a backup. GPUs
are restricted during trial. Trial quota increases cannot be assumed available.
Remaining credit is shared with any other projects and measured from signup, not
this document. Budget alerts are not spending caps. Current Google spend-cap
documentation also explicitly excludes ongoing fixed compute/storage consumption;
do not treat that feature as a VM/disk hard cap.

A static IP remains chargeable while attached to a stopped VM. An unassigned
reserved static IP costs $0.01/h. Ephemeral IPv4 costs about $2.40/month at 16h/day,
but changes on restart and complicates DNS/webhooks; savings are only $1.20/month.
Keep a stable approved address associated with the VM rather than reserve-and-detach.

At 24h/day the same assumptions consume about **$326.72/90 days**, exceeding $300.
At 16h/day the model leaves about $69.77 for uncertainty *only with a fresh full
credit and no other usage*. Treat this as an estimate, not an allowance to spend.
Owner review at 50/75/90% credit, daily remaining-days checks, bounded media fixtures,
and an earlier export/shutdown date are necessary. Never activate paid billing.

Sources: [VM list prices](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en),
[disk/snapshot prices](https://cloud.google.com/compute/disks-image-pricing),
[IPv4 and transfer prices](https://cloud.google.com/vpc/network-pricing),
[trial terms and end-of-trial behavior](https://docs.cloud.google.com/free/docs/free-cloud-features),
[trial eligibility terms](https://cloud.google.com/terms/free-trial),
[trial quotas](https://docs.cloud.google.com/compute/resource-usage),
[alerts-only budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets),
[spend-cap limitations](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps).

## 5. Memory, disk and CPU-only feasibility

Image unpacked sizes sum to 3,222,440,560 bytes (~3.00 GiB), **not RAM usage**.
Shared Node/OS layers reduce aggregate disk consumption; compressed layer hashes
show sharing but cannot determine exact unpacked deduplication. Measure host
`docker system df -v` and `df -h` after authorized pulls. No image builds/cache on
the VM; retain current and previous compatible application digests.

Approximate steady-state resident targets/caps (not measured cloud RSS):

| Consumer | Planning RAM / constraint |
|---|---|
| Ubuntu, Docker, filesystem cache | reserve 1.5–2 GiB outside containers |
| Qwen3:8B / Ollama | 5.2 GB model download; allow up to 7.5 GiB container including KV/compute; one model, one parallel request, initial 4096 context |
| Faster-Whisper base.en CPU int8 | 1.5 GiB cap; two CPU threads; actual peak unmeasured |
| Node worker + FFmpeg + CPU ONNX | 1.5 GiB cap, up to three CPUs, one queue consumer; render peaks may require redesign/approval |
| API / Web | 768 / 512 MiB caps |
| PostgreSQL / Redis / MinIO / Caddy | 768 / 256 / 512 / 128 MiB caps; Redis 128 MiB maxmemory, noeviction |
| Migration and bucket init | 512 / 128 MiB transient; run before inference |

Steady container caps total ~13.38 GiB, plus OS reserve: narrow headroom on a
16 GiB VM. Limits protect other services but may OOM an over-large job; they do
not prove the pipeline fits. Initial CPU test must monitor cgroup memory events,
RSS, swap, disk and stage runtimes. Stop if host available memory <1.5 GiB or OOM,
provider timeout or replay/retry storm occurs. Do not turn off limits to hide it.

Ollama is private with `OLLAMA_NUM_PARALLEL=1`, one loaded model, 4096 initial
context and KEEP_ALIVE=0 to release weights between calls. Cold loads cost time.
Larger context increases memory. Current candidate/refinement prompts might exceed
4k; verify token/structured-output behavior before changing context, never silently
truncate evidence or substitute a smaller model. Existing 180s provider deadlines
may be too short for this CPU; failure requires measurement and a reviewed bounded
timeout/resource decision, not an assumed pass. Ollama readiness (`ollama list`)
does not prove model presence or successful inference. Worker health likewise
checks dependencies/tools/model file, not successful Whisper/Qwen responses.

Start with a 60–120s approved synthetic/disposable source and then a measured
longer fixture. No cloud benchmark has run. ASR, FFmpeg/libass, CPU ONNX and Qwen
can execute on CPU in principle; throughput is **unproven**. Preserve model names,
prompt contracts, hashes and existing credit reservation/settlement semantics.
Do not derive cloud CPU latency from previous RTX 4060 evidence.

100 GiB PD planning envelope (filesystem overhead still counts):

| Allocation | GiB |
|---|---:|
| OS/packages | 6 |
| Application/infrastructure images, rollback layer headroom | 16 |
| Qwen/Whisper/ONNX model cache | 9 |
| Scratch, decoded media, render intermediates | 20 |
| Uploaded/persisted media | 20 |
| PostgreSQL/Redis | 3 |
| Temporary export/backup staging | 5 |
| Bounded logs/Caddy/metadata | 2 |
| Unallocated headroom | 19 |

Warn at 70% disk use; block new acceptance jobs/deployments at 80% or <15 GiB
free. Operator checks `df -h`, `df -i`, `docker system df -v`, queue state and
scratch age before admission. No automated volume pruning or customer-file
deletion. Extracted video frames can exhaust disk well before source size limits.

Safer fallback if 16 GiB fails: keep cloud control plane/storage but use the private
local GPU when explicitly available, or separately approve a larger CPU VM with
shorter uptime. e2-standard-8 (32 GiB) lists $0.26804568/h: 16h/day exceeds this
trial envelope (~$423.22/90 days with the same extras); 8h/day roughly restores
the original compute budget but cuts availability. Quota and availability remain
unverified; no resize or paid upgrade is authorized.

Sources: [Qwen3:8B official Ollama model](https://ollama.com/library/qwen3),
[Ollama context memory](https://docs.ollama.com/context-length),
[larger VM list price](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en).

## 6. Inference architecture choices

| Choice | Cost/availability | Failure and security tradeoffs |
|---|---|---|
| All CPU on Google VM | Recommended *first bounded rehearsal* if trial confirmed. One simple persistent stack; inference slow/unmeasured; unavailable during eight-hour shutdown | Durable DB/outbox and leases survive; provider/readiness gates and one consumer limit risk; no public model port |
| Cloud control plane/storage + local RTX 4060 inference | Alternative after measurement; no new cloud GPU rental, but PC electricity/Internet and transfer costs exist; PC explicitly not 24/7 | Requires separate authenticated private networking approval. Prefer inference-only private service rather than a remote full worker with broad DB/Redis credentials. Cloud worker keeps canonical job ownership; local loss causes bounded provider timeout, durable retry and credit-safe failure, not phantom success |
| Dedicated GPU worker | Future only, requires cost approval and trial/account feasibility | Faster potential, but provisioning, availability, access, egress, lease fencing and provider/version evidence must be accepted separately |

Do not point Google at `host.docker.internal`: that means the Google host, not
the Windows PC. No tunnel is implemented here. A future private overlay/WireGuard
or equivalent authenticated network must restrict identities, service ports and
directions and keep Ollama/Whisper off public Internet. A local full jobs worker
would need private DB/Redis/object connectivity, separate least-privilege service
credentials and single-consumer ownership; that is higher-risk than inference-only.

Whisper may transfer extracted audio; a remote full worker transfers source video
and artifacts, increasing egress/latency. Qwen sends transcript/prompts rather than
whole video. Treat content as private; TLS/private routes, request size/time bounds,
logs redaction, network loss and duplicate-retry tests are prerequisites. Do not
queue unlimited work while the PC is offline or expose model ports as a shortcut.

## 7. Repository deployment preparation

New `compose.google-staging.yml` is an **overlay** on the unchanged production
Compose, not on the ARM64 Oracle or local staging overlays. It fixes project name
`clip-google-staging`, removes application build definitions using Compose !reset,
pins four approved images and known infrastructure digests, preserves named
persistent mounts, adds private CPU inference services, memory/CPU/log limits,
one worker, longer bounded shutdown, and public Caddy ingress only.
Compose >=2.24.4 is required; local validation used Compose 5.5.1.

Phase3H.2B resolved the public Ollama0.40.11 index and Linux AMD64 child manifest
read-only; the template now pins that index (details in `PHASE_3H_2B.md`). Runtime
acceptance remains pending and secret placeholders still prevent deployment.
Existing Faster-Whisper and MinIO
digests are reused, not republished. Confirm their platform/version compatibility
and model download/hash before activation. Caddy digest came from the previously
available local image; no new image was downloaded for its validation.

`google-staging.env.example` contains placeholders, no secrets. Copy outside Git
to `/opt/clipforge/env/staging.env` with mode 0600. Required identities are isolated:
DB `clip_google_staging` (never `clip_platform`), namespace/bucket/project
`clip-google-staging`, and separate SMTP, action key, MFA key ring and any Stripe
TEST customer/destination configuration. Tests refuse this non-disposable DB name.
The offline environment checker rejects placeholder/live/unsafe/mismatched values;
the existing application configuration validator remains authoritative at startup.

TLS SMTP on port465 is chosen because the current Nodemailer adapter supports
implicit TLS; its port587 mode does not explicitly require STARTTLS. No mail
implementation was changed. Verify provider/domain authorization and free quota;
do not copy a Mailpit hostname into external production-mode config. Billing is
explicitly off in the example pending separate TEST-only staging configuration;
this changes no existing environment. Enabling later needs a registered public
`https://<host>/api/billing/webhooks/stripe` destination, matching signing secret,
server-approved test Prices/account verification and signed-delivery acceptance.

`Caddyfile.google-staging` uses public automatic TLS (not internal/self-signed),
preserves signed storage host/path, hides metrics/OpenAPI, and forwards `/api` to
the unchanged internal API. Only 80/443 are published. No DB/Redis/MinIO admin,
Ollama, Whisper, worker-health or metrics port is public. HTTP exposure exists only
for redirect/ACME. No access logs with query-bearing signed/reset URLs are enabled.

Firewall design: allow80/443; SSH only approved IAP TCP/OS Login or a separately
reviewed tightly scoped administrative source. No public SSH password/root login,
Docker socket, model endpoints or data-service port. Do not place deployment users
in Docker group. Secrets remain host-owned or in an approved existing secret store;
no plaintext service-account JSON keys. These are required host actions, not applied.

### Safe offline commands (no service startup)

```sh
node scripts/validate-staging-release.mjs \
  --evidence-file infrastructure/releases/staging-7d39f98.evidence.json

# Add --env-file /opt/clipforge/env/staging.env only on the approved host.
# It reads locally and prints no credentials; a valid result still authorizes nothing.
docker compose --env-file infrastructure/google-staging.env.example \
  -f infrastructure/compose.production.yml -f infrastructure/compose.google-staging.yml \
  config --no-env-resolution --quiet
```

The config command parses the nonfunctional template and does not pull/start
anything. The template's absolute APP_ENV_FILE must be replaced for an actual
approved host; never pass a normal local `.env` or staging .env to this overlay.
The public hostname/secrets remain pending. Phase3H.2B pins the inference image;
provider model inventory and runtime acceptance remain external prerequisites.

## 8. Future approved migration, backup and rollback procedure

No executable remote deployment wrapper is added. The following is an operator
runbook, **not authorization to execute**:

1. Confirm exact project/zone/immutable VM ID, RUNNING state, staging labels and
   root-owned host identity file. Confirm unupgraded trial/remaining credit,
   free disk, architecture, Compose version, volume mappings and intended DB.
   Reject any mismatch, stopped VM or canonical/local staging data. Never start,
   resize or create a resource through a deployment workflow.
2. Validate release evidence and actual image registry identity/privacy again.
   Pull digests using approved short-lived package-read credentials in a temporary
   Docker auth directory; no persistent broad PAT. GHCR authentication is separate
   from Google WIF. No cloud pull credential exists here.
3. Establish exclusive host operation lock and maintenance ingress; block new
   mutations/uploads and wait for active jobs, reservations and outbox/leases to
   settle. Do not mistake an empty Redis waiting list for no durable processing.
   Retain old image lock and volume identities.
4. Back up the correct staging DB with pg_dump custom format plus object data,
   environment/MFA key ring and migration checksums under encryption. Pause writes
   during the cross-DB/object checkpoint; a DB dump alone is not a consistent
   media backup. Use timestamped recovery points; never overwrite prior backups.
   Restore into an allowlisted `clip_restore_verify_*` database/isolated bucket,
   validate schema, workspaces, billing/ledger counts and referenced-object hashes.
   Do not restore over the staging or canonical DB.
5. Require off-machine encrypted export and an independently verified restore
   before migrations. Daily pre-shutdown export, seven daily plus three weekly
   recovery points *within a measured capacity limit*; snapshots additionally
   budgeted at50 GiB retained. Owner controls encryption key escrow. Target RPO24h,
   RTO4h are goals until measured. Download/restore egress counts in the budget.
   A backup on the same VM/disk is not disaster recovery. Export before trial end.
   No automatic retention deletion or backup resource creation in this phase.
6. Compare the 24 existing forward migration files/checksums and database
   `_prisma_migrations`, including failed/pending entries. Rehearse pending changes
   against the restored disposable copy. Current/previous image compatibility is
   a reviewed expand/contract decision, not inferred from `migrate status` alone.
   Only then run the locked migrate image once (`prisma migrate deploy`). No
   migrate reset, seed, truncation, down-migration or automatic database restore.
7. Replace only API/Web/worker with approved digest images and explicit
   `--no-build --no-deps`, preserving project/volumes, after migration completion.
   Do not use broad Compose up, down -v, remove-orphans, image/volume prune or
   model pulls as an application deploy command. Initial infrastructure/model
   bootstrap needs its own approved plan.
8. Check trusted HTTPS Web, `/api/health/live`, `/api/health/ready`, version SHA,
   private worker health, actual provider model readiness, email and MFA session
   smoke, protected-route rejection and signed upload/download. No automatic
   purchase/invoice. A normal disposable acceptance identity must complete MFA.
9. On failure stop admission and report evidence. Application-only rollback may
   select the recorded previous digests **only if** schema compatibility was
   approved. No automatic database migration rollback or restore. If incompatible,
   require separate coordinated recovery approval; preserve failed evidence.

Do not reuse `backup-create.ps1` (hardcoded canonical development DB),
`backup-oracle.sh` (Oracle layout/plaintext/local retention cleanup), or
`deploy-oracle-server.sh` (different platform/build/pull/prune behavior) unchanged.
No new canonical backup or migration is required or performed by this phase.

## 9. Planned 16-hour schedule and durable restart

Proposed owner-managed window: **08:00–24:00 Asia/Shanghai (00:00–16:00 UTC)**.
Begin drain early enough that long jobs finish before midnight; actual benchmark
durations must define the cutoff. At drain time close ingress/new submissions,
observe canonical active jobs/reservations and stop new consumers only after
quiescence. The existing worker closes BullMQ intake and waits up to its configured
300s shutdown deadline; Compose allows310s. A forced process stop aborts media and
relies on lease fencing/outbox recovery—it is not guaranteed completion or a free
credit refund. Unexpected shutdown/restart must reconcile canonically.

Stop Web/API after admission is blocked and worker/outbox drains; then stop
PostgreSQL/Redis/MinIO gracefully with their configured periods. Preserve volumes,
model caches, keys and Caddy certificate data. Finally the owner may stop the VM
through approved administration. Disk/static-IP/snapshot costs continue while
stopped. If work cannot safely drain, stop and seek direction; do not silently
extend uptime indefinitely or kill unrelated workloads.

On next owner-authorized start: check clock/NTP (TOTP), disk/volume identity and
remaining trial credit; bring data services healthy, verify migrations unchanged,
model hashes/readiness and provider endpoints, then API/worker/Web/proxy. Review
expired leases, failed jobs/outbox, reservations and storage before admitting a
single benchmark. Restart policies support process/daemon recovery but are not a
VM scheduler. No scheduler resource or GitHub VM-start path is created.

Eight hours of daily unavailability is intentional for this trial, not acceptable
as a public SaaS uptime promise. Stripe sandbox automatic retries occur only a few
times over hours, so an eight-hour outage can outlast them. On restart inspect
registered TEST-destination delivery history and use approved signed provider
resends/canonical reconciliation; never fabricate signatures or grant from browser
redirects. Document downtime clearly. Source: [Stripe retry/resend semantics](https://docs.stripe.com/webhooks).

## 10. CI/CD handoff and operational backlog

Both `deploy-staging.yml` and `benchmark-ai.yml` remain unchanged, unconditionally
disabled, with empty permissions and no executable cloud path. A future separately
approved manual deployment must consume this exact lock+evidence checksum, validate
private package access and release review, use short-lived OIDC/WIF, and restrict
numeric repository/actor/main claims and the exact target VM. Least privilege:
instance read, narrowly scoped IAP/OS Login and fixed root-owned wrapper access;
no create/start/resize, IAM write, broad sudo/Docker-group or cloud billing roles.

Required future non-secret identities: approved GCP project number/ID, zone, VM
numeric instance ID, WIF provider, limited deploy SA and staging hostname. Runtime
SMTP/MFA/Stripe/storage credentials never enter CI. Host wrapper must independently
enforce RUNNING state/identity, trial/capacity checks, operation lock, backup and
migration compatibility, digest-only pulls, volume preservation, health/smoke and
conditional app-only rollback. Remote execution and real HTTPS smoke remain pending.

**Workflow-status backlog (nonblocking for preparation):** add a separate approved
read-only release-finalization workflow which consumes immutable publication
artifact checksums plus genuine exact-digest manual reviews and runs the existing
release-policy assembler. Its own auditable green status would mean final review
complete. Do not rewrite the failed publication history, infer missing REST
association as success, republish or rerun just to obtain a green badge. This new
workflow was not implemented or executed here.

## 11. Manual prerequisites and outstanding approvals

Before any cloud activation, owner must separately confirm/approve:

1. Eligible **unupgraded** Free Trial, signup/expiry date, remaining credit, no
   other project consumption, usable CPU/disk/address quota. Do not click Activate
   or request an upgrade if restricted. No billing screenshots/secrets in Git.
2. Exact VM/region/disk/IP estimate and accepted16h downtime, existing hostname/DNS,
   TLS80/443 and restricted administration. Confirm no paid add-ons or resources.
3. Root-owned staging identity/config, unique secrets and encrypted key escrow,
   reviewed/pinned Ollama AMD64 image and actual selected model quantization/hash, Whisper
   base.en/model hash and existing ONNX hash. No model replacement or public ports.
4. Existing/free SMTP quota and verified sender, retained encrypted off-machine
   backup destination/capacity and isolated restore evidence.
5. Package-read/WIF/IAM/host-wrapper design, migration review and previous-image
   rollback plan. No persistent service-account key. No deployment workflow enabling
   before a separate reviewed source change and explicit approval.
6. Bounded CPU benchmark fixture, finite approved workspace credits and one active
   media job; no new Stripe purchases. No protected reference account mutation.

Until these are settled, local rehearsal is the safe fallback. This phase does not
authorize provisioning, deployments, DNS changes, accounts, SMTP purchases,
hybrid networking, key rotation or workflow dispatches.

## 12. Validation evidence and modified files

| Executed check | Result |
|---|---|
| Initial staging/CI/release-policy unit selection | 69 passed (18 initial new cases, 7 CI, 44 release-policy), 11.44s |
| Full unit suite after evidence preservation and expanded tests | 398 passed, 38 files, 82.54s; includes 25 staging-safety cases and 44 release-policy cases |
| Final targeted staging/CI/queue/Git-safety selection | 41 passed, four files, 11.57s; after explicit Node URL import lint correction |
| Final staging selection after LF checkout preservation | 25 passed, 2.57s; explicit script/test ESLint rerun PASS |
| Offline lock/evidence validation | PASS; preserved evidence file checksum unchanged, all four actual reviews re-evaluated |
| Nonfunctional example runtime config | Expected FAIL, safely rejected with sanitized output |
| Actual application config schema using ephemeral synthetic staging secrets | PASS, included in staging tests; no real secret loaded |
| Compose merged JSON and documented quiet config command | PASS; no application builds, exact four digests, only proxy80/443 published, persistent named volumes preserved |
| Caddy validation | PASS using existing pinned image in a disposable network-disabled container; no public listener/ACME issuance or service/volume change |
| `node --check scripts/validate-staging-release.mjs` | PASS |
| Workspace typecheck / ESLint | PASS |
| Explicit new-script ESLint | Initial no-undef for Node URL, corrected by explicit import; rerun PASS |
| Gitleaks on all nine new files | Eight clean; preserved evidence has one reviewed SHA-tag false positive, described below |
| Full integration / production build / browser / cloud / real-provider tests | NOT RUN: no application runtime, schema or image code changed; verified images preserved; external deployment not authorized |

The new tests cover exact image refs, evidence checksum/source/manual-review/privacy
tampering, non-authorizing lock behavior, isolated DB/bucket/queue identity, secure
origins/SMTP/MFA config, live-key refusal, placeholder rejection, no host data ports,
volume preservation and disabled cloud workflows. No test connects to a database,
Stripe, SMTP or Google. Compose config does not start infrastructure. No shell
script was added or changed; ShellCheck is not claimed.

Gitleaks retained its existing rules and no new exception was added. The full
release evidence's known `generic-api-key` finding at line218 is the API image name
followed by the approved Git SHA tag, not an access token. Its checksum exactly
matches the prior reviewed manifest. This raw finding is explicitly **not** claimed
as a clean scan. Other new files scanned clean. Final whitespace checks passed.

No cloud performance, public TLS, provider inference, remote deployment or new
application/browser acceptance is claimed. Application images remain unchanged.

New files:
- `.gitattributes` (release JSON line-ending preservation only)
- `docs/PHASE_3H_2.md`
- `infrastructure/releases/staging-7d39f98.lock.json`
- `infrastructure/releases/staging-7d39f98.evidence.json`
- `infrastructure/compose.google-staging.yml`
- `infrastructure/Caddyfile.google-staging`
- `infrastructure/google-staging.env.example`
- `scripts/validate-staging-release.mjs`
- `tests/unit/google-staging-safety.test.ts`

Preserved preexisting modification: `docs/PHASE_3H_1C.md`. Local ignored validation
logs/config renders live under `.deploy-test-git-audit/`. No actual env or secret
was created or edited. All changes remain local; approval is required before push.

## 13. Phase3H.2B configuration finalization (2026-10-25)

See [PHASE_3H_2B.md](PHASE_3H_2B.md) for current validation, manual prerequisites
and local commit manifests. The default template remains8B. An explicit optional
`google-staging.qwen3-4b.env.example` fragment selects a revision-bearing4B alias
for **both** API fingerprints and worker inference. Existing model-aware ranking
and final-selection fingerprints then separate8B,4B and later4B revisions without
application changes. Offline checks reject wrong source/alias digest, quantization,
runtime-image drift, mismatched merged API/worker settings, GPU attachment, extra
worker replicas and public model ports. Saved inventory is consistency evidence,
not proof of a live provider; fresh private inventory is required before activation.

The optional4B Ollama cap is6GiB, versus7.5GiB baseline. Steady container caps sum
to11.875GiB, plus2GiB OS reserve =13.875GiB, leaving2.125GiB planning headroom.
This is **not measured co-hosted performance or proof of fit**. Keep one consumer,
one concurrent stage and existing between-request model unloading. The blocked
prompt-cache-cap experiment was not rerun. Batch8/refinement4/provider retries2/
job retries3 remain existing defaults, now explicit; the batch2 benchmark is not
silently substituted as production evidence for those larger application limits.
No prompt/schema/ranking/selection, billing, MFA or application image changed.

Estimates remain **$76.74/30 days and $230.23/90 days**, not confirmed charges.
The08:00–24:00 Asia/Shanghai schedule and stopped-VM deployment refusal remain.
Trial credit/expiry/project/CPU quota/region eligibility, hostname/SMTP, fresh
registry access, encrypted off-machine restore and cloud resource measurements
remain UNVERIFIED/UNTESTED. Nothing here authorizes cloud provisioning or deployment.
