# Phase 3H.3B — controlled private Google staging evaluation

Date:2026-10-26 Asia/Shanghai. No public deployment, billing upgrade or source
push is authorized. This report records actual provider/runtime evidence; an
installed container is not full application acceptance.

## Preflight and authorized resources

Project `inspiring-tower-423517-i6` (434146764207). Billing Console explicitly
reported **Free trial account**, $300remaining,90days, endsJanuary24,2027, cost$0
as currently reported (billing can lag). No upgrade/payment action performed.
Saved budget323381f5-9754-4caf-a411-5ff10037ac04 read back with project-only
filter, USD300, gross/current-spend thresholds$25/$75/$150/$225/$275 and default
billing recipients enabled. Alerts are not hard caps.

Before creation:0VMs/0disks, four approved private GARindexes present; regional
CPUs32limit/0used, standarddisk2048GiB/0used, in-useaddresses4/0used; globalCPUs12/0.
Zoneus-central1-a UP. Ubuntu image `ubuntu-2404-noble-amd64-v20261024`, X86_64,
READY, from ubuntu-os-cloud; e2-standard-4 reports4vCPU/16384MiB.

Exactly one VM created: `clipforge-staging`, ID1495688738560510510,
`projects/inspiring-tower-423517-i6/zones/us-central1-a/instances/clipforge-staging`.
STANDARD/nonSpot, noGPU, Ubuntu24.04LTS,100GBpd-standard bootdisk,
autoDelete=false, ShieldedSecureBoot/vTPM/integritymonitoring, OSLogin=true,
block-project-ssh-keys=true. automaticRestart=false. ProvidermaxRunDuration7200s
with instanceTerminationActionSTOP is an additional upper bound, not a restart
schedule. Explicit final shutdown is still mandatory.

Default VPC inspected: default-allow-ssh/default-allow-rdp remain disabled;
default-allow-internal and default-allow-icmp are enabled. Rather than inheriting
those broad allowances, VM uses a new dedicated custom VPC `clipforge-staging-net`,
subnet `clipforge-staging-us-central1`,10.50.0.0/24, PrivateGoogleAccess enabled.
Its sole explicit ingress rule `clipforge-staging-iap-ssh` permitsTCP22 only
from35.235.240.0/20, targeting the runtime service account. No80/443/data/model
ingress, CloudNAT, staticIP, loadbalancer or manageddatabase. An ephemeral external
IPv4 supports outbound package/model downloads; no public application listener.

Runtime identity:
`clipforge-staging-runtime@inspiring-tower-423517-i6.iam.gserviceaccount.com`.
Only new role is repository-scoped ArtifactRegistryReader on
`us-central1/clipforge-staging-images`; original transfer-writer binding preserved.
No projectEditor/Owner/Writer assigned to runtime identity. cloud-platform OAuth
scope does not grant IAM permissions. NoJSONkey/PAT/GitHubcredential onVM.
IAP SSH and OSLogin with existing operator privileges succeeded, including
noninteractive sudo; no additional broad operator role was necessary. gcloud
generated a normal CloudShell SSH key, never exported or printed private material.

## Controlled setup and private runtime boundaries

Existing production/GoogleCompose, env templates and verified GARmanifest copied
without app code changes, secret-bearing files or canonical data. Payload SHA256
`903c90714d2ef192c49c781ab12f53d1aef2c41fb23c3a8fe93c3564775724fc`
matched locally and in CloudShell, then transferred overIAP. Initial large typed
payload entry timed out; a fresh terminal plus paste completed and checksum
verification prevented executing corrupt input. No new VM was created to recover.

Bounded root bootstrap uses Ubuntu security updates and officialDockerapt
repository, DockerEngine/Composeplugin, the installed Googlecredentialhelper,
Dockerjsonlogrotation10MB×3, sysstat/free/df/vmstat monitoring. No extra users added
to Docker group. Local-only operational scripts are retained under ignored
`.deploy-test-3h3b/`, copied under `/opt/clipforge` onVM.

