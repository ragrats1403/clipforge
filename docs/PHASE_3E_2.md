# Phase 3E.2 — Mandatory MFA and secure administrator access

## Policy and state machine

Every session-mode interactive login is password-first and receives only a ten-minute `MFA_REQUIRED` session. It has no workspace memberships in `/auth/me` and cannot pass `SessionGuard`, which protects application, workspace, usage, and billing APIs. Its only permitted surface is the pending-auth guard used for email verification, TOTP enrollment/challenge, recovery-code challenge, `/auth/me`, and logout.

The supported path is `password → verified email → enrollment when needed → TOTP/recovery verification → rotated MFA_VERIFIED session`. System administrators use the same credential/verifier and receive `ADMIN_MFA_VERIFIED` only through `/admin/login` and `/admin/verify-2fa`. A normal login by an administrator does not confer administrator assurance. Existing active password-only sessions were converted to short-lived `MFA_REQUIRED` challenges by the forward migration; password reset continues to revoke every session and does not modify the enrolled factor.

## TOTP and recovery security

- RFC 6238-compatible SHA-1, six-digit, 30-second TOTP with one-step clock tolerance.
- 160-bit random Base32 secret; the provisioning URI/QR is generated in memory and never persisted or logged.
- AES-256-GCM encryption at rest using `MFA_ENCRYPTION_KEY`, separate from session and account-action keys. `MFA_KEY_VERSION` is persisted for an operational re-encryption migration.
- Accepted time steps are persisted and conditionally advanced, preventing replay and concurrent reuse.
- Redis applies user-and-network-bound bounded verification throttling; PostgreSQL remains factor authority.
- Ten high-entropy recovery codes are shown once, SHA-256 hashed, and consumed by a conditional transaction. Concurrent reuse yields one winner.
- Production configuration rejects the development MFA key. Staging and production must supply independent 32-byte base64 keys through their secret manager.

## Existing-user migration

Migration `20261013000100_phase_3e_2_mandatory_mfa` preserves every user, workspace, project, billing row, credit record, and subscription mapping. It marks existing active sessions `MFA_REQUIRED` with a ten-minute challenge expiry. Existing users authenticate with their current password, then enroll without being asked for a factor they do not yet possess.

The migration was applied to `clip_platform` only after backup `.backups/20261013-205859` and successful zero-to-current migration/MFA tests in disposable `clip_integration_*` databases. Neither protected Stripe subscription was accessed or changed.

## Administrator provisioning and entitlement

Administrators are default-denied by `User.isSystemAdmin`. Public registration cannot set it. A trusted operator may run `pnpm account:provision-admin` with `CLIPFORGE_ADMIN_EMAIL`, `CLIPFORGE_ADMIN_PASSWORD`, and `CLIPFORGE_ADMIN_DISPLAY_NAME`; production additionally requires `CLIPFORGE_ALLOW_PRODUCTION_ADMIN_PROVISIONING=true`. The command reuses the production Argon2id owner provisioning path, assigns the existing `internal-owner-quota-v1` workspace policy, revokes sessions, and requires MFA enrollment at next login. It never creates Stripe grants. Credit enforcement already treats that policy as a true internal exemption while physical limits remain active.

## Surfaces

- `/auth/setup-2fa`: in-memory QR/manual key, confirmation, one-time recovery-code acknowledgement.
- `/auth/verify-2fa`: TOTP or recovery code.
- `/security`: MFA status, remaining recovery-code count, active sessions, and recent security events.
- `/admin/login`, `/admin/verify-2fa`, `/admin`: explicit administrator path and minimal real identity/assurance/entitlement/API status.

## Audit events

PostgreSQL records enrollment, success/failure, recovery-code consumption, administrator login, and provisioning/session-revocation evidence without OTPs, secrets, recovery codes, cookies, or passwords. IP values are stored only as SHA-256 digests.

## Configuration

Required outside local development:

```text
MFA_ENCRYPTION_KEY=<base64 encoded random 32-byte value>
MFA_KEY_VERSION=v1
MFA_CHALLENGE_TTL_SECONDS=600
MFA_RATE_LIMIT_WINDOW_SECONDS=300
MFA_RATE_LIMIT_MAX_ATTEMPTS=5
```

Keys must differ by environment. Rotation requires retaining the previous key during a controlled re-encryption operation; automatic multi-key decryption is not yet implemented.

## Verification record and remaining acceptance

Verified on 2026-10-14:

- backup before migration;
- 21/21 migrations from zero in disposable databases;
- canonical forward migration without reset;
- password-only restriction, encrypted secret, TOTP enrollment, session rotation, replay rejection, recovery-code single use and concurrent-use fencing;
- existing auth/owner integration compatibility;
- 182 unit tests, focused auth/MFA integration 12/12, typecheck, lint, Prisma validation, and production build.

Phase 3E.2 remains **PARTIAL** until the following mandatory product surfaces are completed and browser-tested: authenticator replacement, recovery-code regeneration, individual session revocation, recent-password/fresh-MFA step-up for factor changes, security notification email, stronger operator-assisted lost-factor recovery, richer worker/queue/failure metrics on `/admin`, and the complete Playwright matrix for new/existing/admin users. The present implementation does not claim those scenarios passed.

## Phase 3E.2B management additions — 2026-10-14

Forward migration `20261014000100_phase_3e_2b_mfa_management` adds per-session step-up timestamps and expiring pending replacement secrets. A new backup was created at `.backups/20261014-003752` before applying it. Replacement preserves the old authenticator until the new code succeeds, expires after ten minutes, atomically swaps the encrypted secret, regenerates recovery codes, revokes other sessions, rotates the current session, and records `MFA_REPLACED`. Abandoned attempts therefore do not lock out the account.

