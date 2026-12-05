# Security remediation S1 â€” authentication abuse and SSRF

Date: 2026-10-28, Asia/Shanghai. Local implementation only, based on
`9ff656bf016e9a1db8bf3b8afa428a8898c8ac9f` and the preserved
`docs/SECURITY_AUDIT_BASELINE.md`. Original historical findings remain unchanged.
SEC-01, SEC-02 and SEC-03 are the scoped targets. The audit did not establish an
exploitable P0 requiring emergency expansion into dependencies or media sandboxing.

**Locally fixed, not deployed.** Existing GHCR/GAR images do not contain these
changes. No publication, transfer, cloud operation or push is authorized here.
The historical benchmark stays INCONCLUSIVE and permanently closed; original
diagnosis/receipts, release manifests and prior uncommitted documents are preserved.

## Authentication changes (SEC-01/02)

The previous limiter used a combined IP/identity counter and separate INCR/EXPIRE.
Changing either dimension bypassed that pair's allowance; interrupted expiry could
leave an indefinite counter. Replacement confirmation lacked verification limits.

`apps/api/src/auth-rate-limit.ts` provides one shared Redis Lua transaction:

1. Check independent account, network and operation-global budgets.
2. If any budget is exhausted, reject without charging other dimensions or
   extending any valid window. A non-expiring exhausted counter is given a bounded
   TTL as fail-safe repair. There is no permanent account lock or sliding lockout.
3. On admission, increment and establish bounded PEXPIRE atomically. Repair a
   missing TTL on an admitted counter. All dimensions use one Redis hash slot.
4. Hash identities/IPs. The namespace uses database host/name, independent of
   credentials, to share limits across API instances while separating disposable
   integration databases. No raw email, IP or token appears in Redis keys/errors.
   API instances must use the same canonical database host/name and shared Redis
   logical database; differing aliases are not an isolation mechanism to deploy.
5. Fail closed with sanitized 503 `AUTH_RATE_LIMIT_UNAVAILABLE` on backend error,
   malformed result or a two-second backend deadline. 429 retains `RATE_LIMITED`
   with a consistent non-sensitive message. A late Redis result cannot authorize
   an already failed request; a queued command may conservatively consume budget.

Budgets (fixed windows; these count successful and failed attempts):

| Operation | Account/identity budget | Network budget | Global budget |
|---|---|---|---|
| Login/register | Existing AUTH_RATE_LIMIT_MAX_ATTEMPTS/window | max(20, account attempts Ã— 5) | max(500, account attempts Ã— 100) |
| Reset request, verification resend and token confirmations | Existing ACCOUNT_ACTION_RATE_LIMIT settings | Same formulas | Same formulas |
| TOTP enrollment/verification, recovery verification, step-up, replacement confirmation | Existing MFA_RATE_LIMIT settings, shared verification budget | Same formulas | Same formulas |
| Enrollment/replacement preparation | 5 requests/300s plus one/30s account cooldown | 25/300s | 500/300s |

Preparation cooldowns are separate from verification budgets; requesting another
pending secret cannot reset guess counters. Existing encrypted factor remains
active until a successful atomic replacement. Redis state lives outside rollback
of a failed database transaction. Wrong-code failure auditing remains intact.
Concurrent preparation now admits exactly one request within the cooldown,
replacing the previous last-writer-wins preparation behavior. This is an explicit
security contract tightening; HTTP success schemas, mandatory MFA, session
rotation/revocation and expiry semantics are unchanged.

Endpoints reviewed:

- Password login and admin login share AuthService and the same login budget.
- Registration, reset requests and verification resends use the shared limiter.
- Email-verification and password-reset confirmations now receive the server's
  request IP and have token-identity, network and global limits before mutations.
  Invalid tokens can vary identity but cannot bypass network/global budgets.
- Initial enrollment and replacement preparation receive request IP and apply
  cooldown; confirmation, recovery-code login, TOTP login and step-up share
  account/network/global verification limits.
- Session restoration/read endpoints remain session-authorized and are not made
  dependent on Redis availability. Logout/revocation remains possible; no new
  authentication bypass or unnecessary general-purpose middleware was added.
- Recovery-code regeneration and broad session management still require existing
  single-use fresh step-up. General authenticated API/resource-abuse controls are
  not claimed complete by this batch.

