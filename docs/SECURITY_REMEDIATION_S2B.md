# Security S2B: media process controls and dependency triage

Date: 2026-10-29 (Asia/Shanghai). Base `9c379bc7891208bcd335a2b999120154f1f650da`.
Local changes only. S1/S2A remain undeployed. No cloud or registry operation,
model loading, canonical database access or historical recovery is authorized.

## Findings and scope

Reviewed SECURITY_AUDIT_BASELINE.md, SECURITY_REMEDIATION_S1.md and
SECURITY_REMEDIATION_S2A.md before implementation. Preserved an inventory of all
18 existing dirty paths and their content hashes under ignored
`.deploy-test-security-s2b/prior-inventory.json`. Existing release locks are not
changed. The historical ranking benchmark remains INCONCLUSIVE and closed.

Confirmed issues in the original `packages/video-engine/src/index.ts:62-77`:
pre-aborted signals were missed; timeout/cancellation did not prevent a subsequent
code-zero exit from resolving; cancellation targeted the immediate child only;
stdout overflow lacked reliable escalation, stderr overflow did not terminate;
and parser subprocesses inherited all worker environment credentials.
At original lines 145-167 only FFprobe had a protocol whitelist (`file,pipe`).
FFmpeg proxy, thumbnail, frame extraction, audio extraction and render inputs had
no equivalent restriction. No shell interpolation was found: existing argument
arrays and shell:false are preserved.

### Locally implemented

- Shared `localMediaInputArgs` restricts input protocols to file and demuxers to
  mov,matroska,webm,flac. It rejects URI/protocol syntax, UNC/network-share paths,
  NUL, option-like names and parent traversal components before parser invocation.
  It is used by FFprobe, proxy/thumbnail/analysis-frame generation, transcription
  audio, clip rendering, final composition, enhanced composition and clip edits.
  Transcription alignment extraction uses the same helper, not a second policy.
- `process-runner.ts` retains shell:false and operator-controlled executable paths.
  Subprocess environment is allowlisted to executable lookup, OS/temp, locale and
  font configuration variables; application DB, session/MFA, Stripe, storage and
  other arbitrary environment values are not inherited. This does not prevent a
  compromised parser reading worker configuration files or process memory.
- Reject before spawn on an already-aborted signal and recheck after registration.
  Record timeout/cancellation/output exhaustion as failure regardless of exit code.
  Both stdout and stderr are captured with per-stream byte limits and trigger
  bounded termination on overflow. Remove timers/listeners on terminal events.
- POSIX children run in dedicated process groups with TERM then one-second KILL
  escalation. Kill remaining group members when the parent closes. Worker-wide
  shutdown abort sends force termination without relying on a later timer.
  Windows uses fixed numeric-PID arguments to trusted System32 taskkill /T /F,
  without a command shell. These are lifecycle controls, not a security sandbox.

Input compatibility is explicitly narrowed: advertised MP4/QuickTime and WebM
uploads, server-rendered MP4, and generated FLAC are supported. HLS/DASH/concat,
image-sequence manifests, pipe/data/network inputs and other demuxers are rejected
even if disguised with a video MIME type. Legitimate direct URL imports must
download a supported self-contained video first; playlists were never advertised
upload types. Codec algorithms, prompts, model profiles, credit rules, retries,
durable states and schemas/migrations are unchanged.

### All affected execution paths

| Path | Boundary / result |
|---|---|
| video-engine probeMedia | Local input policy plus bounded runner; metadata validation remains |
| generateProxy / generateThumbnail / extractAnalysisFrames | Same input policy; no direct external resource input |
| extractTranscriptionAudio / transcription-alignment.ts | Same input policy, generated FLAC remains supported |
| buildClipRenderArgs / renderClip | Same policy; existing output byte cap and validators retained |
| buildFinalCompositionArgs | Used by ordinary and enhanced composition; same policy |
| buildClipEditRenderArgs | Same policy; existing caption/trim/crop contracts retained |
| Worker version/health probes | Shared runner, fixed version arguments, no user executable selection |
| Media/URL ingest and later render/transcription scratch | Existing unique attempt directories and finally cleanup; existing hash/lease fences preserved |

## Remaining boundary: architecture approval required

Media isolation remains PARTIAL. Protocol/demuxer allowlists are parser options,
not syscall isolation. No arbitrary file-read exploit or native-code execution
was demonstrated, but successful exploitation of FFmpeg/FFprobe would still run
as the worker UID, with its readable filesystem and private service connectivity.
Generated subtitle files and output paths are server-owned scratch paths, not
untrusted shell strings; filter escaping is not an OS sandbox.

The existing worker image runs non-root under tini, has no Docker socket mount,
and Compose does not request privileged mode or host devices/network. The Google
overlay gives the worker 1536 MiB and 3 CPUs, one replica; that is a shared worker
cgroup, not a per-parser bound. Base production Compose has no such resource caps.
Existing process deadlines, upload byte/duration/dimension checks, signed-object
identity and hash verification remain. Output -fs limits cover clip/composition
outputs, not aggregate scratch usage. Named scratch volumes have no hard quota;
finally cleanup cannot execute on SIGKILL/host failure. No claim of bounded parser
heap, aggregate temporary storage or complete malicious-media containment is made.

