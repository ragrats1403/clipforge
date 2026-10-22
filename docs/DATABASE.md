# Database and Domain Model

## Phase 2B identity additions

`User` now optionally stores canonical email identity, normalized-email uniqueness, Argon2id password hash, future email-verification time, account-disable time, and update time. Fields are nullable so pre-Phase-2B development identities migrate without fabricated credentials.

`Session` stores user ownership, a unique 64-character SHA-256 token digest, absolute expiry, bounded activity time, revocation time, and optional bounded user-agent diagnostics. `Session(tokenHash)` makes per-request authentication efficient; `(userId, expiresAt)` supports revocation and cleanup. Raw session tokens are never persisted.

PostgreSQL is the system of record. Prisma will express the schema later; this document defines domain intent, cardinality, state, and critical constraints without prematurely freezing field syntax.

## Tenancy and identity

### User

Application identity linked to an external authentication subject. It exists for account ownership, preferences, and audit attribution; credentials should remain with the auth provider. Unique index on normalized email only if email is a trusted identifier; always unique on auth issuer + subject.

### Workspace

Security, billing, quota, and data-isolation boundary. Even a solo user operates through a personal workspace so teams can be added without re-parenting every asset. Index owner/status; store plan/entitlement reference, not derived balance.

### WorkspaceMember