Authentication errors are unchanged apart from bounded limiting/backend errors.
This does not fix existing registration enumeration (SEC-09), admin enrollment
assurance policy (SEC-10), password screening or idle session expiry (SEC-07).

## Trusted proxy boundary

Existing `main.ts` uses Express `request.ip`: proxy trust disabled by default,
exactly one hop when explicitly configured. Controllers do not read a raw
X-Forwarded-For/X-Real-IP value. `docs/PHASE_3F.md:74` requires controlled Caddy
ingress and prohibits direct API ingress when TRUST_PROXY=true.

Actual local Express-adapter tests verify disabled trust ignores forwarded headers
and one-hop trust ignores attacker-controlled leftmost chain entries. This does
not make arbitrary directly reachable proxies trustworthy: a caller able to reach
API directly with TRUST_PROXY=true could supply the rightmost forwarded address.
Account/global limits remain independent of that address. Preserve restricted
ingress and the rewriting proxy; live firewall/proxy behavior was not revalidated.
No cloud networking changes are part of S1.

## SSRF changes (SEC-03)

The actual arbitrary-media fetch path is MediaImportsService â†’ durable
UrlImportJobProcessor â†’ `downloadUrlToFile`. YouTube metadata uses a fixed
`https://www.googleapis.com/youtube/v3/videos` endpoint and extracted content ID;
TikTok/YouTube media downloads remain unsupported. Provider URLs do not become
arbitrary fetch destinations in those metadata paths. Operator-configured AI
endpoints are a separate trusted configuration boundary, not user URL imports.

`packages/shared/src/url-import.ts` now rejects non-global/special IPv4 ranges,
including documentation, benchmarking and deprecated relay ranges. IPv6 is
canonicalized, restricted to global unicast 2000::/3, and excludes special-use
2001::/23, documentation 2001:db8::/32 and 3fff::/20, and 6to4. Mapped IPv4,
translation, local, multicast, zone-scoped and invalid forms fail closed. Rejecting
all transition forms is intentional; supported ordinary public A/AAAA answers
remain valid. Future special-use allocation changes require policy maintenance.

At the actual request boundary (`workers/jobs/src/url-download.ts`):

- Bracketed IPv6 literals are inspected as addresses, not treated as DNS names.
- All DNS answers must match their claimed family and pass the same policy.
  A mixed public/private answer fails closed. Each redirect is normalized and
  re-resolved independently, including redirects to the same hostname.
- The connection lookup returns only the already-approved address; it supports
  both Node 24 single-address and `all:true` lookup callback contracts. No second
  system DNS lookup is allowed. The connected peer is checked against that address.
- Use a direct per-request core HTTP(S) agent (`agent:false`), not an inherited
  global/environment proxy. HTTPS retains Node certificate/SNI validation.
- Existing DNS/connect/read/total deadlines and streamed byte limits remain.
  Caller cancellation already in effect is honored; total-timeout errors before
  headers preserve REMOTE_TIMEOUT instead of being mislabeled connection failure.
- No user headers/cookies are forwarded; credential-bearing URLs remain rejected.

**Compatibility decision:** Public HTTP and HTTPS and valid explicit TCP ports
remain supported, as in the implemented Phase 3C direct-media product. Arbitrary
private destinations remain forbidden regardless of scheme/port. HTTPS-only or a
new port/domain allowlist would change supported ingestion and is not silently
introduced in S1. This supersedes the old design-only HTTPS/allowlist proposal for
this scoped implementation, not the requirement to review that policy before
public beta. HTTP source bytes are not transport-authenticated; prefer HTTPS.

Existing unit/integration/E2E DNS fixtures used documentation-range IPs as public
answers. Those mocked answers now use 8.8.8.8; actual sockets still explicitly
dial isolated loopback fixture servers. No external request or metadata probe is
made. The preexisting test-only dial injection remains inaccessible from request
input/environment. Node loopback, malformed URLs, redirects, literal encodings,
mixed DNS, timeouts and byte limits are tested deterministically.

## Validation evidence

Initial focused checks:

- Four focused unit files: 89/89 passed (before later proxy/lookup cases).
- Proxy/import/downloader checks: 79/79 passed at that intermediate point.
- Authentication/MFA/concurrency integration: 37/37 passed in four files,
  including real Redis Lua and 22 concurrency cases (70.70s Vitest duration).