Proposed separate design (NOT implemented): an unprivileged parser executor on a
clean read-only filesystem, with only one job's read-only input and quota-limited
output/scratch, no application credentials, no Docker socket, no network, dropped
capabilities/no-new-privileges, syscall policy and explicit cgroup CPU/RAM/PID limits.
The trusted orchestrator materializes/hash-verifies inputs, submits fixed typed
operations and validates/hash-verifies results before persistence. It keeps DB,
storage, leases and credit decisions outside the executor. Forced termination
must fence the attempt, discard partial output and preserve normal retry limits.
Select the executor/sandbox mechanism after a reviewed ADR and compatibility tests;
do not put a Docker socket into the worker to implement it. Do not deny networking
to the entire existing worker: it legitimately needs DB/Redis/storage/AI services.
No additional container or deployment privilege is introduced in S2B.

## Dependency triage decisions

Fresh production audit is retained locally. No automatic upgrade or override is
applied. The 112 advisory records are 112 distinct GHSA IDs across 19 packages,
not 112 demonstrated exploits. Package inclusion below follows current manifests,
lock graph and Docker deploy instructions, not an exported SBOM of existing images.
All records were returned by --prod; a Prisma chain named dev is not automatically
excluded from production peer packaging.

| Package / installed version | Dependency and expected image impact | Reachability and recommended action |
|---|---|---|
| next 16.0.7 | Direct Web runtime | App Router request parsing is active; RSC DoS is plausibly reachable before app auth. Review compatible Next/React upgrade with full MFA/admin/creator and Linux build tests. No use-server/use-cache, next/image, custom server, rewrites or i18n use found; feature-specific advisories remain conditional. Default optimizer endpoint still needs verification. Windows-only RCE does not apply to Linux cloud hosting. |
| fast-xml-parser 5.2.5 | Transitive AWS SDK XML response parser; API/Worker | Storage endpoint is operator-controlled, not a user URL; uploaded media bytes are not S3 XML. Malicious storage replies remain a boundary. Upgrade compatible AWS SDK parents and test Silo copy/read conditions, checksum, signing, failure mapping; no XSS sink proven. |
| zod 4.1.11 | Direct shared/config/AI/video; API/Worker | Untrusted API/model arrays reach validation; HTTP limits alone do not prove memory safety. Shared validator update needs separate approval plus invalid-array, auth, billing and model schema regressions. |
| nodemailer 7.0.10 | Direct Worker | Registered recipient addresses reach addressparser. Fixed template interface exposes no raw message, arbitrary attachment, OAuth2 or SMTP options. Parser DoS plausible; other advisory features conditional. Upgrade needs separate approval for auth-recovery delivery and notification/retry compatibility. |
| body-parser 2.3.0 | Transitive Express; API | Nest body/rawBody parsing active, request-facing. Coordinate Nest/Express update; malformed body/type/size, auth and Stripe signature tests. |
| multer 2.0.2 | Transitive Nest Express adapter; API | No multipart controller/FileInterceptor/MulterModule found. Upload is direct to S3. Invocation not established; review parent update and malformed multipart behavior rather than dismissing installation. |
| path-to-regexp 8.2.0 | Transitive Nest/Express; API | Patterns are server-owned, request matching active; untrusted pattern compilation not shown. Coordinate parent update and all route/admin/Stripe guards. |
| qs 6.16.0 | Transitive Express; API | Query/urlencoded parsing plausible; effective parser settings and triggers unverified. Parent update plus nested input/limit/auth callback tests. |
| @nestjs/core 11.1.6 | Direct API runtime | Active request framework; advisory-specific prerequisites require review. Compatible core/common/platform/swagger update crosses auth/billing boundary: separate approval and regressions. |
| file-type 21.0.0 | Transitive Nest common; API | No ParseFilePipe/file-type upload invocation found; media uses FFprobe. Review parent update and upload/API validation. |
| js-yaml 4.1.0 | Transitive Swagger; API | Generated server-owned schemas, no user YAML input found. Review Swagger parent update; OpenAPI and auth regressions. |
| lodash 4.17.21 | Transitive Swagger; API | User-controlled path/merge keys reaching vulnerable methods not shown. Review Swagger parent update and schema generation; no blind override. |
| deepmerge-ts 7.1.5 | Prisma config/tool peer graph; API/Worker/Migrate packaging review | No untrusted Prisma config input. Production audit includes peer tooling; exact image payload requires SBOM. Prisma update/pruning needs separate database approval and migration/adapter regressions. |
| fast-uri 3.1.8 | Prisma dev/streams/ajv peer tool graph; packaging review | App does not launch Prisma dev service. Name dev is not proof absence. Same database approval and packaging tests. |
| mysql2 3.15.3 | Prisma tool graph; packaging review | App explicitly uses PostgreSQL adapter; no MySQL connection/server in observed config. Separate Prisma/database upgrade review; do not remove migration tools silently. |
| postcss 8.4.31 | Next CSS/build graph; Web payload needs SBOM | Repository-owned CSS, no user CSS endpoint found. Handle with approved Next parent update and CSS/caption/browser/build checks. |
| source-map-js 1.2.1 | Next/PostCSS build graph; Web payload needs SBOM | No untrusted source-map ingestion found. Audit reports patch 1.2.2; prefer compatible Next/PostCSS parent review over isolated override; test maps/build output. Lower reachable risk than RSC DoS. |
| sharp 0.34.5 | Optional native Next image package; Web trace needs SBOM | No next/image component found; default optimizer route remains unverified. Conditional findings, not dismissed. Approved Next/sharp upgrade needs Linux native/preview/optimizer compatibility tests. |
| uuid 9.0.1 | Transitive BullMQ; API/Worker | Library generates queue IDs; untrusted conversion/comparison call not shown. Parent update requires lease/retry/duplicate/credit tests; no queue semantic change here. |

No safe, justified dependency upgrade is included: request-facing framework/shared
validator/email/Prisma upgrades cross authentication, media or database contracts
requiring separate approval. Lower-exposure build-tool patches are deferred to
that coordinated parent review rather than producing a misleading partial clean
audit. This is triage, not dependency remediation completion.