Many-to-many membership with role (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`) and lifecycle status. Unique `(workspaceId, userId)`. Authorization queries must include workspace ID and active membership.

## Media and transcription

### VideoAsset

Represents a logical source or generated media item owned by a workspace. It tracks origin (`UPLOAD`, later `URL_IMPORT`, `GENERATED`), status, original display name, object reference, content hash, size/type, duration when known, retention/deletion timestamps, and parent lineage. It exists independently of jobs so processing can be repeated or assets reused.

Indexes: `(workspaceId, createdAt desc)`, `(workspaceId, status)`, optional `(workspaceId, contentHash, size)` for scoped deduplication. Do not globally expose cross-tenant hash matches.

### MediaMetadata

One versioned inspection result per asset/pipeline inspector version: container, streams, duration, dimensions, frame rate/time base, rotation, codecs, audio properties, warnings, and raw probe artifact reference if retained. Separate because metadata may be re-inspected while the asset identity remains stable. Unique `(videoAssetId, inspectorVersion)`.

### Transcript

Versioned normalized transcript for an asset/language/provider configuration, including detected language, provider/model/adapter versions, timing quality, diarization capability, status, and artifact/request fingerprints. It enables reuse without coupling candidates to a vendor response. Unique on the transcript fingerprint.

### TranscriptSegment

Ordered, human-sized utterance/segment with start/end, text, optional speaker label/confidence, and sequence. Index `(transcriptId, sequence)` and enforce nonnegative monotonic bounds at the service layer plus database checks where feasible.

### TranscriptWord

Ordered word/token timing used for captions and precise boundaries: normalized text, source text, start/end, confidence, speaker reference, and sequence. It is intentionally separate from segments because caption/render queries and correction/versioning differ. Index `(transcriptId, sequence)`; consider storage/partition strategy only after measurement.

## Processing and artifacts

### ProcessingJob

User-visible durable orchestration record: kind, workspace/asset, requested settings snapshot, state, progress, cancellation fields, pipeline version, idempotency key/request hash, error summary, timestamps, and optional parent job. Redis jobs are delivery mechanisms; this record is authoritative.

Unique `(workspaceId, idempotencyKey)` when provided. Index `(workspaceId, createdAt desc)`, `(workspaceId, state, updatedAt)`, and `(state, nextReconcileAt)`.

### JobStage

One logical pipeline stage per job and stage version, with state, progress, input/output fingerprints, dependency information, current attempt, and error classification. It exists for recovery, visibility, and partial reuse. Unique `(processingJobId, stageKey, stageVersion)`.

### JobStageAttempt

Recommended supporting entity because retry history must not be overwritten. Stores attempt number, queue ID, worker/lease/heartbeat, started/finished timestamps, provider usage, sanitized error code/detail reference, and retry disposition. Unique `(jobStageId, attemptNumber)`.

### StoredArtifact

Recommended shared representation for physical objects: workspace, kind, bucket/key, checksum, bytes, content type, validation state, producer stage/version, retention class, and deletion state. This avoids repeating fragile storage metadata in every domain table. It does not replace domain entities; they reference artifacts.

## Clip workflow

### ClipCandidate

A suggestion within a versioned candidate set: start/end, overall score, confidence, category, title, reason, hook/context/entertainment/retention heuristic components, rank, and source-signal JSON constrained by a versioned schema. Candidates are machine suggestions, not editable projects. Index `(candidateSetId, rank)` and source asset time range.

### CandidateSet

Recommended grouping for candidates produced from one transcript/feature bundle/analysis configuration. Without it, reruns make ranking/version provenance ambiguous. Stores analysis/prompt-contract version, provider/model, profile, language, request fingerprint, evaluation flags, and status. Unique request fingerprint.

### ClipProject

Mutable user intent for one clip in a workspace, derived from a candidate or manual range. It owns title/description draft, current version pointer, and lifecycle. It separates user work from regenerable AI candidates.

### ClipVersion

Immutable edit snapshot: source range, output profile, crop/reframe track reference, caption track/style snapshot, audio/settings, render-plan version, creator, and parent version. Rendering always targets a version so retries are reproducible. Unique `(clipProjectId, versionNumber)`.

### CaptionTrack

Versioned caption data (tokens/phrases, timestamps, language, normalization decisions) independent of visual rendering. It may reference a transcript and store compact structured data or normalized cue children depending on scale. This separation permits restyling without retranscription.

### CaptionStyle

Workspace/global reusable style definition with schema version, safe margins, typography, highlighting, colors, animation preset, and ownership. ClipVersion snapshots resolved style values so later edits to a preset do not mutate old renders.

### ReframeTrack

Recommended entity/artifact containing time-keyed crop rectangles, subject IDs, confidence, interpolation mode, safe zones, and manual overrides. It enables preview, manual adjustment, and deterministic rerender without repeating tracking.

### RenderJob

Asynchronous render request for one ClipVersion/output profile. It records state, render fingerprint, progress, attempts, renderer version, cost/metrics, and error. Although it can reuse ProcessingJob mechanics, a domain entity helps list rerenders and enforce one canonical render per fingerprint. Implement as a specialized processing job or one-to-one extension, not a parallel state machine.

### RenderedAsset

Validated delivery output linking RenderJob to a StoredArtifact, with dimensions, duration, codecs, bytes, checksum, thumbnail/proxy references, and quality status. Unique render fingerprint/output role prevents duplicate persisted outputs.

## Usage and billing

### UsageEvent

Immutable measured consumption: transcription seconds, LLM tokens, compute seconds, rendered seconds, bytes stored/egressed, provider cost estimate, workspace/job/stage, and deduplication reference. Used for analytics/cost attribution; it is not the customer credit balance.

### Subscription

Local projection of billing-provider subscription/entitlements with provider customer/subscription references, plan, status, periods, and sync version. Webhook processing is idempotent. Billing provider remains authoritative for payment state.

### CreditLedger

Append-only customer entitlement ledger with `RESERVE`, `FINALIZE`, `RELEASE`, `GRANT`, `EXPIRE`, `ADJUST`, and `REFUND` entries, quantity, unit, operation reference, and resulting balance or transaction group. Unique operation reference/type prevents duplicate charges. Do not store a mutable balance without ledger reconciliation.

## Publishing (V2)

### PublishingAccount

Workspace connection to a platform account: provider identity, scopes, status, encrypted token envelope reference, expiry, and last health check. Tokens are envelope-encrypted; never returned to clients or logged.

### PublishingJob

One immutable publish intent per platform/account/render with content metadata, scheduled time/timezone, state, attempt history, provider idempotency key/receipt, and failure. A separate attempt table may be warranted to preserve provider responses safely. Index due jobs `(state, scheduledAt)` and workspace history.

## Relationships

```mermaid
erDiagram
  USER ||--o{ WORKSPACE_MEMBER : joins
  WORKSPACE ||--o{ WORKSPACE_MEMBER : has
  WORKSPACE ||--o{ VIDEO_ASSET : owns
  VIDEO_ASSET ||--o{ MEDIA_METADATA : inspected_as
  VIDEO_ASSET ||--o{ TRANSCRIPT : transcribed_as
  TRANSCRIPT ||--o{ TRANSCRIPT_SEGMENT : contains
  TRANSCRIPT ||--o{ TRANSCRIPT_WORD : contains
  VIDEO_ASSET ||--o{ PROCESSING_JOB : processed_by
  PROCESSING_JOB ||--o{ JOB_STAGE : comprises
  JOB_STAGE ||--o{ JOB_STAGE_ATTEMPT : attempts
  TRANSCRIPT ||--o{ CANDIDATE_SET : informs
  CANDIDATE_SET ||--o{ CLIP_CANDIDATE : contains
  CLIP_CANDIDATE o|--o{ CLIP_PROJECT : starts
  CLIP_PROJECT ||--o{ CLIP_VERSION : versions
  CLIP_VERSION }o--|| CAPTION_TRACK : uses
  CLIP_VERSION }o--|| REFRAME_TRACK : uses
  CLIP_VERSION ||--o{ RENDER_JOB : renders
  RENDER_JOB ||--o| RENDERED_ASSET : produces
  WORKSPACE ||--o{ USAGE_EVENT : incurs
  WORKSPACE ||--o{ CREDIT_LEDGER : owns
  WORKSPACE ||--o{ PUBLISHING_ACCOUNT : connects
  RENDERED_ASSET ||--o{ PUBLISHING_JOB : publishes
```

## Lifecycle states

- Asset: `UPLOADING → VALIDATING → READY | REJECTED | QUARANTINED`; any non-active state may move to `DELETION_PENDING → DELETED`.
- Job/stage: `QUEUED → RUNNING → SUCCEEDED`; transient path through `RETRY_WAIT`; terminal `FAILED` or `CANCELLED`; running cancellation uses `CANCELLING`.
- Transcript/candidate set/rendered asset: `PENDING → GENERATING → READY | FAILED`, with immutable ready versions.
- Clip project: `DRAFT → READY → ARCHIVED`; versions themselves are immutable.
- Publishing: `DRAFT/SCHEDULED → PROCESSING → POSTED | FAILED | CANCELLED`, with cancellation allowed only before provider commit.

All transitions occur through domain services with expected-current-state conditions. Avoid a generic status enum shared across unrelated entities.

## Retention and deletion

- Define configurable retention classes: incomplete upload, temporary intermediate, source, preview, final render, audit metadata.
- MVP proposal pending product/legal approval: incomplete uploads 24 hours; scratch/temp 24 hours; superseded intermediates 7 days; sources/finals retained while active plus a user-configurable deletion path; operational logs 30 days without content.
- User deletion marks database resources inaccessible immediately, revokes future signing, cancels jobs, schedules object deletion, and records completion/tombstone. Backups expire through documented rotation rather than surgical deletion.
- Publishing token deletion is immediate logical revocation plus provider disconnect where available.
- Legal hold and enterprise retention are future requirements; do not promise them at MVP.

## Data integrity rules

- Every tenant-owned row includes `workspaceId` directly where it improves authorization and indexing, even if derivable; validate lineage consistency.
- Times are integer milliseconds (or microseconds if chosen globally), not floating-point, with half-open ranges `[start, end)`.
- Monetary/provider cost uses integer minor units or fixed decimals; credits use integer smallest units.
- JSON fields require versioned runtime schemas and size limits.
- User-visible deletion, charge, render, and AI-output operations retain auditable event references without retaining unnecessary content.


## Phase 1G render entities

`ClipRenderSet` is the idempotent, versioned execution aggregate for one READY final-selection set and source SHA. `RenderedClip` is one immutable canonical output with requested range, measured media properties, content hash, artifact lineage, and final rank. `ProcessingJob.clipRenderSetId` is one-to-one so retries and duplicate requests cannot create parallel logical jobs.

`Artifact.artifactKey` distinguishes multiple outputs of the same artifact type owned by one job. It defaults to `canonical` for existing single-output workflows; Phase 1G uses the final-selection ID. Uniqueness is enforced on `(jobId, type, artifactKey)`, `(videoAssetId, type, artifactKey)`, and storage provider/key.
# Phase 1H caption entities

`CaptionSet` is the immutable, fingerprinted caption-generation result for one `RenderedClip` and one canonical `Transcript`. It owns status, versioned generation/grouping/serialization/timing policy, language, private object identity, SHA-256, cue count, and clip-local duration. `CaptionCue` stores ordered clip-local text/timing and first/last source-word lineage. Cues are finalized atomically with the caption artifact; source transcript rows are never rewritten.

# Phase 1I reframe entities

`ReframePlanSet` is an immutable configuration and lifecycle record derived from one `RenderedClip`. It stores exact target-ratio terms, provider/version lineage, source geometry, sampling and performance metrics, fingerprint, and terminal failure state. `ReframeKeyframe` stores ordered clip-local timestamps, exact even source-pixel crop rectangles, normalized focus coordinates, bounded confidence, strategy, and scene-reset evidence. Keyframes become visible only in the same transaction that marks the plan READY.

# Phase 1J additions

`FinalCompositionSet` records immutable lineage from one rendered clip, one READY caption set, and one READY reframe plan plus the versioned configuration fingerprint and durable lifecycle. `FinalRenderedVideo` stores only verified final-media metadata and points to the private `FINAL_SOCIAL_VIDEO` artifact. Unique fingerprint, job relation, artifact relation, and one-video-per-set constraints provide idempotency without modifying upstream records.

# Phase 1K additions

`EnhancedCompositionSet` is a separate immutable aggregate so Phase 1J baseline rows and job semantics remain unchanged. It identifies one rendered clip, caption set, reframe plan, server-defined presentation profile, complete configuration fingerprint, version lineage, durable status, and bounded presentation diagnostics. `EnhancedRenderedVideo` is unique per enhanced set and references one private `FINAL_ENHANCED_SOCIAL_VIDEO` artifact. `ProcessingJob.enhancedCompositionSetId` is one-to-one. Database uniqueness on fingerprint, set/job, set/video, artifact lineage, and storage key complements conditional attempt fencing.

# Phase 2A product workflow entities

`Project` groups one workspace-owned source video and product-facing lifecycle without replacing `VideoAsset`. `ProjectWorkflowRun` is a versioned, fingerprinted product-progress record that stores immutable IDs of the Phase 1 results it coordinates. `ProjectWorkflowClip` maps each rendered clip in a run to its independently generated caption set, reframe plan, and enhanced composition. Foreign keys preserve lineage, while unique `(workflowRunId, renderedClipId)` and `(workflowRunId, finalRank)` constraints make fan-out reconciliation idempotent. None of these entities stores worker attempts or queue ownership.

# Phase 2C usage entities

`UsageEvent` is an append-only product-usage ledger with a unique deterministic idempotency key. `WorkspaceUsagePeriod` is the rebuildable UTC-month projection with unique `(workspaceId, periodStart)`. `WorkspaceQuotaPolicy` contains non-commercial integer limits, one row per workspace. `UsageReservation` protects concurrent hard limits with explicit ACTIVE, SETTLED, RELEASED, and EXPIRED states. PostgreSQL advisory transaction locks serialize decisions per workspace; Redis is not authoritative.

# Phase 2B.1 account security entities

`AccountActionToken` is the single token domain for email verification and password reset. Its unique token digest supports lookup without retaining bearer material; `(userId, purpose, expiresAt)` and expiry indexes support supersession and cleanup. Consumption and revocation are distinct for auditability.

`EmailDelivery` retains only recipient, purpose, token reference, state, bounded attempt/failure data, and timestamps. It deliberately stores neither raw token nor rendered content. `OutboxEvent.jobId` is nullable so the established generic transactional outbox can deliver account email without inventing a `ProcessingJob`; media jobs retain their existing non-null job relationship in application flows.

# Phase 2D operations

No Phase 2D schema or migration was required. Existing job attempts/leases, artifact and video-asset references, session/action/email states, usage reservations, and published outbox timestamps provide the required shutdown, maintenance, and retention facts. The maintenance command deletes only bounded transient terminal rows; it never purges `UsageEvent`, project/workflow history, processing history, or canonical artifact lineage.

# Phase 3A additions

`ClipEditRevision` is an immutable edit snapshot tied to one product workflow clip and explicit Phase 1G/1H/1I lineage. `ClipEditCaptionOverride` stores only changed cue text while preserving the canonical cue relation. `ClipEditRender` is the single canonical durable render result for a revision and points to one private `EDITED_SOCIAL_VIDEO` artifact. Revision number, fingerprint, render-per-revision, artifact, and processing-job uniqueness constraints fence duplicates at the database boundary.

# Phase 3D schema impact

Phase 3D adds no database entity or migration. Provider resolution is read-only and returns ephemeral metadata. Because social-provider links are not importable, no OAuth token, provider credential, social URL, `MediaImport`, `VideoAsset`, quota reservation, job, or object is persisted by resolution.

# Phase 3E billing additions

`WorkspaceBillingAccount` maps a workspace to stable public plan identity and optional Stripe customer/subscription evidence. `BillingWebhookEvent` records processed Stripe event IDs. `CreditGrant`, `CreditReservation`, and `CreditLedgerEntry` implement grant-scoped integer credit accounting; `TrialPaymentIdentity` stores only a SHA-256 card-fingerprint digest for one-trial enforcement. Internal owner policies remain outside the public catalog. See `PHASE_3E.md`.
