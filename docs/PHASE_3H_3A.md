# Phase3H.3A — Google Cloud setup preflight and registry blocker

Date:2026-10-25 (Asia/Shanghai). **BLOCKED before VM provisioning.**
Approved repository configuration: `7af916dc75b7911a0122215b99de346bcc1f7149`.
The existing uncommitted3H.2B remote-CI receipt is preserved. No commit, push,
image publication, package-permission change or application-code change occurred.

## Actual result

| Component | Classification | Evidence / limitation |
|---|---|---|
| Project identity |READY|Authenticated Console and Cloud Shell agree on `inspiring-tower-423517-i6`, project number434146764207, lifecycle ACTIVE|
| Free Trial |READY|Console explicitly says Free Trial, $300.00 remaining/0used,90days remaining, expires January24,2027; no Paid upgrade or payment settings used|
| Regional/global quotas |READY — quota only|us-central1 UP; regional CPUs32/0used, global CPUs12/0used, disk2048GiB/0used, in-use addresses4/0used, static addresses8/0used|
| Zone/capacity |NOT STARTED|No zone selected or capacity reservation/instance attempt; region UP/quota is not a capacity guarantee|
| Project-scoped budget alerts |PARTIAL|Draft inspected, custom trial-period/gross-cost settings explored; disabled project selector prevented verified UI scope; no budget saved; CLI creation not attempted after registry stop condition|
| Compute API |READY|Enabled only `compute.googleapis.com` in the approved project; not a VM creation|
| Staging networking |PARTIAL|API activation generated default VPC/subnets/firewalls; new public SSH/RDP defaults were subsequently disabled; dedicated IAP-only staging network not created|
| Private GHCR image handoff |BLOCKED|Existing credential lacks `read:packages`; locked Web manifest inaccessible; no new credential/scope/PAT created|
| Staging VM / disk / public IP |NOT STARTED|Final inventory:0VMs,0disks,0reserved addresses; no `clipforge-staging` instance exists|
| Docker / application containers / migrations |NOT STARTED|No VM, application image pulls, migrations or cloud database |
| Cloud Qwen3:4B |NOT STARTED|Selected for cloud default by user, but not downloaded, aliased, loaded or inferred in Google Cloud|
| Resource/AI/persistence acceptance |NOT STARTED|No cloud RAM/CPU/load-time/OOM/output measurements or restart test|
| Backup/restore |NOT STARTED|No real user data uploaded; no off-machine storage or restore test; DR not READY|
| Staging VM shutdown |NOT STARTED — not required|No target VM was created or left running; no stop/delete operation performed|

Cloud Shell is Google's free administrative environment, not a project staging
Compute Engine instance. Its presence is not evidence a ClipForge VM was created.
No instance, disk, address reservation, GPU, NAT gateway, load balancer, managed
database, scheduler or paid monitoring service was provisioned.

## Authentication and project checks

Used the existing authenticated Google Cloud Console. Cloud Shell's embedded
welcome controls could not be activated by the browser tool; the official
standalone Cloud Shell worked and reported the approved project. Local Windows
`gcloud` was unavailable, so no local SDK/auth setup was installed or changed.

Read-only Cloud Shell commands verified `gcloud config get-value project`, project
ID/number/ACTIVE state and the linked billing account. Every cloud command names
`--project=inspiring-tower-423517-i6`; firewall updates additionally checked the
active project before executing. No unrelated project was queried or modified.
No access token, service-account key, private key or password was printed or
downloaded. No BDO/payment settings, paid activation, IAM role grant or account
upgrade was performed. No IAM policy-binding commands were issued; a complete
provider-default service-account/IAM audit remains part of future VM preparation.
Billing identifiers and account email are not needed here.

## Actual cloud changes, including automatic defaults

Compute API was initially disabled. Enabling it was necessary to query Compute
quotas. Its successful operation was
`operations/acf.p2-434146764207-dab8920b-11b7-4077-920b-eaa1f637e165`.
Service identity: `projects/434146764207/services/compute.googleapis.com`.

The service activation also generated Google defaults. These side effects are
explicitly recorded rather than claiming that nothing was created:

- Network: `projects/inspiring-tower-423517-i6/global/networks/default`, automatic
  subnet mode; creation2026-10-25 02:09:51.356UTC /10:09:51.356Asia/Shanghai.
- 42 automatic regional subnets were observed, including `default` in us-central1.
  These are unused network metadata, not42VMs or reserved public IPs.