- Additional downloader cases: 18/18 passed after correction of a missing helper
  declaration found immediately by its test and worker typecheck. The first run
  of that new helper test failed; it was not a production/security bypass.
- Typecheck and lint intermediate executions passed. Final suite evidence below
  supersedes these intermediate checkpoints.
- First broad integration run: 175 passed, 1 failed, 10 intentional provider skips,
  390.17s. Failure: the rotation stale-scan test immediately prepared a second
  replacement, now correctly rejected by the cooldown. The test retains its
  rotation/fencing assertions and waits via observable retry acceptance for the
  real 30-second window; it does not delete counters or disable the guard.
  The rerun passed all three key-rotation tests, including that race in 30.199s.

Final isolated integration: `pnpm test:integration` — **177 passed, 0 failed,
10 intentional provider skips (187 tests, 34 files: 30 passed/4 skipped)**,
392.26s. Skips: optional real final-selection (1), reframe-provider (4), semantic
provider (2), transcription provider (2), and one opt-in reframe case. No new skip
or unhandled rejection was reported. Final code included the bounded corrupt-TTL
repair and all nine S1 abuse tests. No paid/external provider was enabled.

Final remaining checks (sequential after integration):

| Command | Actual result |
|---|---|
| `pnpm exec vitest run tests/unit --exclude '**/.deploy-test-*/**' --reporter=json ...` | 647 passed, 0 failed, 0 skipped; 46 files, 69.471s JSON-measured interval |
| `pnpm typecheck` | PASS, all maintained workspaces |
| `pnpm lint` | PASS, zero warnings |
| `pnpm db:validate` | PASS, no schema change or database connection required |
| `pnpm build` | PASS, shared packages, Next.js Web, API and Worker |
| Gitleaks on each exact staged diff, redacted | PASS; initial authentication scan 59.81 KB, final receipts retained |
| Staged manifests and `git diff --check` | PASS; pre-existing CRLF conversion warnings are not whitespace failures |

No Playwright browser suite, Docker image build, remote CI, third-party service,
cloud runtime or live Stripe check was executed. These were not replaced with
synthetic passing claims. Windows Next build compatibility is not a new Linux
container acceptance result. Test logs/JSON retain exact results and the earlier
failed run. The final test/build process exited 0.

Only the owned ephemeral `clip-security-s1` stack was removed after validation;
its four containers and network were cleaned successfully. Existing development
and staging containers/volumes were preserved. An 18-file SHA-256 comparison
against the prior inventory found zero changes to pre-existing work.

No schema change or new dependency. Disposable integration database names are
runner-allowlisted, file-cloned and removed by the existing guarded harness.
Dedicated Compose project `clip-security-s1` uses ephemeral storage and loopback
ports; no canonical/staging database or mounted storage is used. Existing running
staging/development containers were not stopped/recreated. Their user-started
runtime activity is not represented as a new integrity verification by S1.

## Remaining findings and separate batches

SEC-04 media sandboxing remains high priority: test parser protocol/demuxer
restrictions and per-process egress/filesystem/resource isolation separately;
do not deny all networking for the entire durable worker without a design.
SEC-06 browser policies/no-store, SEC-07 idle timeout, SEC-08 immutable finalized
uploads, SEC-09 registration enumeration and SEC-10 admin assurance remain open.

Dependency advisory counts from the audit (112 entries, 5 critical/46 high) are
not upgraded or reclassified as fixed. Specific reachability review:

- Next 16.0.7 is the actual Web dependency. The Windows-only RCE advisory is not
  proof of Linux cloud exposure. No explicit `use cache` or next/image application
  imports were found in the Web source review, but that does not prove framework
  optimizer/RSC endpoints are unreachable. Default endpoint/configuration behavior
  and each advisory's preconditions need explicit review before public beta.
- fast-xml-parser 5.2.5 is transitive through AWS SDK. Installed S3 client calls
  `parseXmlBody`; AWS SDK xml-builder includes `xml-parser.js` importing that
  parser. Thus it is not merely an unused lock entry. This path processes object
  storage protocol responses, not arbitrary uploaded media as XML. Attacker control
  of an affected response/parser option or malicious storage service/MITM remains
  unproven. Review/update compatible SDK parents in a separate dependency batch.
