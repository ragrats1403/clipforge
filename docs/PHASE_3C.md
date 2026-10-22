# Phase 3C — URL media import

## Status

Phase 3C is implemented behind `URL_IMPORT_ENABLED`, which defaults to `false`. It must remain explicitly enabled per environment. The direct HTTP media provider does not scrape web pages and does not support YouTube, TikTok, Instagram, Facebook, or Vimeo page links.

## Architecture

`POST /projects/:projectId/media/import-url` creates one fingerprinted `MediaImport`, one authoritative `ProcessingJob`, its stages, a storage usage reservation, and a transactional outbox event. BullMQ is delivery only. The leased worker downloads and validates the source, then atomically creates the normal `VideoAsset`, queues the existing media-ingestion job, settles usage, and marks the import/job/final stage successful. Downstream processing is identical to uploaded media.

Stages are `VALIDATE_URL`, `DOWNLOAD_SOURCE`, `INSPECT_IMPORTED_MEDIA`, `STORE_IMPORTED_SOURCE`, and `FINALIZE_URL_IMPORT`. Duplicate requests reuse the unique workspace/project/normalized-URL fingerprint. Duplicate delivery is fenced by `currentAttemptId`. Expired attempts are recovered through PostgreSQL reconciliation and the outbox.

## SSRF and transport policy

- Only HTTP and HTTPS are accepted. URL userinfo and credential-bearing query parameters are rejected; fragments are removed and display values omit all query parameters.
- Every initial request and redirect is resolved separately. All DNS answers are classified; a blocked answer causes rejection. Loopback, unspecified, RFC1918, link-local, CGNAT, multicast/reserved IPv4, IPv6 loopback/link-local/ULA, and IPv4-mapped private IPv6 are blocked.
- The worker selects a validated address and injects it through the Node request lookup callback. HTTP `Host`, TLS SNI, and certificate validation retain the original hostname. This prevents a second uncontrolled DNS lookup.
- Node's native HTTP clients are used directly, so ambient `HTTP_PROXY`, `HTTPS_PROXY`, and `ALL_PROXY` variables are not consulted.
- Redirects are manual, limited to five by default, loop checked, and fully revalidated. No user or authorization headers are forwarded.
- DNS, connection, read-idle, and total transfer time are independently bounded. The request advertises `Accept-Encoding: identity`.

## Streaming, limits, and validation

The response streams into an attempt-specific mode-0600 scratch file through one SHA-256/byte-counting transform. `Content-Length` is an early hint only; the physical bytes written enforce `URL_IMPORT_MAX_BYTES`. Partial scratch data is removed after success, failure, cancellation, or lease loss.

The workspace storage reservation and workspace upload limit are checked before work. The infrastructure hard maximum remains authoritative even for high-quota workspaces. Progress updates are throttled; percentages are shown only when a positive expected length is known.

FFprobe and the existing media policy are authoritative. HTML, JSON, images, archives, and random bytes do not become assets even when mislabeled. A valid supported video served as `application/octet-stream` is accepted.

## Storage and recovery

Validated bytes are copied to the existing deterministic private source-object path. The SHA-256 corresponds to those exact bytes. Once finalized, the external URL is not needed. Cancellation aborts the socket, releases active usage, and prevents finalization. Heartbeat loss aborts transfer; all canonical mutations re-check the current attempt. A crash after object upload but before database finalization may leave a noncanonical object for the existing orphan-maintenance process, but cannot create duplicate canonical database lineage.

## API and creator experience

- `POST /projects/:projectId/media/import-url` returns asynchronous import/job identity.
- `GET /projects/:projectId/media/imports/:importId` returns safe status, progress, creator-safe failure fields, and the canonical asset ID when ready.
- The project source panel offers **Upload file** and **Paste link** tabs. It polls durable status across refresh and maps internal stages to creator language without fabricated progress.

## Configuration

`URL_IMPORT_ENABLED=false`, `URL_IMPORT_MAX_BYTES=524288000`, `URL_IMPORT_DNS_TIMEOUT_MS=5000`, `URL_IMPORT_CONNECT_TIMEOUT_MS=10000`, `URL_IMPORT_READ_TIMEOUT_MS=30000`, `URL_IMPORT_TOTAL_TIMEOUT_MS=600000`, `URL_IMPORT_REDIRECT_LIMIT=5`, and `URL_IMPORT_MAX_RETRIES=2` are the safe defaults.

## Known limitations

- V1 restarts a recovered transfer from byte zero; HTTP range resume is not implemented.
- Signed/credential-bearing query URLs are rejected rather than storing secrets durably.
- Generic webpage extraction and provider-specific download adapters are outside Phase 3C.
- A noncanonical object can remain after a hard crash between upload and PostgreSQL finalization and is handled by orphan maintenance.

## Acceptance closure (2026-10-11)

The creator Paste Link journey was exercised through the real API, PostgreSQL outbox, BullMQ worker, DNS-pinned streaming transport, SHA-256, FFprobe, MinIO, canonical `VideoAsset`, and normal media-ingestion path. Refresh during the active import reconstructed server-authoritative status, and the completed project exposed the normal source card and Generate clips action.

Dedicated database-backed durability coverage now proves cancellation during an active byte transfer, heartbeat renewal while owned, socket/scratch cleanup, reservation release, and rejection of late canonical finalization. A separate expired-lease scenario stops heartbeats, recovers through reconciliation plus the outbox, restarts the download from byte zero, records the stale attempt as `WORKER_LEASE_EXPIRED`, and permits only the replacement attempt to create the single canonical asset and successful usage settlement.

Responsive browser acceptance covers 1440×900, 1280×800, 768×1024, and 390×844 in idle, URL-entered, invalid URL, unsupported-provider, active-import, and successful-source states. Each viewport remained free of horizontal document overflow; tabs, input, primary action, errors, progress, source card, and mobile navigation remained usable. No CSS correction was required from the inspection.

The acceptance run passed 150 unit tests and 107 integration tests, with 10 opt-in real-provider tests intentionally skipped. Creator, retry, session/auth, and dedicated URL-import Playwright journeys passed. The isolated fresh database applied all 18 migrations, and the existing database reported no pending migrations. Typecheck, lint, Prisma generation/validation, and the production build passed. `URL_IMPORT_ENABLED` remains `false` by default and is enabled explicitly only in the Phase 3C test environment.
