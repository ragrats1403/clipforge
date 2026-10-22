# Phase 2C — Usage Accounting, Limits, and Quotas

## Contract

`usage-accounting-v1` is a workspace-level product accounting contract, not billing. PostgreSQL is authoritative for usage, quota policies, and reservations. Redis is not involved in quota decisions.

Product metrics are `VIDEO_SECONDS_PROCESSED`, `WORKFLOW_RUNS`, `FINAL_CLIPS_GENERATED`, and `FINAL_OUTPUT_SECONDS`. `STORAGE_BYTES` is a current gauge derived from canonical, non-deleted source sizes plus canonical `Artifact.sizeBytes`. Scratch files and unlinked object-store orphans are excluded.

Monthly metrics use UTC calendar months. `UsageEvent` is immutable evidence with a unique deterministic idempotency key. `WorkspaceUsagePeriod` is a rebuildable projection updated in the same transaction and only when an event insert wins. Existing pre-Phase-2C workflows are not retroactively metered.

## Policies and reservations

`WorkspaceQuotaPolicy` contains integer limits without commercial plan names. Defaults are validated centrally in configuration and created lazily for existing workspaces. Null database values represent unlimited limits; no ordinary workspace endpoint can raise a policy.

For development and controlled staging administration, `pnpm account:provision-owner` applies the finite `internal-owner-quota-v1` policy only to the provisioned user's personal owner workspace. Ordinary workspaces retain normal defaults and enforcement. The policy values remain below JavaScript's safe-integer limit, so PostgreSQL/Prisma storage, API decimal-string serialization, and UI percentage calculations remain defined. Quota permission does not alter runtime worker concurrency.

`UsageReservation` follows `ACTIVE → SETTLED | RELEASED | EXPIRED`. Workflow start atomically reserves one workflow and, when verified metadata is already available, verified source seconds. If ingestion is still active, source seconds are reserved immediately after the source becomes READY and before transcription begins. This is the chargeable boundary: both workflow reservations are then converted to immutable events. Later downstream failure or cancellation does not refund settled processing usage. Cancellation or failure before that boundary releases active reservations.

Source upload creation reserves declared bytes before issuing a signed URL and enforces both per-source and workspace storage limits. Finalization settles the reservation using canonical object bytes. Abandoned reservations expire after a configured bounded interval. Derived output storage is reflected by canonical database metadata after persistence; exact pre-render size is deliberately not guessed.

Per-workspace `pg_advisory_xact_lock(hashtextextended(workspaceId, 0))` serializes quota decisions inside PostgreSQL transactions. The decision evaluates used plus active reserved plus requested. Multi-metric workflow reservation is all-or-nothing. Concurrent starts/uploads therefore cannot oversubscribe a limit.

## Canonical output metering

When a workflow clip observes a READY `EnhancedCompositionSet` with its canonical `EnhancedRenderedVideo`, it records one final-clip event and verified output duration rounded up to an integer second. Event uniqueness is based on canonical workflow-clip/composition identities, so duplicate delivery, lease recovery, and reconciliation do not double-count.

## API and UI

- `GET /workspaces/:workspaceId/usage`
- `GET /workspaces/:workspaceId/usage/periods?limit=12` (bounded to 24)
- `/usage` displays current-period processing, workflows, clips, output duration, storage, and concurrency.

The API requires authenticated workspace membership and preserves not-found isolation. Quota rejection uses HTTP 429 with `QUOTA_EXCEEDED` and structured integer-string details. Direct Phase 1 mutation endpoints are disabled in session mode; product work must enter through quota-aware upload and project-workflow routes. They remain available in explicit development mode.

## Recovery and limitations

The workflow reconciler also reconciles expired reservations from canonical PostgreSQL state. READY workflow sources settle; abandoned/pre-charge terminal work releases. Storage orphans and physical deletion reconciliation remain Phase 2D. Output quotas are measured after canonical completion rather than pre-reserved because exact render duration and bytes are only authoritative after verification. This phase contains no prices, subscriptions, payment state, or billing integration.

## Acceptance verification

Phase 2C was verified on 2026-10-07 against real local PostgreSQL, Redis/BullMQ, and MinIO. The fresh browser database applied all 15 migrations from zero. The browser suite exercised the normal creator journey, authoritative workflow retry, session-authenticated end-to-end processing, usage display, quota rejection before workflow creation, session expiry, authentication throttling, workspace switching, and rejection of development identity headers in session mode.

Real-infrastructure accounting coverage verifies concurrent idempotent event insertion, serialized workflow reservations, serialized upload reservations, abandoned reservation expiry, policy lowering, canonical workflow settlement, and duplicate-safe output metering. One browser run exposed a missing explicit Nest injection token on `UsageController`; the controller now declares the dependency explicitly. The acceptance harness also waits for the hydrated upload control and asserts individual usage cells to avoid false results from pre-hydration events or limit-column text.

Final results: 105 unit tests passed; 92 integration tests passed with 10 explicitly opt-in real-provider tests skipped; all five browser journeys passed (one normal workflow, one recovery/retry workflow, and three session/auth/quota journeys). Typecheck, lint, Prisma generation/validation, and the full production build passed.