- There is no newly demonstrated P0 exploit or permission to run exploit probes
  against deployed services. No image vulnerability scan or rebuild was executed.

Public beta remains NOT READY. Private staging compatibility is preserved in
source/configuration, subject to Redis availability and documented ingress policy;
no deployment/runtime compatibility is claimed from these local results.

## Release impact

API must rebuild for limiter/controllers/shared URL validation. Worker must
rebuild for shared validation and downloader changes. Web has no runtime import
of these changed server/shared modules and can retain its prior digest for S1;
migrate contains unchanged schema/database dependencies and can retain its digest.
Full application build validation is distinct from Docker image publication.
Existing release locks/digests are not edited to represent an undeployed fix.
Before rollout, provision no new resources: review source commits, authorize fresh
private API/Worker release separately, verify/transfer exact digests, then perform
authorized private staging smoke/security tests. Roll back application images if
necessary; no database rollback is involved.

## File manifest and commits

Authentication scope:

- `apps/api/src/auth-rate-limit.ts` (new)
- `apps/api/src/auth.service.ts`
- `apps/api/src/auth.controller.ts`
- `apps/api/src/mfa.service.ts`
- `tests/unit/auth-rate-limit.test.ts` (new)
- `tests/unit/auth-proxy.test.ts` (new)
- `tests/integration/auth-abuse.test.ts` (new)
- `tests/integration/security-concurrency.test.ts`
- `tests/integration/mfa-key-rotation.test.ts` (respect real request cooldown)

SSRF scope:

- `packages/shared/src/url-import.ts`
- `workers/jobs/src/url-download.ts`
- `tests/unit/url-import.test.ts`
- `tests/unit/url-download.test.ts`
- `tests/integration/url-import.test.ts`
- `tests/e2e/url-import-worker.ts` (fixture only; no browser run claimed)
- `docs/SECURITY_REMEDIATION_S1.md` (this report)

Authentication local commit:
`7a620e8d88642f940465d6eee5ae6412424f60a8` (the nine authentication paths above).
The second scoped commit contains the seven SSRF/report paths; its full SHA is
recorded in the final local receipt/report rather than creating a self-referential
commit hash in this file. No push. Git's absent author configuration initially
prevented commit creation; per-command identity reused the established repository
GitHub noreply author without changing global settings.

Local acceptance classification:

- Authentication abuse protections: **READY — local S1 scope, not deployed**.
- SSRF defenses: **READY — local supported direct-media scope, not deployed**.
- Security regression coverage: **READY — requested local S1 checks**; browser,
  container and deployed runtime evidence remain outside these claims.
- Public beta readiness: **NOT READY**. No demonstrated P0 was established; P1
  media isolation, dependency reachability/remediation and finalized-upload
  integrity work remain. Existing deployed images also lack these S1 fixes.

No original audit classification was overwritten. No protected database, Stripe,
Qwen/model, cloud IAM/firewall, release digest or private Mailpit policy was changed.
The local working tree retains the earlier uncommitted documents/receipts/parser
work for separate review; it is intentionally not represented as globally clean.
Ignored S1 test logs, secret-scan receipts and preservation inventory are under
`.deploy-test-security-audit/`; historical files in that directory remain intact.


## Approved two-commit push and hosted CI - 2026-10-28

This section supersedes the earlier local-only/no-push checkpoint. The approved
chain was pushed normally, without force, amendment, squash or rebase:

1. `7a620e8d88642f940465d6eee5ae6412424f60a8` - authentication, nine files.
2. `9f2920162cd1902cb7cd078989af2b8aa20890dd` - SSRF/report, seven files.

Parent base: `9ff656bf016e9a1db8bf3b8afa428a8898c8ac9f`. Exactly two commits and
16 paths matched the manifest above. Local and remote main both resolve to the
second SHA. Both commits are independently visible through GitHub's API. Repository
`ragrats1403/clipforge` remains PRIVATE (authenticated browser and API verification).
Pre-push diff validation and Gitleaks over the exact two-commit range passed with
no leaks; no credentials, media, model files or customer records were added.
All 18 prior inventoried files matched their existing SHA-256 values before push.
No earlier uncommitted document/evidence/parser work was included in these commits.

### Actual GitHub-hosted execution

