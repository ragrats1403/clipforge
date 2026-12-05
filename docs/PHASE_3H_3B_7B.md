# Phase 3H.3B.7B — controlled private cloud recovery

2026-10-27, Asia/Shanghai. One explicitly authorized recovery session on the
existing clipforge-staging VM. No public deployment, additional infrastructure,
image publication/transfer, source change, commit, push or billing upgrade.

## Preflight and immutable release

Authenticated provider checks confirmed project inspiring-tower-423517-i6,
VM1495688738560510510 TERMINATED, e2-standard-4, existing100GB READY boot disk
attached with autoDelete=false, exactly one VM/one disk/zero reserved addresses.
Dedicated staging VPC has only IAP TCP22 ingress from35.235.240.0/20; default
public SSH/RDP rules remain disabled. No application/data/model ingress added.
The existing instance's automaticRestart=false safety setting was preserved.

Google console showed Free Trial, $299.95 remaining,89days, expiry2027-01-24.
Saved project-only USD300 budget323381f5-9754-4caf-a411-5ff10037ac04 read back with
all thresholds$25/$75/$150/$225/$275 and existing default notifications. Alerts
are not hard spending caps. No paid account conversion or IAM/network change.

Current source/config revision9ff656bf016e9a1db8bf3b8afa428a8898c8ac9f and
successful CI40404744807 retained. Unchanged preparation lock/evidence and actual
transfer40397904883 validated. Authenticated reads reverified all four raw OCI
indexes, LinuxAMD64 child/config hashes and per-image source labels. Private IAM
and immutable tags confirmed; old API/worker rollback indexes remain available.

GAR prefix:
`us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images/`

| Image | Actual approved/pulled index digest | Application source |
| --- | --- | --- |
| clip-web | sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946 | 7d39f98d19874dc97a133ab2e5c0190950d74e04 |
| clip-api | sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a | 3e81a17ba3178cad4292e63253f6b6ed80786d52 |
| clip-worker | sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947 | 3e81a17ba3178cad4292e63253f6b6ed80786d52 |
| clip-migrate | sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2 | 7d39f98d19874dc97a133ab2e5c0190950d74e04 |

The preparation validator intentionally returns deploymentAuthorized=false; that
does not grant permission or require an invented committed activation lock.
The user's explicit7B authorization supplies this operator session's scope.
A separate local operational deployment manifest binds actual transfer evidence
to these exact references and source revisions. No enforced deployment gate was
changed/bypassed. Historical release locks/receipts were not edited.

Before startup, complete rendered production+Google+private-mail+recovery Compose
passed actual model/environment/private network checks. Caddy validation passed
using its pinned image in Cloud Shell with no network. Local Docker daemon was
off, so it was not misrepresented as a local container runtime test.123focused
tests PASS (model53, staging31, private-mail28, mixed lock11), Gitleaks PASS.
Cloud Shell disconnected before the first start command could be entered; no
input was sent. Reconnected and refreshed normal existing project credentials,
then performed exactly one successful start after final provider checks.

## Persistence and configuration changes

IAP SSH preserved the existing host and stopped containers. Inspect helper first
used an incorrect hyphen separator for volume names; corrected to actual Compose
underscore names after read-only inventory, then inspection passed. PostgreSQL,
Redis and object volumes existed. No database reset or volume recreation.

Before changing config, created root-only stopped-state archive of PostgreSQL,
Redis, object data and Caddy state, checked archive readability and SHA256, and
copied the original env/overlay for rollback. After starting only PostgreSQL and
Redis, created a custom pg_dump and validated pg_restore --list. These are local
recovery copies on the retained disk, NOT off-machine disaster recovery or a
tested full restore. Existing secrets/identities were preserved, not regenerated.

All four application images were pulled by immutable digest using existing
runtime identity/private access and verified against source labels and platforms.
Actual compiled API loadConfig plus current model/Compose checks passed in a
network-isolated maintenance container. Only approved alias/private-mail settings
changed. Prisma migrate status reported current; **no migrations applied**.