ProductionSMTP is unavailable. API/worker must remain unstarted; no invented
external credentials, test-SMTP substitution or authentication weakening.
Prepared runtime overlay is private-only: Caddy internal CA, hostname
clipforge-staging.internal, listener127.0.0.1:8443; Securecookies/session/MFA
configuration retained. InternalCA does not establish publicHTTPS readiness.
New random staging-only database/storage/MFA/action/metrics secrets are generated
only onVM in root-restricted `/opt/clipforge/env/staging.env`, mode0600; no local
credentials copied or secrets printed. Billing remains disabled and Stripe unset.

## Measured results

Initial IAP host check, before installation:15985MiB total RAM,575MiBused,
15409MiBavailable, no swap. Root filesystem96G,2.4Gused,94Gavailable. These are
empty-host measurements, not complete-stack capacity evidence.

Runtime validation and final shutdown results are recorded below after execution.

### Bootstrap and private application image pulls — PASS

DockerEngine29.9.2, Composeplugin5.6.1 installed. Ubuntu security upgrade completed;
running kernel was reported current, no service/session reboot required.
`gcloud` credential helper uses metadata credentials; no GitHub credential or
service-account JSON key was installed. Four digest-addressed application pulls
succeeded onVM and Dockerinspect verified RepoDigests, linux/amd64 and approved
7d39f98revision labels. Exact destination references remain in
`infrastructure/releases/staging-7d39f98.gar-transfer.json`, unchanged.

| Application image | Verified destination digest |
|---|---|
| web | `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946` |
| api | `sha256:6a993a1990f9845885b6c6da63c1768adc89a89d8c090fd2304971a6f094b6d6` |
| worker | `sha256:c92c98595d69312c8fbd360fb7fc28d504b83ac1dd7a8aa89d29c9440e131931` |
| migrate | `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2` |

Bootstrap completed2026-10-25T17:02:36UTC. Host after install/pulls:15985MiBtotal,
938MiBused,15047MiBavailable; root96G/6.5Gused/90Gavailable. Bootstrap service
reported37.953CPU-seconds and945.9MBpeakmemory (setup process group, not stack).
No appcontainers existed during that measurement.

### Blocking supporting-registry failure

The initial private-acceptance run failed at2026-10-25T17:04:10UTC during
supporting-image resolution:

`quay.io/minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`

Docker's HEAD manifest request returned **HTTP401UNAUTHORIZED**. This is a real
cloud runtime dependency/registry-access failure, not failure of the four private
GARapplication pulls. No anonymous404 deletion inference, alternative digest,
mutable-tag substitution, credential invention or image rebuild was used.
Compose interrupted parallel supporting-image pulls. No migrations had run yet.

A separate bounded independent check excludes only MinIO and its bucket-init
operation, preserving the same PostgreSQL/Redis/Web/Ollama/Whisper images and
fresh cloud-only database. It does not turn a missing-storage deployment into full
acceptance. Its results are recorded separately below. API/worker still remain
unstarted because secureSMTP is unavailable. Resolving Quay access or reviewing a
trusted identical-digest supporting-image handoff is a future prerequisite.

The independent dependency start reached healthy PostgreSQL, but migration first
failed with PrismaP1000. The temporary staging provisioning harness generated a
new POSTGRES_PASSWORD without updating the placeholder in DATABASE_URL. This was
a setup-file mismatch, not an application authentication defect. The VM-only env
file was corrected to derive DATABASE_URL from the same generated password and
exact cloud-only database name. No password reset, DBreset, data deletion or
source/image change. Remaining checks use the existing environment/volumes, never
regenerate secrets. An attempted shell-quoted setup command was rejected by shell
history expansion before execution; the corrected bounded script was copied as
non-secret base64 instead. Neither failure was counted as a passing runtime test.

### Private checks after configuration correction

- All24Prisma migrations applied successfully to `clip_google_staging`; SQL
  independently counted24finished migration rows. No reset/downmigration.
- PostgreSQL, Redis, Web and Ollama reported healthy. Whisper was running without
  a configured Composehealthcheck; its actual `/openapi.json` returnedHTTP200.
  This is server availability, not a successful transcription test.
- Redis PING=PONG. Disposable test key survived a Rediscontainer restart, then
  was removed. No legitimate customer records were used.