[CI #14](https://github.com/ragrats1403/clipforge/actions/runs/40656421455)
ran automatically from `push`, attempt 1, on the exact second SHA. Result:
**SUCCESS**. No manual workflow was dispatched or rerun.

- Started 2026-10-28 16:23:21 Asia/Shanghai (08:23:21 UTC).
- Completed 16:28:32 Asia/Shanghai (08:28:32 UTC, run completion/update timestamp).
- GitHub UI total duration: **5m 11s**; validate job: **5m 5s**.
- Prisma validation, TypeScript and ESLint: PASS.
- Maintained unit command `pnpm test`: **618 passed, 0 failed, 0 skipped**,
  46 files; Vitest duration 10.08s.
- Full isolated integration: **177 passed, 0 failed, 10 intentional skips**,
  187 tests across 34 files (30 passed/4 skipped files); duration 156.86s.
- Production builds: Web, API, Worker and maintained shared packages PASS.
- Disposable CI dependency cleanup and post-job steps: PASS.
- No unhandled-rejection marker in the downloaded complete job log; no suite
  failure or unexpected skip. Real provider opt-ins remained disabled as intended.

The hosted 618 count is not the local 647 count: the preserved, uncommitted
`tests/unit/semantic-telemetry.test.ts` contributes 34 tests locally and was not
pushed. Standard `pnpm test` additionally runs five tests in
`tests/composition-engine.test.ts`, outside the locally selected `tests/unit`
directory. Formula: 647 - 34 + 5 = 618. This is a selection/source inventory
difference, not a hidden skip or regression.

Hosted log evidence for the required controls:

| Control | Executed hosted files | Result |
|---|---|---|
| Atomic throttling/backend failure behavior | `tests/unit/auth-rate-limit.test.ts` | 8 passed |
| Actual distributed limits/cooldown/expiry/recovery | `tests/integration/auth-abuse.test.ts` | 9 passed |
| Forwarded-header trust boundary | `tests/unit/auth-proxy.test.ts` | 2 passed |
| Production auth/Origin entry guards | `tests/unit/auth-security.test.ts` | 4 passed |
| MFA challenge/session/revocation concurrency | `tests/integration/security-concurrency.test.ts` | 22 passed |
| Auth/reset/session persistence | `tests/integration/auth.test.ts` | 7 passed |
| Enrollment/replay/recovery | `tests/integration/mfa.test.ts` | 2 passed |
| Rotation race with legitimate cooldown | `tests/integration/mfa-key-rotation.test.ts` | 3 passed |
| SSRF address normalization and policy | `tests/unit/url-import.test.ts` | 61 passed |
| DNS pinning/redirects/peer handling/timeouts/bytes | `tests/unit/url-download.test.ts` | 18 passed |
| Durable URL ingestion | `tests/integration/url-import.test.ts` | 3 passed |
| Existing media ingestion | `tests/integration/media-ingestion.test.ts` | 6 passed |
| Private-staging Mailpit policy | `tests/unit/private-staging-mail.test.ts` | 28 passed |
| GHCR policy / selective release / registry transfer | `ghcr-release-policy`, `selective-release`, `registry-transfer` unit files | 44 / 38 / 18 passed |
| Mixed release lock / Google staging configuration | `private-mail-release-lock`, `google-staging-safety` unit files | 11 / 31 passed |

These file counts overlap the totals; do not add them as extra test executions.
The ten integration skips are the previously documented opt-in provider cases.
Browser acceptance, live AI/Stripe tests and deployed-image acceptance did not run.
A non-fatal GitHub annotation reports pinned checkout/setup-node/pnpm actions
originally targeting Node 20 are now forced onto the Node 24 action runtime.
Application/toolchain checks passed; review audited action-version maintenance
separately rather than changing this approved push.

### Security and deployment implications

Source review and hosted regression preserve atomic independent limits, bounded
TTL/cooldown and expiry recovery, fail-closed Redis handling, MFA replay/revocation
and existing generic login/reset responses. The documented registration enumeration
finding remains open; no claim of new universal non-enumeration is made. The
one-controlled-proxy-hop requirement remains essential; account/global budgets do
not rely solely on IP. SSRF address/DNS/redirect/peer and size/time boundaries passed
without contacting metadata services or permitting private-address exceptions.

Actual build dependency graph confirms **clip-api and clip-worker require rebuild**:
API includes the new limiter/controllers and @clip/shared; Worker includes the
changed downloader and @clip/shared. Web has no runtime dependency/import of these
modules; migrate packages only unchanged database/Prisma dependencies. Their prior
digests can be retained for S1. The API/Worker Docker build stage building all
workspaces does not mean all four runtime images need replacement.

Future release sequence, separately authorized and NOT executed:

1. Manual `docker-publish.yml` with `image=api-worker` and
   `approved_source_revision=9f2920162cd1902cb7cd078989af2b8aa20890dd`.
   Preserve actor/private-source/successful-CI gates; no mutable latest tag.
2. Verify both private packages, source revision, Linux AMD64 manifests, immutable
   digests, authenticated digest pulls and registry sizes. Complete manual
   repository-association/Actions-access review against those exact new digests;
   missing REST association is inconclusive, never automatic approval.
3. Prepare a new mixed-revision release lock and matching reviewed evidence/checksum.
   Retain existing Web/migrate images and per-image source identities. Review/push
   that lock only under separate approval; do not repurpose old receipts.
4. Authorize the private GAR transfer with `image_selection=api-worker`, exact new
   lock/evidence inputs and reviewed workflow revision. Verify destination content,
   digest preservation, AMD64 identity and private access independently.
5. Prepare a deployment lock only after transfer verification. Retain the previous
   complete mixed release as rollback. A cloud runtime session and smoke acceptance
   require separate approval; no database migration/down-migration is involved.

Unchanged rollback/release references remain in
`infrastructure/releases/private-mail-api-worker.lock.json` and its GAR receipt:

| Image | Preserved immutable digest |
|---|---|
| Web | `sha256:f6afc4eca27e703985007593acb070f7394bd132275497c10931d370afb63946` |
| API | `sha256:5d0da5298047482243f40643ff4870e9285e7c90c0049eb1602cdbf013eaa80a` |
| Worker | `sha256:f5a878316a9dfe35c486f2929722209c3ee7110a4184bbb61f0d2bfe38da2947` |
| Migrate | `sha256:ca41634b5b24ad9a8a527f426ce64ea8ba533cd178c34a92af8c153b95d39cb2` |

No registry reads/pulls or package mutations were needed in this push task; the
values above are preserved locked evidence, not a new live registry acceptance.
GitHub API lists only the automatic CI run for the approved tip. No publication,
transfer, deployment or benchmark workflow was triggered. Infrastructure/release
files and Qwen3:4B profile are unchanged from the approved base.

### Read-only cloud confirmation and open work

Google Console in project `inspiring-tower-423517-i6` shows only the original
`clipforge-staging`, us-central1-a, instance ID `1495688738560510510`, **Stopped**
(the Compute Engine TERMINATED state). Instance details retain the attached
100 GB Standard persistent boot disk with **Keep disk**. This is a current console
identity/status/attachment check, not filesystem integrity verification. No SSH,
cloud command, VM start, application operation, resource creation/deletion, IAM,
billing or networking change was performed. Historical diagnostics remain closed
and INCONCLUSIVE; the disk was not opened to revisit them.

**S1 hosted CI: PASS. S1 fixes remain NOT DEPLOYED. Public beta: NOT READY.**
Separate remaining work: media-process sandboxing, browser policies/no-store,
dependency advisory reachability/patch triage, immutable finalized uploads and
fresh authorized staging acceptance. No P0 exploit is newly established. High
priority unresolved findings and undeployed protections remain; passing CI is not
public-beta approval. Recommend a separately scoped security follow-up/release
review; no S2 or cloud milestone was started automatically.

Only `docs/SECURITY_REMEDIATION_S1.md` was edited after the approved push, locally
and uncommitted. Ignored evidence under `.deploy-test-security-audit/`:
`s1-prepush-gitleaks.json`, `s1-remote-ci.py`, `s1-remote-ci-status.json`,
`s1-remote-poll.txt`, `s1-remote-final-fetch.txt`,
`s1-remote-job-122708434375.log`, `s1-remote-inventory.json`,
`s1-remote-inventory-fetch.txt`, `s1-cloud-readonly-receipt.json`,
`s1-remote-ci-success.png`, and final document-scan/preservation receipts.
No additional commit or push. Separate approval is required before any publication.