The Account Security page now supports recent-password plus fresh-TOTP step-up, replacement enrollment, recovery-code regeneration, individual session revocation, and step-up-protected revocation of all other sessions. Recovery regeneration atomically invalidates every old code and displays ten replacements once. The primary lost-factor path remains password plus a single-use recovery code; loss of both factors intentionally has no email-only self-service bypass.

Trusted administrator factor-loss recovery uses `pnpm account:recover-admin-mfa`. It requires the exact canonical administrator email and exact `RESET-MFA:<normalized-email>` operator confirmation, verifies `isSystemAdmin`, revokes every session, deletes only that administrator's factors, records an audit event, and forces normal re-enrollment. It is not exposed over HTTP.

Key rotation uses `MFA_DECRYPTION_KEYS` as a versioned old-key ring while `MFA_KEY_VERSION` and `MFA_ENCRYPTION_KEY` identify the active encryption key. `pnpm mfa:rotate-keys` is dry-run by default; `--execute` conditionally and resumably re-encrypts records. Output contains counts and versions only. An old key is safe to retire only when `oldKeyRetirementSafe` is true. Back up the database first and keep both old and new keys available during a staged deployment.

The administrator endpoint now derives queue counts, recent failed jobs, Redis connectivity, and recent worker heartbeat from real PostgreSQL/Redis state. Missing heartbeat is reported unavailable rather than healthy.

Phase 3E.2B is still **PARTIAL**: durable security-notification email delivery and its Mailpit evidence are not implemented, management/browser Playwright acceptance has not run, the full integration suite has not been rerun, and key-rotation behavior needs dedicated previous-key/interruption integration tests before old keys may be retired.

## Phase 3E.2C security notifications

Migration `20261014000200_phase_3e_2c_security_notifications` adds a durable `SecurityNotification` intent with a unique operation idempotency key, delivery status, bounded attempt count, retry availability, failure code, and sent timestamp. Security mutations enqueue this intent and an outbox event in the same PostgreSQL transaction. BullMQ remains delivery transport only; PostgreSQL remains authoritative. Worker retries cannot repeat the security mutation, duplicate queue delivery becomes a no-op after `SENT`, stale `SENDING` rows are reconciled, and permanent failure remains visible as `FAILED` after the configured attempt ceiling.

Notification bodies are deliberately generic and never contain passwords, TOTP values or secrets, provisioning URLs, recovery codes, session identifiers, or encryption keys. Enrollment, authenticator replacement, recovery-code regeneration, password reset, broad session revocation, and trusted administrator MFA recovery create notifications. Notification failure never rolls back the already committed security change.

A pre-migration backup was created at `.backups/20261014-005317`. The forward migration was applied without resetting `clip_platform` and was also applied to `clip_integration`. Local Mailpit acceptance delivered a persisted recovery-code-regeneration notification and recorded the row as `SENT`. Deterministic integration coverage verified temporary provider failure, retry, persisted success, duplicate queue idempotency, and secret-free content.

Phase 3E.2C remains **PARTIAL** at this checkpoint. The complete ordinary-user, security-management, and administrator Playwright matrix; MFA-aware creator helpers; all notification types through Mailpit; mixed-key/interrupted key-rotation integration tests; and the complete isolated integration regression have not all run. These are acceptance gaps, not claimed passes.

## Phase 3E.2D execution evidence

The Playwright session-registration helper now follows the legitimate email-verification and authenticator-enrollment UI and generates RFC 6238 codes inside the disposable test runner. It does not forge cookies, alter session assurance, or introduce a product bypass. The isolated E2E database was recreated through the allowlisted `clip_e2e` guard and all 23 migrations were applied.

The full existing E2E command completed with its final Playwright status recorded as passed. Executed suites included creator journey (1 passed), retry journey (1 passed), URL/provider journeys (4 passed), and session/auth journeys (6 executed by the final suite). Creator media suites still use the explicitly isolated development-identity mode before the script switches to session mode; they have not yet been fully converted to mandatory MFA and therefore are supporting creator regression evidence, not MFA-aware creator evidence.

| Scenario | Evidence | Executed? | Result | Test file / limitation |
|---|---|---:|---|---|
| Creator automatic workflow | Browser | Yes | PASS | `creator-journey.spec.ts`; isolated dev identity, not MFA-aware |
| Creator retry workflow | Browser | Yes | PASS | `retry-journey.spec.ts`; isolated dev identity, not MFA-aware |
| URL/provider creator UI | Browser | Yes | PASS | `url-import.spec.ts`, `social-url-providers.spec.ts` |
| New-user email verification and enrollment | Browser | Yes | PASS | `session-auth.spec.ts` with `mfa.ts` helper |
| Session/auth suite | Browser | Yes | PASS | Six scenarios executed; final Playwright status passed |
| Security-management UI matrix | Browser | No | NOT RUN | Replacement/regeneration/two-context revocation matrix absent |
| Administrator MFA matrix | Browser | No | NOT RUN | Dedicated administrator Playwright spec absent |
| Six notification operations | SMTP/integration | Partial | PARTIAL | Durable retry/idempotency and one real Mailpit delivery passed; all six operations were not individually delivered |
| Key rotation | Integration | No | NOT RUN | Mixed-key/interruption/retirement matrix absent |
| Concurrency races | Integration | Partial | PARTIAL | OTP and recovery consumption races covered; complete replacement/regeneration matrix absent |
| Full unit regression | Unit | Yes | PASS | 182 passed |
| Full isolated integration regression | Integration | Yes | PASS | 117 passed, 10 provider-opt-in skipped |
| Typecheck, lint, Prisma, build | Static/build | Yes | PASS | Executed sequentially |

The first browser attempt was blocked by a stale repository-owned Next.js development process holding `.next/dev/lock`. The exact process was identified by command line, only that stale process was terminated, and the complete E2E command was rerun successfully. Phase 3E.2D remains **PARTIAL** because the dedicated security-management/admin browser suites, complete MFA conversion of creator fixtures, six-event Mailpit matrix, and key-rotation acceptance remain mandatory and unexecuted.