Private proxy binds only127.0.0.1:8443. Existing internal CA retained; no insecure
certificate skipping. Initial immediate /login probe raced Caddy certificate
renewal; later HTTP200/TLSverify0 confirmed the same CA worked. Operational helper
now waits on bounded observable HTTPS readiness. No TLS relaxation. Web/login
and API readiness routes subsequently passed. The helper's unsupported
compose create --no-deps flag was corrected to no-build/no-recreate; this was an
operational helper defect, not a service or authentication change.

Worker required the already configured UltraFace artifact. Downloaded the exact
revision-pinned model from the repository's existing setup-script URL and checked
SHA25634cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017
before use. No alternate reframe model/provider or8B fallback. This creates normal
Docker application volumes on the SAME disk, not another cloud disk/service.

## Silo storage — real provider/runtime evidence

Re-reviewed official [release](https://github.com/pgsty/silo/releases/tag/RELEASE.2026-10-18T00-00-00Z),
[compatibility](https://silo.pgsty.com/compatibility/) and
[AGPL license](https://silo.pgsty.com/about/license/). Candidate index and Linux
AMD64 manifest/config rehashed from actual DockerHub responses before start:
`docker.io/pgsty/silo@sha256:2636fc4155d9a7e41ff58cdb65ddd13ba9304e67184e13c25bc5cb34016269d7`,
child sha256:706e0d419d23bdab663486044165fb4de1ee6b82885a8637b2935216fb2286ec.
No repeated Quay attempts. Same minio DNS, bucket, credentials and data volume.

Actual application S3ObjectStorage/SDK tests PASS: authentication, invalid
credential403, bucket access, PUT/GET/HEAD/list, SHA256 integrity, deletion of
only own disposable objects, two-part multipart (5MiB+64KiB), signed GET/PUT,
tampered-path403. A marker survived controlled Silo restart and was then removed.
No unrelated bucket/object deletion. The later actual source upload through
private HTTPS/Caddy also succeeded, independently exercising publicEndpoint
signature/Host routing inside the private boundary.

## Qwen identity and measured probe

Registered only the approved corrected alias from the EXISTING source artifact:
`clipforge-qwen4b-q4km:sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.
Source/alias inventory both match exact digest and Q4_K_M quantization. Pure
approved inventory validator also ran on actual provider data. No new Qwen
weights/quantization/download or8B fallback. CPU-only runtime verified; context4096,
3threads, schema/settings retained.

One native structured-output probe returned expected strict JSON:
- Load69.856s; wall74.541s; provider total74.409s.
- Prompt37tokens/2.458s; generated13tokens/2.089s;6.222tokens/s.
- Ollama cgroup memory.peak6,022,537,216bytes (~5.61GiB).

This native /api/generate probe is NOT full semantic acceptance and is distinct
from the application's /v1/chat/completions ranking call below. Its speed is not
a measured batch-ranking rate or selection-quality result.

## Actual private auth, MFA and Mailpit

API, worker, Web, Redis, PostgreSQL, Silo, Ollama and Mailpit reached expected
ready states; Whisper container started. Mailpit's only network is the reviewed
internal mail network; no host SMTP/UI ports, no forwarding/relay or external
SMTP provider. Both API/worker accepted exact authorized policy. A maintenance
check of the actual compiled config still rejected Mailpit in normal production.

Actual HTTPS API client (NOT Playwright/browser UI) completed disposable .invalid
registration, captured real verification message, rejected an invalid verification
token, verified legitimate token, performed password authentication, proved
protected access denied before MFA, received QR/manual enrollment, confirmed real
TOTP, obtained10recovery codes, and verified MFA_VERIFIED plus OWNER/project access.
Reset-request message also actually arrived at Mailpit; no password reset bypass.
Secrets, recovery codes, links/cookies never logged/exported; fixture material
stays root-only on the isolated host. Original .invalid test identity from an
initial helper attempt remains preserved: helper sent project name rather than
required title after successful MFA. Corrected helper and used a fresh bounded
identity, without resetting MFA or inventing assurance. No admin elevation.

Current accepted fixture: user d9c6ee44-33d5-4bdf-967f-012b9f4df3b2,
workspace ea2c11d0-ea38-48e0-aebb-fe6e5bb73327,
project7235367b-e393-4bc3-a988-9f34d2ab7845. Normal protected API session only.
Logout performed; follow-up explicitly tests the ORIGINAL opaque cookie against
the backend, not merely a client cookie clear. Canonical audit records delivery,
MFA, membership and security notification state without factor/hash disclosure.

## Media acceptance and defects found

Approved synthetic Windows-TTS/test-pattern fixture real-ai-short.mp4:
108.583333seconds,7,284,417bytes,
SHA256674cbec604c7698bf905e4597017f17e89807c1dad2fcd3d1eb582b0991c55b6.
Uploaded privately through Cloud Shell file upload and IAP; hash checked before
API use. No customer media or real recipient used.

First upload's ingestion failed after136.73s. Worker runs UID/GID999; the newly
created scratch volume was root0:0 mode755. Logs show EACCES mkdir /scratch/media.
The durable job exhausted3lease recoveries (initial+3attempts), ending
WORKER_LEASE_EXPIRED rather than exposing the originating filesystem error.
No container OOM/restart. Corrected ownership ONLY on the verified EMPTY exact
clip-google-staging_worker-scratch root, to999:999; no recursion/chmod777 or data
rewrite. Kept failed job/history unchanged. Its retry limit was not reset.

User explicitly approved exactly ONE fresh normal upload of the SAME fixture.
One workflow then dispatched, using the same accepted account/project:
`81e49e94-12e7-4d9e-b3d0-cdd6977dbcd6`.
- Fresh ingestion/FFprobe/proxy inspection SUCCEEDED,13.535s,0retries.
- Real Whisper transcription SUCCEEDED,19.540s,0retries.
- Candidate generation SUCCEEDED,0.273s,0retries.
- Real Qwen semantic ranking FAILED,180.079s,0job retries,
  exact code MODEL_TIMEOUT / Model provider request timed out.
- Whole fresh attempt228.255s; terminal workflow FAILED at SEMANTIC_RANKING.
- Final selection, final rendering, captions, final download/playback NOT RUN;
  no completed clip or full-pipeline success claim. No third upload/AI retry.

Preserved180000ms semantic timeout, batch8, generation/schema/retry parameters,
model and prompts. No automatic performance workaround, weight replacement,
timeout increase or larger VM. Requires separate diagnosis before choosing a
remedy. The small native probe does not prove application ranking compatibility
or performance. Scratch directory failure propagation/preflight should also be
addressed in a separately approved source task; no application code changed here.

Billing was ALREADY disabled on the existing cloud environment and stayed false.
No Stripe config/transaction/grant was introduced. Canonical credit counts remain
zero; this is NOT commercial credit-consumption acceptance. Operational quota
accounting remains active: one workflow and109rounded source seconds, two
7,284,417-byte uploads counted separately; no duplicate workflow dispatch. This
gap is explicitly PARTIAL, not a fake paid fixture or internal-admin exemption.

## Resource, shutdown and classification

Actual sampled active-host maximum:11,620,336KiB (~11.08GiB on MemAvailable basis),
minimum available4,748,924KiB (~4.53GiB),195samples before monitoring stopped.
Docker per-container RAM/CPU, disk, leases, attempt timestamps and canonical
usage are preserved in sanitized reports. These are sampled maxima, not an
instrumented instantaneous peak or model-process RSS. Final safety evidence
includes cgroup OOM counters as well as Docker OOMKilled flags.
No complete16GiB feasibility claim: rendering/selection/captions never ran.

Final provider state is confirmed below; all measured evidence is retained.

| Area | Result | Boundary |
| --- | --- | --- |
| Mixed GAR deployment | READY | Exact images pulled/configured; private startup/auth passed |
| Silo storage | READY | Real bounded S3/multipart/presign/persistence checks passed |
| Qwen3:4B | PARTIAL | Exact model/probe passed; real ranking timed out |
| Private Mailpit | READY | Real sink mail/auth and isolation passed |
| API/Worker | PARTIAL | Startup/auth passed; full worker pipeline incomplete |
| End-to-end media | BLOCKED | Actual failure at semantic ranking; no final output |
|16GiB memory feasibility | PARTIAL | Measured headroom; complete workload failed |
| Cost safety | READY | Provider TERMINATED; retained disk; no reserved IP/new resources |

Files: new docs/PHASE_3H_3B_7B.md; ignored .deploy-test-3h3b7b/ operational
prepare/inspection/backup/storage/model/auth/media/audit/monitor/shutdown helpers
and sanitized receipts. Existing phase reports/locks preserved; no commit/push.

## Final evidence and confirmed shutdown

Server-side logout test explicitly resent the original revoked opaque cookie and
received401. Actual compiled standard-production SMTP guard rejected Mailpit;
actual model inventory validation passed. Canonical PostgreSQL audit confirms
non-admin OWNER identity, enrolled MFA, verification/reset EmailDelivery SENT
with one attempt each, and MFA_ENROLLED SecurityNotification SENT with one attempt.
All tested destinations were disposable .invalid addresses. No full notification
matrix or browser UI suite is implied by these real HTTPS API/client results.

Only these environment keys changed: DEPLOYMENT_PROFILE, EMAIL_FROM,
PRIVATE_STAGING_MAIL_SINK, SEMANTIC_MODEL, SMTP_HOST, SMTP_PORT, SMTP_SECURE.
An in-memory before/after comparison confirmed other credentials, security keys,
database/storage identities and billing configuration unchanged. No secret
values or hashes of individual credentials included in exported evidence.

Measured initial running-stack idle sample1,472,408KiB (~1.40GiB), zero swap.
Container sampled memory maxima (Docker reports, not cgroup RSS/peak equivalents):

| Service | Sampled max MiB | Sampled max CPU percent |
| --- | ---: | ---: |
| API |202.5|28.64|
| Worker |310.7|305.41|
| Web |56.3|50.36|
| Silo |80.6|10.41|
| PostgreSQL |68.3|16.46|
| Redis |40.5|9.09|
| Caddy |60.3|0.87|
| Mailpit |12.8|10.81|
| Ollama |3308.5|206.74|
| Whisper |420.2|198.76|

CPU is Docker's multi-core percentage and sample maxima; one-core100%, with
sampling/cgroup interval effects. RAM values are rounded from Docker display
precision. A short maintenance config-check container was also observed; it is
not another worker or media job. Disk snapshot:23,167,045,632bytes used,
79,704,272,896available. Worker/Ollama/Whisper/Silo memory.events all report
oom=0,oom_kill=0,oom_group_kill=0,max=0. Docker OOMKilled=false for all containers.
Ollama's sampled Docker working-set memory excludes cache differently from its
earlier6,022,537,216-byte cgroup peak; these measurements are not interchangeable.

Ollama's retained HTTP timing log records the application's
/v1/chat/completions returning HTTP500 after2m50s, while the durable application
job reports MODEL_TIMEOUT at180.079s. This is additional provider evidence,
not proof of the precise server-side cause. No schema/quality/throughput remedy
was inferred or applied. Full server diagnostics remain on the retained disk.

At shutdown, active durable jobs=0. API/worker exited0; Redis SAVE and PostgreSQL
CHECKPOINT completed; final pg_dump passed pg_restore --list. All other running
application services exited0 except Whisper: it required the bounded310-second
stop grace to expire and exited137, OOMKilled=false. Report this upstream service
shutdown limitation explicitly; do not describe every process as graceful.
Database/object/model volumes remain preserved and synced. No application code
change was made to mask its behavior.

Recovery backup metadata (root-only on existing VM disk, NOT exported raw):
- stopped-volumes.tgz:7,576,700bytes, archive/readability/SHA checked.
- staging-before-runtime.dump:242,636bytes, pg_restore listing checked.
- staging-after-acceptance.dump:272,212bytes, pg_restore listing checked.
This is not off-machine encrypted backup/restore acceptance. Initial object
volume was empty; no existing object-format migration was required. Existing
PostgreSQL/Redis data and root ownership were preserved. Scratch ownership fix
was confined to a separately created empty application-scratch volume.

Independent Compute Engine final describe/list:
- VM1495688738560510510 clipforge-staging **TERMINATED**.
- One VM, one READY100GB boot disk still attached, autoDelete=false.
- Zero reserved addresses. No new instance/disk/IP/network/IAM/registry created.
- Provider start2026-10-26T18:20:02.520-07:00;
  stop2026-10-26T19:10:39.333-07:00.
- Asia/Shanghai **2026-10-27 09:20:02.520–10:10:39.333**,
  **3,036.813seconds (50m36.813s)**. Exactly one VM start and one provider stop.
- Google Console also visibly shows Stopped. Screenshot vm-stopped-console.png.

Planning estimate~$0.12 for active compute+ephemeralIPv4+disk during this session,
using previously reviewed hourly assumptions$0.13402284+$0.005+$0.0054795.
This is NOT a posted charge or newly verified price quote; excludes network/
registry effects and precedes free/trial allowances. Reference
[Compute pricing](https://cloud.google.com/products/compute/pricing/general-purpose),
[disk pricing](https://cloud.google.com/compute/disks-image-pricing),
[network pricing](https://cloud.google.com/vpc/network-pricing).
Retained100GBpd-standard continues approximately$4/month before allowances;
private registry storage also continues. Refreshed trial display still$299.95,
88days; usage/credits can lag. No claim of zero actual consumption or paid upgrade.

Sanitized20-report bundle copied over IAP before provider stop, hash checked:
`11be8287451b2de7311f756cb0cd466a3c337769dde6dcbd4707150004186dfa`,8,945bytes gzip.
An initial bundle packaging helper looked in the wrong directory for host-before
receipt; fixed only packaging after all services had already stopped. The Cloud
Shell download dialog then stalled, so the same sanitized gzip was read through
the authorized terminal and accepted locally ONLY after the exact hash matched.
No VM restart, anonymous endpoint or credential export was used to recover it.
Local runtime-evidence.json contains only selected operational reports, never
auth-fixture.private.json, environment files or raw DB backups.

## Remaining controlled-recovery gates

Overall **PARTIAL**; end-to-end media is **BLOCKED at semantic ranking**.
No public/production readiness or completed output claim.
1. Diagnose actual OpenAI-compatible ranking timeout/provider500 using preserved
   logs and exact input/config. Any timeout/batch/provider/code/image change needs
   separate review; do not substitute8B or silently weaken schema/selection rules.
2. Add a separately reviewed pre-start writable-scratch check/provisioning policy
   and error normalization so a filesystem failure does not masquerade as lease
   expiry. Preserve existing failure history and retry limits.
3. Address Whisper's shutdown grace limitation before unattended deployment.
4. Complete selection/render/captions/private output decoding and representative
   full-stack resource measurement only in a separately approved bounded session.
5. Provision/review a legitimate isolated billing-enabled credit fixture before
   claiming commercial accounting acceptance. No grants or purchases done here.
6. Verify off-machine encrypted backup and isolated restoration before any public
   staging. Previous original application images remain rollback references;
   restore matching previous env/overlay for rollback, never automatic DB reset
   or down-migration. The earlier baseline itself had SMTP/storage limitations.

Local code/config source remains9ff656b. Only new repository-visible file is this
report; all previous uncommitted work preserved, no commit/push/workflow dispatch.
New ignored operational files under .deploy-test-3h3b7b/:
prepare.mjs,inspect-host.sh,shutdown.sh,prepare-runtime.sh,storage-probe.mjs,
ollama-stage.py,app-stage.py,auth-stage.py,monitor.py,media-stage.py,audit.py,
finalize.py,shutdown-final.py; compose.recovery.yml,compose.offline.yml,
Caddyfile.recovery,deployment-manifest.json,synthetic.env,payload.json.gz;
preflight.json,auth-report.json,model-report.json,provider-shutdown.json,
provider-shutdown.png,vm-stopped-console.png,runtime-evidence.json and its
checksum-matched gzip; generated __pycache__/ and scoped scan copies.
On the retained VM, /opt/clipforge/recovery-3h3b7b/ holds operational helpers,
root-only private fixture files, original config backups, DB/volume backups and
receipts. Only approved config/alias fields, new overlays, exact configured ONNX
artifact and empty scratch ownership changed; no canonical development access.

Final local checks: exported report recursively checked to exclude password,
cookie, TOTP/manual key/recovery-code and encryption/API-key fields; PASS.
Scoped Gitleaks on this report, sanitized runtime evidence and provider shutdown
receipt: PASS, no leaks. git diff --check: PASS. HEAD remains the approved9ff656b;
no source change, commit, push, image/registry operation or additional workflow.
