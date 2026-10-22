# Security Architecture and Threat Plan

## Security model

Uploaded media, URLs, filenames, metadata, captions, model output, webhooks, OAuth responses, and provider responses are untrusted. A workspace is the primary authorization boundary. Object storage is private; possession of an application URL is not authorization. Media workers execute with least privilege in isolated, ephemeral environments.

## Assets, actors, and trust boundaries

Critical assets: customer media/transcripts/renders, identities/memberships, OAuth/API tokens, signing credentials, credits/billing state, provider credentials, job integrity, and publishing authority.

Actors: legitimate members, compromised accounts, malicious uploaders, cross-tenant attackers, abusive API clients, compromised dependencies/providers, and operators with privileged access.

Trust boundaries:

- Browser ↔ API and object storage signed operations.
- API ↔ PostgreSQL/Redis/storage/providers.
- Queue ↔ worker; queue payload is not authorization.
- Worker ↔ untrusted media parser/renderer.
- Platform webhooks/OAuth ↔ API.
- Admin/support tooling ↔ tenant data.

## Threat register and controls

| Threat | Primary controls | Verification |
|---|---|---|
| Cross-workspace IDOR | Workspace-scoped repository methods, active membership checks, opaque IDs, deny-by-default policies; optional PostgreSQL RLS as defense-in-depth after careful testing | Matrix integration tests for every resource/action/role |
| Stolen session/API key | Secure httpOnly SameSite cookies, short sessions/rotation, MFA later, hashed API keys with visible prefix, scope/expiry/revocation, anomaly/rate limits | Auth tests, secret scanning, revocation tests |
| Malicious upload/parser exploit | Magic-byte validation, size/duration/stream limits, quarantine, patched FFmpeg, container/seccomp/nonroot, no inbound network, restricted egress, read-only root, CPU/memory/disk/time limits | Fuzz/malformed corpus, image scans, escape tests |
| SSRF via URL import | HTTPS only, source allowlist initially, DNS resolution and IP validation before each request/redirect, block private/link-local/loopback/metadata/IPv6 special ranges, controlled downloader proxy, redirect/size/time limits, no user headers | Rebinding/redirect/IP-encoding tests |
| Object URL leakage | Private buckets, short TTL, exact object/method/content-disposition binding, authorize before signing, redact query strings, CDN signed access | Expiry/scope/log tests |
| Queue spoofing/duplicate work | Private Redis/TLS/auth, IDs-only payload, DB authorization/state reload, stage attempt token, unique output/ledger constraints | Forged/duplicate delivery tests |
| Command injection/path traversal | No shell interpolation; argument arrays; opaque paths; sanitized display filenames; fixed FFmpeg protocol/format allowlists | Property tests with metacharacters/paths |
| Resource exhaustion/cost abuse | Per-plan limits, duration/size/probe bounds, rate and concurrency limits, credit reservation, queue backpressure, provider budgets/circuit breakers, cancellation | Load/abuse tests and budget alerts |
| Prompt injection in transcript | Treat content as quoted data, fixed structured schemas, no tool execution from content, output validation, never allow model text to choose credentials/URLs/commands | Adversarial AI eval cases |
| OAuth token theft/misuse | Authorization Code + PKCE/state, exact redirects, minimal scopes, envelope encryption with KMS, isolated token service, rotation/revocation, never client-visible | OAuth state/replay tests, KMS access audit |
| Forged/replayed webhook | Raw-body signature, timestamp tolerance, event-ID uniqueness, secret rotation, source validation where applicable; fetch provider state for critical changes | Invalid/replay/out-of-order tests |
| Billing/credit race | Append-only ledger, transactional reserve/finalize/release, unique operation references, lock/version checks, webhook idempotency | Concurrency/property tests |
| XSS through names/model text | Contextual escaping, sanitized rich text, restrictive CSP, no unsafe HTML, safe download headers | XSS payload tests/CSP scan |
| CSRF | SameSite cookies, CSRF tokens/origin checks on mutations; bearer API unaffected but CORS restricted | Cross-origin tests |
| Supply-chain compromise | Lockfiles, provenance/checksum where supported, dependency/image scanning, SBOM, signed images, pinned FFmpeg/base versions, restricted CI secrets | CI policies and periodic review |
| Privileged support abuse | Least-privilege roles, just-in-time access, reason/ticket, audit trail, content access disabled by default | Quarterly access review/audit alerts |

## Authentication and authorization