## Phase 3E.2E acceptance execution — 2026-10-14

A dedicated `mfa-security-management.spec.ts` browser suite now uses disposable registered users, Mailpit email verification, password authentication, legitimate TOTP enrollment, and independent browser contexts. It does not seed sessions or alter assurance state.

The suite executed three scenarios. Authenticator replacement proved that the original factor remained usable while replacement was pending, the replacement could be confirmed only with its own TOTP, the current session was rotated, and another authenticated browser session was rejected by `/auth/me` after activation. Recovery-code regeneration proved that password plus fresh-TOTP step-up was required and that ten replacement codes were returned without retaining the sampled prior code. Broad session revocation proved immediate backend rejection of the other browser session while preserving the stepped-up current session.

The initial combined run completed two scenarios and failed the replacement scenario before its security assertions because the first verification email had not reached Mailpit within the former 30-second test wait during worker startup. The test-only Mailpit polling ceiling was increased to 60 seconds; the replacement scenario then passed in 55.6 seconds. No product authentication or notification behavior was weakened.

| Workstream | Tests added | Tests executed | Passed | Failed | Skipped | Evidence |
|---|---:|---:|---:|---:|---:|---|
| Ordinary MFA browser | 3 | 4 (including one retry) | 3 final scenarios | 1 transient first attempt | 0 | `tests/e2e/mfa-security-management.spec.ts` |
| Administrator browser | 0 | 0 | 0 | 0 | 15 required scenarios | Dedicated spec remains absent |
| Creator MFA E2E | helper extended | 0 converted media suites | 0 | 0 | media suites remain on isolated development identity | `tests/e2e/mfa.ts` |
| Security notifications | 0 this checkpoint | 0 six-event matrix | 0 | 0 | 6 event deliveries plus failure lifecycle | Earlier one-event Mailpit and deterministic retry coverage remain supporting evidence only |
| Key rotation | 0 | 0 | 0 | 0 | 15 required scenarios | Dedicated isolated rotation suite remains absent |
| Concurrency | 0 | 0 new race matrix | 0 | 0 | required replacement/regeneration/session races | Existing OTP/recovery consumption fencing remains supporting evidence only |

Static validation after these test additions: ESLint passed with zero warnings and repository typecheck passed across all configured workspaces. The broad unit, integration, complete Playwright, Prisma, and production-build gates were not rerun at this checkpoint because mandatory workstreams B–F remain unimplemented; prior Phase 3E.2D results are not relabeled as new Phase 3E.2E executions.

Phase 3E.2E remains **PARTIAL — SECURITY ACCEPTANCE INCOMPLETE**. The ordinary-user replacement and session-management browser coverage materially advances acceptance, but the administrator browser matrix, MFA conversion of media-heavy creator suites, six-event Mailpit matrix, isolated key-rotation matrix, and required concurrency race matrix remain mandatory before READY can be claimed.

## Phase 3E.2F administrator browser acceptance — 2026-10-14

The dedicated `admin-mfa.spec.ts` suite provisions unique disposable administrators through the trusted operator command, then performs all authentication and MFA transitions through browser UI. It does not forge cookies, inject assurance, use development identities, or access `clip_platform`.

A routing defect was discovered and fixed: the global production-entry guard allowed `/auth/` and `/billing/` mutations but omitted `/admin/`, so `POST /admin/login` returned `404 DIRECT_PIPELINE_ENTRY_DISABLED` before reaching `AdminController`. The guard now permits the narrowly scoped administrator routes while continuing to reject direct pipeline mutations. Unit regression coverage explicitly checks both administrator routes and the still-blocked transcript pipeline route.

The trusted provisioning command was also made portable to the Playwright child-process environment by replacing top-level awaits with an explicit async entrypoint. A new `account:revoke-admin` command requires the exact canonical email and exact `REVOKE-ADMIN:<normalized-email>` confirmation, revokes active sessions transactionally, clears only the global administrator flag, writes audit evidence, and enqueues a security notification. It is not an HTTP endpoint. A read-only inspection command exposes only non-secret acceptance state.

The administrator dashboard now renders the real database, Redis, worker, queue, and recent-failure values already returned by the protected API. A missing worker heartbeat is displayed as `unavailable`. Logout uses the canonical backend session revocation endpoint. Internal-workspace Usage now displays `Unlimited — Internal Admin`; the underlying exemption remains the existing workspace policy and creates no Stripe or commercial credit grant.

| Scenario | Test | Executed | Result | Evidence / limitation |
|---|---|---:|---|---|
| Admin login page and password-only restriction | administrator requires admin MFA… | Yes | PASS | Browser plus `/admin` returned 403 before MFA |
| Incorrect/correct TOTP and admin assurance | administrator requires admin MFA… | Yes | PASS | Incorrect code rejected; API returned `ADMIN_MFA_VERIFIED` after correct code |
| Dashboard, refresh, metrics, worker unavailable | administrator requires admin MFA… | Yes | PASS | Browser and API; API/database/Redis healthy, queue numeric, missing heartbeat unavailable |
| Admin logout and post-logout rejection | administrator requires admin MFA… | Yes | PASS | Browser logout; subsequent `/admin` returned 401 |
| Ordinary OWNER/header spoofing denied | ordinary owner and normal MFA sessions… | Yes | PASS | Genuine owner session plus client role headers returned 403 |
| Normal MFA does not imply admin assurance | ordinary owner and normal MFA sessions… | Yes | PASS | Enrolled administrator using ordinary login still received 403 from `/admin` |
| Trusted privilege revocation | trusted privilege revocation… | Yes | PASS | Existing privileged session immediately returned 401; flag false and audit metadata persisted |
| Ordinary account after revocation | trusted privilege revocation… | Yes | PASS | Normal password+TOTP login retained ordinary project access |
| Internal exemption isolation | internal exemption is workspace-scoped… | Yes | PASS | Internal policy, zero credit grants, Usage display; ordinary workspace policy differed |

