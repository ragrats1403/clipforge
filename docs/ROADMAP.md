# Engineering Roadmap

> Phase 3B adds the creator-facing product shell and visual workflow over the completed Phase 1–3A contracts. It does not alter media or editor semantics.

> Phase 3D adds policy-aware URL provider recognition and official preview/metadata capabilities. Social-platform media downloading and Phase 3E remain out of scope.

Current product sequence after the stable media pipeline is Phase 2B production authentication, Phase 2C usage accounting/limits/quotas, and then Phase 2D deployment, retention, and operational observability. Phase 2C remains independent of billing, subscriptions, and payments.

No calendar estimates are assigned. Phases follow dependency and risk order. Later phases start only after prior definitions of done are met or an explicit exception is recorded.

## Phase 0 — Specification and validation plan

**GOAL:** Establish product boundary, architecture, domain model, threat model, pipeline contracts, measurable quality, and decisions before implementation.

**DEPENDENCIES:** Product requirements and public, authorized competitive research.

**TASKS:** Maintain this documentation set; resolve high-impact open questions; select auth/billing/cloud/provider candidates; define rights-cleared fixture strategy and initial SLO/cost budgets; review with product/security/media specialists.

**DEFINITION OF DONE:** Documents are internally consistent; MVP and non-goals are explicit; each pipeline stage has failure/retry/idempotency semantics; architectural challenges are recorded; owners accept open assumptions.

**TEST REQUIREMENTS:** Documentation link/lint checks; Mermaid syntax check; manual traceability review from requirements to acceptance tests; threat-model review.

## Phase 1 — Repository and platform foundation

**GOAL:** Create a deployable skeleton with identity, tenancy, durable jobs, storage abstraction, observability, and CI—without a fake video pipeline.

**DEPENDENCIES:** Phase 0 decisions; chosen auth/cloud; retention baseline.

**TASKS:** Monorepo tooling; Next/Nest entrypoints; shared schemas/errors; PostgreSQL/Prisma migrations for users/workspaces/assets/jobs/stages/artifacts/ledger; Redis/BullMQ + outbox/reconciler; MinIO Compose; typed config/secrets; auth/authorization; OpenAPI; logs/metrics/traces; CI and test harness.

**DEFINITION OF DONE:** A user can authenticate, operate only in an authorized workspace, create a synthetic durable job, observe state, cancel/retry allowed stages, and survive API/worker/Redis restart without state corruption. No real media implementation is implied.

**TEST REQUIREMENTS:** Unit tests for state/authorization/ledger; PostgreSQL/Redis/MinIO integration tests; outbox duplicate/loss/restart tests; cross-tenant security suite; API contract tests; migration up/down or forward/restore practice as policy permits.

Phase 1A implements the synthetic job subset described in `PHASE_1A.md`. Billing/ledger and production identity remain later Phase 1 work by explicit scope.

## Phase 2 — Secure ingest and media inspection

**GOAL:** Reliably accept untrusted uploads and create validated metadata/proxy/audio artifacts.

**DEPENDENCIES:** Phase 1 storage/jobs/security sandbox; source limits and allowed formats.

**TASKS:** Multipart upload; completion/checksum; quarantine/validation; hardened FFprobe; normalization decision; proxy/audio extraction; artifact lineage/cleanup; cancellation/resource limits; asset/job dashboard.

**DEFINITION OF DONE:** Supported fixtures ingest and inspect asynchronously; unsupported/malicious fixtures fail with stable codes; outputs are private/validated; duplicate finalization/stage delivery creates one canonical result; temporary data is swept.

**TEST REQUIREMENTS:** Codec/container/rotation/VFR/multi-audio fixtures; corrupt/truncated/oversized/fuzz cases; FFmpeg sandbox limits; checksum mismatch; multipart retry; duplicate delivery; worker kill/recovery; cross-tenant signed URL tests.

## Phase 3 — Transcription and transcript domain

**GOAL:** Produce validated, provider-neutral word-timed transcripts with cost accounting.

