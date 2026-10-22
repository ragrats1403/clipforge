# Phase 2A — Project Workflow Orchestration and Clip Review

> Browser acceptance closure is documented in [PHASE_2A_1.md](./PHASE_2A_1.md).

## Product boundary

Phase 2A adds the first cohesive product workflow without replacing any Phase 1 executor. A `Project` is the user-facing workspace around one source video. A versioned `ProjectWorkflowRun` records product progress across immutable Phase 1 results, and `ProjectWorkflowClip` records per-selected-clip fan-out and review readiness.

`ProcessingJob` remains the only authoritative execution system. The coordinator creates no queue messages, attempts, leases, or retry state of its own. It calls the existing idempotent Phase 1 service commands, which transactionally create their existing jobs and outbox events. BullMQ remains delivery only.

## Workflow v1

`project-workflow-v1` advances this DAG from durable PostgreSQL state:

```mermaid
flowchart TD
  M[Media ingestion] --> T[Transcription]
  T --> C[Candidate generation]
  C --> S[Semantic ranking]
  S --> F[Final clip selection]
  F --> R[Clean clip rendering]
  R --> RC[RenderedClip]
  RC --> CA[Caption generation]
  RC --> RF[Reframe planning]
  CA --> E[Enhanced composition]
  RF --> E
```

Caption generation and reframing are launched together for every rendered clip. Each enhanced composition begins only when both exact upstream sets are READY. The default and only Phase 2A target is `ENHANCED`; the selected presentation profile is fingerprinted. Identical project/source/version/profile requests reuse the same workflow run and underlying Phase 1 resources.

The lightweight coordinator runs on API startup and polls active runs using `WORKFLOW_RECONCILIATION_INTERVAL_MS` (default 1 second). State is reconstructed from PostgreSQL, so an API restart resumes advancement. Multiple reconciliation calls are safe because every downstream create command is already fingerprinted/idempotent. This is an initial modular-monolith deployment choice; the coordinator can later move to a dedicated process without changing stored contracts.

## Product state and progress

Project status intentionally stays coarse: draft/uploading/ready, processing, needs attention, completed, cancelled, or failed. Workflow runs use queued/running/waiting/completed/failed/cancelled plus `currentStage`, bounded progress, and a stable failure stage/code. They do not duplicate every worker stage.

Per-clip rows record the rendered clip and exact caption, reframe, and enhanced composition identities. A clip becomes READY only when its enhanced composition is READY and has a canonical `EnhancedRenderedVideo`. A workflow becomes COMPLETED only when every tracked clip is READY.

## Failure, retry, cancellation, and isolation

Any failed/cancelled authoritative Phase 1 resource or job moves the workflow to FAILED and the project to NEEDS_ATTENTION with bounded error information. Retry delegates to `JobsService.retry`; it does not create workflow retry counters. Cancellation delegates to every active related `ProcessingJob` before marking product tracking cancelled. Running FFmpeg/provider cancellation, leases, recovery, and fencing therefore remain Phase 1 responsibilities.

Phase 2A exposed and fixed one existing retry defect: retrying failed media ingestion requeued its job but did not restore the failed asset to `INSPECTING`. The asset reset now occurs in the same existing retry transaction, allowing the retried authoritative worker to continue.

All project, run, clip-review, and signed-download queries include the workspace boundary. Cross-workspace resources use not-found behavior. Project source lineage becomes immutable after the first workflow run.

## API and development UI

- `POST /projects`
- `GET /projects`
- `GET /projects/:id`
- `POST /projects/:id/source`
- `POST /projects/:id/workflow-runs`
- `GET /projects/:id/workflow-runs/:runId`
- `POST /projects/:id/workflow-runs/:runId/cancel`
- `POST /projects/:id/workflow-runs/:runId/retry`
- `GET /projects/:id/workflow-runs/:runId/clips`
- `GET /projects/:id/workflow-runs/:runId/clips/:clipId/download`

The existing private upload flow remains unchanged; its resulting asset is attached explicitly to a project. The development console adds project creation, source attachment, one-click automatic processing, persisted stage/progress, cancellation, safe retry, clip statuses, and completed clip review retrieval. Final playback uses short-lived workspace-authorized signed URLs.

## Scope limits

Development authentication remains in use. Phase 2A adds no billing, OAuth, publishing, scheduling, team invitations, public sharing, manual editor, caption-style editor, metadata generation, analytics, or cloud deployment.

## Verification record (2026-10-07)

- Existing database migration succeeded; a fresh `clip_phase2a_fresh` database applied all 13 migrations from zero and was removed.
- Unit suite: 99 passed, 0 failed.
- Integration suite: 82 passed, 0 failed, 10 explicitly opt-in real-provider tests skipped. Five Phase 2A integration tests exercised real PostgreSQL project/run state, idempotent start, workspace isolation, immutable source lineage, cancellation, authoritative media retry/outbox restoration, automatic READY-media → transcription job/outbox advancement, and failure propagation.
- The established real PostgreSQL, Redis/BullMQ, MinIO, FFmpeg, FFprobe, and libass suites for every Phase 1 executor remained green.
- Prisma generation/migration/validation, TypeScript typecheck, ESLint, and all production builds passed.

The deterministic integration suite verifies orchestration boundaries and reuses the fully exercised Phase 1 job paths. It does not run a single long source through every AI/media phase in one browser session; that product E2E remains a recommended next verification layer rather than a claim made here.