Four Playwright cases were added. Each has a final passing execution. A consolidated run after fixes recorded three passes and one browser navigation-race failure; that scenario then passed alone. A later requested session-auth plus ordinary-management compatibility command stalled without producing scenario results and was terminated, so it is not counted as passing. Consequently this checkpoint is **ADMIN ACCEPTANCE: PARTIAL**, despite all administrator-specific scenarios passing.

Focused non-browser regression passed: production-entry guard unit tests 4/4, ESLint, repository typecheck, and the full isolated integration suite 117 passed with 10 intentional provider-opt-in skips. No production build was rerun because the changes were localized and the earlier production build evidence remains unchanged.

## Phase 3E.2F.1 administrator acceptance closure — 2026-10-17

Administrator acceptance is **PASS**. The four administrator scenarios passed together in the final compatibility process, and prior clean consolidated administrator executions provide the requested repeat evidence. The final combined administrator, MFA-management, and canonical session-auth selection completed with Playwright status `passed`, zero failed tests, and exactly 11 selected tests.

The apparent compatibility “stall” was a test-harness problem rather than an authentication deadlock. The broad runner passed the substring `session-auth.spec.ts`, which also selected the legacy `local-session-auth.spec.ts`; that password-only suite cannot complete under mandatory MFA and could consume the eight-minute test ceiling. The corrected runner uses path-anchored selection and verifies the expected test count with Playwright `--list` before starting any browser or application process.

Several stale UI locators amplified the cost of diagnosis. The canonical creator logout is now inside the account menu and the login submit button is named `Continue`; old tests waited for removed `Sign out` and `Sign in` controls. Because Playwright previously had no action timeout, either mismatch inherited the entire test timeout. Browser actions are now bounded to 15 seconds and navigation to 30 seconds, while explicit media-state polling retains its justified longer timeout. Password-reset compatibility now uses a fresh browser context, waits for client hydration, requires the existing TOTP after reset, and waits for a fresh TOTP step to preserve replay protection.

The focused command is:

`pnpm test:e2e:admin-acceptance`

It refuses non-allowlisted databases, recreates only `clip_e2e`, flushes only Redis DB 1, applies migrations once, uses deterministic local media providers, starts one supervised API/Web/worker lifecycle, runs one Playwright worker, and has a 15-minute global ceiling. `-Suite Admin` and `-Suite Session` permit narrow diagnosis; `-Grep` permits a named focused retry; `-SkipPreparation` reuses an already prepared disposable environment. These diagnostic options retain the disposable-database assertion and do not create a production authentication bypass.

Final evidence:

| Gate | Result | Evidence |
|---|---|---|
| Consolidated administrator browser suite | PASS | 4/4 in the final combined process; earlier clean consolidated runs also passed 4/4 |
| Ordinary MFA security management | PASS | 3/3 in the final combined process |
| Session/auth compatibility | PASS | 4/4 in the final combined process; focused password-reset rerun passed in 50.6 seconds and expiry/throttling rerun passed in 22.9 seconds |
| Combined browser compatibility | PASS | 11/11 selected; `test-results/e2e/.last-run.json` recorded `status: passed` and no failed tests |
| Production-entry guard unit tests | PASS | `tests/unit/auth-security.test.ts`: 4/4 |
| Typecheck | PASS | All configured workspaces completed successfully |
| ESLint | PASS | Zero warnings/errors |

No runtime authentication guard was weakened. Password-only administrator access, ordinary-user privilege isolation, immediate server-side privilege revocation, CSRF/origin enforcement, MFA replay protection, internal-entitlement isolation, and the production direct-pipeline guard remain enforced. No canonical development data or protected Stripe subscription was accessed or modified. The overall Phase 3E.2 remains PARTIAL pending the separately scoped creator-MFA conversion, complete notification matrix, key-rotation acceptance, and concurrency workstreams.

## Phase 3E.2G MFA-authenticated creator acceptance — 2026-10-17

Creator acceptance is **PASS**. All media-heavy browser journeys now create an independent disposable ordinary account through the public registration form, consume the real Mailpit verification link, enroll a real disposable TOTP authenticator, acknowledge recovery codes, and continue with a server-side `MFA_VERIFIED` OWNER session. The creator suites no longer load `identity.json`, send development identity headers, or append a development user to application URLs.

The bounded command is:

`pnpm test:e2e:creator-mfa`

It verifies the allowlisted `clip_e2e` database, Redis DB 1, the isolated MinIO bucket, local Mailpit, session authentication, disabled development authentication, and exact Playwright test counts before starting a supervised stack. Automatic, retry, and URL/provider groups use fresh disposable identities and the provider settings appropriate to each group. The final consolidated execution passed all six selected scenarios: automatic workflow 1/1, deterministic retry 1/1, and URL/provider workflows 4/4. The existing administrator/MFA/session compatibility selection subsequently passed 11/11 in one bounded lifecycle.

Two product defects previously hidden by the development identity were corrected:

- The production-entry guard omitted the existing clip-editor mutation routes. It now narrowly permits `/project-workflow-clips/` and `/clip-edit-revisions/` while direct transcript/pipeline entry remains blocked. The focused guard test passed 4/4.
- A Trial workspace could not start any URL import because the API reserved the 524,288,000-byte infrastructure ceiling while the Trial per-source cap is 500,000,000 bytes. URL imports now reserve `min(workspace source cap, infrastructure cap)`, and the worker enforces that exact reservation during streaming and media validation. This preserves both plan and physical limits. Direct URL/provider browser acceptance passed 4/4; durable download, active cancellation, stale-lease recovery, and effective quota reservation integration coverage passed.