**DEPENDENCIES:** Audio artifacts; provider selection; privacy/DPA review; credit reservation.

**TASKS:** Transcription interface and first adapter; optional chunking/stitching; normalization/validation; transcript APIs/UI; usage events; provider rate limiting/fallback policy; local-compatible adapter contract (implementation may wait).

**DEFINITION OF DONE:** Supported speech fixtures yield bounded monotonic word timestamps and reusable transcript versions; no-speech/language/provider failures are classified; duplicate delivery does not repeat persistence/charge.

**TEST REQUIREMENTS:** Golden adapter contract tests; timestamp invariants; chunk overlap; multilingual/no-speech/music/overlap fixtures; provider timeout/rate limit/malformed response; cost/ledger concurrency tests.

## Phase 4 — Highlight analysis and evaluation baseline

**GOAL:** Generate explainable, validated, ranked candidates with a repeatable quality evaluation.

**DEPENDENCIES:** Transcripts; initial content profile; rights-cleared labeled fixtures; AI provider review.

**TASKS:** Feature bundle; deterministic proposals; LLM structured contract; validation/repair; boundary refinement; component scoring; overlap/diversity; CandidateSet APIs/UI; evaluation runner and baseline report; feedback capture that is not silently training data.

**DEFINITION OF DONE:** Valid sources produce candidate sets or a truthful no-candidate result; invalid AI output cannot corrupt state; every suggestion includes grounded reason/signals; quality/cost/latency baseline is versioned and meets agreed MVP thresholds.

**TEST REQUIREMENTS:** Schema/property tests; prompt injection/adversarial fixtures; hallucinated range/evidence tests; provider failure/degraded fallback; deterministic ranking; AI eval metrics segmented by content class.

## Phase 5 — MVP preview, reframe, captions, and render

**GOAL:** Complete upload-to-download for selected candidates in 9:16.

**DEPENDENCIES:** Candidate sets; pinned renderer images/fonts; UX/design safe zones and caption preset; output profile.

**TASKS:** ClipProject/immutable versions; proxy preview; face/subject detection adapter and stable fallback; ReframeTrack smoothing; CaptionTrack grouping/layout; one caption preset family; RenderPlan; FFmpeg/Remotion path; verification; authorized download; basic boundary/style controls.

**DEFINITION OF DONE:** A user can select/adjust a candidate and download verified 1080x1920 MP4 with synchronized audio, stable subject framing or declared fallback, and captions inside safe zones. Restart/duplicates/cancellation do not corrupt or double-charge.

**TEST REQUIREMENTS:** Frame/duration/codec assertions; visual golden/tolerance tests for caption layout/crop; single/multiple/no-face fixtures; scene switches; emoji/long word/RTL research cases; A/V sync; render kill/retry/dedup; Playwright happy/failure journeys.

## Phase 6 — MVP hardening and launch readiness

**GOAL:** Make the narrow MVP operable, secure, supportable, and cost-bounded.

**DEPENDENCIES:** End-to-end MVP; production environment; policies and support ownership.

**TASKS:** Load/soak/chaos tests; dashboards/alerts/runbooks; backup/restore; deletion/retention; billing integration/entitlements; abuse controls; accessibility; performance/cost tuning; privacy/terms/subprocessors; penetration test and incident exercise.

**DEFINITION OF DONE:** Acceptance suite passes in release-like environment; SLO/error/cost budgets and alerts work; restore/key-rotation/deletion exercises complete; launch-blocking security findings resolved; on-call/support can diagnose a job by correlation ID.

**TEST REQUIREMENTS:** Full regression/E2E; load by queue/resource class; worker/Redis/provider/storage failures; cross-tenant and SSRF/upload pentest scope; billing webhook replay/out-of-order; accessibility checks.

## Phase 7 — V1 editing, formats, collaboration, and imports

**GOAL:** Broaden output flexibility and team workflows without becoming a full NLE.

**DEPENDENCIES:** Stable MVP telemetry and user feedback; source-specific legal/security approval.

