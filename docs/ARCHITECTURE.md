# Architecture

## Architecture goals

The architecture isolates interactive API work from untrusted, expensive media processing; preserves a durable record of intent and outcomes; tolerates duplicate delivery; and keeps provider and deployment choices reversible.

## System diagram

```mermaid
flowchart LR
  U[Web client] -->|REST + auth| API[NestJS API]
  U -->|multipart signed upload| OBJ[(S3-compatible storage)]
  API --> DB[(PostgreSQL)]
  API -->|enqueue IDs only| REDIS[(Redis / BullMQ)]
  API -->|signed URLs| OBJ
  REDIS --> ORCH[Pipeline orchestrator]
  ORCH --> INSPECT[Media worker]
  ORCH --> TRANS[Transcription worker]
  ORCH --> ANALYZE[Highlight worker]
  ORCH --> RENDER[Video/render worker]
  INSPECT --> DB
  TRANS --> DB
  ANALYZE --> DB
  RENDER --> DB
  INSPECT <--> OBJ
  TRANS <--> OBJ
  RENDER <--> OBJ
  TRANS --> STT[STT provider]
  ANALYZE --> LLM[LLM/vision providers]
  DB --> EVENTS[Outbox/event relay]
  EVENTS --> U
  EVENTS --> OBS[Logs, metrics, traces]
```

## Repository shape

Phase 2B authentication and authorization boundary:

```mermaid
flowchart LR
  B[Browser] -->|HttpOnly opaque session cookie| A[NestJS API authentication]
  A -->|SHA-256 token lookup| S[(PostgreSQL Session)]
  A -->|userId + requested workspace| M[Workspace membership authorization]
  M --> P[Project orchestration APIs]
  M --> R[Phase 1 media/resource APIs]
  P --> J[Existing durable jobs]
  R --> J
```

Authentication establishes the user from a server session. Authorization separately verifies `WorkspaceMember` for the client-selected workspace before existing domain role checks. Orchestration coordinates Phase 1 jobs; workers do not use browser sessions.

```text
apps/web/              Next.js creator UI
apps/api/              NestJS REST/OpenAPI, auth, orchestration commands
apps/admin/            Internal support/operations UI (post-MVP if necessary)
workers/               Worker entrypoints by resource/deployment profile
packages/database/     Prisma client, migrations, transaction helpers
packages/shared/       DTOs, stable enums, schemas, errors, event contracts
packages/ui/           Accessible design system
packages/video-engine/ FFmpeg/FFprobe commands, crop/caption/render plans
packages/ai-engine/    Provider interfaces, contracts, validation, scoring
packages/config/       Typed environment/configuration
infrastructure/        Compose and deployment definitions
tests/                 E2E, integration, fixtures, AI evaluations
docs/                  Specifications and decisions
```

This is a modular monolith plus worker processes. Directory boundaries do not imply a network microservice. Start with API, orchestration, media/CPU worker, and analysis worker deployment profiles. Split only for scaling, security, or GPU isolation.

## Service responsibilities

### Web

Authenticates users, performs direct multipart uploads, displays durable job state, previews proxies/renders, submits edit settings, and downloads via signed URLs. It never embeds storage credentials or infers authorization from object keys.

### API

Validates commands, enforces workspace authorization/quotas, creates upload sessions and database records, reserves credits, enqueues job IDs after commit, issues authorized signed URLs, exposes status/cancel/retry endpoints, and publishes OpenAPI. It never executes FFmpeg or waits for models.

### Pipeline orchestrator

Advances the durable state machine based on database state, not an in-memory chain. It creates stage attempts, schedules eligible work, handles cancellation, and reconciles lost/stalled work. It does not do media computation.

Phase 2A implements the first product-level coordinator as `ProjectWorkflowRun`. It observes PostgreSQL and invokes existing idempotent Phase 1 command services; those commands alone create `ProcessingJob` and outbox delivery. Per-clip caption and reframe branches launch independently and join before enhanced composition. The initial coordinator is an API-hosted modular-monolith reconciler and resumes active runs on startup; it may move to a separate deployment later without changing database or job contracts.