Final evidence:

| Gate | Result | Evidence |
|---|---|---|
| Legitimate creator identity and MFA | PASS | Registration, Mailpit verification, TOTP enrollment, recovery-code acknowledgement, `/auth/me` assurance and OWNER role in `tests/e2e/mfa.ts` |
| Automatic creator workflow | PASS | 1/1; upload, ingestion, workflow, preview/download, editor revision/render, reload persistence, database/artifact integrity |
| Retry workflow | PASS | 1/1; deterministic provider failure, authoritative retry, completed output |
| URL/provider workflows | PASS | 4/4; durable direct import across refresh, four responsive viewports, YouTube/TikTok recognition, unsupported-page handling |
| Workspace isolation | PASS | Cross-workspace project read returned 404 from the authenticated browser session |
| MFA/admin/session compatibility | PASS | 11/11 (`admin-mfa`, `mfa-security-management`, canonical `session-auth`) |
| Focused integration | PASS | 27/27 across project workflow, usage, credits, auth, MFA, and URL import |
| Typecheck / ESLint / Prisma | PASS | Repository typecheck, zero-warning lint, and Prisma schema validation |
| Production build | PASS | Next.js, API, worker, and package builds completed |

No Stripe call or purchase occurred, no canonical development database was reset, and neither protected subscription was accessed or changed. Phase 3E.2 as a whole remains **PARTIAL** only because the separately scoped full notification matrix, key-rotation acceptance, and concurrency workstreams remain outstanding; creator MFA acceptance itself is complete.

## Phase 3E.2H security-notification acceptance — 2026-10-18

Security-notification acceptance is **PASS**. The exact-count command `pnpm test:e2e:security-notifications` recreates only the allowlisted `clip_e2e` database, flushes only Redis DB 1, applies all migrations, uses local Mailpit and the normal email worker, and runs one Playwright worker. The final consolidated execution passed 6/6 in 1.9 minutes.

Every scenario performed the real security mutation against a disposable canonical identity. Acceptance then required a unique non-empty operation idempotency key, its `SecurityNotification` row, a `PUBLISHED` outbox event, exactly one worker attempt, a non-null delivery timestamp, final `SENT` state, the correct Mailpit recipient/subject/body, and absence of the disposable password, TOTP secret, recovery codes, provisioning URI, cookies, tokens, or encryption keys.

| Notification | Operation executed | Mailpit delivered | Persisted SENT | Secret check | Result |
|---|---|---|---|---|---|
| MFA enrollment | Public registration, Mailpit email verification, real TOTP enrollment and recovery-code acknowledgement | Yes | Yes; attempt 1 | PASS | PASS |
| Authenticator replacement | Password plus fresh-TOTP step-up, new factor confirmation and recovery-code rotation | Yes | Yes; attempt 1 | PASS | PASS |
| Recovery-code regeneration | Password plus fresh-TOTP step-up; old code rejected by the authenticated MFA endpoint | Yes | Yes; attempt 1 | PASS | PASS |
| Password reset | Real reset email/link and completed reset; old session rejected and existing MFA still required | Yes | Yes; attempt 1 | PASS | PASS |
| Broad session revocation | Two browser contexts, step-up and revoke-other-sessions; other session rejected while current session remained valid | Yes | Yes; attempt 1 | PASS | PASS |
| Admin MFA recovery | Trusted provisioning, real admin enrollment, trusted local recovery command and privileged-session revocation | Yes | Yes; attempt 1 | PASS | PASS |

Worker-only durability coverage in `security-notifications.test.ts` passed 5/5. It proves concurrent idempotent creation produces one intent/outbox, transaction rollback leaves neither, a manipulated user id cannot claim or redirect another user's notification, concurrent duplicate processing has one sender, a persisted stale `SENDING` claim survives worker interruption and is reconciled by a new processor, temporary SMTP failure retries to `SENT` without repeating the committed audit/security operation, retry exhaustion remains visibly `FAILED`, and repeat outbox publication does not republish the same event. Together with existing email/auth/MFA tests, the focused integration run passed 17/17.

The delivery contract is intentionally logical idempotency with at-least-once transport, not guaranteed physical exactly-once email. If an SMTP server accepts a message but the process loses the acknowledgement before `SENT` is committed, recovery may send a duplicate. Stable notification identity, state claims, outbox idempotency, and duplicate processor suppression minimize this window; the UI/security mutation never depends on email delivery success.

Two acceptance defects were corrected. The trusted `recover-admin-mfa.ts` command used top-level await and failed in the Playwright child-process CJS context; it now uses the repository-standard explicit async entrypoint without changing its authorization contract. The shared registration helper previously abandoned its React hydration wait after two seconds and could click an inert form; it now requires observable hydration within a bounded 15-second window. The notification harness also uses the supported 500 ms minimum reconciliation interval.

Regression evidence after the changes: security-operation/Mailpit browser matrix 6/6, administrator/MFA/session browser compatibility 11/11, focused notification/auth/MFA integration 17/17, repository typecheck PASS, ESLint PASS, Prisma validation PASS, and production build PASS. No Stripe operation occurred and neither protected subscription nor `clip_platform` was accessed or modified.

Overall Phase 3E.2 remains **PARTIAL** pending the separately scoped encryption-key rotation and concurrency/final-regression acceptance workstreams.

## Phase 3E.2I MFA encryption-key rotation acceptance — 2026-10-18

MFA key-rotation acceptance is **PASS**. Testing used only an allowlisted, freshly migrated integration database, Redis DB 1, and deterministic test-only 32-byte keys. It did not read or alter `clip_platform`, the development MFA key ring, Stripe, or either protected subscription.

