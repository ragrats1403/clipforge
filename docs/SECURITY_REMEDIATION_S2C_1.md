# S2C-1: Web dependency security remediation

Date: 2026-10-29 (Asia/Shanghai). Approved base:
`5e92e7cd065fe11bdc1c87f9cfd75f90975eafd3`.
Local implementation/verification only. Public beta remains **NOT READY**.
No push, image publication, deployment, cloud operation or protected-data change.
All 18 pre-existing dirty files are inventoried with hashes in ignored
`.deploy-test-security-s2c1/prior-inventory.json` and must remain unchanged.

## Selection and compatibility

| Dependency | Before | Selected | Reason |
|---|---|---|---|
| Next.js | 16.0.7 | 16.4.1 | Lowest stable release satisfying every current targeted advisory patch range; available 16.0.x ends at 16.0.11 and leaves later advisories unresolved |
| React / React DOM | 19.2.0 / 19.2.0 | Unchanged | Satisfy Next React peer range and matching React DOM peer; no standalone core matches in the current production audit |
| @types/react / @types/react-dom | 19.2.2 / 19.2.2 | Unchanged | Existing typecheck compatibility; no type-package upgrade needed |
| PostCSS | 8.4.31 | 8.5.23 | Next's own exact dependency, fixes four targeted advisory matches |
| source-map-js | 1.2.1 | 1.2.2 | Targeted transitive update within PostCSS's compatible range; no root/global override |
| Sharp | 0.34.5 | 0.35.5 | Next's optional native decoder dependency, fixes three targeted matches |
| Sharp libvips platform artifacts | 1.2.4 | 1.3.4 | Required matching optional binaries; no source media/model artifacts |
| @next/env and SWC platform binaries | 16.0.7 | 16.4.1 | Match selected Next release |
| @swc/helpers | 0.5.15 | 0.5.23 | Selected Next dependency |

Next and Sharp require Node >=20.9.0; repository/CI Node 24.10.0 satisfies both.
Next accepts React ^18.2.0 or ^19.0.0 (plus its documented RC alternative), and
Playwright ^1.51.1; installed React pair 19.2.0 and Playwright 1.55.1 satisfy
these peers. Existing TypeScript 5.9.2 and React type packages are retained.
Next/React/PostCSS are MIT, source-map-js BSD-3-Clause, Sharp Apache-2.0;
native libvips keeps its existing upstream license obligations. These are maintained
existing dependency families, not a new framework/provider. Existing package-age
and build-approval settings remain unchanged. No canary/new major or bulk audit fix.

An initial React 19.2.9 resolution rebound Prisma optional peers outside Web.
That experimental lock was preserved only as ignored evidence and discarded from
the candidate. Resolution restarted from the approved baseline lock with React
unchanged. Final graph verification confirms **all 12 non-Web importers and 724
reachable non-Web dependency snapshots/package metadata entries are unchanged**.
No database manifest, Prisma version, shared validation, mail, auth or queue
dependency is changed. The Web importer alone changes. Expanded optional Sharp
platform entries and Next SWC entries explain most lockfile churn.

Frozen lockfile installation succeeded with scripts disabled. Required installed
native artifacts are verified by the Web production build. Build compiled and
prerendered the existing routes without a significant Next migration. A generated
compatibility change is `apps/web/next-env.d.ts` importing Next's new root-params
type declarations. The narrow reset-page correction below was also required;
there is no authentication architecture or backend policy rewrite.
Development-mode type declaration paths must be normalized by the final production
build before commit. No generated `.next` files are committed.