### Workers

- Media inspection/normalization: validation, FFprobe, proxy/audio/keyframe/scene artifacts.
- Transcription: provider invocation, normalized segment/word persistence.
- Highlight analysis: feature assembly, candidate contracts, validation/ranking/diversity.
- Video processing/rendering: extraction, reframe-track computation, caption layout, FFmpeg/Remotion render, output verification.
- Publishing (V2): platform validation, token use, upload/publish/status reconciliation.

## Synchronous and asynchronous boundaries

Synchronous: authentication, metadata CRUD, upload initialization/finalization, job creation, candidate/project edits, usage quote, cancellation request, signed delivery URL creation.

Asynchronous: remote import, inspection, checksum of large completed objects if not supplied/trusted, normalization, transcription, feature extraction, AI analysis, preview generation, rendering, publishing, cleanup.

The API returns `202 Accepted` for processing commands with a resource URL and job ID. Status comes from PostgreSQL; Redis/BullMQ delivery state is diagnostic only.

## Queue design

Use queues by resource and retry policy rather than one queue per conceptual box:

| Queue | Typical jobs | Concurrency basis |
|---|---|---|
| `orchestration` | advance/reconcile/cancel | high, I/O-light |
| `media-cpu` | probe, proxy, audio, crop analysis, FFmpeg | CPU/memory/disk budget |
| `transcription` | hosted/local STT | provider limits or GPU VRAM |
| `ai-analysis` | LLM/vision calls, validation | rate/token budgets |
| `render` | final FFmpeg/Remotion | CPU/GPU/memory budget |
| `maintenance` | retention, orphan cleanup, reconciliation | throttled |
| `publishing` | V2 platform operations | platform/account limits |

Queue payloads contain stable IDs, stage version, attempt ID, and trace context, never full transcripts or signed URLs. Workers re-authorize/load inputs server-side. BullMQ `jobId` derives from stage attempt identity; database uniqueness remains the final guard.

Retries use exponential backoff with jitter for classified transient errors. Permanent validation/content errors do not retry. Provider throttles honor retry hints. Maximum attempts are stage-specific; exhaustion records a terminal stage failure.

## Worker state machine

```mermaid
stateDiagram-v2
  [*] --> QUEUED
  QUEUED --> RUNNING
  RUNNING --> SUCCEEDED
  RUNNING --> RETRY_WAIT: transient error
  RETRY_WAIT --> QUEUED
  RUNNING --> FAILED: permanent/exhausted
  QUEUED --> CANCELLED: cancel accepted
  RETRY_WAIT --> CANCELLED: cancel accepted
  RUNNING --> CANCELLING: cooperative cancel
  CANCELLING --> CANCELLED
```

Only the orchestrator/domain service performs transitions with compare-and-swap conditions. Heartbeats and leases identify stalled attempts; reconciliation does not assume a missing BullMQ job means success.

## Storage architecture

- Private S3-compatible buckets/prefixes for originals, intermediates, previews, renders, and quarantine.
- Object keys are opaque IDs with workspace sharding, never user filenames.
- Browser upload uses short-lived, content-length-constrained multipart signed URLs. Completion verifies expected parts, size, checksum, and ownership.
- Consumers use server-issued time-limited URLs or SDK credentials scoped to environment/role. Output delivery uses disposition-safe filenames.
- Artifact rows hold bucket/key, checksum, media type, size, lineage, retention class, and verification state.
- MinIO in development; R2 or S3 in production behind `ObjectStorageProvider`. Do not depend on provider-specific semantics without an adapter capability flag.
- Lifecycle rules remove superseded intermediates and expired uploads. Database-driven cleanup plus object inventory reconciliation handles drift.

## Provider abstractions