The audit found and fixed one security-relevant retirement defect: the prior maintenance command migrated and counted only active authenticator secrets. A pending authenticator replacement could still depend on the retiring key while the command incorrectly reported retirement as safe. Rotation is now implemented in a shared, testable primitive which scans, migrates, and fences both `encryptedSecret`/`keyVersion` and `pendingEncryptedSecret`/`pendingKeyVersion`. The operator command delegates to that primitive and requires an explicit version-bound confirmation outside tests.

| Scenario | Result | Evidence |
|---|---|---|
| Key A enrollment and authentication | PASS | Real `MfaService` enrollment/confirmation in disposable database |
| Mixed A/B deployment | PASS | A-encrypted users and newly B-encrypted users authenticate with the B-active/A-retained ring |
| Dry run | PASS | Candidate/active/pending counts returned; byte-for-byte database snapshot unchanged |
| Bounded interruption and resume | PASS | One-record batch leaves retirement blocked; subsequent run completes remaining active and pending secrets |
| Concurrent execution | PASS | Conditional version/ciphertext updates fence two simultaneous rotation runs without corruption |
| Idempotent restart | PASS | Completed rerun reports zero candidates and makes no additional changes |
| Pending replacement | PASS | Pending secret is re-encrypted to B; recovery codes and replacement state remain intact |
| Admin identity | PASS | Admin TOTP authentication and `isSystemAdmin` survive rotation |
| Old-key retirement | PASS | Blocked while any active or pending A reference exists; B-only authentication succeeds after migration |
| Missing/wrong key | PASS | Authentication and migration fail closed |
| Corrupted/truncated ciphertext | PASS | Authentication fails closed; no plaintext fallback |
| Invalid key-ring configuration | PASS | Configuration validation rejects invalid material |

Operational rollout order is: (1) retain A and distribute B to every API/worker instance; (2) deploy mixed-key readers; (3) make B active for new writes; (4) run dry-run and back up the target database; (5) execute bounded, resumable batches; (6) require zero active **and pending** A references; (7) only then remove A in a later deployment. During migration, rollback must retain both keys because records already rewritten under B cannot be read by an A-only deployment. Backups containing A-encrypted records require securely retained historical key material under the separate backup-retention policy.

Focused execution: `pnpm test:integration tests/integration/mfa-key-rotation.test.ts tests/integration/mfa.test.ts` passed 4/4; repository typecheck passed. The command emits counts and versions only—never key material, plaintext TOTP secrets, or ciphertext. Phase 3E.2 remains **PARTIAL** because the separately scoped concurrency and final full-regression workstreams remain outstanding.

Files changed for this workstream: `apps/api/src/mfa-key-rotation.ts`, `scripts/rotate-mfa-keys.ts`, `tests/integration/mfa-key-rotation.test.ts`, and this document. No schema migration or application data migration was required.

## Phase 3E.2J final concurrency acceptance — 2026-10-18

This checkpoint adds executable PostgreSQL/Redis concurrency acceptance in `tests/integration/security-concurrency.test.ts`. It preserves the previous F.1/G/H/I evidence above. All state-changing fixtures use allowlisted disposable integration/E2E databases and test keys; no Stripe requests or development-key rotation are part of this workstream.

### Demonstrated defects and corrections

The first focused run passed five tests and failed two: a revoked MFA challenge still rotated into a valid full session, and concurrent recovery-code regeneration accepted the same step-up grant twice. The former occurred because rotation ignored the count returned when revoking the originating session; the latter checked step-up outside the mutation transaction. The correction serializes account security mutations using the canonical `User` row lock and validates the originating session after acquiring that lock. Credential updates, recovery codes, audit success, notification intent/outbox and session rotation now share one PostgreSQL transaction. Rotation must revoke exactly one unexpired source session before creating a successor.

Password login rechecks its previously verified password hash and live administrator role under the same account lock before creating a challenge. Password reset takes the account lock before changing the password and revoking sessions, preventing an already-verified old-password login from creating a post-reset challenge. A final controlled-barrier test also demonstrated that registration could commit the identity, allow reset to commit, and then issue its initial challenge. The initial challenge is now created in the same transaction as the account, workspace and verification-email intent, so reset cannot miss it. The test first failed, then the complete 20-test concurrency suite plus existing auth/MFA regression passed 29/29 after correction. Trusted administrator revocation now reuses an internal operator-only function with exact identity/confirmation matching, account locking, role removal, session revocation, audit and notification in one transaction. It has no public route.

Failed verification audits are persisted separately after rollback, so an unsuccessful security mutation cannot erase failure evidence. AES-GCM decryption explicitly requires a 16-byte authentication tag and rejects truncated payloads. Authenticator replacement preserves the originating session's administrative versus ordinary assurance rather than elevating it merely because the account has an administrator role. Key rotation uses the same account lock around its ciphertext/version compare-and-swap, preventing a simultaneous factor change from restoring an obsolete encryption version after a retirement check.

### Conflict policy and authorization boundary

Replacement preparation intentionally supports the short-lived step-up window: multiple preparations may succeed, but the last committed pending secret is authoritative. Superseded secrets cannot be confirmed. Confirmation rotates the session, revokes other sessions, replaces recovery codes and clears pending state atomically. Recovery-code regeneration and broad session revocation consume step-up by clearing its timestamp; a second operation from that same grant fails. Step-up remains bound to the canonical session and its expiry.

An ordinary protected request already authorized before revocation commits may finish; revocation does not cancel arbitrary in-flight application work. Every new authorization check after committed revocation rejects that session. Sensitive security mutations additionally revalidate within the account transaction, and full-session creation conditionally claims the still-live source session. Neither refresh/last-seen updates nor session listing can revive revoked rows.

### Concurrency scenario matrix