- Phase 2B uses API-owned email/password authentication with Argon2id and opaque PostgreSQL-authoritative sessions. Only SHA-256 session-token digests are stored; raw tokens exist only in the HttpOnly cookie and transient request memory.
- Session cookies are `HttpOnly`, `SameSite=Lax`, `Path=/`, bounded by absolute expiry, and `Secure` in production. Logout revokes server state; expiry is checked even before cleanup.
- Unsafe cookie-authenticated requests require exact configured Origin matching. CORS uses an exact web origin with credentials and never wildcard reflection.
- Registration/login are temporarily throttled in Redis by a digest of requester IP and normalized email. Login errors are generic and missing accounts receive dummy Argon2 verification.
- `AUTH_MODE=dev` is restricted to explicitly enabled development/test environments. Production configuration fails with dev authentication, insecure session cookies, deterministic AI providers, or deterministic failure injection.
- Central authorization service expresses workspace role + resource + action. Data access APIs require workspace context, and background workers re-check resource lineage/state.
- Ownership is never inferred from client-provided workspace IDs or storage keys.
- API keys later are high-entropy, shown once, stored as a slow/appropriate keyed hash or cryptographic digest with pepper per design, scoped, expiring/revocable, and rate-limited.

## Upload and media safety

- Initiate upload only after auth/quota checks. Constrain signed multipart parts, total declared size, expiry, bucket/prefix, and content type where provider semantics are trustworthy.
- Completion compares object metadata, part manifest, size, checksum, magic bytes, and declared properties before workers can read it.
- Default limits are configurable; MVP proposal is 5 GB/3 hours, not a promise.
- Use allowlisted demuxers/decoders/protocols where feasible. Disable network protocols and filesystem traversal in FFmpeg/FFprobe; pass argument arrays, never a constructed shell command.
- Run parsers/renderers as nonroot with isolated ephemeral scratch, process/time/file limits, minimal fonts/codecs, patched images, and network denied unless the stage explicitly needs an allowlisted provider.
- Avoid mounting shared customer storage into workers. Fetch only authorized stage inputs; upload outputs with scoped identity.
- Scan uploads/artifacts based on risk. Quarantine suspicious files; do not serve original active content inline from the application origin.

## URL import / SSRF

URL import is not MVP. When introduced:

1. Require user rights confirmation and support only approved source types/domains.
2. Parse with a strict URL library: HTTPS, allowed ports, no credentials, no fragments needed, bounded length.
3. Resolve all A/AAAA records and reject private, loopback, link-local, multicast, reserved, carrier-grade NAT, metadata, and organization-denied destinations.
4. Connect through a controlled downloader that pins/validates the resolved destination and repeats validation on every redirect; mitigate DNS rebinding.
5. Limit redirects, bytes, duration, content type, transfer time, and decompression. Do not forward user cookies/authorization/arbitrary headers.
6. Store source attribution and import policy result. Respect platform terms, copyright, privacy, geo/age/private restrictions; do not bypass access controls.

## Secrets and encryption

- Use cloud secret manager/workload identity; no `.env` secrets in production, images, logs, or client bundles.
- TLS for all external and service connections; storage/database encryption at rest.
- OAuth tokens use envelope encryption: per-record data key, KMS-wrapped key, key version, authenticated associated data binding tenant/provider/account. Decrypt only in publishing workers/service.
- Separate keys/roles per environment. Rotation procedures cover providers, signing, webhooks, database, and encryption keys.
- Logs redact authorization, cookies, signed URL queries, OAuth codes/tokens, API keys, and provider raw responses containing content.

## Rate limiting and abuse prevention

Layer limits by IP for unauthenticated endpoints, user/key/workspace for authenticated commands, and global/provider budgets. Enforce request body size before parsing. Add concurrency, source-duration, storage, daily/monthly credit, and failed-request limits. Protect signup/trial with verified email and fraud signals consistent with privacy law. Content abuse reporting, DMCA process, prohibited-content policy, and moderation/escalation require legal/product definition before launch.

Cost controls are security controls: reserve credits before enqueue, cap retries/fallback spend, prevent duplicate charges/work with unique constraints, and expose kill switches by provider/stage/workspace.

## Webhooks and publishing

- Verify raw-body HMAC/asymmetric signature and timestamp before parsing; reject stale messages and duplicate event IDs.
- Process through an inbox table and state reconciliation because events may duplicate, arrive out of order, or be missing.
- For outgoing webhooks, sign event ID/timestamp/body, use HTTPS, redact private storage URLs, retry with bounded backoff, and support secret rotation.
- Publishing requires least platform scopes, server-side validation of media/metadata, explicit target account, immutable publish intent, and confirmation before irreversible actions unless user configured automation.