Primary compatibility references: [Next 16 upgrade guide](https://nextjs.org/docs/app/guides/upgrading/version-16),
[Next security guidance](https://nextjs.org/blog/security-update-2025-12-11),
[React releases](https://github.com/react/react/releases), plus official npm registry
metadata for the exact selected versions (saved locally without credentials).
Registry latest at inspection was Next 16.4.3 / React 19.3.1; neither latest minor
nor latest React was selected merely because it existed.

## Attack surfaces and evidence boundaries

- App Router request parsing is active; RSC request-processing DoS advisories are
  relevant even before application authentication. Patching the framework is
  required; protected UI redirects are not a mitigation for its request parser.
- No user Server Action/use-server, use-cache function, custom Next server,
  rewrites/i18n configuration, Next middleware/proxy authorization or next/image
  component use was found in inspected Web code. This reduces feature-specific
  reachability but does not prove a built-in optimizer endpoint absent. All
  targeted package versions are fixed rather than relying on those observations.
- Windows-specific Next advisory applicability differs from Linux cloud images;
  both use the selected patched Next version. No exploit/RCE payload is executed.
- PostCSS/source-map processing uses repository-owned assets, not an upload/CSS
  ingestion endpoint. Sharp's optional presence is not proof that uploaded videos
  reach it; media ingestion remains the separate Worker/FFmpeg path.
- Mandatory MFA, workspace/admin authorization, cookies, Origin/CSRF rules and
  Stripe raw-body verification remain server-enforced in unchanged API code.
  Browser regression results must establish client compatibility; build success
  alone is not authentication acceptance.

## Advisory disposition

Fresh before/after production audits identify **51 targeted Web GHSA IDs**:
Next (43), PostCSS (4), Sharp (3), source-map-js (1). All 51 are absent from the
resolved after-audit, with package versions satisfying their reported patched
ranges: disposition **fixed in this local dependency graph**. This is not proof
of zero unknown vulnerabilities or of a deployed fix.

The total production audit falls from 112 to **61 remaining IDs**: 1 critical,
24 high, 31 moderate, 5 low. The remaining ID set must match the prior non-Web
set exactly. Zod, Nodemailer, AWS XML parser, Nest/Express and Prisma/tooling
findings remain for S2C-2 or separately scoped work. Audit exit 1 remains expected;
it must not be suppressed or described as a clean whole-repository scan.
The complete targeted ledger below provides each ID, severity and disposition.

## Local verification

Results will be recorded only after each command completes. Browser fixtures use
the existing mandatory-MFA helpers and test-only encryption key, disposable
accounts, isolated Redis /1 and bucket, local Mailpit and a test-owned PostgreSQL
container. No development account, real MFA secret, protected Stripe fixture or
canonical database is used.

The first browser launch produced no test results. The next launch failed before
tests because the ephemeral PostgreSQL container had restarted after migration,
losing tmpfs `clip_e2e`. Container start time and missing database were verified;
this is an environment failure, not a Web test pass or demonstrated Next regression.
Only the allowlisted test DB in the verified owned container was recreated and
migrated. No original volume was touched. Subsequent executed results follow.

## Release impact and remaining work

Only **clip-web** needs a new runtime image for S2C-1. API/Worker/Migrate dependency
graphs are unchanged for this scope; prior S1/S2A/S2B still independently require
their reviewed API/Worker rebuilds before a consolidated release. Source-wide
Docker cache invalidation is not evidence of changed non-Web runtime dependencies.
Existing GHCR/GAR locks and rollback evidence remain unchanged. No Docker image
build/publication or deployment is performed in this package.

Full Linux/native production-image verification, hosted CI and deployment remain
separate gates. Parser OS isolation remains unresolved; S2B protocol/lifecycle
controls are not a sandbox. No public-beta readiness claim is permitted.

Reviewed scope: `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/next-env.d.ts`,
`apps/web/app/reset-password/page.tsx`, `tests/e2e/session-auth.spec.ts`, and this
report. The reset-page/test changes are directly affected Web compatibility work,
with evidence below; no shared/backend dependency or auth-policy expansion.
Existing 18 dirty paths remain separate and must not be staged.

## Password-reset compatibility correction

The first completed 11-scenario administrator/MFA/session run reported **10 passed,
1 failed (6.7m)**. Password reset reached the real token-bearing link but its button
remained disabled. The existing effect read the query token, scrubbed the URL, then
on effect replay read the scrubbed URL and set token state to an empty string.
This was a client lifecycle/idempotency issue, not a backend token rejection or MFA
bypass. An old-version A/B run was not performed, so it is not asserted that the
dependency update originally introduced the flaw.

`reset-password/page.tsx` now uses a boolean useRef initialization guard: retain the
first captured token in component memory while still scrubbing it from browser
history. No persistent token storage or broader recovery privilege is introduced.
The original POST/credential/validation path and backend one-time token handling
are unchanged. The existing reset E2E now explicitly checks the scrubbed URL and
enabled form before proceeding; no assertion was removed or weakened.

Focused rerun **1/1 passed (38.9s)** after the fix. It verified a genuine delivered
reset link, successful password reset, old-session rejection, old-password
rejection and mandatory authenticator challenge/verification with the new password.
The other ten completed scenarios had already passed with the selected dependency
graph. Do not describe those two runs as one consolidated 11/11 post-fix run.

## Executed regression results

| Check | Actual result |
|---|---|
| Initial Web production build | PASS on Next 16.4.1; no significant migration |
| Combined administrator/MFA/session browser run | 10 passed, 1 failed; reset failure above, 6.7m |
| Corrected password-reset browser rerun | 1 passed, 0 failed; 38.9s |
| Creator UI MFA browser journey | 1 passed, 0 failed; 43.3s; project/library/account views across viewport sizes |
| Additional local request security checks | 4 passed: unauthenticated spoofed admin/project requests denied (401), optimizer rejects an unapproved loopback source (400, zero requests to owned local counter), normal RSC login request succeeds (200) |
| Full maintained unit suite | **681 passed, 0 failed, 0 skipped**, 50 files, 59.89s |
| Full isolated integration suite | **198 passed, 0 failed, 10 intentional provider skips**, 36 files (32 passed/4 wholly skipped), 388.71s |
| TypeScript / ESLint / Prisma validation | PASS / PASS (zero warnings) / PASS |
| Final full production application/shared-package builds | PASS; sequential pipeline exit 0; Next type imports normalized to production paths |

Unit/integration totals and maintained file counts match S2B exactly: no maintained
test was removed or hidden. Both complete logs contain zero unhandled rejection/
error markers. The ten skips remain real semantic (2), transcription (2), reframe
provider (4), final-selection (1), optional reframe case (1). No real inference,
provider purchase or new Stripe transaction was performed.

The ten passing original browser scenarios include administrator MFA/privilege
isolation, revocation/logout and internal allowance; authenticator replacement,
code regeneration and session revocation; ordinary authenticated creator workflow
and usage, quota rejection, expiry/throttling/workspace switching and dev-header
denial. After the reset-page-only correction, the corrected reset scenario was
rerun, not the entire combined suite. No complete Playwright/external-provider
matrix or production-mode browser run is claimed. Browser runs used local Next
development mode; production compilation is separate evidence.

Commands: frozen installation with scripts disabled; `pnpm --filter @clip/web build`;
`scripts/run-admin-acceptance.ps1 -Suite All -SkipPreparation`;
same launcher `-Suite Session -SkipPreparation -Grep 'password reset uses delivered token'`;
`scripts/run-creator-mfa-acceptance.ps1 -Suite UI -SkipPreparation`;
`pnpm test`; `pnpm test:integration`; `pnpm typecheck`; `pnpm lint`;
`pnpm db:validate`; final `pnpm build`. Heavy stages were sequential.

The owned `clip-security-s2c1` test services/network were removed after integration.
Original infrastructure-postgres/redis/minio/mailpit containers were restored and
reported healthy; their volumes and existing staging containers were preserved.
No test helper's canonical/default Compose preparation was used: allowlisted
`clip_e2e` was created only inside the verified test-owned service, and integration
used a fresh `clip_integration_s2c1_*` template and per-file clones under the existing
guards. The initial tmpfs restart/failure receipts remain retained.

Next dev automatically generated `apps/web/AGENTS.md`. This was not in the original
18-file inventory. Its managed Next-only marker/content were verified and preserved
as ignored diagnostic evidence, then that newly generated file alone was removed
after browser teardown. It is not committed and existing engineering instructions
are not changed. A future Next dev run may regenerate it; no unrelated configuration
or ignore-policy change is introduced just to hide it.

Ignored `.deploy-test-security-s2c1/` evidence includes metadata, before/after audits,
lock graph review, initial failed launch/test logs, successful focused/UI logs,
request-check receipt, all regression/build logs, preservation inventory and scan/
commit receipts. No secret-bearing browser trace, generated media, cache, model or
database dump is staged. Final commit SHA is reported separately to avoid a
self-referential hash. No push is authorized by local commit preparation.

Local S2C-1 disposition: targeted dependency versions remediated and locally
verified, with browser execution boundaries above. No remaining auth/authorization
failure was observed after the targeted reset correction. This is not exhaustive
security certification or remote/Linux-image verification. **Public beta remains
NOT READY regardless of this work package's result.** Next work requires separate
approval: review this local commit for hosted CI; then address the remaining
shared/backend dependency graph and parser-isolation ADR without silently bundling
them into this Web change.

## Complete targeted advisory ledger

All rows: fixed in the local resolved graph; no deployed fix claimed. Feature preconditions remain relevant to prior exposure, not a substitute for version remediation.

| ID | Package / before -> after | Severity | Reported patched range | Disposition / advisory |
|---|---|---|---|---|
| [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) | next 16.0.7 -> 16.4.1 | critical | >=16.4.1 | Fixed; Next.js: Unauthenticated Remote Code Execution in Image Optimization API when SVG files are used |
| [GHSA-267c-6grr-h53f](https://github.com/advisories/GHSA-267c-6grr-h53f) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js has a Middleware / Proxy bypass in App Router applications via segment-prefetch routes |
| [GHSA-26hh-7cqf-hhc6](https://github.com/advisories/GHSA-26hh-7cqf-hhc6) | next 16.0.7 -> 16.4.1 | high | >=16.2.6 | Fixed; Next.js has a Middleware / Proxy bypass in App Router applications via segment-prefetch routes - Incomplete Fix Follow-Up |
| [GHSA-2xp9-vwfh-vxw4](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4) | next 16.0.7 -> 16.4.1 | critical | >=16.3.3 | Fixed; Next.js: Unauthenticated Remote Code Execution in Image Optimization API when AVIF files are used |
| [GHSA-36qx-fr4f-26g5](https://github.com/advisories/GHSA-36qx-fr4f-26g5) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js has a Middleware / Proxy bypass in Pages Router applications using i18n |
| [GHSA-39w2-rjm5-chcv](https://github.com/advisories/GHSA-39w2-rjm5-chcv) | next 16.0.7 -> 16.4.1 | low | >=16.3.8 | Fixed; Next.js has information disclosure in development server's Model Context Protocol endpoint |
| [GHSA-3g8h-86w9-wvmq](https://github.com/advisories/GHSA-3g8h-86w9-wvmq) | next 16.0.7 -> 16.4.1 | low | >=16.2.5 | Fixed; Next.js's Middleware / Proxy redirects can be cache-poisoned |
| [GHSA-3x4c-7xq6-9pq8](https://github.com/advisories/GHSA-3x4c-7xq6-9pq8) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.7 | Fixed; Next.js: Unbounded next/image disk cache growth can exhaust storage |
| [GHSA-4633-3j49-mh5q](https://github.com/advisories/GHSA-4633-3j49-mh5q) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.11 | Fixed; Next.js: Cache confusion of response bodies for requests with bodies containing invalid UTF-8 byte sequences |
| [GHSA-492v-c6pp-mqqv](https://github.com/advisories/GHSA-492v-c6pp-mqqv) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js has a Middleware / Proxy bypass through dynamic route parameter injection |
| [GHSA-4c39-4ccg-62r3](https://github.com/advisories/GHSA-4c39-4ccg-62r3) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.11 | Fixed; Next.js: Unbounded Server Action payload in Edge runtime |
| [GHSA-4jqv-mc3x-m676](https://github.com/advisories/GHSA-4jqv-mc3x-m676) | next 16.0.7 -> 16.4.1 | moderate | >=16.3.8 | Fixed; Next.js has cache poisoning of SSG and ISR pages in self-hosted applications |
| [GHSA-5f7q-jpqc-wp7h](https://github.com/advisories/GHSA-5f7q-jpqc-wp7h) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.5 | Fixed; Next.js has Unbounded Memory Consumption via PPR Resume Endpoint |
| [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) | next 16.0.7 -> 16.4.1 | critical | >=16.4.1 | Fixed; Next.js: Unauthenticated Remote Code Execution in `use cache` functions returning typed arrays |
| [GHSA-68g3-v927-f742](https://github.com/advisories/GHSA-68g3-v927-f742) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.11 | Fixed; Next.js: Cache confusion of response bodies for requests with bodies |
| [GHSA-6gpp-xcg3-4w24](https://github.com/advisories/GHSA-6gpp-xcg3-4w24) | next 16.0.7 -> 16.4.1 | high | >=16.2.11 | Fixed; Next.js: Middleware / Proxy bypass in App Router applications using Turbopack and single locale |
| [GHSA-89xv-2m56-2m9x](https://github.com/advisories/GHSA-89xv-2m56-2m9x) | next 16.0.7 -> 16.4.1 | high | >=16.2.11 | Fixed; Next.js: Server-Side Request Forgery in Server Actions on custom servers |
| [GHSA-8h8q-6873-q5fj](https://github.com/advisories/GHSA-8h8q-6873-q5fj) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js Vulnerable to Denial of Service with Server Components |
| [GHSA-955p-x3mx-jcvp](https://github.com/advisories/GHSA-955p-x3mx-jcvp) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.11 | Fixed; Next.js: Unauthenticated disclosure of internal Server Function endpoints |
| [GHSA-9g9p-9gw9-jx7f](https://github.com/advisories/GHSA-9g9p-9gw9-jx7f) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.5 | Fixed; Next.js self-hosted applications vulnerable to DoS via Image Optimizer remotePatterns configuration |
| [GHSA-c4j6-fc7j-m34r](https://github.com/advisories/GHSA-c4j6-fc7j-m34r) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js vulnerable to server-side request forgery in applications using WebSocket upgrades |
| [GHSA-cjq9-62q9-8jv4](https://github.com/advisories/GHSA-cjq9-62q9-8jv4) | next 16.0.7 -> 16.4.1 | high | >=16.3.8 | Fixed; Next.js has Server-Side Request Forgery in Image Optimization |
| [GHSA-f87g-xv8r-7p7x](https://github.com/advisories/GHSA-f87g-xv8r-7p7x) | next 16.0.7 -> 16.4.1 | moderate | >=16.3.8 | Fixed; Next.js has information disclosure in App Router metadata image routes via dynamicParams bypass |
| [GHSA-ffhc-5mcf-pf4q](https://github.com/advisories/GHSA-ffhc-5mcf-pf4q) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.5 | Fixed; Next.js vulnerable to cross-site scripting in App Router applications using CSP nonces |
| [GHSA-ggv3-7p47-pfv8](https://github.com/advisories/GHSA-ggv3-7p47-pfv8) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.7 | Fixed; Next.js: HTTP request smuggling in rewrites |
| [GHSA-gx5p-jg67-6x7h](https://github.com/advisories/GHSA-gx5p-jg67-6x7h) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.5 | Fixed; Next.js has cross-site scripting in beforeInteractive scripts with untrusted input |
| [GHSA-h25m-26qc-wcjf](https://github.com/advisories/GHSA-h25m-26qc-wcjf) | next 16.0.7 -> 16.4.1 | high | >=16.0.11 | Fixed; Next.js HTTP request deserialization can lead to DoS when using insecure React Server Components |
| [GHSA-h27x-g6w4-24gq](https://github.com/advisories/GHSA-h27x-g6w4-24gq) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.7 | Fixed; Next.js: Unbounded postponed resume buffering can lead to DoS |
| [GHSA-h64f-5h5j-jqjh](https://github.com/advisories/GHSA-h64f-5h5j-jqjh) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.5 | Fixed; Next.js has a Denial of Service in the Image Optimization API |
| [GHSA-jcc7-9wpm-mj36](https://github.com/advisories/GHSA-jcc7-9wpm-mj36) | next 16.0.7 -> 16.4.1 | low | >=16.1.7 | Fixed; Next.js: null origin can bypass dev HMR websocket CSRF checks |
| [GHSA-m99w-x7hq-7vfj](https://github.com/advisories/GHSA-m99w-x7hq-7vfj) | next 16.0.7 -> 16.4.1 | high | >=16.2.11 | Fixed; Next.js: Denial of Service in App Router using Server Actions |
| [GHSA-mcj8-r9mp-w47p](https://github.com/advisories/GHSA-mcj8-r9mp-w47p) | next 16.0.7 -> 16.4.1 | moderate | >=16.3.8 | Fixed; Next.js has cache poisoning in SSG/ISR rendering that leads to cross-user content substitution and persistent denial of service |
| [GHSA-mg66-mrh9-m8jx](https://github.com/advisories/GHSA-mg66-mrh9-m8jx) | next 16.0.7 -> 16.4.1 | high | >=16.2.5 | Fixed; Next.js vulnerable to Denial of Service via connection exhaustion in applications using Cache Components |
| [GHSA-mq59-m269-xvcx](https://github.com/advisories/GHSA-mq59-m269-xvcx) | next 16.0.7 -> 16.4.1 | moderate | >=16.1.7 | Fixed; Next.js: null origin can bypass Server Actions CSRF checks |
| [GHSA-mwv6-3258-q52c](https://github.com/advisories/GHSA-mwv6-3258-q52c) | next 16.0.7 -> 16.4.1 | high | >=16.0.9 | Fixed; Next Vulnerable to Denial of Service with Server Components |
| [GHSA-p293-qw3h-jr36](https://github.com/advisories/GHSA-p293-qw3h-jr36) | next 16.0.7 -> 16.4.1 | critical | >=16.3.3 | Fixed; Next.js: Unauthenticated Remote Code Execution on windows-hosted servers |
| [GHSA-p3m5-59mp-jv5r](https://github.com/advisories/GHSA-p3m5-59mp-jv5r) | next 16.0.7 -> 16.4.1 | high | >=16.4.1 | Fixed; Next.js: Denial of Service in App Router using Server Actions |
| [GHSA-p9j2-gv94-2wf4](https://github.com/advisories/GHSA-p9j2-gv94-2wf4) | next 16.0.7 -> 16.4.1 | high | >=16.2.11 | Fixed; Next.js: Server-Side Request Forgery in rewrites via attacker-controlled destination hostname |
| [GHSA-q4gf-8mx6-v5v3](https://github.com/advisories/GHSA-q4gf-8mx6-v5v3) | next 16.0.7 -> 16.4.1 | high | >=16.2.3 | Fixed; Next.js has a Denial of Service with Server Components |
| [GHSA-q8wf-6r8g-63ch](https://github.com/advisories/GHSA-q8wf-6r8g-63ch) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.11 | Fixed; Next.js: Denial of Service in the Image Optimization API using SVGs |
| [GHSA-vfv6-92ff-j949](https://github.com/advisories/GHSA-vfv6-92ff-j949) | next 16.0.7 -> 16.4.1 | low | >=16.2.5 | Fixed; Next.js vulnerable to cache poisoning via collisions in React Server Component cache-busting |
| [GHSA-w37m-7fhw-fmv9](https://github.com/advisories/GHSA-w37m-7fhw-fmv9) | next 16.0.7 -> 16.4.1 | moderate | >=16.0.9 | Fixed; Next Server Actions Source Code Exposure |
| [GHSA-wfc6-r584-vfw7](https://github.com/advisories/GHSA-wfc6-r584-vfw7) | next 16.0.7 -> 16.4.1 | moderate | >=16.2.5 | Fixed; Next.js vulnerable to cache poisoning in React Server Component responses |
| [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q) | postcss 8.4.31 -> 8.5.23 | high | >=8.5.12 | Fixed; PostCSS: Arbitrary file read and information disclosure via attacker-controlled sourceMappingURL in CSS comments |
| [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) | postcss 8.4.31 -> 8.5.23 | moderate | >=8.5.23 | Fixed; PostCSS: incomplete fix of GHSA-6g55-p6wh-862q â€” attacker-controlled sourceMappingURL reads arbitrary .map files when `from` is unset |
| [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93) | postcss 8.4.31 -> 8.5.23 | moderate | >=8.5.10 | Fixed; PostCSS has XSS via Unescaped </style> in its CSS Stringify Output |
| [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) | postcss 8.4.31 -> 8.5.23 | high | >=8.5.18 | Fixed; PostCSS: Path Traversal in Previous Source Map Auto-Loading (sourceMappingURL) leads to Arbitrary .map File Disclosure |
| [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj) | sharp 0.34.5 -> 0.35.5 | high | >=0.35.0 | Fixed; sharp inherited vulnerabilities in libvips: CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591 |
| [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c) | sharp 0.34.5 -> 0.35.5 | high | >=0.35.4 | Fixed; sharp: Vulnerabilities in libheif: GHSA-g89c-p67h-r497 and GHSA-2jg2-4ch7-h545 |
| [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) | sharp 0.34.5 -> 0.35.5 | high | >=0.35.5 | Fixed; sharp : Vulnerability in librsvg dependency CVE-2026-96889 |
| [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | source-map-js 1.2.1 -> 1.2.2 | high | >=1.2.2 | Fixed; source-map-js allows event-loop denial of service through indexed source-map section offsets |


## Approved two-commit push and hosted CI receipt — 2026-10-29

This section supersedes the earlier local-only/pending-push status; historical
failure and local test receipts above remain preserved.

Pushed only the approved sequential commits `4ddea2681d97a57210d490cc0f16752723a2e1ba`
and `73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`, normally/non-force from approved
remote base `5e92e7cd065fe11bdc1c87f9cfd75f90975eafd3`. Repository
`ragrats1403/clipforge` was verified PRIVATE through authenticated GitHub metadata.
Local and remote main match **`73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`**.
The first commit has exactly six reviewed files, the second exactly seven;
13-path union, no intervening commits. Final two-commit Gitleaks scan and diff
checks passed. All 19 pre-existing uncommitted files and original failed-browser
artifacts retain their inventoried SHA-256 hashes. No additional commit was made.

[Hosted CI run 40800443071](https://github.com/ragrats1403/clipforge/actions/runs/40800443071): **SUCCESS**, push event,
Ubuntu 24.04 / Node 24.10.0. Run: 01:26:29–01:33:43 UTC, **7m14s**;
validate job: 01:26:33–01:33:43 UTC, **7m10s**. Attempt 1, no rerun.

| Hosted validation | Actual result |
|---|---|
| Frozen-lockfile installation / Prisma generation / validation | PASS |
| Workspace TypeScript / ESLint | PASS / PASS |
| Maintained unit suite | **691 passed, 0 failed, 0 skipped; 52 files; 20.12s** |
| Complete isolated integration suite | **198 passed, 0 failed, 10 intentional skips; 32 passed + 4 wholly skipped files; 233.02s** |
| Browser catalogue/configuration / codec fail-closed units | **3 + 7 passed**, included in 691 |
| Security concurrency / auth-abuse / finalized-upload integration | **22 / 9 / 15 passed**, included in 198 |
| Authentication / MFA / MFA-key-rotation integration | **7 / 2 / 3 passed**, included in 198 |
| URL-import / media-process-security integration | **3 / 5 passed**, included in 198 |
| Security-notification / account-email integration | **5 / 3 passed**, included in 198 |
| Private-staging mail / GHCR release-policy / registry-transfer units | **28 / 44 / 18 passed**, included in 691 |
| Production build | **PASS: Next Web, Nest API, Worker and all shared packages** |
| Unhandled promise rejections / unexpected skips | **0 / 0** |

Intentional integration skips: real semantic provider 2, real transcription 2,
real reframe provider 4, real final selection 1, optional reframe case 1.
These are declared provider opt-ins, not hidden security-test exclusions. Unit
count increases by ten versus the prior 681 baseline; integration counts remain
198 passed / 10 intentional skips. CI cleanup of its own ephemeral Compose project
passed. No canonical/staging credentials or live billing were supplied.

### Browser evidence boundary

`.github/workflows/ci.yml` runs no Playwright E2E command or actual browser codec
probe. The **33/33 local browser executions** remain separate evidence: Chrome
primary **24/24**, bundled Chromium compatible **8/8**, Chrome development-mode
password-reset replay **1/1**; **24 distinct scenarios**, nine duplicate browser/
mode executions, zero failures/skips/retries. Real creator playback progression,
download/hash, signed media/workspace authorization assertions remained enabled.
Bundled Chromium 140 lacks H.264/AAC and is deliberately restricted to compatible
non-media coverage; installed Chrome 156 passed codec APIs and actual playback.
Password-reset initialization, URL scrubbing and mandatory MFA passed locally in
production and development mode; no hosted client/browser coverage is claimed.
The config/CLI-specific targeted TypeScript/ESLint results are local evidence;
normal CI lints/typechecks its existing maintained paths, not a new browser job.
No media pipeline was rerun during this push/CI task.

### Dependency and release-impact verification

Direct local Web resolution and the unchanged approved lock confirm Next **16.4.1**,
React/React DOM **19.2.0**, PostCSS **8.5.23**, Sharp **0.35.5**, Web source-map-js
**1.2.2**. Hosted frozen installation passed and Next build explicitly reports
16.4.1; no additional hosted runtime-version-dump step was added. All 51 ledger
GHSA IDs exactly match the preserved before/after audit difference and are absent
from that after-audit. This was ledger/graph verification, not a new advisory scan.
The **61 remaining non-Web IDs (1 critical, 24 high, 31 moderate, 5 low)** remain
open. The critical preserved finding is fast-xml-parser GHSA-m7jm-9gc2-mpf2.
No extra dependency update or whole-repository security clearance is claimed.

| Image | Required next release action | Verified reason |
|---|---|---|
| clip-web | Rebuild | Next dependency graph and reset-page client correction since existing Web source |
| clip-api | Rebuild | S1 auth/MFA abuse controls and S2A/S2B shared storage/media/security code since existing API source |
| clip-worker | Rebuild | S1 URL defenses, S2A storage integrity and S2B parser/process supervision since existing Worker source |
| clip-migrate | Retain existing verified digest | No database manifest/schema/migration, migration Dockerfile, workspace config or runtime-packaging change since its locked source |

Dockerfiles deploy only the selected application/database dependency closures.
All **12 non-Web importers and 724 reachable snapshots/package metadata entries**
match the existing migration image source `7d39f98d19874dc97a133ab2e5c0190950d74e04`.
Whole-context COPY/lock changes could invalidate build caches, but do not require
replacing the unchanged database-only migration runtime. No new migration is
introduced. Actual new Docker image builds, publication, digest verification,
transfer and deployment remain separately authorized future work. Existing mixed
GHCR/GAR locks, image digests, transfer receipts and rollback evidence are unchanged.
Security corrections are in source; existing staging images remain unpatched.

Read-only Google Console list/detail check confirmed `clipforge-staging`,
`us-central1-a`, **Stopped (required Compute TERMINATED state)**, with the same
100 GB standard boot disk and Keep disk policy. No VM start, Cloud Shell
reconnection, disk/IAM/network change or cloud operation was performed beyond
viewing those pages. No Stripe operation, registry workflow or staging mutation.

**S2C-1 push/standard CI: PASS. Public beta: NOT READY.** Next recommended bounded
milestone is S2C-2: critical/high non-Web dependency reachability/compatibility
triage and approved minimal fixes (AWS XML parsing first, then shared mail,
validation and request-facing dependencies), followed by a separately reviewed
media-parser isolation architecture. No implementation is authorized here.

Only this remediation report and its companion S2C-1 browser-correction report
were modified in this task. Sanitized local receipts/logs are under ignored
`.deploy-test-s2c1-remote/`. Documentation updates remain uncommitted and unpushed;
no publication, transfer, deployment or further source change was initiated.