| Scenario | Persisted invariant checked |
|---|---|
| Logout while TOTP verification is blocked by a database barrier | No rotation from a revoked source challenge |
| Concurrent same-TOTP submission, ordinary and administrator | One accepted time step and one successful rotation |
| Concurrent recovery-code use across independent challenges | One consumed code, one successful verification |
| Concurrent regeneration from one step-up | One authoritative generation, ten hashes, one notification |
| Superseding replacement preparations and competing confirmations | One pending factor, one confirmed factor, other/current prior sessions revoked |
| Replacement confirmation versus expiry with controlled transaction barrier | Expired pending factor never activates; old encrypted factor unchanged |
| Recovery consumption versus regeneration | Deleted generation cannot be consumed or recreated afterward |
| Concurrent password/TOTP step-up and sensitive operations | One replay-protected proof; consumed/expired assurance rejected |
| Cross-account and individual session revocation versus refresh/listing | Ownership enforced; revoked session remains invalid and absent from active listing |
| Broad session revocation versus logout | No resurrection; consumed step-up |
| Password reset versus MFA, refresh and security mutation | All prior sessions revoked; authenticator remains enrolled |
| Password reset after password validation but before session creation | Old-password login rejected; no post-reset challenge |
| Password reset during registration completion | Initial challenge is already persisted and is revoked; no later challenge is minted |
| Administrator revocation versus MFA/refresh/security mutation | Role false, no active target sessions, unrelated admin intact, audit/notification persisted |
| Trusted administrator factor recovery versus an uncommitted MFA successor | Successor revoked, factors removed, administrator role retained, recovery notice committed |
| Logout-all versus an uncommitted MFA successor | Every session revoked; authenticator itself retained |
| Concurrent incorrect codes | Effective Redis attempt ceiling enforced; no full assurance |
| Failed verification rollback | Failure audit persists; source session stays restricted |
| Administrator replacing factor from ordinary session | Ordinary assurance remains ordinary |

Tests use real service methods, PostgreSQL transactions and Redis. Explicit database and transaction gates control the reset/revocation/expiry order; other competing operations begin together and assert an invariant independent of which transaction wins. No production bypass or manually elevated browser session was added.

The final trusted-operator audit added two controlled commit-barrier cases. Each first reproduced a failure: a bulk session-update statement begun while MFA rotation was uncommitted did not see the successor session after waiting for the prior row's lock. Trusted administrator MFA recovery and `logoutAll` now acquire the account lock **before** selecting sessions. The test observes a real PostgreSQL lock wait, releases the MFA commit barrier, then verifies the successor is revoked. Operator recovery reuses the shared trusted maintenance implementation; it retains the administrator role while removing only the target's factors, auditing recovery and enqueueing its notification. No public recovery or privilege-management endpoint was introduced.

### Integration resource isolation findings

The first complete regression selected 154 tests: 142 passed, two legacy synthetic-pipeline tests failed, and ten provider-opt-in cases were skipped. Unrelated security outbox events survived the synthetic fixture's user/workspace cleanup; its fixed first-batch publication assumptions therefore no longer selected its own job. The synthetic suite now receives a separately migrated allowlisted database, a per-process Redis queue and its own bucket. Whole-database key-rotation acceptance also receives its own disposable database so it cannot encounter unrelated key versions. The notification publisher test drains bounded batches until its own event is observably published instead of assuming an empty outbox. After these fixes the focused synthetic/concurrency/notification regression passed 36/36.

A subsequent full run exposed the same hidden shared-state dependency in semantic ranking and final selection when test order changed (20/15 publications instead of one). The final runner therefore migrates a pristine disposable template and `tests/integration-resource-setup.ts` gives **every integration file its own PostgreSQL template clone** before importing application fixtures. Template and target names must pass the existing allowlist; no test connects to the template. This replaces the temporary two-file clone helper, avoids repeated migrations for each file, and makes destructive fixture cleanup/outbox publication independent of file order. The focused semantic/selection/concurrency/rotation run passed 34/34 after this correction. Existing provider and Stripe acceptance wrappers now delegate integration execution to the same guarded runner rather than directly invoking Vitest; external provider cases themselves were not re-executed in this task.

The production-entry review also narrowed the former `/admin/` mutation prefix exception to exactly `POST /admin/login` and `POST /admin/verify-2fa`. Unknown administrator mutations remain blocked; actual administrator operations still require the server-side administrator guard. The authentication security unit test now asserts this boundary.

No database schema change or canonical data migration was required. The changes are runtime transaction boundaries, trusted-operator reuse, tests and test-resource isolation. Current development MFA keys and both protected Stripe subscriptions are outside every state-changing path in this task.

Diagnostic remediation: the first deliberately failing rotation assertion printed a disposable session value in Vitest's resolved-value diagnostic. The assertion now reports settled-operation counts instead of secret-bearing return objects. After verifying the exact old database against the disposable allowlist, all 22 still-active sessions owned by its `race-` fixtures were revoked. No canonical session, real user credential or MFA encryption key was involved. The value is not reproduced in this document, and generated traces/results remain ignored.

Final browser, full-regression and canonical-integrity evidence follows below.

### Canonical integrity and final static verification

Read-only `pg_dump --data-only --no-owner --no-acl --inserts` snapshots of `clip_platform` were normalized only to remove pg_dump's random restrict/unrestrict nonce, then SHA-256 compared in memory before and after acceptance. The digests matched. The dump and its contents were not written to tracked files or printed. A separate canonical query confirmed workspace `03798625-e24b-4d43-a073-fac47a9ba795` still has ACTIVE PRO subscription `sub_1UQ4H9B3qGhJjnlwOqAuTx20`, exactly one current paid-period grant of 900,000 units, and period 2026-10-13 11:53:45 UTC to 2026-11-13 11:53:45 UTC. Neither protected Stripe subscription received any provider operation.

Final static checks passed: repository ESLint with zero warnings, all workspace typechecks, Prisma validation, production builds for Web/API/worker/packages, additional ESLint for both trusted administrator commands, and PowerShell parsing for all five modified wrappers. No schema migration was introduced. All 23 existing migrations applied successfully to the disposable test templates/E2E database.