- Caddy served `/login` withHTTP200 on loopback8443. Curl verified the internal
  CAcertificate and hostname using `--cacert`/`--resolve`, without `-k` or browser
  security-warning bypass. No publicport80/443 or data/model endpoints exposed.
- Hostlisteners:SSH22 subject to IAP-only firewall, loopback8443 and systemDNS.
  All inspected data/model/Web containers had no published ports. Only Caddy's
  loopback binding was published. This is private HTTP/TLS smoke acceptance,
  not login/MFA/dashboard/API/worker acceptance.

### Qwen exact artifact and configured-alias defect

The remote Ollama registry model manifest was SHA256checked **before download**
against `2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`.
Only Qwen3:4B Q4_K_M was downloaded (2.6GB provider display); no8B model onVM.
Pinned Ollama image reports version0.40.11. GPU requests/devices were absent;
VM has no GPU and runtime CUDA/HIP/Vulkan visibility was disabled.

Ollama rejected the configured revision-bearing alias:
`clipforge-qwen3:4b-q4_K_M-sha256-2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`
with `Error: destination ... is invalid` at2026-10-25T17:12:39UTC.
The cloud model profile and application semantic fingerprint configuration were
**not rewritten**. A future narrowly reviewed profile/alias compatibility repair
is required; the intended application model profile is not READY.

A separate, explicitly labelled standalone probe used the **same exact artifact**
under its official name `qwen3:4b-q4_K_M`. It did not change the application env
or provide a silent model fallback. `/api/tags` confirmed full digest andQ4_K_M.
One bounded CPU-only JSON-schema probe passed: num_gpu0,num_thread3,num_ctx4096,
temperature0,seed123,num_predict128,thinkingdisabled,keep_alive0. Returned object
was independently parsed and asserted equal to the requested schema values.
This is actual GoogleVM inference evidence, not a localCPU estimate or full
semantic ranking/media-pipeline acceptance.

Single cold-probe measurements (sample size1): wall14.4558s,
provider total14.4523s, model load9.8765s, prompt37tokens/2.4823s,
generation13tokens/2.0881s (~6.23generatedtokens/s), done_reasonstop.
No throughput variance, warm-model benchmark or clip-selection quality claim.

### Resource observations (partial stack, not full media workload)

After probe/unload:15985MiBRAMtotal,1106MiBused,14879MiBavailable, no swap;
96Grootfilesystem,20Gused/77Gavailable. Docker-reported idle memory observations:
Caddy11.44MiB,PostgreSQL40.46MiB,Redis7.102MiB,Web90.81MiB,Ollama88.57MiB,
Whisper147.1MiB. CPUidle sample:Redis0.28%,Whisper0.82%,othercontainers0%;
subsequent hostvmstatsamples92–100%idle. These are **post-inference samples**,
not claimed inference peakCPU utilization.

Ollama cgroup memory.peak=5,805,191,168bytes with6GiBcap. This includes cgroup
charged cache/loading memory and is not a model-processRSS measurement.
All six containers had OOMKilled=false; kernel OOM-event count0.
API/worker/MinIO were absent, so these numbers cannot establish complete-stack
or real-video processing capacity. Runtimeevidence preserved on retained bootdisk
under `/opt/clipforge/evidence/`, including private-pulls.json,model-probe.json,
runtime-summary.json anddocker-stats.jsonl. Generated secrets remain in separate
root-only envdirectory and were never included in these reports.

## Shutdown, retained state and final classification

No media dispatch occurred and the worker was never started, so no user job was
running to drain. RedisSAVE and PostgreSQLCHECKPOINT succeeded, every running
container stopped, an empty `docker ps` assertion passed, and filesystemsync ran.
One initially malformed nested-quote SSH command was rejected by gcloud before
remote execution; the explicit file-based shutdown script then completed.

ComputeEngine stop operation completed. Independent provider describe/list
confirmed **TERMINATED**, exactly one VM,100GBpd-standard diskREADY retained,
no reservedIP. No deletion, secondVM or restart schedule. automaticRestart=false
and the7200sSTOP safeguard remain. The application has not been made public.

