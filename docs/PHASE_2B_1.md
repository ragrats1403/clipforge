# Phase 2B.1 — Email Verification and Account Recovery

## Architecture

Registration transactionally creates the user, personal workspace, `AccountActionToken`, `EmailDelivery`, and generic `OutboxEvent`. The existing outbox publisher delivers an `EMAIL_DELIVERY` queue message to BullMQ. The email worker conditionally claims `EmailDelivery`, reconstructs the signed action token, sends through `EmailProvider`, and records bounded delivery metadata. PostgreSQL is authoritative; Redis/BullMQ is delivery only.

`EmailProvider` is provider-neutral. Local and test environments use SMTP against Mailpit (`1025`, UI/API `8025`). Production uses the same SMTP boundary with validated host, port, optional credentials, sender, and timeout behavior owned by Nodemailer 7.0.10 (MIT). Production rejects `test-smtp`, a non-HTTPS public URL, or the development signing key.

## Token and durability design

Action tokens are deterministic signed envelopes containing token ID, user ID, purpose, and expiry. HMAC-SHA-256 uses a server-only key. PostgreSQL stores only SHA-256 of the complete token plus purpose, expiry, consumption, revocation, and a requester-IP digest. The envelope is reconstructable after a crash, so neither the raw bearer token nor a token-bearing URL appears in the outbox or durable email metadata.

Purposes are `EMAIL_VERIFICATION` and `PASSWORD_RESET`. Verification expires after 24 hours; reset expires after one hour. Issuing a new token revokes prior unused tokens of the same purpose. Redemption checks signature, purpose, digest, user, expiry, disabled state, consumption, and revocation. A conditional update inside the transaction provides exactly-once consumption under concurrent redemption. Email delivery is durable at-least-once; exactly-once external SMTP delivery is not claimed.

Delivery failures leave account/token state committed and mark the delivery `FAILED`. Bounded exponential retries use new durable outbox events. Stale `SENDING` claims are reconciled. Duplicate delivery cannot create a second action token, and a `SENT` delivery cannot be reclaimed.

## Product behavior

- Registration queues verification and redirects to `/verify-email`.
- Verification POST consumes the token and sets `emailVerifiedAt`; the existing session remains valid.
- Authenticated resend is throttled and latest-token-wins.
- Unverified session users may authenticate and navigate account surfaces, but source upload creation and workflow start fail with `EMAIL_VERIFICATION_REQUIRED` before storage or usage reservations.
- Password-reset request always returns the same response for existing, missing, or disabled accounts. Missing accounts perform bounded password-hash work.
- Password reset atomically changes the Argon2id hash, consumes the token, revokes sibling reset tokens, and revokes every active session.
- Frontend routes are `/verify-email`, `/forgot-password`, and `/reset-password`. Tokens are removed from browser history immediately and are never stored in browser storage. The application sets `Referrer-Policy: no-referrer` through Next metadata.
- Email links use `APP_PUBLIC_URL` (development default `http://localhost:3000`); the reset form submits to `NEXT_PUBLIC_API_URL` (development default should be `http://localhost:3001`). The E2E runner overrides both values to its isolated web/API origins and database, so an E2E reset link must not be used with the normal development API.

## Local password-reset URL verification — 2026-10-12

The root development `.env` and `.env.example` now explicitly set `APP_PUBLIC_URL=http://localhost:3000` and `NEXT_PUBLIC_API_URL=http://localhost:3001`. The isolated E2E runner remains unchanged and sets its web/API origins to ports 3100/3101 with the `clip_e2e` database.

Normal local development uses the real session-authentication path (`AUTH_MODE=session`, `DEV_AUTH_ENABLED=false`, and `NEXT_PUBLIC_AUTH_MODE=session`). This keeps login, password reset, HttpOnly cookies, session hydration, and workspace authorization aligned on ports 3000/3001. The E2E runner continues to set its authentication mode explicitly for each isolated suite, so its `clip_e2e` database and ports 3100/3101 remain separate from normal development.

All browser-side development fallbacks use `http://localhost:3001`, matching the normal `http://localhost:3000` web origin. Mixing `localhost` and `127.0.0.1` creates different cookie hosts and causes browsers to withhold the HttpOnly session cookie during hydration. Isolated E2E continues to supply `NEXT_PUBLIC_API_URL=http://127.0.0.1:3101` explicitly, so this local fallback correction does not change the E2E topology.

A fresh password-reset request was submitted through the local forgot-password page. It reached `http://localhost:3001`, created a `PASSWORD_RESET` delivery/token in `clip_platform`, and the local Mailpit message was sent using the existing `EmailDeliveryProcessor` with the development configuration. The link origin/path were checked without displaying its token; its token hash matched the active token row in `clip_platform`. The local `/reset-password` page loaded, consumed the token into page state, and enabled the reset control. The password was not changed; final redemption is intentionally left to the account owner.

Email-address changes, password history, MFA, OAuth/OIDC, general notifications, billing, and a session-management UI remain deferred.

## Verification strategy

Unit coverage verifies signing, hashing, tamper rejection, purpose routing, URL construction, production configuration, and CSRF/cookie behavior. PostgreSQL/Redis integration verifies issuance, verification, replay rejection, latest-token-wins reset, concurrent redemption, password replacement, and session revocation. Browser acceptance retrieves the actual verification and reset messages through Mailpit with bounded polling, then completes the creator and recovery journeys.

## Final verification — 2026-10-08

The existing development database accepted forward migration `20261008000100_phase_2b_1_account_recovery`. A fresh isolated PostgreSQL database applied all 16 migrations from zero. PostgreSQL, Redis, MinIO, and Mailpit were healthy during verification.

- Unit suite: 107 passed, 0 failed.
- Real-infrastructure integration suite: 96 passed, 0 failed, 10 opt-in external-provider tests skipped.
- Browser E2E suite: 6 passed, including real Mailpit verification and password-reset journeys.
- Prisma generation and validation: passed.
- Typecheck, lint, and production build: passed.

The first complete integration run exposed two legacy test-fixture assumptions: the Phase 1G and Phase 1H queue-delivery tests expected the shared outbox to contain only media-job rows. Durable email rows correctly use that same outbox and have a null `jobId`. Each affected test now deletes only null-`jobId` email fixture rows during its own setup. No production media or email behavior changed as a result, and the complete integration suite passed afterward.