Primary references checked: [FFmpeg protocol options](https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/doc/protocols.texi),
[Next App Router DoS](https://github.com/advisories/GHSA-mwv6-3258-q52c),
[XML parser entity encoding](https://github.com/advisories/GHSA-m7jm-9gc2-mpf2),
[Zod collection memory exhaustion](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5),
[Nodemailer address parser](https://github.com/advisories/GHSA-rcmh-qjqh-p98v).
No exploit payload was executed. All individual advisory IDs, installed versions,
patch ranges and routes from the audit are enumerated below; patched ranges are
registry-reported availability, not versions installed or compatibility-tested.

## Validation evidence and execution environment

Commands were run locally and sequentially for resource-intensive stages. No
remote CI, browser acceptance, container-image build or cloud validation is
claimed. Native FFmpeg and FFprobe report 9.0.2 (Gyan Windows build). Production
Debian FFmpeg/native decoder compatibility and complete malicious-media isolation
still need validation in a separately approved release.

| Executed check | Result |
|---|---|
| Initial media/render/edit/composition unit selection | 22 passed, 4 files |
| Initial process-supervisor selection | 20 passed; credential-environment regression subsequently added |
| Focused real-media integration selection | 29 passed, 4 files; 65.46s |
| Full isolated integration suite | **198 passed, 0 failed, 10 intentional provider skips**, 36 files (32 passed/4 wholly skipped), 389.08s |
| Complete maintained unit suite | **681 passed, 0 failed, 0 skipped**, 50 files, 85.08s; includes final 21 process tests |
| Linux supervisor acceptance | 1 compound Node test passed, 0 skipped; 2.049s; process groups/escalation, pre-abort, both output limits, descendant heartbeat stopped, shutdown abort and stripped credential environment |
| Disposable and local-staging Compose configuration | Both `config --quiet` passed; safe example environment only |

Linux supervisor verification used the already cached local node:24-alpine image
by its recorded immutable local image ID, Node **24.22.0**, not the project's
24.10.0 CI pin. No image was pulled or published. Test container had no network,
read-only root/input, 64 MiB tmpfs, 256 MiB RAM, one CPU, 64 PID cap, no capabilities
and no-new-privileges; it was automatically removed. Those test-container controls
are **not installed on the deployed worker**. The full maintained suites ran on
Windows; no full Linux suite is claimed. Source supervisor bytes were copied
verbatim read-only for the Linux test. Telemetry is acceptance of lifecycle code,
not proof of FFmpeg memory safety or a complete sandbox.

Full integration includes S1 abuse/SSRF, S2A upload integrity (15), storage
compatibility (5), media ingestion (6), new parser tests (5), URL import, rendering,
composition/edit/captions, worker lease/retry/cancellation, billing and MFA/security
concurrency regressions. Malformed-media rejection now explicitly checks empty
attempt scratch after failure. Output and declared/downloaded-byte bounds are
tested; parser memory/CPU exhaustion and hard scratch quotas remain architectural
gaps, not passing tests. File protocol/path/manifest tests are not general OS
filesystem authorization tests. The benign HLS fixture only targets a local
counter server and confirms zero fetches; concat references only disposable media.

Intentional skips remain: real semantic provider (2), transcription provider (2),
reframe provider (4), final-selection provider (1), optional reframe case (1).
No unexpected skip, suite failure or unhandled-rejection marker appeared in full
unit/integration logs. No real AI inference, Stripe purchase or privileged account
operation was performed.

The four original development dependency containers were stopped only after user
authorization, preserving all volumes. Disposable project `clip-security-s2b`
used CI Compose tmpfs services and existing allowlisted per-run/per-file database
isolation. Its four containers/network were removed afterward. Original
infrastructure-postgres/redis/minio/mailpit containers were restarted and all
reported healthy. Existing local-staging containers remained running, unchanged.
No canonical database queries or destructive cleanup targeted their persistence.

## Release impact and separate approvals

Rebuild **clip-api and clip-worker**: both deploy the changed video-engine package;
Worker also contains the alignment producer change. **Web and Migrate can retain
their existing digests** for this S2B source scope. No dependency manifest, lockfile,
Prisma schema, migration, Dockerfile, Compose or release-lock change is included.
Future dependency work may require additional Web/API/Worker/Migrate rebuilds as
specified per package; that work is not silently folded into this commit.

Existing GHCR/GAR release and rollback records remain unchanged. No cloud API or
console operation was performed; the last verified staging VM state remains
TERMINATED, not a newly polled cloud observation. No start, deployment, IAM,
networking, model configuration, billing, MFA policy or database changes occurred.
Consolidated public security release is **not cleared** by S2B. Parser execution
isolation and reachable dependency high/critical risk require separate approval.
No new working P0 exploit was established. Browser policy findings and image/OS/
AI dependency scanning remain outside this remediation.

Classification: **Media isolation PARTIAL; dependency remediation PARTIAL;
public beta NOT READY**. Regression and final local commit evidence follow after
validation completes. Request separate approval for pushing and for the broader
dependency/sandbox work; no push is performed here.

Exact reviewed changes (one media-controls commit, including triage/report; no
dependency-fix commit without an upgrade):

- packages/video-engine/src/index.ts
- packages/video-engine/src/process-runner.ts (new)
- workers/jobs/src/transcription-alignment.ts
- tests/unit/media-process.test.ts (new)
- tests/integration/media-process-security.test.ts (new)
- tests/integration/media-ingestion.test.ts
- docs/SECURITY_REMEDIATION_S2B.md (new)

Ignored evidence lives only under `.deploy-test-security-s2b/`: preservation
inventory, audit JSON, generated advisory ledger helper, Linux fixture/copied
supervisor, image ID, test/config/build logs and final scan/scope receipts. These
are not staged. Prior uncommitted cloud/security documents and transfer receipts
remain separate review work and are not included in this commit.

### Final validation and commit preparation

The sequential validation command completed with exit 0: `pnpm test`,
`pnpm typecheck`, `pnpm lint`, `pnpm db:validate`, `pnpm build`. TypeScript passed
all workspaces; ESLint passed with zero warnings; Prisma reported valid unchanged
schema; Web/API/Worker/shared-package production application builds passed.
The existing baseline-browser-mapping freshness notice is not a test failure;
no automatic dependency refresh was performed. Docker image builds were not run.
Both full test logs contain zero unhandled rejection/error markers.

Focused commands: `pnpm exec vitest run tests/unit/media.test.ts
tests/unit/rendering.test.ts tests/composition-engine.test.ts
tests/unit/clip-edit.test.ts`; `pnpm exec vitest run tests/unit/media-process.test.ts`;
`pnpm test:integration tests/integration/media-process-security.test.ts
tests/integration/media-ingestion.test.ts tests/integration/upload-integrity.test.ts
tests/integration/url-import.test.ts`; then unfiltered `pnpm test:integration`.
Disposable CI Compose and production+local-staging Compose `config --quiet`
validated with safe templates (no canonical credentials). The fresh dependency
audit exit 1 represents remaining advisories, not a clean scan.

Current source anchors: `packages/video-engine/src/index.ts:132` (shared local
input policy), `packages/video-engine/src/process-runner.ts:6` (environment),
`:21` (spawn), `:24` (tree termination), `:43` (shutdown), `:60` (failure wins
over zero exit), `workers/jobs/src/transcription-alignment.ts:29` (audio reuse).
Tests are the three test paths in the reviewed manifest above. No maintainability
or historical test exclusion is introduced.

Cached Linux image ID used only for the local supervisor test:
`sha256:44fce696f38ba8c987c4db89954051000bbd05ffd8d8659ba15ed4a8602e937f`,
linux/amd64. No deployed image identity was replaced by this test image.

**Regression coverage: READY for the implemented controls**, with the untested
OS/native sandbox, hard per-parser resource limits, full Linux/production-image
media compatibility, malicious-media fuzzing and existing provider skips explicitly
excluded from that conclusion. Media isolation/dependencies remain PARTIAL and
public beta NOT READY. No dependency-fix commit is warranted in this task.
The local commit SHA is recorded in the final receipt/report to avoid a
self-referential commit hash. Final scope/hash, staged Gitleaks and diff checks
must pass before commit. No push is authorized by this preparation.

## Complete advisory ledger

Production audit severity distribution: {'moderate': 52, 'high': 46, 'critical': 5, 'low': 9}.
Fresh IDs match the preserved prior audit. Package-level exposure, mitigation, required tests and image impact above apply to each row; advisory-specific feature preconditions still need verification.

### @nestjs/core (11.1.6)

Observed route: `apps__api>@nestjs/core`. 3 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) | moderate | `>=11.1.18` | @nestjs/core Improperly Neutralizes Special Elements in Output Used by a Downstream Component ('Injection') |

### body-parser (2.3.0)

Observed route: `apps__api>@nestjs/core>@nestjs/platform-express>express>body-parser`. 3 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) | high | `>=2.4.0` | body-parser vulnerable to Denial of Service via trailing bytes after a compressed request body |

### deepmerge-ts (7.1.5)

Observed route: `packages__database>@prisma/client>prisma>@prisma/config>deepmerge-ts`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | high | `>=8.0.0` | DeepmergeTS has stack exhaustion when merging recursive object graphs |

### fast-uri (3.1.8)

Observed route: `packages__database>@prisma/client>prisma>@prisma/dev>@prisma/streams-local>ajv>fast-uri`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp) | low | `>=3.1.9` | fast-uri vulnerable to scheme injection via an unescaped first-segment colon in suffix references |
| [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg) | moderate | `>=3.1.9` | fast-uri vulnerable to URI scheme spoofing via percent-encoded scheme decoding |
| [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr) | moderate | `>=3.1.9` | fast-uri vulnerable to host confusion via unchecked WHATWG host canonicalization |
| [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h) | low | `>=3.1.9` | fast-uri vulnerable to improper path equivalence in relative reference normalization |

