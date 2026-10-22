# Architecture Decision Record Index

Status: proposed for Phase 0. Each decision should become a dated standalone ADR if materially changed.

## ADR-001 — TypeScript monorepo

**DECISION:** Use a pnpm/Turborepo-style TypeScript monorepo with apps, worker entrypoints, and shared packages.

**WHY:** Shared contracts/tooling and atomic cross-cutting changes suit an early team; deployment units can still be separate.

**ALTERNATIVES:** Polyrepo; single undifferentiated application repository.

**TRADEOFFS:** Faster sharing versus broader CI impact and temptation to violate boundaries.

**REVERSIBILITY:** Medium; packages/services can be extracted behind stable contracts.

## ADR-002 — Next.js/React/Tailwind web

**DECISION:** Next.js + React + TypeScript + Tailwind and an accessible reusable component layer.

**WHY:** Strong creator-dashboard ecosystem, SSR/auth routing options, and shared language/contracts.

**ALTERNATIVES:** Remix, Vite SPA, Vue/Nuxt.

**TRADEOFFS:** Framework complexity and server/client boundary discipline.

**REVERSIBILITY:** Medium; API-first architecture limits coupling.

## ADR-003 — NestJS REST API with OpenAPI

**DECISION:** NestJS modular monolith, REST first, generated OpenAPI contract.

**WHY:** Explicit modules/DI/validation patterns and mature TypeScript ecosystem; async resources map well to REST.

**ALTERNATIVES:** Fastify alone, tRPC, GraphQL, Go.

**TRADEOFFS:** Nest abstraction/overhead; contract generation must be kept honest.

**REVERSIBILITY:** Medium; domain code must avoid framework coupling.

## ADR-004 — PostgreSQL + Prisma

**DECISION:** PostgreSQL is durable truth; Prisma for schema/client/migrations with reviewed SQL when required.

**WHY:** Transactions, constraints, relational tenancy, JSON support, operational maturity.

**ALTERNATIVES:** Drizzle/SQL, MongoDB, event store.

**TRADEOFFS:** Prisma may not express every advanced constraint/query; large word tables require care.

**REVERSIBILITY:** Low-to-medium; SQL data model is durable, ORM is replaceable.

## ADR-005 — Redis/BullMQ for delivery, not truth

**DECISION:** BullMQ transports background work; PostgreSQL jobs/stages/attempts plus an outbox are authoritative.

**WHY:** Good TypeScript ergonomics and delayed/retry queues without losing durable history/reconciliation.

**ALTERNATIVES:** Temporal, SQS, RabbitMQ, Kafka, database queue.

**TRADEOFFS:** We must build a state machine/reconciler that Temporal could provide; Redis durability is insufficient alone.

**REVERSIBILITY:** Medium. Stable stage contracts allow migration. Reassess Temporal when workflows, timers, compensations, and team scale justify operational cost.

## ADR-006 — Logical workers, few deployment profiles initially

**DECISION:** Keep the recommended worker directories as module boundaries, but initially deploy only profiles justified by resource/security differences.

**WHY:** Six independently deployed worker services are premature for MVP. CPU media/render and provider-I/O analysis need different scaling; that is enough initially.

**ALTERNATIVES:** One worker process; a microservice per stage.

**TRADEOFFS:** Some deployment coupling now; far less operational overhead.

**REVERSIBILITY:** High; queue and contract boundaries already exist.

## ADR-007 — S3-compatible private object storage

**DECISION:** Provider-neutral adapter, MinIO local, S3/R2-compatible production, private objects and signed access.

**WHY:** Large media does not belong in PostgreSQL/Redis; multipart upload and lifecycle policies are necessary.

**ALTERNATIVES:** Local filesystem, provider-specific media service.

**TRADEOFFS:** Lowest-common-denominator adapter can hide useful capabilities; use explicit capability flags.

**REVERSIBILITY:** High at interface level, medium at data migration level.

## ADR-008 — FFmpeg/FFprobe as media foundation

**DECISION:** Pinned, sandboxed FFmpeg/FFprobe for inspection, transforms, encode, mux, and verification.

**WHY:** Broad codec support, mature filters, deterministic CLI behavior, excellent performance.

**ALTERNATIVES:** GStreamer, cloud transcoding APIs, proprietary SDKs.

**TRADEOFFS:** Complex commands, security surface, license/build considerations, resource management.

**REVERSIBILITY:** Medium; wrap command plans and normalized metadata.

## ADR-009 — Remotion selectively, not as the whole video engine

**DECISION:** Use Remotion for complex animated captions/compositions; use FFmpeg for efficient media-native work and simple caption burns.