## Temporary assets and deletion

Incomplete multipart uploads and scratch/intermediate objects have lifecycle expiry. Workers use unique per-attempt scratch directories and clean them on success/failure; a sweeper handles crashes. User deletion revokes access/signing immediately, cancels work, queues physical deletion, and records completion. Signed URLs cannot be forcibly recalled reliably, so TTLs are short. Backups expire on documented schedules.

## Privacy and AI providers

- Minimize content sent to providers and select contractual no-training/retention controls where available.
- Document subprocessors, regions, retention, and deletion capabilities. Provide user disclosure/consent appropriate to jurisdiction.
- Do not use customer content for global training/evaluation without explicit opt-in and rights confirmation.
- Separate telemetry from content; avoid transcript text in logs/traces/analytics.

## Incident response and assurance

- Centralized alerts for auth spikes, cross-tenant denials, unusual signed URL issuance, credit anomalies, queue storms, provider-cost spikes, and secret scanning.
- Maintain severity/ownership/runbooks for credential compromise, data exposure, malicious media, provider breach, and unauthorized publishing.
- Preserve tamper-resistant audit records for security/admin/publishing/billing actions with limited content.
- Before launch: threat-model review, SAST/dependency/container/IaC scans, penetration test focused on tenancy/upload/SSRF, restore test, key rotation exercise, and incident tabletop.

## Security acceptance gates

- All cross-workspace resource/action combinations deny in automated integration tests.
- SSRF suite blocks direct, redirect, DNS-rebinding, alternate IP notation, IPv4/IPv6 special ranges, and metadata endpoints.
- Media fuzz corpus cannot exceed configured time/memory/disk/network boundaries or escape sandbox.
- Duplicate requests/deliveries cannot double-charge, double-publish, or create multiple canonical assets.
- Secret scan finds no committed credentials; logs sampled in tests contain no secrets, signed query strings, or transcript content.
- Critical/high dependency or image vulnerabilities require remediation or documented risk acceptance before release.

## Usage and quota authorization

Usage and quota records are workspace-scoped and require the Phase 2B server session plus current membership. A client-supplied workspace ID is only a selector. Quota policy mutation has no ordinary member-facing endpoint. Structured quota errors disclose only the selected workspace's metric totals. PostgreSQL—not Redis or browser state—is authoritative, and session-mode production blocks direct Phase 1 mutation endpoints that could bypass quota-aware orchestration.

## Email verification and password recovery

Account-action tokens are HMAC-SHA-256 signed, purpose-bound, user-bound, expiring envelopes. Only a SHA-256 verifier digest is stored. Tokens are latest-token-wins, single-use, and consumed with an atomic conditional mutation. Password reset revokes every active session in the same transaction as the Argon2id password update. Request responses do not enumerate account existence or disabled state.

Token-bearing URLs are built only from `APP_PUBLIC_URL`; callers cannot provide redirect targets. Verification/reset pages remove the query token from history, never use browser storage for it, and use `no-referrer`. Durable email rows and outbox payloads contain identifiers and bounded delivery metadata—not raw tokens, URLs, passwords, or rendered email bodies. SMTP credentials and the action signing key are server-only validated secrets. Mailpit/test transport is rejected in production.

## Open security decisions

- Password-reset/email-delivery provider, MFA/OIDC roadmap, billing provider, launch jurisdictions, data region, retention/deletion policy, moderation obligations, allowed import sources, DRM/copyright policy, enterprise requirements, and whether PostgreSQL RLS adds net safety for the chosen data layer.

## Phase 2D production controls

Production startup rejects development auth/providers, insecure public URL or cookies, local/test SMTP, known development credentials, missing strong action-signing/metrics secrets, and fault injection. Caddy terminates local production-like TLS, sends HSTS, and does not expose metrics. Only one trusted proxy hop is accepted. Containers run non-root; the worker validates the pinned UltraFace SHA-256 and tracks media children for shutdown.

Request logs redact authorization, cookies, passwords, tokens, credentials, and signed queries. Metrics contain bounded route/status/type/state labels only. Maintenance is dry-run by default, confined to managed paths/prefixes, rejects symlinks/path escape, requires aged objects plus confirmed absent canonical references, and fails closed on dependency uncertainty. Backup outputs are ignored and must be encrypted and access-restricted outside local drills.