### fast-xml-parser (5.2.5)

Observed route: `packages__storage>@aws-sdk/client-s3>@aws-sdk/core>@aws-sdk/xml-builder>fast-xml-parser`. 42 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-37qj-frw5-hhjh](https://github.com/advisories/GHSA-37qj-frw5-hhjh) | high | `>=5.3.4` | fast-xml-parser has RangeError DoS Numeric Entities Bug |
| [GHSA-8gc5-j5rx-235r](https://github.com/advisories/GHSA-8gc5-j5rx-235r) | high | `>=5.5.6` | fast-xml-parser affected by numeric entity expansion bypassing all entity expansion limits (incomplete fix for CVE-2026-26278) |
| [GHSA-fj3w-jwp8-x2g3](https://github.com/advisories/GHSA-fj3w-jwp8-x2g3) | low | `>=5.3.8` | fast-xml-parser has stack overflow in XMLBuilder with preserveOrder |
| [GHSA-gh4j-gqv2-49f6](https://github.com/advisories/GHSA-gh4j-gqv2-49f6) | moderate | `>=5.7.0` | fast-xml-parser XMLBuilder: XML Comment and CDATA Injection via Unescaped Delimiters |
| [GHSA-jmr7-xgp7-cmfj](https://github.com/advisories/GHSA-jmr7-xgp7-cmfj) | high | `>=5.3.6` | fast-xml-parser affected by DoS through entity expansion in DOCTYPE (no expansion limit) |
| [GHSA-jp2q-39xq-3w4g](https://github.com/advisories/GHSA-jp2q-39xq-3w4g) | moderate | `>=5.5.7` | Entity Expansion Limits Bypassed When Set to Zero Due to JavaScript Falsy Evaluation in fast-xml-parser |
| [GHSA-m7jm-9gc2-mpf2](https://github.com/advisories/GHSA-m7jm-9gc2-mpf2) | critical | `>=5.3.5` | fast-xml-parser has an entity encoding bypass via regex injection in DOCTYPE entity names |

### file-type (21.0.0)

Observed route: `apps__api>@nestjs/common>file-type`. 9 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-5v7r-6r5c-r473](https://github.com/advisories/GHSA-5v7r-6r5c-r473) | moderate | `>=21.3.1` | file-type affected by infinite loop in ASF parser on malformed input with zero-size sub-header |
| [GHSA-j47w-4g3g-c36v](https://github.com/advisories/GHSA-j47w-4g3g-c36v) | moderate | `>=21.3.2` | file-type: ZIP Decompression Bomb DoS via [Content_Types].xml entry |

### js-yaml (4.1.0)

Observed route: `apps__api>@nestjs/swagger>js-yaml`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) | high | `>=4.3.2` | js-yaml: maxTotalMergeKeys does not limit CPU use for empty merge sources |
| [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m) | high | `>=4.3.0` | js-yaml: YAML merge-key chains can force quadratic CPU consumption |
| [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) | high | `>=4.3.1` | JS-YAML: Quadratic CPU consumption in !!omap resolution (3.x and 4.x) â€” CVE-2026-59870 fix not backported |
| [GHSA-h67p-54hq-rp68](https://github.com/advisories/GHSA-h67p-54hq-rp68) | moderate | `>=4.1.2` | JS-YAML: Quadratic-complexity DoS in merge key handling via repeated aliases |
| [GHSA-mh29-5h37-fv8m](https://github.com/advisories/GHSA-mh29-5h37-fv8m) | moderate | `>=4.1.1` | js-yaml has prototype pollution in merge (<<) |

### lodash (4.17.21)

Observed route: `apps__api>@nestjs/swagger>lodash`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-f23m-r3pf-42rh](https://github.com/advisories/GHSA-f23m-r3pf-42rh) | moderate | `>=4.17.24` | lodash vulnerable to Prototype Pollution via array path bypass in `_.unset` and `_.omit` |
| [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) | high | `>=4.17.24` | lodash vulnerable to Code Injection via `_.template` imports key names |
| [GHSA-xxjr-mmjv-4gpg](https://github.com/advisories/GHSA-xxjr-mmjv-4gpg) | moderate | `>=4.17.23` | Lodash has Prototype Pollution Vulnerability in `_.unset` and `_.omit` functions |

### multer (2.0.2)

Observed route: `apps__api>@nestjs/core>@nestjs/platform-express>multer`. 3 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-3p4h-7m6x-2hcm](https://github.com/advisories/GHSA-3p4h-7m6x-2hcm) | moderate | `>=2.2.0` | Multer vulnerable to Denial of Service via incomplete cleanup of aborted uploads |
| [GHSA-535w-7cp7-47q4](https://github.com/advisories/GHSA-535w-7cp7-47q4) | high | `>=2.3.0` | multer vulnerable to Denial of Service via oversized array index in field names |
| [GHSA-5528-5vmv-3xc2](https://github.com/advisories/GHSA-5528-5vmv-3xc2) | high | `>=2.1.1` | Multer Vulnerable to Denial of Service via Uncontrolled Recursion |
| [GHSA-72gw-mp4g-v24j](https://github.com/advisories/GHSA-72gw-mp4g-v24j) | high | `>=2.2.0` | Multer vulnerable to Denial of Service via deeply nested field names |
| [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) | high | `>=2.5.0` | multer vulnerable to Denial of Service via a pending asynchronous fileFilter after request teardown |
| [GHSA-qvfw-j98x-7q72](https://github.com/advisories/GHSA-qvfw-j98x-7q72) | low | `>=2.3.0` | multer vulnerable to file size limit bypass via async fileFilter race condition |
| [GHSA-v52c-386h-88mc](https://github.com/advisories/GHSA-v52c-386h-88mc) | high | `>=2.1.0` | Multer vulnerable to Denial of Service via resource exhaustion |
| [GHSA-wc9g-mqfw-jrwm](https://github.com/advisories/GHSA-wc9g-mqfw-jrwm) | high | `>=2.3.0` | multer vulnerable to Denial of Service via crafted multipart field names |
| [GHSA-xf7r-hgr6-v32p](https://github.com/advisories/GHSA-xf7r-hgr6-v32p) | high | `>=2.1.0` | Multer vulnerable to Denial of Service via incomplete cleanup |

### mysql2 (3.15.3)

Observed route: `packages__database>@prisma/client>prisma>mysql2`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-3f6p-5ww8-9rcr](https://github.com/advisories/GHSA-3f6p-5ww8-9rcr) | high | `>=3.22.0` | MySQL2: Auth Plugin Downgrade to mysql_clear_password Leaks Plaintext Credentials |
| [GHSA-rgwj-5xj2-c3m3](https://github.com/advisories/GHSA-rgwj-5xj2-c3m3) | moderate | `>=3.23.1` | MySQL2: Unbounded zlib inflate in compressed MySQL protocol handler allows decompression-bomb DoS |

### next (16.0.7)

Observed route: `apps__web>next`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | critical | `>=16.4.1` | Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used |
| [GHSA-267c-6grr-h53f](https://github.com/advisories/GHSA-267c-6grr-h53f) | high | `>=16.2.5` | Next.js has a Middleware / Proxy bypass in App Router applications via segment-prefetch routes |
| [GHSA-26hh-7cqf-hhc6](https://github.com/advisories/GHSA-26hh-7cqf-hhc6) | high | `>=16.2.6` | Next.js has a Middleware / Proxy bypass in App Router applications via segment-prefetch routes - Incomplete Fix Follow-Up |
| [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4) | critical | `>=16.3.3` | Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used |
| [GHSA-36qx-fr4f-26g5](https://github.com/advisories/GHSA-36qx-fr4f-26g5) | high | `>=16.2.5` | Next.js has a Middleware / Proxy bypass in Pages Router applications using i18n |
| [GHSA-39w2-rjm5-chcv](https://github.com/advisories/GHSA-39w2-rjm5-chcv) | low | `>=16.3.8` | Next.js has information disclosure in development server's Model Context Protocol endpoint |
| [GHSA-3g8h-86w9-wvmq](https://github.com/advisories/GHSA-3g8h-86w9-wvmq) | low | `>=16.2.5` | Next.js's Middleware / Proxy redirects can be cache-poisoned |
| [GHSA-3x4c-7xq6-9pq8](https://github.com/advisories/GHSA-3x4c-7xq6-9pq8) | moderate | `>=16.1.7` | Next.js: Unbounded next/image disk cache growth can exhaust storage |
| [GHSA-4633-3j49-mh5q](https://github.com/advisories/GHSA-4633-3j49-mh5q) | moderate | `>=16.2.11` | Next.js: Cache confusion of response bodies for requests with bodies containing invalid UTF-8 byte sequences |
| [GHSA-492v-c6pp-mqqv](https://github.com/advisories/GHSA-492v-c6pp-mqqv) | high | `>=16.2.5` | Next.js has a Middleware / Proxy bypass through dynamic route parameter injection |
| [GHSA-4c39-4ccg-62r3](https://github.com/advisories/GHSA-4c39-4ccg-62r3) | moderate | `>=16.2.11` | Next.js: Unbounded Server Action payload in Edge runtime |
| [GHSA-4jqv-mc3x-m676](https://github.com/advisories/GHSA-4jqv-mc3x-m676) | moderate | `>=16.3.8` | Next.js has cache poisoning of SSG and ISR pages in self-hosted applications |
| [GHSA-5f7q-jpqc-wp7h](https://github.com/advisories/GHSA-5f7q-jpqc-wp7h) | moderate | `>=16.1.5` | Next.js has Unbounded Memory Consumption via PPR Resume Endpoint |
| [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) | critical | `>=16.4.1` | Next.js: Unauthenticated Remote Code Execution in `use cache` functions returning typed arrays |
| [GHSA-68g3-v927-f742](https://github.com/advisories/GHSA-68g3-v927-f742) | moderate | `>=16.2.11` | Next.js: Cache confusion of response bodies for requests with bodies |
| [GHSA-6gpp-xcg3-4w24](https://github.com/advisories/GHSA-6gpp-xcg3-4w24) | high | `>=16.2.11` | Next.js: Middleware / Proxy bypass in App Router applications using Turbopack and single locale |
| [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x) | high | `>=16.2.11` | Next.js: Server-Side Request Forgery in Server Actions on custom servers |
| [GHSA-8h8q-6873-q5fj](https://github.com/advisories/GHSA-8h8q-6873-q5fj) | high | `>=16.2.5` | Next.js Vulnerable to Denial of Service with Server Components |
| [GHSA-955p-x3mx-jcvp](https://github.com/advisories/GHSA-955p-x3mx-jcvp) | moderate | `>=16.2.11` | Next.js: Unauthenticated disclosure of internal Server Function endpoints |
| [GHSA-9g9p-9gw9-jx7f](https://github.com/advisories/GHSA-9g9p-9gw9-jx7f) | moderate | `>=16.1.5` | Next.js self-hosted applications vulnerable to DoS via Image Optimizer remotePatterns configuration |
| [GHSA-c4j6-fc7j-m34r](https://github.com/advisories/GHSA-c4j6-fc7j-m34r) | high | `>=16.2.5` | Next.js vulnerable to server-side request forgery in applications using WebSocket upgrades |
| [GHSA-cjq9-62q9-8jv4](https://github.com/advisories/GHSA-cjq9-62q9-8jv4) | high | `>=16.3.8` | Next.js has Server-Side Request Forgery in Image Optimization |
| [GHSA-f87g-xv8r-7p7x](https://github.com/advisories/GHSA-f87g-xv8r-7p7x) | moderate | `>=16.3.8` | Next.js has information disclosure in App Router metadata image routes via dynamicParams bypass |
| [GHSA-ffhc-5mcf-pf4q](https://github.com/advisories/GHSA-ffhc-5mcf-pf4q) | moderate | `>=16.2.5` | Next.js vulnerable to cross-site scripting in App Router applications using CSP nonces |
| [GHSA-ggv3-7p47-pfv8](https://github.com/advisories/GHSA-ggv3-7p47-pfv8) | moderate | `>=16.1.7` | Next.js: HTTP request smuggling in rewrites |
| [GHSA-gx5p-jg67-6x7h](https://github.com/advisories/GHSA-gx5p-jg67-6x7h) | moderate | `>=16.2.5` | Next.js has cross-site scripting in beforeInteractive scripts with untrusted input |
| [GHSA-h25m-26qc-wcjf](https://github.com/advisories/GHSA-h25m-26qc-wcjf) | high | `>=16.0.11` | Next.js HTTP request deserialization can lead to DoS when using insecure React Server Components |
| [GHSA-h27x-g6w4-24gq](https://github.com/advisories/GHSA-h27x-g6w4-24gq) | moderate | `>=16.1.7` | Next.js: Unbounded postponed resume buffering can lead to DoS |
| [GHSA-h64f-5h5j-jqjh](https://github.com/advisories/GHSA-h64f-5h5j-jqjh) | moderate | `>=16.2.5` | Next.js has a Denial of Service in the Image Optimization API |
| [GHSA-jcc7-9wpm-mj36](https://github.com/advisories/GHSA-jcc7-9wpm-mj36) | low | `>=16.1.7` | Next.js: null origin can bypass dev HMR websocket CSRF checks |
| [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj) | high | `>=16.2.11` | Next.js: Denial of Service in App Router using Server Actions |
| [GHSA-mcj8-r9mp-w47p](https://github.com/advisories/GHSA-mcj8-r9mp-w47p) | moderate | `>=16.3.8` | Next.js has cache poisoning in SSG/ISR rendering that leads to cross-user content substitution and persistent denial of service |
| [GHSA-mg66-mrh9-m8jx](https://github.com/advisories/GHSA-mg66-mrh9-m8jx) | high | `>=16.2.5` | Next.js vulnerable to Denial of Service via connection exhaustion in applications using Cache Components |
| [GHSA-mq59-m269-xvcx](https://github.com/advisories/GHSA-mq59-m269-xvcx) | moderate | `>=16.1.7` | Next.js: null origin can bypass Server Actions CSRF checks |
| [GHSA-mwv6-3258-q52c](https://github.com/advisories/GHSA-mwv6-3258-q52c) | high | `>=16.0.9` | Next Vulnerable to Denial of Service with Server Components |
| [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) | critical | `>=16.3.3` | Next.js: Unauthenticated Remote Code Execution on windows-hosted servers |
| [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r) | high | `>=16.4.1` | Next.js: Denial of Service in App Router using Server Actions |
| [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4) | high | `>=16.2.11` | Next.js: Server-Side Request Forgery in rewrites via attacker-controlled destination hostname |
| [GHSA-q4gf-8mx6-v5v3](https://github.com/advisories/GHSA-q4gf-8mx6-v5v3) | high | `>=16.2.3` | Next.js has a Denial of Service with Server Components |
| [GHSA-q8wf-6r8g-63ch](https://github.com/advisories/GHSA-q8wf-6r8g-63ch) | moderate | `>=16.2.11` | Next.js: Denial of Service in the Image Optimization API using SVGs |
| [GHSA-vfv6-92ff-j949](https://github.com/advisories/GHSA-vfv6-92ff-j949) | low | `>=16.2.5` | Next.js vulnerable to cache poisoning via collisions in React Server Component cache-busting |
| [GHSA-w37m-7fhw-fmv9](https://github.com/advisories/GHSA-w37m-7fhw-fmv9) | moderate | `>=16.0.9` | Next Server Actions Source Code Exposure |
| [GHSA-wfc6-r584-vfw7](https://github.com/advisories/GHSA-wfc6-r584-vfw7) | moderate | `>=16.2.5` | Next.js vulnerable to cache poisoning in React Server Component responses |

### nodemailer (7.0.10)

Observed route: `workers__jobs>nodemailer`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-268h-hp4c-crq3](https://github.com/advisories/GHSA-268h-hp4c-crq3) | moderate | `>=8.0.9` | Nodemailer: CRLF injection in Nodemailer List-* header comments allows arbitrary message header injection |
| [GHSA-2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2) | high | `>=9.1.0` | Nodemailer: Quadratic (O(nÂ²)) time complexity in addressparser allows remote denial of service via a crafted address list |
| [GHSA-39m8-27wv-hr27](https://github.com/advisories/GHSA-39m8-27wv-hr27) | moderate | `>=10.0.10` | Nodemailer: Quadratic (O(n^2)) DKIM header unfolding lets a large folded header cause remote denial of service during signing |
| [GHSA-4ffr-jq9g-5ffx](https://github.com/advisories/GHSA-4ffr-jq9g-5ffx) | moderate | `>=10.0.13` | Nodemailer: Quadratic backtracking in SMTP AUTH mechanism detection regexes allows pre-auth remote denial of service |
| [GHSA-4g23-2xm8-66gc](https://github.com/advisories/GHSA-4g23-2xm8-66gc) | moderate | `>=10.0.10` | Nodemailer: Quadratic (O(n^2)) SMTP client reply parsing lets a malicious server or MITM cause a pre-auth remote denial of service |
| [GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v) | moderate | `>=10.0.2` | Nodemailer: Process-global DNS cache reuses TLS `servername` across transports, enabling cross-tenant SMTP credential disclosure |
| [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h) | moderate | `>=10.1.4` | Nodemailer: A ">" inside a quoted local part ends an angle-addr early in addressparser, delivering to a domain the header does not name |
| [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8) | moderate | `>=10.1.4` | Nodemailer: A nested comment ends early in addressparser, releasing the rest of the comment as a recipient |
| [GHSA-8m3c-c648-2xjj](https://github.com/advisories/GHSA-8m3c-c648-2xjj) | moderate | `>=9.1.1` | Nodemailer: resolveContent() on a MailMessage bypasses disableFileAccess/disableUrlAccess when called with the legacy signature |
| [GHSA-8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq) | moderate | `>=10.0.2` | Nodemailer: Nested structured recipient arrays bypass the parser depth limit and cause stack exhaustion DoS |
| [GHSA-c7w3-x93f-qmm8](https://github.com/advisories/GHSA-c7w3-x93f-qmm8) | low | `>=8.0.4` | Nodemailer has SMTP command injection due to unsanitized `envelope.size` parameter |
| [GHSA-cc9r-2j5m-2m83](https://github.com/advisories/GHSA-cc9r-2j5m-2m83) | moderate | `>=9.1.0` | Nodemailer: Recipient-domain validation bypass via RFC 5322 comment mis-parsing leads to email delivery to an attacker-controlled domain |
| [GHSA-g73g-hqqh-jr95](https://github.com/advisories/GHSA-g73g-hqqh-jr95) | moderate | `>=10.0.13` | Nodemailer: RFC 5322 comment inside an angle-bracket address is never stripped |
| [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w) | moderate | `>=10.1.4` | Nodemailer: A ";" inside a quoted string or comment ends an address group early in addressparser, turning display text into a recipient |
| [GHSA-p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f) | high | `>=9.0.1` | Nodemailer: Message-level raw option bypasses disableFileAccess/disableUrlAccess, enabling arbitrary file read and full-response SSRF in the delivered message |
| [GHSA-r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2) | high | `>=8.0.8` | Nodemailer: Improper TLS Certificate Validation in OAuth2 Token Fetch Enables Credential Interception |
| [GHSA-rcmh-qjqh-p98v](https://github.com/advisories/GHSA-rcmh-qjqh-p98v) | high | `>=7.0.11` | Nodemailerâ€™s addressparser is vulnerable to DoS caused by recursive calls |
| [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j) | high | `>=10.0.6` | Nodemailer: Quadratic backtracking in the addressparser free-text fallback allows remote denial of service |
| [GHSA-vvjj-xcjg-gr5g](https://github.com/advisories/GHSA-vvjj-xcjg-gr5g) | moderate | `>=8.0.5` | Nodemailer Vulnerable to SMTP Command Injection via CRLF in Transport name Option (EHLO/HELO) |
| [GHSA-wmmp-3585-3rmp](https://github.com/advisories/GHSA-wmmp-3585-3rmp) | moderate | `>=9.1.0` | Nodemailer: IDN/Punycode domain allow-list bypass leads to email delivery to an attacker-controlled domain |
| [GHSA-wqvq-jvpq-h66f](https://github.com/advisories/GHSA-wqvq-jvpq-h66f) | moderate | `>=8.0.9` | Nodemailer jsonTransport bypasses disableFileAccess and disableUrlAccess during message normalization |

### path-to-regexp (8.2.0)

Observed route: `apps__api>@nestjs/core>@nestjs/platform-express>express>router>path-to-regexp`. 10 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-27v5-c462-wpq7](https://github.com/advisories/GHSA-27v5-c462-wpq7) | moderate | `>=8.4.0` | path-to-regexp vulnerable to Regular Expression Denial of Service via multiple wildcards |
| [GHSA-j3q9-mxjg-w52f](https://github.com/advisories/GHSA-j3q9-mxjg-w52f) | high | `>=8.4.0` | path-to-regexp vulnerable to Denial of Service via sequential optional groups |

### postcss (8.4.31)

Observed route: `apps__web>next>postcss`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q) | high | `>=8.5.12` | PostCSS: Arbitrary file read and information disclosure via attacker-controlled sourceMappingURL in CSS comments |
| [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) | moderate | `>=8.5.23` | PostCSS: incomplete fix of GHSA-6g55-p6wh-862q â€” attacker-controlled sourceMappingURL reads arbitrary .map files when `from` is unset |
| [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) | moderate | `>=8.5.10` | PostCSS has XSS via Unescaped </style> in its CSS Stringify Output |
| [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) | high | `>=8.5.18` | PostCSS: Path Traversal in Previous Source Map Auto-Loading (sourceMappingURL) leads to Arbitrary .map File Disclosure |

### qs (6.16.0)

Observed route: `apps__api>@nestjs/core>@nestjs/platform-express>express>body-parser>qs`. 6 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw) | moderate | `>=6.16.1` | qs : qs.stringify with arrayFormat 'comma' throws an uncaught TypeError on array elements carrying a non-callable own toString (DoS) |

### sharp (0.34.5)

Observed route: `apps__web>next>sharp`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj) | high | `>=0.35.0` | sharp inherited vulnerabilities in libvips: CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591 |
| [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c) | high | `>=0.35.4` | sharp: Vulnerabilities in libheif: GHSA-g89c-p67h-r497 and GHSA-2jg2-4ch7-h545 |
| [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) | high | `>=0.35.5` | sharp : Vulnerability in librsvg dependency CVE-2026-96889 |

### source-map-js (1.2.1)

Observed route: `apps__web>next>postcss>source-map-js`. 1 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | high | `>=1.2.2` | source-map-js allows event-loop denial of service through indexed source-map section offsets |

### uuid (9.0.1)

Observed route: `packages__queue>bullmq>uuid`. 2 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) | moderate | `>=11.1.1` | uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided |

### zod (4.1.11)

Observed route: `packages__ai-engine>zod`. 4 distinct route(s); complete path lists retained in ignored audit JSON.

| GHSA ID | Severity | Registry-reported patched range | Advisory |
|---|---|---|---|
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | `>=4.6.6` | Zod can exhaust memory while validating oversized constrained collections |
