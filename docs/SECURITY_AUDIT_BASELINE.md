# ClipForge security audit baseline

Assessment date: 2026-10-28 (Asia/Shanghai). Source HEAD:
`9ff656bf016e9a1db8bf3b8afa428a8898c8ac9f`. Local, read-only-first review;
no application changes, migrations, cloud requests, inference, Stripe calls,
image operations, commits or pushes were performed.

## Decision and evidence boundaries

**Public beta: NOT READY — security remediation and verification required.**
Confirmed throttling, media isolation, SSRF-validation and browser-policy gaps
plus production dependency advisory matches prevent a public-beta recommendation.
This is not a finding that every advisory is exploitable in ClipForge.

**Private staging: CONDITIONAL / NOT CLEARED TO RESTART BY THIS AUDIT.**
Retain the stopped, access-restricted, disposable-data environment. Any future
runtime session needs separate authorization and a scoped risk decision. Private
networking reduces exposure; it does not remove malicious-media or insider risk.
Runtime firewall/IAM/TLS/package state was not refreshed during this local audit.

Target: [OWASP ASVS 5.0.0](https://asvs.owasp.org/), Level 2 (applicable L1 and
L2 requirements). Existing scope: `docs/SECURITY.md`, supplemented by
`docs/PHASE_3E_2.md` and the Phase 3H deployment/security decisions. This is a
baseline assessment, **not ASVS certification or an exhaustive penetration test**.
The pinned [5.0.0 requirement source](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.json)
was retrieved for version-correct references. Do not reuse older ASVS numbering.

Status vocabulary: **Implemented** = source inspected; **Tested now** = exact
local checks below executed successfully; **Historical** = prior recorded
acceptance, not rerun; **Unverified** = insufficient evidence; **Missing** =
specific protection absent in inspected path. A passing unit test does not prove
HTTP, browser, database concurrency or deployed-image behavior.

## Historical diagnostics permanently closed

Preserved without editing: `docs/PHASE_3H_3B_7B_DIAGNOSIS.md` and ignored
`.deploy-test-final-recovery/closeout.sanitized.json` (3,312 bytes). The exported
failure receipt remains `RECOVERY_FAILURE / READ_ONLY_CHECK / ValueError`.
Receipt SHA-256:
`de817eeebe9d0f785665653934a1f348c8b5b250bf094a54b0e59c870b425796`.
No original inference samples were recovered; benchmark classification remains
**INCONCLUSIVE**, with no recovered success, token throughput or schema result.
The previous closeout records original VM TERMINATED, preserved 100 GB disk and
temporary-resource cleanup. These are preserved receipts, not fresh cloud checks.
No collector debugging, recovery retry or further infrastructure recovery is
proposed or authorized.

## Repository inventory and separate review queues

Initial state: six modified tracked documents, eleven untracked files. All were
preserved. Tracked changes total 513 inserted lines; nothing was staged.

Modified documents:

- `docs/PHASE_3H_2B.md`
- `docs/PHASE_3H_3A.md`
- `docs/PHASE_3H_3B_2.md`
- `docs/PHASE_3H_3B_3.md`
- `docs/PHASE_3H_3B_5.md`
- `docs/PHASE_3H_3B_7A.md`

Untracked documents:

- `docs/PHASE_3H_3B.md`
- `docs/PHASE_3H_3B_1.md`
- `docs/PHASE_3H_3B_4.md`
- `docs/PHASE_3H_3B_6.md`
- `docs/PHASE_3H_3B_7.md`
- `docs/PHASE_3H_3B_7B.md`
- `docs/PHASE_3H_3B_7B_DIAGNOSIS.md`

Other untracked work:

- `infrastructure/releases/private-mail-api-worker.gar-transfer.json`
- `infrastructure/releases/staging-7d39f98.gar-transfer.json`
- `scripts/summarize-semantic-telemetry.mjs`
- `tests/unit/semantic-telemetry.test.ts`

Review deployment receipts/locks, historical diagnostic documentation, and offline
parser/tests as separate changesets. Do not fold them silently into security fixes.
All release/deployment files remain untouched.