```ts
interface TranscriptionProvider {
  capabilities(): TranscriptionCapabilities;
  transcribe(input: TranscriptionRequest): Promise<ProviderTranscript>;
}
interface LanguageModelProvider {
  generateStructured<T>(request: StructuredGenerationRequest<T>): Promise<T>;
}
interface VisionAnalysisProvider {
  analyze(input: VisionAnalysisRequest): Promise<VisionSignals>;
}
interface ObjectStorageProvider {
  createMultipartUpload(input: UploadRequest): Promise<MultipartSession>;
  signRead(input: ReadGrantRequest): Promise<SignedGrant>;
}
interface SocialPublishingProvider {
  validate(input: PublishRequest): Promise<PublishValidation>;
  publish(input: PublishRequest): Promise<PublishReceipt>;
}
```

Domain contracts are provider-neutral. Adapters map provider output into versioned normalized schemas. Persist provider, model, adapter version, request fingerprint, cost/usage, latency, and response validation outcome. Fallback is explicit policy, not hidden exception handling.

## Rendering architecture

Create an immutable `RenderPlan` from a `ClipVersion`: source range, output profile, reframe track, caption track/style snapshot, audio policy, and codec settings.

- FFmpeg: probing, stream selection, normalization, trim, scale/crop/pad, audio, simple caption burn-in, encoding, muxing, validation.
- Remotion: complex animated captions/compositions where its deterministic frame model adds value.
- Prefer one final encode. Produce low-bitrate proxies separately and render approved outputs at target quality.
- Pin FFmpeg/fonts/Remotion/browser versions in the worker image and store renderer version for reproducibility.
- Verify output with FFprobe: dimensions, duration tolerance, streams, codec, nonzero size, decodability sample, and loudness policy.

## Progress model

Progress is monotonic within a job attempt and weighted by stage, with coarse truthful milestones rather than fake linear time. Store per-stage progress (0–100), overall derived progress, processed units/total when knowable, last heartbeat, and user-safe message. Stage retries may reset that stage's progress but not corrupt completed artifacts.

## Failure handling and idempotency

- Every command accepts/derives an idempotency key scoped to workspace and operation; store request hash and response identity.
- Stage outputs use a fingerprint of canonical inputs, pipeline version, and relevant settings. A unique constraint elects one canonical artifact/result.
- Write outputs to a temporary object key, validate, promote/copy to canonical key, then commit database success. Cleanup abandoned temporary objects asynchronously.
- Credit ledger entries use unique operation references; reserve, finalize, and release/refund are transactional and append-only.
- Use a transactional outbox for DB change → queue/event delivery. A reconciler republishes pending outbox messages.
- Webhooks later include event IDs, signatures, timestamps, retries, and replay-safe consumer guidance.

## Deployment model

Initial production: containerized web, API replicas, orchestrator, separately scaled CPU workers and analysis workers, managed PostgreSQL, managed Redis, private object storage/CDN, secret manager, and centralized telemetry. Rendering workers need ephemeral encrypted scratch space, resource limits, no inbound network, and restricted egress.

Do not deploy Kubernetes merely to match the directory tree. A container platform with autoscaling and queue-depth metrics is sufficient until workload or tenancy requirements justify more orchestration.

## Scalability considerations

- Backpressure by workspace concurrency, queue/resource budget, provider quotas, and global spend circuit breakers.
- Autoscale from runnable queue depth and oldest-job age, with minimum/maximum workers.
- PostgreSQL connection pooling, cursor pagination, bounded transcript reads, and partition/archive consideration only after measured growth.
- Do not pass large payloads through Redis. Store artifacts in object storage and structured metadata in PostgreSQL.
- CDN only for approved output/proxy delivery with authorization-aware signed access.
- GPU local transcription/vision is a separate worker capability pool, not a requirement for MVP.

## Observability

Structured logs include trace/job/stage/attempt/workspace identifiers but no transcript, signed URL, token, or raw provider response. Metrics cover queue age, stage duration, attempts, classified failures, provider latency/cost, render real-time factor, output bytes, and cancellation. Distributed tracing follows API → outbox → worker. Admin access to sensitive metadata is audited.

## Phase 2C usage boundary