**TASKS:** 1:1/16:9; caption presets; transcript correction; manual crop keyframes; brand kits; workspace roles; allowlisted URL source adapters; REST API/webhooks when contracts stabilize.

**DEFINITION OF DONE:** New formats meet profile tests; edits create reproducible versions; role matrix is enforced; each import source has policy/security/reliability tests and never bypasses access restrictions.

**TEST REQUIREMENTS:** Output matrix; version lineage; collaboration races; role/API scopes; SSRF/rebinding/redirect suite; source adapter contract tests.

## Phase 8 — V1.5 gaming specialization

**GOAL:** Improve useful top-K suggestions and layouts for selected gaming content.

**DEPENDENCIES:** Rights-cleared multi-genre gaming evaluation data, baseline feedback volume, visual/audio feature infrastructure.

**TASKS:** Gaming taxonomy/profile; action/audio/reaction signals; facecam/gameplay layout detection; context/payoff boundary rules; game/genre evaluation slices; creator labeling controls; quality routing.

**DEFINITION OF DONE:** Agreed gaming categories improve top-K usefulness over general baseline without unacceptable regression/cost; facecam/gameplay layouts are stable; product describes scores honestly.

**TEST REQUIREMENTS:** Blind labeled evals across games/layouts/languages; false-positive/duplicate/boundary analysis; layout visual tests; cost/latency budgets; privacy/rights audit.

## Phase 9 — V2 publishing, scheduling, automation, MCP

**GOAL:** Safely deliver approved renders to selected platforms and expose automation interfaces.

**DEPENDENCIES:** Stable public API/webhooks, OAuth security/token service, platform approvals/terms, operational ownership.

**TASKS:** SocialPublishingProvider; account connect/health; per-platform validation; scheduling/timezones; retry/reconciliation; approvals; automation rules; scoped API keys; MCP as a thin authenticated client; audit logs.

**DEFINITION OF DONE:** Explicit or configured authorized intent publishes exactly once where provider semantics allow; status reconciles; tokens are encrypted/revocable; duplicate events cannot double-publish; MCP cannot exceed API scopes.

**TEST REQUIREMENTS:** Provider sandboxes/mocks; OAuth state/PKCE/rotation; scheduling DST; webhook signatures/replay/order; idempotent publish/reconcile; account/workspace isolation; MCP schema/scope tests.

# Next phase after account recovery

After Phase 2B.1 acceptance, the next major phase is Phase 2D — Deployment, Retention, and Operational Observability. It is not part of Phase 2B.1.

# Phase 2D status

Production containers, health/readiness, protected metrics, optional Prometheus/Grafana, safe bounded maintenance, backup/restore tooling, and production-like HTTPS are implemented. Before marking Phase 2D fully READY, execute dedicated acceptance drills for active-FFmpeg SIGTERM/replacement recovery, MinIO outage/recovery, API restart during an active workflow, and SMTP outage diagnostics. Do not begin billing or new media work as part of this closure.

# Phase 3A — Non-destructive clip editor (complete)

The bounded V1 editor supports shortening clean clips, immutable caption overrides, caption enable/profile selection, automatic crop projection, normalized manual static crop, durable revision rendering, history, signed download, and edit-render quota accounting. Real-infrastructure, browser, migration, and regression gates passed on 2026-10-09. Advanced timeline tracks, overlays, publishing, collaboration, and billing remain outside this phase.

# Phase 3C — URL media import

Direct HTTP(S) media import is implemented behind a production-safe, disabled-by-default feature flag. It reuses canonical `VideoAsset` ingestion and the durable job/outbox architecture. Readiness requires the dedicated SSRF, interruption/recovery, browser, migration, and full regression gates documented in `PHASE_3C.md`; unsupported social/webpage providers remain out of scope.

# Phase 3E

The test-mode plans, subscription reconciliation, grant-scoped credit accounting, pricing surface, and billing portal foundation are implemented under the acceptance status recorded in `PHASE_3E.md`. Live billing remains out of scope.