Ignored operational directories inventoried by name, without printing their
private contents: `.deploy-test-3f1`, `-3h1`, `-3h1b`, `-3h2b`, `-3h3`,
`-3h3b`, `-3h3b1` through `-3h3b7`, `-3h3b7a`, `-3h3b7b`, `-api`, `-api2`,
`-final-recovery`, `-ghcr-verify`, `-git-audit`, `-migrate`, `-offline-recovery`,
`-qwen-cpu`, `-semantic-replay` (each name has the `.deploy-test` prefix).
These can contain local credentials/fixtures; ignored does not mean safe to
publish. Preserve them and apply access-restricted retention review separately.

## Confirmed findings

### SEC-01 — High: replacement OTP confirmation lacks throttling

Evidence: `apps/api/src/mfa.service.ts:64` (`confirmReplacementLocked`) does not
call `throttle`; the HTTP entry at
`apps/api/src/auth.controller.ts` (`security/authenticator/replacement/confirm`)
has SessionGuard but no independent rate limiter. `requireStepUp` at line 60
checks freshness, not attempt count. A wrong replacement code preserves the
pending secret and authorization window. Existing credential remains active,
which is correct, but guesses of the pending six-digit code are not bounded by
the configured MFA attempt limit. Requires an already authenticated, stepped-up
session; this is not an unauthenticated login bypass.

Verification: direct source inspection; no brute-force traffic generated. Missing
negative regression: repeated invalid replacement confirmations must rate-limit
across sessions/IPs without disabling the current factor. Recommend reusing the
existing verifier throttling with an independent account limit.

### SEC-02 — High: pair-key throttling permits distributed guessing and abuse

Evidence: `apps/api/src/auth.service.ts:12` hashes `IP|normalized identity`;
`apps/api/src/mfa.service.ts:51` hashes `userId|IP`. Neither implements independent
account and network counters. Changing IP gives fresh per-account attempt budgets;
changing email gives fresh signup/login work budgets from one IP. General API
rate-limiter registration was not found in `apps/api/src/module.ts` or `main.ts`.
Redis INCR then EXPIRE is also two operations: a failure between them can leave a
non-expiring counter. Quotas/concurrency do not replace request throttling.

Verification: source inspection; current auth unit tests validate origin/config,
not distributed guessing. Recommend atomic expiry and bounded independent account,
IP and expensive-operation limits, with lockout-abuse safeguards. ASVS v5.0.0
V2.4.1/V6.1.1 scope.

### SEC-03 — High: SSRF destination classification is incomplete

Evidence: `packages/shared/src/url-import.ts:72-103` handles dotted mapped IPv4
only and a subset of special ranges. Safe local calls to `isBlockedAddress`
returned false for `::ffff:7f00:1`, `ff02::1`, and `198.18.0.1`; controls correctly
returned true for `127.0.0.1`, `169.254.169.254`, and `::ffff:127.0.0.1`.
`workers/jobs/src/url-download.ts:86-127` relies on that classifier after DNS.
Transport pins a validated address and revalidates redirects, which is good.
**Confirmed helper-level gap; end-to-end reachability/exploitation unverified.**
No connection to a private address was attempted. DNS/canonical representation and
network routing affect exploitability.

`normalizeImportUrl` at lines 9-43 also accepts HTTP and arbitrary ports, unlike
the HTTPS/allowlist plan in `docs/SECURITY.md`. A pure probe accepted
`http://example.test:8080/video.mp4`; no HTTP request was sent. This is a recorded
policy mismatch, not proof all public HTTP imports are intrinsically vulnerable.
Recommend canonical binary IP classification including special-use ranges and an
explicit supported protocol/port policy, with rebinding/redirect/mapped-address
tests. ASVS v5.0.0-1.3.6.

### SEC-04 — High: FFmpeg isolation is weaker than the documented boundary