- Four provider-default firewall rules under
  `projects/inspiring-tower-423517-i6/global/firewalls/`:
  `default-allow-icmp`, `default-allow-internal`, `default-allow-rdp`,
  `default-allow-ssh`. The new SSH/RDP rules initially allowed0.0.0.0/0.
  Their creation timestamps were02:10:19.580/587UTC on2026-10-25.
- To avoid leaving broad administrative ingress enabled, updated **only** the
  new `default-allow-ssh` and `default-allow-rdp` rules to `disabled=true`.
  Both updates succeeded and were independently re-listed as disabled.
  ICMP/internal defaults were left unchanged. No VM is attached to this network.
- No rule/network/subnet was deleted; no broad SSH rule was manually created.
  A future VM must use a separately reviewed dedicated IAP-only network, not
  assume these provider defaults are an accepted staging-network design.

No other API activation, budget, billing automation, instance, dedicated VPC,
IAP firewall, disk or reserved IP was created. The unsaved budget draft was
discarded; do not mistake it for active monitoring.

## Private registry dependency — exact diagnosis

A bounded local read-only preflight reused the existing Git credential in memory.
It did **not** log in Docker, write a credential config, send credentials to
Google Cloud, create a PAT or alter package access. Observed:

| Request | Actual result |
|---|---|
| GHCR pull-scope token exchange |HTTP200; token remained in memory only|
| Locked Web OCI index manifest |HTTP404, registry code `MANIFEST_UNKNOWN`|
| GitHub package metadata with the same existing credential |HTTP403: needs at least `read:packages` scope|

A successful exchange alone does not prove package read access. The missing scope
is independently confirmed, so404 does **not** establish that the published image
was deleted. Current manifest availability cannot be authenticated through this
credential. No unverified image, different tag or public visibility was substituted.

The previously accepted publication used temporary Actions `GITHUB_TOKEN`
credentials on GitHub-hosted runners. Those expired job credentials are not a
reusable VM authentication mechanism. No currently approved private-image handoff
to the Google VM has been established. Per the task's explicit stop condition,
provisioning stopped at this dependency, before creating chargeable compute.

Safe next prerequisite: separately review/authorize a short-lived package-read
or image-artifact handoff (for example, a read-only Actions workflow using its
temporary `GITHUB_TOKEN`, exact approved digests, private artifacts, bounded
retention and verified transfer over IAP). Storage/minute implications must be
reviewed. This is a proposal only: no workflow, credential, artifact export,
scope expansion or dispatch was created. No PAT or public-package workaround.

## Budget monitoring and current price recalculation

Budget monitoring is **not configured**. The draft selected alerts-only, a custom
trial-wide range and exclusion of promotional credits so gross consumption would
not be hidden. The sole project option was disabled in that UI. The draft was
not saved; after the registry blocker, no alternative budget-creation command
was executed. Before provisioning, configure and verify project-only scope,
trial-covering custom dates (no monthly reset), billing-admin recipients, and
$25/$75/$150/$225/$275 thresholds. Alerts can be delayed and are not spending caps.

Public USD prices rechecked2026-10-25; no discounts/trial credit/Free Tier allowance
subtracted from the conservative calculation:

| Item | Reviewed price / planning result |
|---|---|
| e2-standard-4,4vCPU/16GiB |$0.13402284/h;2h=$0.26804568|
|100GiB standard PD |$0.000054795/GiB-hour;2h=$0.010959;720h=$3.94524|
|One ephemeral external IPv4, only while running |$0.005/h;2h=$0.01;480h=$2.40|
|Initial2h compute+disk+IPv4 forecast |$0.28900468 before transfer/other usage; not incurred here|
|20GiB/month TOTAL egress allowance |$2.40 at$0.12/GiB for applicable common destinations; destination exceptions must be checked|
|50GiB retained standard-snapshot allowance |$2.465748/720h at$0.000068493/GiB-hour; no snapshot/storage created|
|16h/day,30day model with ephemeral IPv4 |$75.54 estimate|
|Same assumptions,90days |$226.63 estimate|

These remain within the previous$76.74/$230.23 envelope: the difference is avoiding
a24h/day reserved/static address. No static address is needed without DNS.
No NAT/load-balancer/managed database/paid agent/add-on is assumed.20GiB covers
all output and backup transfer, not unlimited traffic. No backup allocation or
16h daily schedule is authorized/established by these forecasts.