PostgreSQL is authoritative for usage and quota. Quota-aware product entrypoints reserve capacity under a per-workspace advisory transaction lock before work begins. Canonical workflow and enhanced-video transitions create immutable idempotent usage events and update a rebuildable monthly projection. Redis/BullMQ deliver media work but never decide quota.

```mermaid
flowchart LR
  UI[Authenticated creator] --> API[Quota-aware API]
  API --> LOCK[PostgreSQL workspace lock]
  LOCK --> RES[Usage reservations]
  RES --> JOBS[Existing durable jobs]
  JOBS --> CANON[Canonical READY result]
  CANON --> LEDGER[UsageEvent ledger]
  LEDGER --> PERIOD[WorkspaceUsagePeriod]
```

# Account action delivery

```mermaid
flowchart LR
  B[Browser] --> A[Auth API]
  A --> T[(AccountActionToken digest/state)]
  A --> O[(Transactional Outbox)]
  O --> Q[BullMQ]
  Q --> E[Email worker / EmailProvider]
  E --> M[SMTP provider or local Mailpit]
  B --> R[Token redemption]
  R --> T
  R --> P[Argon2id password update]
  P --> S[Revoke all sessions]
```

Signed self-contained action tokens let the email worker reconstruct the user-facing link after a crash while durable storage retains only a verifier digest. External email is at-least-once; token redemption is exactly-once.

## Phase 2D operational boundary

Production-like deployment separates web, API, worker, and one-shot migration images behind an HTTPS reverse proxy. API and worker expose cheap liveness and dependency-aware readiness; SMTP and AI-provider calls are deliberately excluded from probes. Prometheus/Grafana observe bounded categorical metrics but never become product truth. Worker shutdown stops queue intake before bounded drain/child termination, leaving PostgreSQL leases and fencing to recover interrupted work. Maintenance and backup tooling derive deletion and restore decisions from PostgreSQL plus private object hashes. See `PHASE_2D.md`, `DEPLOYMENT.md`, and `OPERATIONS.md`.

# Phase 3A non-destructive edit layer

Phase 3A adds `ClipEditRevision -> ClipEditRender` above a completed `ProjectWorkflowClip`. A revision is a complete immutable edit snapshot referencing the canonical Phase 1G clean clip, Phase 1H captions, and Phase 1I reframe plan. `CLIP_EDIT_RENDERING` reuses the authoritative `ProcessingJob`/outbox/BullMQ lease and fencing path; it renders directly from clean media and stores a separate private `EDITED_SOCIAL_VIDEO`, leaving automatic outputs unchanged.

## Phase 3C URL-import boundary

Phase 3C adds a fingerprinted `MediaImport` coordinator but no second media pipeline. Its DNS-pinned, proxy-independent streaming transport creates the same canonical private `VideoAsset` contract as upload and then queues the existing media-ingestion job. PostgreSQL jobs/outbox, leases, heartbeats, cancellation, recovery, fencing, quotas, and workspace authorization remain authoritative. See `PHASE_3C.md`.

## Phase 3D social-provider resolution boundary

Phase 3D places a provider registry before Phase 3C. `DIRECT_HTTP` may enter the existing secure importer; `YOUTUBE` and `TIKTOK` are recognition/metadata/official-preview providers and never feed a webpage or platform stream into the downloader. Optional YouTube metadata uses the official Data API from the server. TikTok import remains unavailable until an approved official authorization and data-portability integration can be implemented and acceptance-tested. No scraper, signature deciphering, cookie import, or browser-media extraction is present.

# Phase 3E billing boundary

Stripe test-mode Checkout and Portal are external billing evidence, not application authority. Signed, idempotent webhook reconciliation maps the stable `TRIAL`, `STARTER`, `CREATOR`, and `PRO` codes into PostgreSQL workspace billing state, grant-scoped integer credits, and existing Phase 2C quota policies. API and worker decisions read PostgreSQL; Redis is not involved in billing authority. Public branding is configuration and is deliberately separate from internal plan identity.