Browser evidence from this task: the combined administrator/MFA-management/canonical-session harness passed 11/11 (5.4 minutes); genuine-MFA creator automatic workflow passed 1/1 (1.4 minutes), retry passed 1/1 (52.2 seconds), URL/provider/responsive cases passed 4/4 (2.0 minutes); all six security-operation-to-Mailpit cases passed 6/6 (2.4 minutes). Notification acceptance required actual SMTP delivery, persisted SENT state, canonical recipient and secret-free security-notification content. These are browser/SMTP results, distinct from deterministic provider-failure injection in integration tests.

Browser supervisors and captured service processes exited; ports 3100/3101 and E2E supervisors were absent afterward. Process identity was checked before acting on numeric PIDs; unrelated processes with reused parent/PID values were left untouched. No unrelated application was terminated.

The final unit run passed 182/182 across 24 files in 32.88 seconds. One intermediate full integration run failed to collect the newly extended concurrency file because a test assertion separator was missing. That error was corrected, root lint was rerun successfully, and the complete concurrency file then passed 22/22 in 9.83 seconds. It is retained here as an initial test-authoring failure, not represented as a passing full run.

### Final executed regression and closure

| Gate / command | Selected | Executed | Passed | Failed | Skipped | Reported duration |
|---|---:|---:|---:|---:|---:|---|
| `pnpm test` | 182 | 182 | 182 | 0 | 0 | 32.88 s |
| `pnpm test:integration` — final consolidated run | 158 | 148 | 148 | 0 | 10 | 324.35 s |
| Concurrency file, included in final integration total | 22 | 22 | 22 | 0 | 0 | 3.851 s |
| Key rotation, included in final integration total | 3 | 3 | 3 | 0 | 0 | 1.170 s |
| Notification durability, included in final integration total | 5 | 5 | 5 | 0 | 0 | 0.848 s |
| `pnpm test:e2e:admin-acceptance` — admin, account management, canonical session/auth | 11 | 11 | 11 | 0 | 0 | 5.4 min |
| `pnpm test:e2e:creator-mfa` — automatic / retry / URL and provider groups | 6 | 6 | 6 | 0 | 0 | 1.4 min / 52.2 s / 2.0 min |
| `pnpm test:e2e:security-notifications` | 6 | 6 | 6 | 0 | 0 | 2.4 min |

Integration result: 26 active files passed, four entire provider files skipped, 30 files selected. The ten intentional provider opt-ins are final-selection real provider (1), local ONNX fixture matrix (4), semantic real provider (2), Whisper real provider (2), and the real local ONNX case inside the otherwise executed reframe suite (1). These are not MFA or administrator acceptance skips. The final run has no failed or filtered-out mandatory security case. Earlier focused diagnostic runs, including the failing single-case logout-all run with 21 cases filtered out, are not substituted for this consolidated evidence.

All runtime changes preceded the final unit/integration, lint, typecheck, schema validation and production-build evidence. The browser harnesses were executed sequentially. The later operator-recovery correction was exercised through the real trusted recovery command in the six-event browser matrix and a controlled PostgreSQL commit barrier; the logout-all correction was exercised by its controlled PostgreSQL commit-barrier integration test, not claimed as a separate browser case. No heavyweight build ran alongside integration tests. Full external AI-provider and Stripe purchase matrices were intentionally outside scope.

The focused final review confirmed server-derived identity, mandatory pending-session restrictions, password-reset retention of MFA, one-use recovery hashes, distinct administrator assurance, live role checks, revocation fencing, encrypted active/pending secrets, fail-closed decryption, exact Origin enforcement, production Secure-cookie validation, narrow administrator entry exceptions, generic secret-free notifications and workspace-scoped internal billing exemption. Canonical read-only SHA-256 integrity was checked again after the final integration run and still matched the pre-regression snapshot. No canonical migration, database reset, Stripe operation or development-key rotation occurred.

Residual operational limits: SMTP transport remains at-least-once under ambiguous acknowledgement; complete factor loss still requires the documented trusted manual identity-verification procedure; old MFA keys cannot be retired until every writer uses the new active version and historical backups remain decryptable. Disposable template/clone databases are retained locally for diagnostics and must only be removed by exact allowlisted run-owned names after clients have exited. These do not weaken the verified MFA/authorization invariants. Public deployment, external AI-provider certification and broader release/staging acceptance are separate gates.

Final overall Phase 3E.2 classification: **READY — MANDATORY MFA AND ADMIN ACCESS VERIFIED**. This incorporates the executed administrator F.1, genuine-customer creator G, real Mailpit H, key-rotation I, and final concurrency/regression J evidence. Earlier historical PARTIAL checkpoints above are preserved.

### Files created or modified in Phase 3E.2J

Created:

- `apps/api/src/admin-privileges.ts`
- `tests/integration/security-concurrency.test.ts`
- `tests/integration-resource-setup.ts`

Modified:

- `apps/api/src/auth.service.ts`
- `apps/api/src/mfa.service.ts`
- `apps/api/src/mfa-key-rotation.ts`
- `apps/api/src/production-entry.guard.ts`
- `scripts/recover-admin-mfa.ts`
- `scripts/revoke-admin.ts`
- `scripts/run-integration.ps1`
- `scripts/run-local-reframe-test.ps1`
- `scripts/run-ollama-semantic-test.ps1`
- `scripts/run-openrouter-semantic-test.ps1`
- `scripts/stripe-test-acceptance.ps1`
- `tests/integration/mfa-key-rotation.test.ts`
- `tests/integration/security-notifications.test.ts`
- `tests/integration/synthetic-pipeline.test.ts`
- `tests/unit/auth-security.test.ts`
- `vitest.config.ts`
- `docs/PHASE_3E_2.md`