Evidence: `packages/video-engine/src/index.ts:145-167`: FFprobe gets
`-protocol_whitelist file,pipe`; proxy, thumbnail and audio extraction FFmpeg
commands do not carry equivalent restrictions. Argument arrays and `shell:false`
at line 67 prevent shell interpolation but do not sandbox media demuxers or nested
resource access. `validateMedia` at lines 55-59 bounds bytes/duration/dimensions,
not an allowlist of container/codec families. `workers/jobs/src/media-services.ts`
downloads and probes untrusted objects using this path.

`infrastructure/Dockerfile.worker:19` runs non-root. However
`infrastructure/compose.production.yml:35-43` and its Google overlay do not provide
per-media-process network denial, a read-only root, capability drop or a separate
parser trust boundary; the worker legitimately shares access to DB/Redis/storage
and AI. Container CPU/RAM caps and process deadlines are implemented. Default
Docker seccomp must not be confused with a dedicated media sandbox.

Verification: source/config inspection, media unit tests passed; no malicious
media exploitation or fuzzing performed. Recommend protocol/demuxer restrictions
plus a measured, isolated parser execution boundary and malformed-input corpus.
Do not blindly deny the entire worker's network and break required dependencies.

### SEC-05 — High release blocker: production dependency advisory matches

`pnpm audit --prod --json` completed with exit 1: **112 advisory entries: 5
critical, 46 high, 52 moderate, 9 low**. These are registry audit results, not
112 proven exploits or necessarily distinct affected packages. Full report retained
locally in `.deploy-test-security-audit/dependency-audit-20261028.json`.

Locked examples: Next.js 16.0.7 (`apps/web/package.json:1`,
`pnpm-lock.yaml:2895`); fast-xml-parser 5.2.5 (`pnpm-lock.yaml:2496`) via
`packages/storage -> @aws-sdk/client-s3 -> @aws-sdk/core -> @aws-sdk/xml-builder`.

Critical advisory matches:

| Package | Advisory | Applicability qualification |
|---|---|---|
| fast-xml-parser | [GHSA-m7jm-9gc2-mpf2](https://github.com/advisories/GHSA-m7jm-9gc2-mpf2) | Locked transitive package; attacker-controlled XML reaching affected parser/options not established |
| next | [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) | Windows-host-specific advisory; Google Linux image is not that deployment condition |
| next | [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4) | AVIF image-optimization path requires reachability review |
| next | [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | SVG image-optimization path requires reachability review |
| next | [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) | Specific cache-function use requires review |

Also confirmed the [Next Server Components DoS advisory](https://github.com/advisories/GHSA-mwv6-3258-q52c)
against the primary advisory source. No automatic package upgrade/override was
applied. Review all advisories, update compatible direct dependency parents, rerun
regressions and scan rebuilt images. Source lockfile audit does not establish the
complete SBOM or vulnerability state of existing immutable cloud images. OS,
FFmpeg, Python/Whisper, Ollama and container packages remain unscanned here.

### SEC-06 — Medium: explicit browser and sensitive-response policies missing

Evidence: `apps/web/next.config.ts:2-9`, `apps/api/src/main.ts:8-19`,
`infrastructure/Caddyfile.google-staging:1-21`. Caddy sets one-year HSTS;
explicit CSP/frame-ancestors, nosniff and a general Referrer-Policy were not found
in inspected app/proxy configuration. Searches found no explicit `Cache-Control:
no-store` on secret-bearing MFA setup/recovery-code responses. Framework defaults
and eventual emitted HTTP headers were not measured, so this is a missing
explicit policy plus runtime verification gap, not proof of an actual cache leak.

Recommend compatible CSP rollout and response-specific no-store handling,
validated by real headers/browser tests. ASVS v5.0.0-3.4.3, 3.4.6, 14.3.2.

### SEC-07 — Medium: no session inactivity expiry

Evidence: `apps/api/src/auth.service.ts:25` checks absolute expiresAt/revokedAt;
lastSeenAt is updated but never enforced as an idle deadline. Default session
absolute TTL is 2,592,000 seconds (30 days), configurable up to one year at
`packages/config/src/index.ts:569-574`. Step-up for sensitive actions does not
expire ordinary or admin read access. Recommend separately documented idle and
absolute lifetimes, especially privileged sessions; add server-time regression.

### SEC-08 — Medium: signed PUT remains reusable after finalization

Evidence: `packages/storage/src/index.ts:58-59` presigns PutObject with content
type and TTL but no immutable version, conditional create or byte-count binding.
`apps/api/src/media.service.ts:35-40` validates HEAD size/type before queueing;
workers later download that same mutable key (`media-services.ts:230`). No
promote-to-immutable/quarantine-version binding was found. Until URL expiry an
uploader can potentially overwrite its own source after HEAD validation. This is
a same-owner race/resource/integrity concern; no cross-workspace overwrite is
demonstrated. Post-download probe/hash does not bind bytes to the earlier HEAD.

Recommend immutable finalized input identity and actual streamed byte enforcement,
then integration tests for overwrite/finalize races and oversized PUT rejection.
No object-storage mutation was performed to demonstrate this race.

### SEC-09 — Low: public registration enumerates registered email

`apps/api/src/auth.service.ts:17` maps duplicate email to
`EMAIL_ALREADY_REGISTERED`/409, whereas login/reset use generic errors/responses.
This is a confirmed discrepancy with the earlier generic-public-error goal.
Recommend an explicit product/security decision and uniform registration response
if non-enumeration is required. No actual account enumeration performed.

### SEC-10 — Medium policy discrepancy: enrollment grants admin assurance by role

`apps/api/src/mfa.service.ts:57` calls `rotate(..., user.isSystemAdmin)` during
initial enrollment, whereas returning verification uses explicit adminLogin at
line 58. Thus an existing system administrator enrolling through normal-user
setup can receive ADMIN_MFA_VERIFIED without the dedicated admin-login intent.
Requires legitimate password, verified email, real TOTP enrollment and existing
admin privilege; it does **not** elevate an ordinary user or bypass MFA.
Static finding, not a newly executed browser scenario. Review against the recorded
normal-login/admin-assurance separation contract before any fix.

## Control coverage matrix

| Control / ASVS area | Implemented evidence | Tested evidence | Missing / unverified boundary |
|---|---|---|---|
| Authentication/MFA, V6/V11 | `auth.service.ts:15-25`; `mfa.service.ts:21-65`: restricted sessions, account row lock, encrypted secrets, OTP replay fencing, hashed single-use recovery, atomic rotation | Now auth-security 4 tests and account-actions 3; historical Phase 3E.2 integration/browser acceptance | SEC-01/02/10; MFA database races not rerun; handwritten TOTP implementation, independent RFC-vector review pending |
| Passwords/reset, V6/V11 | `password.ts:3-15`: Argon2id 19,456 KiB, t=2, p=1; reset consumes token and revokes sessions transactionally at `auth.service.ts:22` | Account-token unit suite now; historical reset integration/browser | Compromised-password screening not found in password validators at lines 13-14; operational hash-cost/load testing pending |
| Session cookies/expiry, V7 | `auth.controller.ts` and `admin.controller.ts:11`: HttpOnly/Secure/Lax; token digests; logout revocation; server-authoritative sessions | Now auth-security configuration/origin tests; historical session/revocation tests | SEC-07; effective proxy/cookie/header behavior not retested live |
| Admin access, V8 | `security.ts:33-36`: live system-admin bit AND ADMIN_MFA_VERIFIED; trusted operator scripts, no public role mutation | Historical admin browser/concurrency acceptance in Phase 3E.2; production-entry guard unit test now | SEC-10; active privilege revocation not rerun here |
| Workspace/IDOR, V8 | `security.ts:39-43`, `auth.service.ts:26`, `media.service.ts:13-20`, `projects.service.ts:52,87,188,349`: membership plus scoped lookups | Historical auth/projects/media integration tests inspected, not executed | Complete route/resource/action/role denial matrix not independently established; no RLS claim |
| Signed media URLs, V5/V8/V14 | `media.service.ts:55-61` authorizes before signing; exact object/method and attachment TTL in `storage/src/index.ts:55-59` | Now storage-signing 2 | SEC-08; real expiry/revocation/cache behavior not retested; URLs are bearer capabilities until expiry |
| Upload/media execution, V5/V15 | Declaration bounds, HEAD check, asynchronous ingestion, probe/limits, shell:false, non-root worker, process deadlines | Now media/rendering suites | SEC-04/08; no fuzz, container escape, storage-fill or image CVE validation |
| SSRF/imports, V1/V4 | Scheme/credential checks, all-address DNS validation, connection pinning, redirect revalidation, byte/time limits (`url-download.ts:86-127,159-170,293-319`) | Now url-import 28, url-download 5, plus 6 pure address probes | SEC-03; provider-specific URL fetch and delegated download paths need dedicated review |
| Input/SQL/XSS, V1/V2 | Global ValidationPipe `main.ts:13`; Zod/service validators; Prisma/tagged parameters; React escaping; no dangerouslySetInnerHTML hit in Web search | Now shared/media/caption/presentation unit suites | Generic `unknown` bodies require explicit per-route validation; full stored/reflected/DOM-XSS and malformed input matrix not executed |
| CSRF/CORS/headers, V3/V4 | Exact unsafe Origin and configured CORS `security.ts:12`, `main.ts:12`; narrow admin POST entry exception `production-entry.guard.ts:5` | Now auth-security 4 | SEC-06; proxy-header spoofing and runtime CORS/preflight not exercised |
| Resource abuse, V2/V4 | Durable jobs, reservation/concurrency policies, bounded retries/provider timeouts, staging mem/CPU limits | Now usage, queue isolation 6, CI safety 7 | SEC-01/02/04/08; no adversarial load or capacity proof |
| Stripe/ledger, V2/V8 | Owner check, raw signature/test-mode rejection `billing.service.ts:33`; unique period grants line 31; advisory locks/ledger `credit.service.ts:10,26-42` | Now billing 5; historical billing reconciliation/credits integration inspected | No fresh provider evidence; old invoice.paid event uses current retrieved subscription period, requires historical-period reconciliation review before claiming full lifecycle safety |
| Internal exemption, V8 | `credit.service.ts:28-30` scopes exemption by server-owned workspace policy, not arbitrary admin request header | Historical billing-credits test inspected | Real authorization/ledger test not rerun; displayed admin entitlement is not proof every owned workspace is exempt |
| Secrets/config, V11/V13/V14 | Ignored env/backups/media/models, runtime key validation `config/src/index.ts:774-776`, versioned key ring; redacted bounded logging `observability.ts:43-59` | Now git safety, config/provider tests; Gitleaks results below | Local ignored artifacts not comprehensively secret-scanned; no proof of absence of historical console leaks or compromised credentials |
| Network/TLS, V12/V13 | Compose exposes proxy only; Google overlay pins dependency images; private service names | Now staging-safety 31 offline tests | Actual cloud firewall/IAM not queried; shared Docker network, plaintext internal service links and Redis without AUTH in base Compose require threat review; no claim of isolated parser egress |
| Cloud identity/CI, V10/V13/V15 | `ci.yml:8-10` read token; pinned actions; disposable CI DB; transfer workflow lines 23-36 manual repo/actor/main gate and packages:read/id-token:write; disabled deployment job | Now registry-transfer 18, release-policy 44, CI safety 7 | Actual WIF claim condition/IAM and gates not refreshed; no remote workflow execution; dependency/image scanning is not a blocking CI step |
| Notifications/audit, V16 | Security changes enqueue notification/outbox in same transaction; worker retry handling; selected structured logging | Historical six-event Mailpit/concurrency evidence in Phase 3E.2, not rerun | Tamper-resistant off-host audit retention, incident alerts and log-content sampling unverified |

ASVS chapters not fully resolved by the matrix: V9 self-contained tokens require
separate action-token requirement mapping (sessions are opaque, not JWT); V10
OIDC applies to deployment WIF, not an implemented interactive OAuth login;
V17 WebRTC has no identified product entry point and is provisionally not
applicable. V14 data deletion/retention and V15 threat-model/incident exercises
remain evidence gaps. Full requirement-by-requirement applicability review is
still required before any L2 compliance claim.

## Verification executed this assessment

1. `pnpm exec vitest run tests/unit --exclude '**/.deploy-test-*/**' --reporter=json --outputFile=.deploy-test-final-recovery/security-unit-results-20261028.json`
   — **591 passed, 0 failed, 0 skipped, 44 files**, 82.634 seconds measured from
   JSON startTime to last test end. Vitest reports 92 suite nodes including nested
   describes; that is not 92 test files. Output was subsequently moved to the
   new security-audit evidence directory. No historical copied audit suites collected.
2. `pnpm audit --prod --json` — completed, exit **1**, 112 findings as above.
   Registry audit is an external metadata query; it did not use cloud/provider
   credentials or change dependencies/lockfile. Not a clean dependency scan.
3. `pnpm exec tsx -e ...` — pure calls to existing URL normalizer/address classifier,
   six address results and HTTP-policy probe, no network requests. Results above.
4. Gitleaks `git --redact --no-banner --log-opts=--all` — exit **1**, 16 commits,
   one generic-api-key match at
   `infrastructure/releases/staging-7d39f98.evidence.json:218`, commit
   `7af916dc75b7911a0122215b99de346bcc1f7149`. Inspected value is the public,
   immutable `ghcr.io/.../clip-api@sha256:6a993a...` image reference, **false
   positive, not a credential**. Do not report raw scanner exit as PASS; do not
   rotate a public image digest or add a broad scanner allowlist.
5. Gitleaks `dir docs --redact --no-banner` — **PASS**, no leaks in ~1.05 MB
   of documentation before adding this report; report scanned separately afterward.
6. `git diff --check` — **PASS** (existing line-ending warnings only).
   Separate Gitleaks scan of this report — **PASS**, no leaks in 24.59 KB.
   An 18-file size/SHA-256 inventory records the preserved pending work and
   historical closeout receipt; HEAD is unchanged. This establishes a local
   review inventory, not an independent backup or evidence of cloud state.

Integration, Playwright, real Mailpit, Stripe/provider tests, builds, container
scans and live cloud checks were **not executed**. Static references to those tests
and previous reports are not newly verified acceptance. No destructive harness,
database connection, VM start or historical benchmark reprocessing was needed.

## Remediation order requiring separate approval

1. Triage dependency reachability and patch compatible dependency parents; address
   confirmed MFA confirmation/account throttles and mapped/special-address SSRF
   validation. Add specific negative/concurrency tests before release.
2. Bind finalized media to immutable bytes and restrict all media subprocess
   resource/protocol access; validate with malicious/malformed fixtures in an
   isolated environment. Preserve current queue/job/credit contracts.
3. Resolve admin-enrollment assurance policy, add session inactivity policy,
   explicit sensitive-response no-store and compatible CSP/frame-ancestors.
4. Complete tenant-route matrix, historical invoice-period/credit reconciliation
   review, real security header/browser tests and bounded abuse tests.
5. Scan OS/container/AI dependencies, refresh least-privilege IAM/WIF/network
   evidence only under new authorization, validate off-machine restore, audit
   retention and incident response. Keep private and public acceptance separate.

No security fix is applied or preapproved by this report. No additional historical
recovery is a remediation item.

## Files created or modified by this audit

Repository report created: `docs/SECURITY_AUDIT_BASELINE.md`. No existing source,
test, deployment, release lock or historical document was modified.

New ignored local evidence directory `.deploy-test-security-audit/` contains:
`dependency-audit-20261028.json`, `security-unit-results-20261028.json`,
`security-gitleaks-20261028.json`, `docs-gitleaks.json`, `ssrf-probes.json`,
`asvs-5.0.0.json`, `report-gitleaks.json`, `preserved-inventory.json` and
`git-status.txt`. The first three
audit outputs were initially written under the existing ignored final-recovery
directory and moved to this separate directory; historical receipts were untouched.
These local outputs are not commits or automatically publishable artifacts.