Provider timestamps (UTC): creation2026-10-25T16:56:33.699,
lastStart16:56:55.896,lastStop17:21:57.694. LocalAsia/Shanghai:
2026-10-26 creation00:56:33.699,start00:56:55.896,stop01:21:57.694.
Start-to-stop~25m02s. At reviewed list rates, this active session's compute,
ephemeralIPv4 and bootdisk estimate is approximately **$0.06–$0.07** before
allowances/credits and minor transfer/storage effects. This is not a posted bill.
Most recent visible console trial balance was$300; billing remainsFreeTrial.
Retained disk continues costing about$3.95–$4/month before allowances while VM is
off; existing private registry storage continues separately. EphemeralIP is released
on stopping; no staticIP/NAT/loadbalancer charges. Retained bootdisk is not an
off-machine backup or verified disaster-recovery solution.

| Area | Final result | Actual scope |
|---|---|---|
| VMprovisioning | READY | One approved VM, secureIAP/OSLogin, actualsudo, shutdown verified |
| Privateregistry deployment | READY | All four exact-digest application pulls/identity checks passed onVM |
| Applicationcontainers | PARTIAL | Six services ran; MinIO401, API/worker unstarted pendingSMTP |
| Qwen3:4Binference | PARTIAL | Exact-artifact CPUJSONprobePASS; configuredalias invalid and unchanged |
| End-to-endmedia | NOTTESTED | API/worker/storage prerequisites missing; no authbypass or syntheticpass |
| Costsafety | READY | OneVM stopped, disk preserved, no reservedIP, no paidupgrade |
| PublicHTTPSdeployment | NOTAUTHORIZED | PrivateCA/loopback smoke only; no public80/443 |

Before another session: diagnose supportingMinIO registry access without invented
digests; review a valid modelalias while preserving full digest fingerprinting;
supply approved secureSMTP; validate full private auth/MFA/worker/storage behavior;
then one authorized media workflow and complete-stack measurements. PublicDNS,
publicTLS, secureoff-machine backups/restore remain external gates. Do not start
the VM, modify source model profiles/images or publish anything automatically.

Local validation: Pythonprobe syntax compilation succeeded; runtime bootstrap,
private pulls, migration, Redisrestart, TLS, serverhealth, exact-modelJSON and
shutdown checks executed as described. Appunit/integration/Playwright/build suites
were not rerun because no application code/image changed. Full login/MFA, APIready,
workerhealth, MinIOconnectivity, Whispertranscription and complete media processing
were NOT passed in this cloud session. Document Gitleaks and finaldiff checks
passed; no secrets printed or staged.

### Files and evidence preserved

New repository candidate: `docs/PHASE_3H_3B.md` only. Existing uncommitted
`docs/PHASE_3H_2B.md`, `docs/PHASE_3H_3A.md` and
`infrastructure/releases/staging-7d39f98.gar-transfer.json` preserved unchanged.
No commit, push, workflowdispatch, Stripeoperation or canonicaldatabase access.

Ignored local operational files under `.deploy-test-3h3b/`:
`setup.sh`, `private-acceptance.sh`, `model-probe.py`,
`independent-acceptance.sh`, `remaining-checks.sh`, `standalone-model-probe.py`,
`collect.sh`, `shutdown.sh`, checksum-verified `payload.tgz`, Pythonbytecodecache
and finalshutdownproof. These are evidence/harness files, not new production code.
OnVM, private env/Compose/Caddy overlays and durable evidence live under
`/opt/clipforge`, on the retained disk. No secret/modelweight/mediaartifact is
included in Git.

## Cost assumptions and remaining external prerequisites

Reviewed previous-day public list rates: compute$0.13402284/h,
ephemeralIPv4$0.005/h,100GBpd-standard$0.0054795/h (~$3.95/720h retained),
before trial/free-tier savings, network and registry storage. Two-hour maximum
compute+disk+IPv4 planning amount~$0.289. Costs remain estimates until billing posts.
Sources: [Compute pricing](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en),
[disk prices](https://cloud.google.com/compute/disks-image-pricing),
[IPv4 prices](https://cloud.google.com/vpc/network-pricing).

Pending external prerequisites: approved publichostname/DNS/TLS, real secureSMTP,
separateStripeTESTconfiguration ifbillingenabled, off-machine encryptedbackup and
restoreverification, complete authenticated runtime/media acceptance. No current
private infrastructure result implies production readiness.
