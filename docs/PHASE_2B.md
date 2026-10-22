# Phase 2B — Production Authentication, Sessions, and Workspace Lifecycle

## Architecture

The NestJS API is the authentication authority. Browsers receive a high-entropy opaque token in the `clip_session` HttpOnly cookie. PostgreSQL stores only its SHA-256 digest and session metadata. Redis is used only for bounded login/registration throttling and is not session authority.

Passwords use `@node-rs/argon2` 2.2.2 (MIT) with Argon2id, 19 MiB memory, two iterations, parallelism one, and a 32-byte output. This maintained prebuilt implementation was selected instead of a full-stack auth framework because the API, rather than Next.js, owns every protected resource. Email is trimmed and case-normalized without provider-specific mailbox rewriting. Passwords accept 10–256 characters and are never truncated.

Registration transactionally creates `User`, `Personal Workspace`, and OWNER `WorkspaceMember`; a session is issued only after that transaction commits. Login returns one generic invalid-credential response, performs a dummy Argon2 verification for absent accounts, rejects disabled accounts, and always creates a new session. Email verification is represented but not required because no mail provider is present.

## Session and cookie policy

- 256-bit random token from Node's cryptographic RNG; only SHA-256 is persisted.
- Absolute default expiry: 30 days. Authentication never extends absolute expiry.
- `lastSeenAt` is refreshed no more often than the configured five-minute interval.
- Cookie: HttpOnly, SameSite=Lax, Path=/, explicit expiry; Secure is mandatory in production and disabled only for local HTTP.
- Logout revokes the current PostgreSQL session and clears the cookie. Logout-all revokes all user sessions.
- Expired and revoked sessions cannot authenticate before cleanup. Opportunistic cleanup removes expired sessions and revoked sessions older than one day.
- Raw tokens, password hashes, and passwords are absent from response DTOs and logs.

## CSRF, CORS, and abuse controls

Unsafe session-authenticated methods require an exact `Origin` match with `WEB_ORIGIN`. SameSite=Lax is an additional browser layer, not the sole defense. CORS allows exactly `WEB_ORIGIN` with credentials; arbitrary origin reflection and wildcard credentials are not used. Browser-independent workers do not traverse this guard.

Register/login use Redis fixed-window throttles keyed by a SHA-256 digest of coarse requester IP plus normalized email. Defaults are ten attempts per minute. Limits are temporary and do not create persistent account lockout. Registration reports email conflict; login does not enumerate account existence.

## Authorization and workspaces

`AUTH_MODE=session` derives user identity only from a valid session. `x-workspace-id` is a selector, never authentication; the guard verifies an active `WorkspaceMember` for every request before domain services apply their existing role checks and workspace-scoped queries. Direct IDs from another tenant return the existing not-found/denied behavior.

Users can list and create workspaces. The web workspace switcher uses only membership summaries returned by `/auth/me`; every API request revalidates membership. Projects, jobs, uploads, transcripts, ranking/selection/render/caption/reframe/composition resources, and signed URL generation retain the shared protected guard.

`AUTH_MODE=dev` preserves explicit header-based E2E/development operation only with `DEV_AUTH_ENABLED=true`. Production rejects dev mode, insecure cookies, deterministic transcription/ranking providers, and fail-once injection during configuration validation.

## API and frontend

- `POST /auth/register`
- `POST /auth/login`
- `GET /auth/me`
- `POST /auth/logout`
- `POST /auth/logout-all`
- `GET /workspaces`
- `POST /workspaces`
- `/login`, `/register`, and protected `/projects` routes

Web requests use `credentials: include`; no session secret is stored in localStorage, sessionStorage, URLs, or React persistence. Application bootstrap calls `/auth/me`, restores safe identity/membership data, and redirects unauthenticated users to login. The legacy development console is available at `/dev` only when `NEXT_PUBLIC_AUTH_MODE=dev`; session-mode builds redirect it to `/projects`, so impersonation and internal stage controls are not rendered in the production authentication mode.

## Verification strategy

Playwright verifies registration, automatic session, Argon2id persistence, personal workspace, authenticated full creator workflow, reload persistence, HttpOnly/SameSite cookie properties, logout/replay rejection, case-normalized login, independent concurrent sessions, expiry, CSRF denial, rate-limit recovery, workspace creation/isolation, direct-ID denial, and production ignoring dev headers. Existing dev-mode creator/retry journeys remain separate.

## Known limitations

- Password reset and real email verification are deferred; production launch is not account-recovery complete.
- MFA, OAuth/OIDC, device/session management UI, security notifications, and comprehensive security-event storage are deferred.
- Redis rate limiting is intentionally small and fixed-window; edge/WAF controls remain a deployment concern.
- Local HTTP verifies `Secure=false`; configuration tests enforce `Secure=true` in production.

## Verification record — 2026-10-07

- Browser E2E: four tests passed. The authenticated creator test completed registration through enhanced video generation, reload, logout/replay denial, independent second session, and case-normalized login. The security test covered expiry, throttling/recovery, workspace creation/isolation, and dev-header rejection.
- Unit: 102 passed. Integration: 88 executed tests passed; 10 explicit real-provider tests skipped.
- Focused authentication: two unit and four PostgreSQL/Redis integration tests passed.
- Existing development database upgraded through migration 14. The isolated E2E database applied all 14 migrations from zero.
- Prisma generation/validation, TypeScript typecheck, ESLint, and production builds passed.