**WHY:** React composition aids style development but browser-based rendering is expensive for simple transforms.

**ALTERNATIVES:** Remotion-only, ASS/libass-only, custom Canvas/WebGL renderer.

**TRADEOFFS:** Two render paths require conformance tests and a shared renderer-neutral plan.

**REVERSIBILITY:** High if CaptionTrack/RenderPlan stay neutral.

## ADR-010 — Provider-neutral AI contracts

**DECISION:** `TranscriptionProvider`, `LanguageModelProvider`, and `VisionAnalysisProvider` adapters map into versioned domain schemas.

**WHY:** Cost, capability, residency, and reliability differ; vendor lock-in would block routing/local models.

**ALTERNATIVES:** Direct single-vendor SDK calls; self-host everything.

**TRADEOFFS:** Adapter work and lowest-common-denominator risk; expose capabilities explicitly.

**REVERSIBILITY:** High for providers, low for poorly designed normalized schemas—version them.

## ADR-011 — Immutable analysis/edit/render lineage

**DECISION:** Separate transcript, CandidateSet/Candidate, mutable ClipProject, immutable ClipVersion, RenderPlan, and RenderedAsset.

**WHY:** Auditability, retries, user edits, cache reuse, evaluation, and reproducible renders require distinct lifecycles.

**ALTERNATIVES:** One mutable clip row containing all state.

**TRADEOFFS:** More entities and joins, substantially safer history and concurrency.

**REVERSIBILITY:** Low once data accumulates; accept the complexity early.

## ADR-012 — Append-only credit ledger and usage events

**DECISION:** Credits use reserve/finalize/release/refund ledger entries; physical/provider consumption uses separate UsageEvents.

**WHY:** Prevent race/double charge and avoid confusing product entitlements with actual cost.

**ALTERNATIVES:** Mutable integer balance; bill directly from provider usage.

**TRADEOFFS:** Reconciliation and transaction complexity.

**REVERSIBILITY:** Low; financial correctness favors this design.

## ADR-013 — Upload-only MVP; URL imports later

**DECISION:** Launch ingestion with direct upload. Add allowlisted URL sources individually after policy/security/reliability work.

**WHY:** URL imports introduce SSRF, platform terms, rights, bot blocking, live/private content, and unpredictable download cost.

**ALTERNATIVES:** Broad arbitrary URL downloader from launch.

**TRADEOFFS:** Less convenient MVP, materially smaller security/legal surface.

**REVERSIBILITY:** High; import becomes another asynchronous producer of a validated source asset.

## ADR-014 — No objective “viral score” claim

**DECISION:** Expose named heuristic components, confidence, evidence, and explanation; avoid predicted-virality language without validated calibration.

**WHY:** Engagement is platform/context dependent and causality cannot be inferred from content alone.

**ALTERNATIVES:** Single marketable virality percentage.

**TRADEOFFS:** Less simplistic marketing; more honest and actionable product behavior.

**REVERSIBILITY:** High technically, but this is a product integrity constraint.

## ADR-015 — OpenAPI before public API/MCP

**DECISION:** Maintain internal REST/OpenAPI from Phase 1; expose public API/webhooks only after contracts stabilize, then make MCP a thin client of public capabilities.

**WHY:** Avoid freezing immature contracts or creating an MCP-only business layer.

**ALTERNATIVES:** Public API/MCP at MVP; direct MCP-to-database tools.

**TRADEOFFS:** Delays integrations while lowering compatibility/security burden.

**REVERSIBILITY:** High.

## ADR-016 — Single-host private staging with hybrid inference

**DECISION:** Deploy the existing Compose topology to one private CPU staging host first, while placing Whisper/Qwen inference behind the existing provider contracts on a secure local or on-demand GPU capability pool. Use distinct Compose projects, databases, Redis namespaces, object buckets, secrets, Stripe TEST endpoints, and SMTP configuration per environment.

**WHY:** The API, durable state, FFmpeg pipeline, and ONNX framing can be validated cheaply on CPU/ARM64, but a 2-core staging VM is not a credible latency target for Whisper and Qwen3:8B. Hybrid placement preserves the provider-neutral architecture without substituting mocks or committing to an always-on GPU.

**ALTERNATIVES:** Run every service, including AI models, on the smallest CPU VM; purchase an always-on cloud GPU; split immediately across managed services or Kubernetes.

**TRADEOFFS:** The initial environment is not HA and needs secure provider networking. It minimizes baseline cost and lets measured inference/render load drive later managed-service and GPU decisions.

**REVERSIBILITY:** High. Workers and AI providers already communicate through durable IDs and provider interfaces, so capability pools can move independently without changing canonical PostgreSQL state.