Sources: [current VM price row](https://cloud.google.com/products/compute/pricing/general-purpose?hl=en),
[disk/snapshot prices](https://cloud.google.com/compute/disks-image-pricing),
[IPv4/transfer prices](https://cloud.google.com/vpc/network-pricing),
[budget controls](https://docs.cloud.google.com/billing/docs/how-to/budgets),
[free Cloud Shell](https://docs.cloud.google.com/shell/docs/launching-cloud-shell).

**Actual estimated staging compute/disk/IP consumption this run:$0**: final
inventories contain none. API/network/firewall configuration does not consume VM
hours; no chargeable snapshot/export/egress workload ran. Billing reporting is
delayed, so this is a resource-based estimate, not a final invoice. Console still
shows the Free Trial credit. No disks/IPs from this task incur continuing charges.
If a future VM is stopped, its retained100GiB disk would still cost roughly
$3.95/30days before allowances; an ephemeral external IP is released, whereas an
associated static address would continue costing. No such disk/address exists now.

## Deferred runtime and external HTTPS gates

The user selected4B Q4_K_M as **cloud staging default**, while local8B remains
the selectable quality baseline. The existing optional4B profile can express
this without application/image changes. Intended model manifest:
`2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0`;
revision-bearing alias and API/worker fingerprint checks remain in3H.2B. Nothing
was downloaded or activated here. Actual cloud context fit, CPU residency,
structured-output fidelity and full16GiB shared-stack RAM are untested.

Resume only after the registry handoff and budget safeguards are resolved:

1. Recheck Free Trial/credit/expiry, exact project, quotas and on-demand capacity.
2. Complete the project-scoped alert budget and a reliable short-session stop
   safeguard. A planned provider-side2h `maxRunDuration` with STOP, never DELETE,
   is documented by [Google](https://docs.cloud.google.com/compute/docs/instances/limit-vm-runtime);
   no safeguard was configured because no VM exists. No unattended VM start path.
3. Create at most the approved e2-standard-4/Ubuntu24.04/100GiB standard-disk VM,
   dedicated private network and IAP-only OS Login. No public SSH or80/443 yet.
4. Install trusted Docker, pin/import and verify the existing four images,
   validate fresh model inventory and configuration, use concurrency1, then run
   disposable migrations/health/CPU measurements and one permitted fixture only
   if complete credentials/entitlements exist. Never restore canonical data.
5. Obtain owner-approved hostname/DNS and TLS routing, secure SMTP, staging-only
   MFA/action/storage secrets and any separately reviewed Stripe TEST destination.
   Do not invent provider secrets. Keep billing off until appropriately configured.
6. Verify auth/MFA, signed media access, restart/persistence, measured memory and
   CPU inference, then a real off-machine encrypted restore. Do not call health
   checks full acceptance or disaster recovery READY.

All existing four GHCR release digests and evidence remain unchanged. No new
images, Stripe transactions, MFA reductions, canonical/local staging database
access, private media uploads or production data transfers occurred.

## Local evidence and files

New tracked candidate: this document only. The preexisting modification to
`docs/PHASE_3H_2B.md` is untouched. No source commit/push is authorized/performed.
Ignored `.deploy-test-3h3/` contains the bounded registry preflight helper,
sanitized HTTP-status receipt and non-secret final-resource screenshot. No token
or credential was written. No application test suite was rerun: no application
code changed; the approved443unit/168integration CI result remains historical
evidence, not a new runtime/cloud test. Final document diff/secret checks are
reported at handoff. Prior benchmark/cache-cap experiments were not rerun.

## Phase 3H.3A.1 — private Artifact Registry handoff preparation (2026-10-25)

Status: **PREPARATION COMPLETE; TRANSFER NOT EXECUTED**. No VM/deployment
is authorized by this step. Prior sections describe the earlier run; the budget
and registry blockers below supersede their earlier unresolved status.

### Source authorization and release identity

The previous local credential received Packages API HTTP403 explicitly requiring
`read:packages`, while GHCR manifest lookup returned404. This is an insufficient
credential, not evidence of image deletion. No PAT or replacement image was made.
The existing temporary repository `GITHUB_TOKEN` is only available inside Actions;
no new Actions execution is authorized yet, so its four-image pull remains pending.

Read-only GitHub API rechecked repository1429269280, owner91531302, PRIVATE.
Browser settings for all four packages were rechecked: PRIVATE, repository source
`ragrats1403/clipforge`, inherited access checked, repository Actions access Admin.
No package permissions were changed. Existing source lock/evidence is unchanged:
`infrastructure/releases/staging-7d39f98.lock.json` and matching evidence file.
The application revision remains7d39f98; configuration main remains7af916d.
The existing Web-only diagnostic workflow targets an older digest and was not run.

### Saved budget (actual provider readback)

Created budget `323381f5-9754-4caf-a411-5ff10037ac04`, display name
`ClipForge staging trial planning`, USD300, project-only scope
`projects/434146764207`. Custom period2026-10-25 through2027-01-24 inclusive
(exclusive API end2027-01-25). Actual CURRENT_SPEND ratios:
0.08333333333333333,0.25,0.5,0.75,0.9166666666666666, corresponding to
$25/$75/$150/$225/$275. EXCLUDE_ALL_CREDITS tracks gross consumption before
promotional credits. `notificationsRule` defaults remain enabled, routing to
Billing Account Administrators and Billing Account Users. This is saved
configuration, not evidence an alert email was triggered/delivered. Alerts are
**not hard spending caps**. No billing upgrade was performed.
Creation was followed by an independent `gcloud billing budgets describe` read.

### Actual Google resources and IAM

Project `inspiring-tower-423517-i6` (434146764207):

- Enabled required APIs: billingbudgets.googleapis.com, artifactregistry.googleapis.com,
  iam.googleapis.com, sts.googleapis.com. Existing compute/oslogin remain.
- Exactly one STANDARD Docker repository `clipforge-staging-images`, us-central1,
  created2026-10-25T05:32:14.531164Z. Immutable tags enabled; scanning explicitly
  reported SCANNING_DISABLED because Container Scanning API is not enabled.
- Registry URI `us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images`.
- Global workload identity pool `clipforge-github`, provider `github-transfer`,
  ACTIVE, GitHub issuer `https://token.actions.githubusercontent.com`.
- Direct federation; no transfer service account, impersonation binding, JSON key,
  PAT or project-level writer grant was created.
- Repository-scoped `roles/artifactregistry.writer` for
  `principalSet://iam.googleapis.com/projects/434146764207/locations/global/workloadIdentityPools/clipforge-github/attribute.repository_id/1429269280`.
- Provider mappings: google.subject=assertion.sub,
  attribute.repository_id=assertion.repository_id,
  attribute.repository_owner_id=assertion.repository_owner_id.
- Provider condition requires repository ID1429269280, owner ID91531302,
  repository `ragrats1403/clipforge`, actor ID91531302, ref `refs/heads/main`, event
  `workflow_dispatch`, workflow_ref
  `ragrats1403/clipforge/.github/workflows/transfer-staging-images.yml@refs/heads/main`.
  These restrictions were read back from Google, not inferred from local YAML.
- No allUsers/allAuthenticatedUsers bindings in project policy or repository
  policy; repository policy contains only the dedicated federated writer binding.
- Final inventories: zero registry images, zero VMs, zero disks, zero reserved IPs.
  Earlier default VPC42subnets/four firewall rules remain; publicSSH/RDP disabled.
  No runtime service account was created; future VM access is design-only below.

### Cost boundary

[Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing),
checked2026-10-25: approximately$0.10/GiB-month beyond billing-account-shared
0.5GiB free allowance. Existing release layers sum1,074,753,434compressed bytes
before deduplication; unpacked sizes are not registry billing measurements.
Conservative4–8GiB at-rest planning allowance costs$0.40–$0.80/month even without
free-tier savings. Ingress is free; future us-central1-to-us-central1Compute
pulls are free. No full-image outbound download from Google is planned in this
workflow. Registry manifest/config reads have negligible bytes but remain metered
where outbound rates apply. No scanning API enabled, no replication/extra registry.
This fits the **additional$2/month planning ceiling**, not a guaranteed hard cap.
Keep one approved release; measure actual storage after transfer before increasing
retention. No automatic deletion/cleanup policy was applied to unreviewed data.

### Local transfer workflow and digest policy

`.github/workflows/transfer-staging-images.yml` is manual-only with a disabled-by-
default `GAR_TRANSFER_ENABLED == 'true'` repository-variable gate (not configured
by this task), exact reviewed workflow SHA input matching GITHUB_SHA, actor/main
checks, read-only contents/packages and id-token:write. No source builds, GHCR writes,
Compute calls or cloud resource creation. Third-party actions use immutable SHAs.
Google auth uses direct WIF and short-lived credentials. Ephemeral registry auth
is restricted to runner temporary storage and removed on completion. Generated
Google credential files and transfer receipt are Git-ignored.

The transfer script reuses `validateStagingRelease`, including exact evidence
hash and all manual association gates. It reads every GHCR source by locked
digest and checks LinuxAMD64 plus image revision/source labels before any copy.
The workflow also requires current private package identity for all four using
temporaryGITHUB_TOKEN; HTTP403/404 stops transfer, without rebuilding or retries.
REST repository omission stays INCONCLUSIVE and uses only existing reviewed
association evidence, never OCI labels as a substitute association approval.

Ubuntu distribution `skopeo` is used, no application dependency added. Its
[documented copy behavior](https://github.com/containers/skopeo/blob/main/docs/skopeo-copy.1.md)
supports `--all --preserve-digests`: copy the complete OCI index and children,
including index-referenced attestations, refusing transformations that change
digests. External referrers/signatures outside the index are not asserted copied.
Installed version is distribution-managed; actual interoperability with Google
and the short-lived direct-WIF credential lifetime remains remote acceptance.
Destination must be empty. Existing contents require a separately reviewed resume
plan; this deliberately refuses unapproved overwrite/retry even for a matching tag.

For every copy, destination tag and digest-addressed raw index bytes are SHA256
checked against the source digest, with the same LinuxAMD64 child. Any index
conversion is failure, never an equivalent-success fallback. The sanitized JSON
receipt records partial progress on failure and all source/destination references
on completion; no automatic rerun. No latest tags.

Future references (NOT AVAILABLE until a successful transfer): replace only
`ghcr.io/ragrats1403/clipforge` in each existing lock image with
`us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images`;
retain each exact component name and digest. Keep the source lock untouched.
A future dedicated `clipforge-staging-runtime` Compute service account should get
only repository-scoped `roles/artifactregistry.reader`, use VM metadata tokens,
no GitHub credentials/keys, and no publishing or project administration role.
Creating/attaching it and VM access verification await deployment approval.

### Local validation and limitations

Executed (no remote workflow/transfer):

- Node syntax check and Actionlint on the new workflow: PASS after fixing a
  runner-context reference at job env scope. Shellcheck integration not available
  in this Windows Actionlint invocation (`-shellcheck=''`); shell runtime untested.
- Targeted Vitest: **122passed**,4files: transfer18, GHCRrelease-policy44,
  Google-staging-safety26, staging-model-profile34. These are deterministic local
  tests, not real registry-transfer evidence.
- An initial test command also discovered an ignored historical staged-review
  copy and failed module resolution there, despite94actual tests passing. Rerun
  explicitly excluded `.deploy-test-*` audit directories; final122result is clean.
  No application assertion was removed or skipped to hide failure.
- `node scripts/validate-staging-release.mjs --evidence-file infrastructure/releases/staging-7d39f98.evidence.json`:
  PREPARATION_VALIDATED, four images, deploymentAuthorized=false.
- Workspace TypeScript and ESLint: PASS. No application/auth/billing code changed.
- Gitleaks2 runs on the workflow, script, test and complete document: no leaks;
  final selected diff reviewed and `git diff --check` passed. Targeted script/test
  ESLint also passed in addition to the full workspace lint command.

Prior3H.2B documentation edits remain local and are excluded from this commit.
Files for this step: `.gitignore`, `.github/workflows/transfer-staging-images.yml`,
`scripts/transfer-staging-images.mjs`, `tests/unit/registry-transfer.test.ts`, and
this document (including preserved prior3H.3A findings).

Remaining gates: review/approve local commit push, normalCI, separately authorize
one manual transfer with exact workflow SHA, configure enable variable only then,
verify all four current GITHUB_TOKEN reads/directWIF/copy/privacy/digests/actual
storage, then consider VM creation separately. No remote CI, OIDC exchange or
registry-copy success is claimed. Preserve FreeTrial, model-specific4B staging
default/8Bcomparison, concurrency1, MFA and canonical databases. Cloud hostname,
SMTP, encrypted off-machine restore, full-stack memory and actualVMperformance
remain pending. No Google Paid upgrade or infrastructure deployment occurred.

## Approved push and hosted CI verification — 2026-10-25

User-approved commit `a66b690a770f94732da89444fcdc2d8e1181a3a6` was pushed
normally to private `ragrats1403/clipforge` main. Parent was the approved
`7af916dc75b7911a0122215b99de346bcc1f7149`; the commit contained exactly the
five files listed above. Local main, Git remote main and GitHub API main matched
the approved SHA after push. No amend/rebase/force push or additional commit.
The preexisting `docs/PHASE_3H_2B.md` modification was preserved untouched.

Read-only preflight reconfirmed original four GHCR packages PRIVATE, unchanged
release lock/evidence/model-profile files, destination registry IAM restricted
to the dedicated federated writer, no public project bindings, and the ACTIVE
provider's exact repository/owner/actor/main/manual-workflow conditions. No IAM,
provider, package or runtime settings were changed during this verification.

Actual hosted run: [CI40167179616](https://github.com/ragrats1403/clipforge/actions/runs/40167179616),
event push, conclusion **SUCCESS**. Run created05:53:52UTC, finished05:59:32UTC:
**5m40s elapsed** (13:53:52–13:59:32Asia/Shanghai); validate job05:53:55–05:59:32UTC,
**5m37s**. All requested validation/build/cleanup steps succeeded.

| Hosted check | Actual result |
|---|---|
| Prisma generation/validation | PASS; schema valid |
| Workspace TypeScript/ESLint | PASS |
| Full unit suite | 461passed,0failed,0skipped;41files |
| Registry-transfer safety | 18passed within normal unit suite |
| GHCR release policy | 44passed within normal unit suite |
| Google staging safety | 26passed within normal unit suite |
| Staging model profiles | 34passed within normal unit suite |
| Full isolated integration | 168passed,0failed,10intentional skips;29passed/4skipped files |
| MFA security concurrency | 22passed within integration suite |
| Production builds | Web, API, jobs worker and all participating shared packages PASS |

Intentional provider skips: semantic-ranking-real-provider2,
transcription-real-provider2, reframe-provider-real4, final-selection-real-provider1,
and the opt-in case in reframe.test.ts1. No unexpected skipped tests or unhandled
promise rejection was found in the completed log. Total executed assertions:
629passed,0failed; the separately listed focused suites are subsets, not extra tests.
CI supplies only disposable database/services and no real Stripe/model credentials.

GitHub detects `.github/workflows/transfer-staging-images.yml` as ACTIVE with
**zero runs**. Its trigger remains workflow_dispatch only; job permissions remain
contents:read, packages:read, id-token:write. The approved manual SHA and enable
gates remain intact. It references the unchanged four-image source lock and the
intended private Google registry. Neither transfer nor publishing was triggered.

Independent Cloud Shell readback after push: mirroredImages0, vmCount0,
diskCount0, reservedIpCount0. No cloud resource mutation was performed during
this push/CI task. This local documentation addition is intentionally uncommitted
and unpushed. Ignored `.deploy-test-3h3/` retains sanitized CI receipts/logs.

Result: **PUSH AND STANDARD CI VERIFIED; FIRST TRANSFER ACCEPTANCE PENDING**.
TemporaryGITHUB_TOKEN four-source reads, direct Google OIDC exchange and actual
exact-index preservation remain unexecuted. These require separate approval for
the enable gate and one manual transfer run at the approved workflow revision.
No VM creation is implied or authorized by passing CI.

## Phase 3H.3A.2 — first approved private image transfer (2026-10-25)

**TRANSFER_VERIFIED — all four images**, with post-run gate disabled and verified
after the user's GitHub reauthentication (see below). Exactly one manual dispatch,
no retries, source rebuilds, GHCR republishing or deployment.

- Workflow revision: `a66b690a770f94732da89444fcdc2d8e1181a3a6` on main.
- Application image revision: `7d39f98d19874dc97a133ab2e5c0190950d74e04`.
- [Actual run40169363865](https://github.com/ragrats1403/clipforge/actions/runs/40169363865):
  SUCCESS, created06:31:04UTC, finished06:32:45UTC, **1m41s** total
  (14:31:04–14:32:45Asia/Shanghai). Transfer job1m36s.
- The browser dispatch selected main and entered only the approved full SHA.
  Total workflow executions verified as1. No other workflow was dispatched.
- Source-to-destination manifest:
  `infrastructure/releases/staging-7d39f98.gar-transfer.json` (local, uncommitted).
  The original source lock/evidence remains untouched.

### Actual authentication and integrity evidence

All four Packages API checks passed using ephemeral GITHUB_TOKEN, confirming
correct identities/private visibility. REST association remained INCONCLUSIVE
because repository was omitted; existing reviewed manual association evidence
was validated by the unchanged release policy. Source manifest/config reads
by locked digest all passed; no anonymous/PAT fallback.

Direct Google WIF authentication and Google registry login passed with the
configured provider. Runtime workflow requested contents:read, packages:read,
id-token:write. Logged token fields were masked. No service account, JSON key,
new IAM grant or provider change. The scoped writer was sufficient.

`skopeo copy --all --preserve-digests` succeeded for all four. Exact raw destination
OCI indexes were hashed against locked source digests, read independently by
digest, and matched their source AMD64 child. Source image config architecture,
OS and approved revision/source labels were verified. No representation conversion
was accepted. Google inventory independently showed the same four tagged indexes,
each with its expected AMD64 and attestation manifests (12versions total).

| Image | Source and destination OCI index digest (identical) | Google manifest-referenced bytes | Result |
|---|---|---:|---|
| clip-web | `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946` | 99,680,898 | PASS |
| clip-api | `sha256:6a993a1990f9845885b6c6da63c1768adc89a89d8c090fd2304971a6f094b6d6` | 321,697,022 | PASS |
| clip-worker | `sha256:c92c98595d69312c8fbd360fb7fc28d504b83ac1dd7a8aa89d29c9440e131931` | 481,895,297 | PASS |
| clip-migrate | `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2` | 186,942,637 | PASS |

Every destination uses prefix
`us-central1-docker.pkg.dev/inspiring-tower-423517-i6/clipforge-staging-images/`
and its component name, addressed by the exact digest above. Only tag is the
application commit SHA. All are PRIVATE under the existing repository IAM;
immutable-tag protection remains true. No unexpected image names/latest tags.

Sizes are Google's per-image sum of AMD64 and attestation manifest imageSizeBytes,
not unpacked Docker sizes or deduplicated billing storage. Repository describe
reported **845.048MB** stored after shared-layer deduplication. This differs from
summing image references; do not charge/count shared blobs repeatedly. At the
documented storage rate, still below the$2/month planning ceiling. Provider billing
can lag. Current FreeTrial banner remained$300.00credit/90days; no Paidupgrade.

The hosted receipt artifact12589102319 was downloaded read-only and its ZIP hash
matched GitHub's `e3c97457ba5f3d16b1fca48a35f5fe4c77159ccd1bf912e3d33a0260b7e33dd7`.
Job logs show registry auth-file cleanup success and Google action removal of
the temporary gha-creds file. Only the sanitized receipt was uploaded as an
artifact; no credential file. Gitleaks found no secrets in the completed log.
Receipt scan flagged generic-api-key on line20: the known non-secret
`clip-api:<full application commit SHA>` tag, verified against the source lock;
scanner rules were not weakened. The final normalized manifest separates tag
from image identity. No credentials were written to tracked repository files.

### Post-run authorization gate and remaining deployment gates

Only `GAR_TRANSFER_ENABLED` was added/enabled with value true. Original GHCR
variables/actor policies were untouched. After success, false was entered and
Update variable submitted, but GitHub displayed **Confirm access** requiring
fresh user authentication. An asynchronous handoff asked the user to complete
that directly in the browser; no password/code was requested in chat.
The user completed confirmation. Subsequent GitHub settings readback verified
**GAR_TRANSFER_ENABLED=false**, saved. No other variable was changed.
No additional workflow execution is authorized regardless of the gate state.

Final cloud readback: zero VMs, zero disks, zero reserved IPs, and no
workflow has Compute permissions or operations. No Compose deployment, model
loading, database work, Stripe operation, MFA change or IAM expansion.
The transfer and post-run gate closure are verified. Runtime SA/VM provisioning,
hostnames/TLS, secureSMTP, backups,
memory/CPU measurements and application deployment acceptance remain separately
authorized phases. A successful mirror does not prove runtime readiness.

Local files changed this step: this document and the new GARtransfer manifest.
Earlier `docs/PHASE_3H_2B.md` edits are preserved untouched. No commit or push.
Nonblocking hosted warning: pinned checkout/setup-node/upload-artifact actions
target Node20 and are forced onto Node24 by GitHub; run succeeded. Upgrade their
pins only in a separately reviewed maintenance change.
