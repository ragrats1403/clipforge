# Security S2A — CI parity and finalized-upload integrity

Date: 2026-10-28 (Asia/Shanghai). Base:
`9f2920162cd1902cb7cd078989af2b8aa20890dd`, successful hosted
[S1 CI](https://github.com/ragrats1403/clipforge/actions/runs/40656421455).
S1 remains source-validated and undeployed. This report covers local remediation,
not a cloud or public release. No historical recovery was reopened.

## Exact S1 count reconciliation

The counts were not equivalent selections:

| Evidence | Command/selection | Tests |
|---|---|---:|
| S1 local JSON report | `vitest run tests/unit`, ignoring historical audit snapshots | 647 |
| S1 hosted job log | `pnpm test`, repository maintained tests excluding integration/E2E | 618 |
| Local-only file | `tests/unit/semantic-telemetry.test.ts`, then untracked | 34 |
| Additional hosted root test | `tests/composition-engine.test.ts`, outside tests/unit | 5 |

**647 - 34 + 5 = 618.** Per-file log/JSON comparison found those two file
differences and no changed count in common files. This was not a provider skip,
dependency failure, platform conditional or test assertion difference. S1 CI used
Ubuntu 24.04; local verification used Windows. Both configured Node 24.10.0 and
pnpm 11.19.0, with the same frozen lockfile. No dependency change is made in S2A.

The preserved offline parser and its 34 tests are promoted into the focused local
CI-parity commit without changing their contents. They use synthetic measurements
and temporary files; they do not recover original diagnostics or invoke inference.
`vitest.config.ts` explicitly includes `tests/**/*.test.ts` and
`tests/**/*.spec.ts`, preventing repository-root ignored audit copies from being
collected. Existing integration/E2E CLI exclusions remain; integration still uses
the guarded dedicated harness. Local maintained validation now uses **pnpm test**,
the same command as CI, including the root composition tests. No workflow changes
or artificial count-inflation assertions are needed.

`tests/unit/test-discovery.test.ts` checks these include/exclude boundaries and
the local/CI command contract. Actual `vitest list --filesOnly --json` output is
retained and compared with the final reviewed Git test manifest before commit.
Remote execution of S2A is unverified; no push is authorized.

## Confirmed finding and trust boundaries

Original SEC-08 in `docs/SECURITY_AUDIT_BASELINE.md` is preserved. Evidence in
`apps/api/src/media.service.ts` previously checked HEAD size/type on a key that
remained the target of an unexpired signed PUT. `workers/jobs/src/media-services.ts`
later read that key without an accepted object identity, and HASH_SOURCE could
overwrite a prior stored SHA-256 during retry. A same-owner PUT replacement could
therefore change bytes between validation and consumption. This did not establish
a cross-workspace authorization bypass.

Boundaries now enforced:

1. **Workspace -> upload:** existing active membership/write-role check and
   server-generated key/asset UUID remain; the caller cannot select a storage key.
2. **Upload -> acceptance:** finalize rechecks ownership and locks the VideoAsset
   row. It requires a complete visible object, exact declared bytes/type, and an
   ETag. Missing/incomplete/wrong-length objects cannot enqueue ingestion.
3. **Mutable key -> private accepted key:** conditional server-side CopyObject
   with CopySourceIfMatch writes a fresh, server-only `/finalized/<uuid>` key.
   HEAD of the copy must match size/type and supply its own ETag. The existing PUT
   URL is never a capability for that new key. This is an object copy in local S3
   tests, not a Compute Engine snapshot or new cloud resource.
4. **Accepted record -> durable worker:** key/ETag/bytes/type are stored in the
   existing ProcessingJob.input as versioned `sourceIdentity` v1, in the same
   transaction as the canonical key, job and outbox. No Prisma migration needed.
5. **Storage -> parser:** worker verifies the persisted identity and HEAD, uses
   conditional GET, checks returned ETag/length and actual streamed bytes, then
   checks SHA-256 before probing or rendering. A new attempt must match an existing
   SHA-256 rather than overwrite it. Scratch files do not become trusted on partial
   reads or failed hashes.
6. **Artifact/download -> caller:** existing workspace authorization and exact
   method/key signatures remain. Accepted source URLs use the private copied key;
   changing an old PUT's path to that key invalidates its signature. No unsigned
   or cross-workspace access is introduced.

## Exact changes and preserved contracts

### API finalization

`apps/api/src/media.service.ts` (`createUpload`, `finalize`): serializes competing
finalizers before storage work. Exactly one accepted snapshot/job/outbox is
committed. Losing callers return the same canonical job. Original transitions
PENDING_UPLOAD -> UPLOADED -> INSPECTING remain inside that transaction, and
finalization never grants READY before worker validation. A never-finalized invalid
state fails instead of returning false idempotent success. Idempotent retries can
complete the existing ACTIVE-only usage settlement; credit deduction rules and
ledger implementation are untouched.

A missing snapshot capability/ETag returns `UPLOAD_IDENTITY_UNAVAILABLE` (503);
ordinary source changes during copy return `UPLOAD_OBJECT_CHANGED` (409). There
is no fallback to the browser-writable key. Storage/transaction failure leaves
the asset unaccepted, permitting a normal retry. No arbitrary entitlement or
database row is manually created by remediation.

### Storage and cryptographic metadata

`packages/storage/src/index.ts`: additive ETag metadata, optional `freezeUpload`
provider capability and optional bounded-read constraints. The S3 implementation
supports conditional source copy and conditional GET. Missing/replaced objects
under an accepted read map to a safe integrity rejection; transient failures retain
normal retry classification. The stream checks actual bytes, optional SHA-256,
and cancellation, removes partial output on failed materialization, and never
buffers an entire uploaded video.

`packages/shared/src/index.ts`: optional lower-case 64-character `sha256` upload
declaration, plus strict finalizedUploadIdentitySchema v1. Existing upload clients
without a declaration remain supported. When present, the declaration is signed
as a required `x-amz-checksum-sha256` header, returned in requiredHeaders, stored in
the existing nullable VideoAsset.sha256 field, and independently checked by the
worker before parsing. Invalid/mismatched declared checksums cannot reach READY.

**Important distinction:** INSPECTING/finalize acknowledgment is not a claim that
media or its SHA has been verified. With no caller declaration, the first worker
SHA-256 becomes authoritative before parsing/READY. With a declaration, it is an
assertion until verified. Existing browser UI still omits that optional field;
S2A does not claim it proves which original local file a customer intended.

ETag is a storage concurrency token, **not** a claimed SHA-256 or collision-proof
digest. CopySourceIfMatch rejects normal source races; SHA-256 establishes the
canonical processing identity. Application-private unique keys protect against
browser capabilities, not an operator with bucket-wide write credentials.

### Worker and URL-import producer

`workers/jobs/src/media-services.ts`: revalidates identity even when earlier stages
succeeded on another attempt; checks bytes/hash before every fresh materialization;
retains account/workspace/job claim fencing. Integrity failure rejects the asset,
with no parser or output acceptance. Stored hashes cannot silently change during
restart/retry. Retry limits and stage progression are unchanged.

The full suite exposed a second producer in
`workers/jobs/src/url-import-services.ts`: its MEDIA_INGESTION handoff originally
contained only assetId. It now binds HEAD identity after its server-owned upload
and passes the same v1 input to normal ingestion. The downloaded SHA-256 already
stored by the URL worker is independently verified on consumption. This preserves
legitimate S1-protected URL ingestion without a missing-identity bypass. Existing
queue event names and IDs-only outbox payloads are unchanged.

No authentication/MFA/S1 throttle, SSRF, Stripe, ledger, SMTP/Mailpit, model,
release manifest or cloud configuration changes are made.

## Provider limits and deployment gates

- Local CI uses pinned Silo in a disposable stack. Actual tests prove conditional
  copy, stale source rejection, required signed checksum headers, conditional reads
  and private object/signature enforcement on that server. They do not establish
  those capabilities on an arbitrary S3-compatible replacement or on cloud runtime.
- Initial testing proved that putting only the checksum in a presigned query was
  not sufficient on this provider. The implementation requires the signed header;
  real valid and invalid header/body tests pass. No transport success is inferred
  from a generated URL alone.
- This is **not storage WORM/Object Lock** and does not enable bucket versioning or
  remove existing privileged storage writers. No absolute immutable-version claim
  is made. A stronger requirement needs separately reviewed bucket capabilities,
  permissions and possibly schema/version tracking; it is not silently simulated.
- API copy is bounded to the configured single-copy range (maximum 5 GiB) and runs
  under the existing database transaction deadline. No timeout was increased.
  Largest-file copy latency and concurrent large-file performance are unverified.
  A slow/failed transaction must fail closed; validate this before deployment,
  or separately design a durable asynchronous acceptance stage if needed.
- A crash/copy followed by rollback can leave an unreferenced private object.
  Original upload bytes also persist until authorized lifecycle/maintenance removes
  them. No unsafe deletion is added to an uncertain commit outcome. Temporary
  storage headroom, retention and orphan cleanup require operational verification;
  do not count only the canonical object's bytes as total physical storage usage.
- Legacy pending ingestion jobs without v1 sourceIdentity fail closed. Do not
  invent their accepted identity or mutate existing records. Review/drain or
  recover such jobs under separate authorization before coordinated API/Worker
  deployment. Do not run new workers against an unreviewed legacy queue or claim
  mixed-version rolling compatibility from these tests.
- The signed PUT is still an upload capability until expiry and is not a
  storage-ingress byte quota. Incorrect/oversized pending bytes cannot be finalized
  or processed, but can consume temporary storage before rejection/cleanup.
  Provider-side ingress/lifecycle limits belong in the separately reviewed resource
  controls; do not claim S2A solves every upload-storage abuse path.
- Current browser uploads remain backward compatible. Optional checksum clients
  must send requiredHeaders; browser CORS acceptance of that additional header
  needs environment-specific verification. No CORS/cloud storage setting changed.

## Regression evidence

- Initial storage/real-media integration: **11/11 passed**, 24.31s.
- Initial dedicated integrity run: **8 passed, 3 failed**. It exposed unenforced
  query checksum placement, an incorrect broad-prefix/slash-filter snapshot-count
  assertion, and generic classification of conditional-read failure on restart.
  The header requirement and error normalization were corrected; snapshot counting
  now targets the accepted key's exact finalized prefix. Security assertions for
  wrong bytes, job uniqueness and stored SHA preservation were retained.
- Focused corrected run: **25/25 passed**, 26.32s: 14 upload-integrity,
  5 storage-compatibility and 6 existing real FFmpeg ingestion/recovery tests.
- Storage unit tests: **6/6 passed**, including overlong/short streams, wrong
  SHA/ETag, correct chunked SHA reading and mandatory signed checksum header.
- First broad suite: **191 passed, 1 failed, 10 intentional skips**, 466.13s.
  The URL-import test timed out because its legacy-shaped internal handoff was
  rejected; source inspection confirmed the missing identity. The producer was
  corrected, not the worker guard or its security assertions.
- Corrected handoff + integrity run: **17/17 passed**, 20.17s, including all three
  URL-import cases and 14 integrity cases. A further explicit post-HEAD/pre-GET
  replacement case was then added for the final broad run.

The new integrity file uses real isolated PostgreSQL and S3 storage, with explicitly
mocked media tools for byte-race cases. Existing media-ingestion and URL-import
integration suites use actual FFmpeg. Do not describe the mocked tool fixtures as
new real-video rendering acceptance. Tests cover missing/partial uploads, length,
checksum, duplicate/concurrent finalize, foreign workspace, altered capabilities,
copy race, replacement after HEAD, transient read retry and restarted hash fencing.

Final full integration rerun: **193 passed, 0 failed, 10 intentional provider
skips (203 tests, 35 files: 31 passed/4 skipped)**, 367.43s. All 15 dedicated
upload-integrity cases ran, including post-HEAD replacement, plus existing S1
throttling/MFA/SSRF, media, billing, queue/database isolation and private-mail tests.
No unhandled rejection or new provider opt-in was reported. No schema changed.

Final maintained validation (sequential after integration):

| Check | Actual result |
|---|---|
| `pnpm test --reporter=json --outputFile=...` | **660 passed, 0 failed, 0 skipped**, 49 files; 55.947s JSON start-to-last-test interval |
| Actual `vitest list --filesOnly --json` vs reviewed Git test manifest | **49/49 exact path match**, no missing/extra maintained files |
| `pnpm typecheck` | PASS, all maintained workspaces |
| `pnpm lint` | PASS, zero warnings |
| `pnpm db:validate` | PASS; unchanged schema, no canonical DB connection |
| `pnpm build` | PASS; Web, API, Worker and shared package application builds |
| Exact staged-diff Gitleaks, scope and whitespace checks | PASS; receipts retained |

The expected maintained count is now explainable: hosted S1 618 + the 34 preserved
parser tests + 2 discovery tests + 6 bounded-storage unit cases = 660. This is not
new hosted evidence: S2A was not pushed and no remote workflow ran. After both local
commits, the actual discovered file list is compared again with tracked test paths,
so no maintained test depends on an untracked local-only helper/file.

Real-provider opt-in skips remain the same ten integration cases. No unexpected
skip, suite failure or unhandled rejection remains in the final run. Production
build emitted the existing baseline-browser-mapping freshness notice; no automatic
dependency update was performed. No browser E2E, Docker image build or cloud
runtime check was executed or claimed.

Owned ephemeral `clip-security-s2a` containers/network were removed after testing.
Existing staging/development containers and volumes were left intact. All 19
pre-existing inventoried file contents remain byte-identical; the two parser paths
are deliberately promoted unchanged rather than lost or silently excluded.

All database tests use the existing disposable runner/file-clone allowlist and
the owned `clip-security-s2a` Compose project with ephemeral storage and separate
queues. No canonical clip_platform or staging database/volume is touched.
No schema file or migration is changed. Existing migrations are applied only to
new disposable integration templates.

## Remaining security work and release impact

Public beta remains **NOT READY**. No newly demonstrated P0 is established here.
Separate high-priority work remains: malicious-media FFmpeg/FFprobe protocol,
filesystem, egress and resource isolation; actual dependency advisory applicability
and compatible parent upgrades; and browser CSP/security/no-store policy. Prioritize
reachable high-severity dependency/media exposure over cosmetic header changes.
Do not infer that signing a private key or passing unit tests proves a parser is
sandboxed. Those changes are not included in S2A.

API and Worker images need rebuilding for these storage/shared/producer/consumer
changes. Web has no changed runtime import and current upload request remains
valid; migrate has unchanged schema/dependencies. No images are built, published,
transferred or deployed by this task; production application builds are separate
validation. Recommend one reviewed consolidated security release after the
remaining selected security fixes and deployment gates, including S1 plus S2A,
with per-image source/digest evidence and preserved rollback images. No release
lock is changed prematurely, and no further milestone begins automatically.

## Exact file manifest and local commits

CI parity (four paths):

- `vitest.config.ts`
- `scripts/summarize-semantic-telemetry.mjs` (existing untracked work, unchanged)
- `tests/unit/semantic-telemetry.test.ts` (existing untracked work, unchanged)
- `tests/unit/test-discovery.test.ts` (new)

Upload integrity (ten paths):

- `apps/api/src/media.service.ts`
- `packages/shared/src/index.ts`
- `packages/storage/src/index.ts`
- `workers/jobs/src/media-services.ts`
- `workers/jobs/src/url-import-services.ts`
- `tests/integration/storage-compatibility.test.ts`
- `tests/integration/upload-integrity.test.ts` (new)
- `tests/integration/url-import.test.ts`
- `tests/unit/storage-integrity.test.ts` (new)
- `docs/SECURITY_REMEDIATION_S2A.md` (new)

CI-parity local commit:
`2616716fc8f1d2c8cffb1e2c18fa7cb32cdcd86c` (four paths above).
The second local commit contains the ten integrity/report paths; its full SHA is
recorded in the final receipt/report instead of embedding a self-referential hash.
Commits are prepared only after successful final validation. No push or extra
historical-work commit is authorized.
Prior uncommitted S1/cloud documents, release receipts and diagnosis remain
preserved. Ignored S2A logs, discovery manifests, scans and preservation receipts
are under `.deploy-test-security-s2a/` and are not part of these commits.


## Approved push and hosted CI verification — 2026-10-28

Both reviewed commits were pushed normally, without rewriting history:
`2616716fc8f1d2c8cffb1e2c18fa7cb32cdcd86c` followed by
`9c379bc7891208bcd335a2b999120154f1f650da`. Authenticated GitHub REST
confirmed the repository PRIVATE before and after the push. Local and remote
`main` match the latter full SHA. Parent relationships match approved remote base
`9f2920162cd1902cb7cd078989af2b8aa20890dd`; exactly the 14 paths in the
manifest above were included. All 19 original inventoried file hashes still match,
including the two deliberately promoted parser files. Existing unrelated dirty
work remains preserved. Final two-commit Gitleaks scan covered 54.30 KB with no
leaks; `git diff --check <base> HEAD` passed. No third commit was created.

Hosted workflow: [CI run 40665935741](https://github.com/ragrats1403/clipforge/actions/runs/40665935741),
standard push event, attempt 1, **SUCCESS**. Run started 09:39:22 UTC and completed
09:46:09 UTC: **6m47s**. Validate job ran 09:39:26–09:46:08 UTC (**6m42s**).
The workflow used Ubuntu 24.04, Node 24.10.0, lockfile installation and job-owned
disposable Compose resources. Cleanup completed successfully.

| Hosted check | Actual result |
|---|---|
| Prisma generation / validation | PASS |
| TypeScript / ESLint | PASS / PASS |
| Maintained unit suite (`pnpm test`) | **660 passed, 0 failed, 0 skipped; 49/49 files**, 17.44s |
| Unit discovery path parity | Exact 49-path match against reviewed tracked manifest; no missing/extra paths |
| Full isolated integration suite (`pnpm test:integration`) | **193 passed, 0 failed, 10 intentional skips; 35 files (31 passed/4 wholly skipped)**, 226.91s |
| Production applications and shared packages (`pnpm build`) | PASS: Web, API, Worker and shared packages |
| Unhandled rejection/error markers in complete hosted job log | **0** |

Hosted dedicated coverage includes upload integrity **15/15**, storage compatibility
**5/5**, bounded-storage unit **6/6**, discovery **2/2**, retained telemetry parser
**34/34**, URL-import integration **3/3**, media-ingestion **6/6**, security
concurrency **22/22**, authentication-abuse **9/9**, auth integration **7/7**, MFA
**2/2**, GHCR release-policy unit **44/44** and registry-transfer unit **18/18**.
Other maintained authentication, SSRF, billing, isolation, staging and release-lock
regressions ran within the complete unfiltered maintained suites. These are source
and deterministic test results, not fresh cloud/browser/real-provider acceptance.

The ten intentional skips are semantic-ranking real provider (2), transcription
real provider (2), reframe real provider (4), final-selection real provider (1),
and the provider-opt-in reframe case (1). No unexpected skips or suite failures
were found. The earlier count discrepancy is reconciled: 647 local minus 34
then-local-only parser cases plus 5 maintained root cases = 618 previously hosted;
618 + 34 promoted + 2 discovery + 6 storage = 660 now hosted. Actual Linux output
lists exactly the same 49 paths as the final Windows discovery manifest; ignored
historical audit snapshots were not collected. No failing assertions were removed.

### Release impact and preserved cloud state

Dependency inspection confirms API and Worker import changed shared/storage
packages and changed service/producer/consumer code; their Dockerfiles deploy
those compiled runtime packages. **Rebuild clip-api and clip-worker** in a future
separately approved release. Web depends only on Next/React and has no changed
runtime import; migrate deploys unchanged database schema/tooling. **Retain Web
and migrate digests** for this scope. Full-source Docker build contexts alone do
not imply every runtime image needs replacement. Current verified mixed GHCR/GAR
release locks and rollback receipts are unchanged. **S1 and S2A are source-tested,
NOT DEPLOYED**. No image build/publication/transfer or deployment was triggered.

Read-only Google Console verification at 09:40:35 UTC confirmed staging VM
`clipforge-staging`, zone `us-central1-a`, instance ID `1495688738560510510`,
**Stopped (TERMINATED)**. Its original named boot disk remains attached: **100 GB,
Standard persistent disk, Keep disk**. No Start/SSH/cloud mutation occurred.
No database, Stripe, MFA policy, IAM, networking or staging-volume changes occurred.
Historical benchmark recovery remains closed INCONCLUSIVE.

Remaining limitations above still apply: finalized private key is not WORM;
legacy ingestion jobs without v1 identity fail closed; large-copy transaction
latency/concurrency, orphan/pending-object cleanup and storage headroom require
separate review; optional checksum-header browser CORS has not been exercised.
No newly demonstrated P0 is established. High-priority open findings remain
untrusted-media parser protocol/filesystem/egress/resource isolation and production
dependency advisory applicability/compatible upgrades; browser CSP/no-store policy
and wider image/OS/AI scanning remain outstanding. Public beta is **NOT READY**.

Evidence retained locally (ignored): `remote-ci-status.json`,
`remote-job-122740295704.log`, `remote-unit-paths.json`, `remote-inventory.json`,
`cloud-readonly-receipt.json`, `prepush-gitleaks.json` under
`.deploy-test-security-s2a/`. Commands: exact commit/parent/path/hash verification;
`git diff --check 9f2920162cd1902cb7cd078989af2b8aa20890dd HEAD`;
Gitleaks over that base-to-HEAD range; `git push origin main`;
`git ls-remote origin refs/heads/main`; authenticated read-only GitHub run/job/log
retrieval and exact unit-path reconciliation. Credentials were kept in memory,
not saved or printed. This report append is **local and uncommitted/unpushed**.
Only `docs/SECURITY_REMEDIATION_S2A.md` was modified after the approved push;
ignored verification helpers/receipts are not release source. No S2B work begun.
