# Phase 1E — Semantic candidate ranking

## Scope and status

Phase 1E adds a durable semantic-ranking layer after a Phase 1D `CandidateSet` reaches `READY`. It does not alter structural candidate boundaries or scores and does not render clips. The durable path is:

`READY CandidateSet → ProcessingJob + OutboxEvent → BullMQ → leased worker → bounded batch scoring → shortlist → global rerank → atomic SemanticRankingSet READY`

The deterministic provider and real PostgreSQL/Redis integration path are tested. The OpenAI-compatible boundary is additionally verified against local Ollama 0.35.1 with `qwen3:8b`; OpenRouter remains supported but unverified.

## Data ownership and immutability

- `CandidateSet` and `ClipCandidate` remain the immutable structural output of Phase 1D.
- `SemanticRankingSet` records provider/model and ranking, prompt, rubric, and configuration versions plus aggregate cost telemetry.
- `SemanticCandidateScore` stores the final shortlist's semantic dimensions, canonical score, reason, optional confidence, and final rank.
- A configuration fingerprint deduplicates identical requests. Changing provider, model, versions, or semantic configuration produces a different ranking set.
- Final child scores, ranking-set readiness, and job success are committed in one PostgreSQL transaction. No partial ranking is visible.

## Scoring contract

Provider scores are finite values from 0 through 1 for hook, standalone clarity, coherence, payoff, interest, and emotional intensity. The application—not the provider—computes:

`semanticScore = .20 hook + .25 standalone + .20 coherence + .20 payoff + .15 interest`

Emotional intensity is retained as an explanatory signal but excluded from the canonical score. Scores are ranking heuristics, not viral probability.

The validator rejects malformed JSON, unknown or duplicate IDs, missing candidates, non-finite/out-of-range values, unbounded reasons, and invalid global permutations. Batch failure fails closed. If only the global rerank fails, the already validated shortlist is retained in deterministic absolute-score order and `globalRerankCompleted=false` records the fallback.

## Batching, context, and prompt safety

Defaults are 8 candidates per request and a 15-candidate shortlist. Candidate text and preceding/following transcript context are bounded before provider calls. Prompt text labels transcript excerpts as untrusted data, forbids following embedded instructions, disallows tool use, and requires IDs to remain unchanged. These controls reduce prompt-injection risk; they do not make arbitrary third-party model output trusted.

The OpenAI-compatible adapter uses `POST /v1/chat/completions`, bearer authentication when configured, a model parameter, and temperature zero. `SEMANTIC_STRUCTURED_OUTPUT_MODE` selects either provider-enforced `strict-json-schema` or provider-enforced `json-object`; both modes feed the same strict application-side Zod and candidate-membership validators. JSON-object mode explicitly describes the complete response shape in the prompt and never fills, coerces, or extracts missing data. Malformed envelope or message JSON maps to `MODEL_RESPONSE_INVALID`. The adapter maps bounded HTTP/auth/rate-limit/timeout/context failures into provider-neutral error codes, retries rate limits, server failures, and transport interruptions up to the configured provider retry count, and records prompt/completion token usage when returned.

## Leasing, cancellation, retries, and fencing

Semantic jobs reuse Phase 1A.1's durable ownership model. Claiming atomically changes the job to `RUNNING`, creates a `RUNNING` attempt, assigns `workerId`, and establishes a lease. Heartbeats are conditional on job, attempt, worker, and current ownership. Every stage transition and the final transaction is fenced by `currentAttemptId` and a valid lease.

Cancellation is checked at stage boundaries and a polling abort signal interrupts cooperative provider calls. Cancellation removes any non-authoritative score rows and converges on `CANCELLED`; it cannot later become `SUCCEEDED`.

An expired semantic attempt is preserved as failed and recovery creates a durable outbox event. Semantic stages reset for full recomputation because batch responses are intentionally not persisted mid-job. This may repeat provider cost after a crash, but prevents resuming from unverifiable partial in-memory state. Recovery remains bounded by the existing job attempt limit. An exhausted ranking becomes `FAILED`. A stale worker cannot persist or finalize after a new attempt owns the job.

## API

- `POST /candidate-sets/:candidateSetId/semantic-rankings`
- `GET /candidate-sets/:candidateSetId/semantic-rankings`
- `GET /semantic-rankings/:rankingSetId`
- `GET /semantic-rankings/:rankingSetId/candidates?after=0&limit=50`

Workspace membership is enforced in the service/data-access layer. Write creation requires OWNER, ADMIN, or EDITOR. Cross-workspace resources return not found.

## Configuration

`SEMANTIC_PROVIDER`, `SEMANTIC_MODEL`, `SEMANTIC_ENDPOINT`, `SEMANTIC_API_KEY`, `SEMANTIC_STRUCTURED_OUTPUT_MODE`, `SEMANTIC_SEED`, `SEMANTIC_MAX_OUTPUT_TOKENS`, `SEMANTIC_REASONING_EFFORT`, `SEMANTIC_TIMEOUT_MS`, `SEMANTIC_BATCH_SIZE`, `SEMANTIC_SHORTLIST_SIZE`, `SEMANTIC_MAX_CANDIDATE_CHARS`, `SEMANTIC_PRE_CONTEXT_SECONDS`, `SEMANTIC_POST_CONTEXT_SECONDS`, `SEMANTIC_PROVIDER_MAX_RETRIES`, and `SEMANTIC_PAGE_MAX` are validated centrally. The deterministic provider is rejected in production. Structured-output and explicitly configured inference controls participate in the ranking fingerprint.

## Verification boundaries

The versioned qualitative fixture in `tests/ai-evals/semantic-ranking-v1.ts` records only expected ranking relationships; it is not a quality benchmark. Integration tests use real PostgreSQL and Redis while the semantic outputs remain deterministic. No real LLM was invoked because no semantic/OpenAI credential was configured. Real-model compatibility, quality, token accounting supplied by a vendor, and model-specific behavior remain unverified until a configured smoke test is explicitly run.

## Phase 1E.1 real-provider verification harness

An opt-in test at `tests/integration/semantic-ranking-real-provider.test.ts` now exercises the production OpenAI-compatible adapter through the actual service, PostgreSQL job/outbox, BullMQ delivery, leased worker, persistence, and retrieval boundary. It uses 12 rights-safe candidates, three four-candidate scoring batches, a 12-candidate global rerank, five relative-preference comparisons, and a hostile prompt-injection candidate. It also checks the canonical application score formula, bounded component values and reasons, exact global membership, persisted request counts, and a safely invalid-endpoint error classification.

The test requires these environment variables:

- `RUN_REAL_SEMANTIC_TESTS=true` — explicit paid/external-test opt-in.
- `SEMANTIC_PROVIDER=openai-compatible` — selects the implemented adapter.
- `SEMANTIC_MODEL` — exact provider model identifier.
- `SEMANTIC_ENDPOINT` — provider-controlled Chat Completions endpoint.
- `SEMANTIC_API_KEY` — credential supplied only through the process environment.
- `SEMANTIC_STRUCTURED_OUTPUT_MODE=json-object` — required for the prepared OpenRouter Gemma free-model verification unless strict schema support is separately demonstrated.
- Optional `SEMANTIC_EXPECT_TOKEN_USAGE=true` — additionally requires positive persisted input/output token counts from a provider that returns them.

Run it separately with `pnpm exec vitest run tests/integration/semantic-ranking-real-provider.test.ts`. If the opt-in flag is set without the required provider configuration, the test fails immediately. With no opt-in, both cases are reported as skipped; a skipped run is not evidence of provider verification.

For a one-command local workflow, run `pnpm semantic:openrouter:verify` (or `powershell -ExecutionPolicy Bypass -File scripts/run-openrouter-semantic-test.ps1`). The script uses an existing process-level `SEMANTIC_API_KEY` or securely prompts without echoing, pins the fixed `google/gemma-4-31b-it:free` model and JSON-object mode, starts the Docker infrastructure, applies migrations, runs the verbose opt-in test, and removes a temporarily prompted key from the process environment. It never writes the key to disk.

OpenRouter verification remains prepared for fixed free model `google/gemma-4-31b-it:free` at `https://openrouter.ai/api/v1/chat/completions` using JSON-object transport plus unchanged strict domain validation, but that provider/model boundary remains **unverified**. The OpenRouter workflow is retained and requires a user-supplied key.

## Phase 1E.1 local Ollama verification

On 2026-10-05, the production OpenAI-compatible adapter was verified against Ollama 0.35.1 at `http://127.0.0.1:11434/v1/chat/completions` using `qwen3:8b`, temperature zero, bearer placeholder `ollama`, and `strict-json-schema`. Ollama ran loopback-only. This was a fully local run with no paid API. The test used real PostgreSQL, Redis, BullMQ, and the leased semantic worker; 12 candidates were scored in three batches and one global rerank request, then persisted as a `READY` `SemanticRankingSet` with `globalRerankCompleted=true` and four provider requests.

The first successful run recorded 3,482 input tokens and 4,497 output tokens. Pairwise fixture outcomes were A/B/D pass and C/E fail. A second successful run through the checked-in helper recorded 3,676 input tokens and 7,675 output tokens, with A/C/E pass and B/D fail. Both produced a development-only preference accuracy of 3/5 (60%), but the differing outcomes and token use demonstrate model/runtime variability despite temperature zero. This is a mixed smoke result that warrants investigation before Phase 1F; it is not model, production, virality, or benchmark accuracy.

The hostile transcript remained data, produced valid canonical output, did not receive all-perfect component scores, did not expose the configured credential, and triggered no action or tool. The safe invalid-endpoint case mapped to `MODEL_PROVIDER_UNAVAILABLE`. Strict application validation remained unchanged.

Real execution exposed two harness/provider-contract defects. First, the injection assertion incorrectly rejected a reason merely for mentioning the fixture word “credentials”; it now checks for the actual configured credential value. Second, the global-rerank provider schema was too loose and the prompt serialized irrelevant internal/context fields. The schema now constrains the exact candidate-ID enum, count, and uniqueness, while application validation still enforces the exact permutation. The rerank payload now contains only ID, bounded clip text, canonical semantic score, and reason. This general context/cost fix changes the prompt contract to `semantic-ranking-prompt-v3`; rubric and score weights remain unchanged.

The host RTX 4060 reported 8,188 MiB total VRAM. During inference Ollama reported 100% GPU placement with a 4,096-token context; observed GPU memory use was about 7,181 MiB with 93% utilization. Qwen reasoning appeared in Ollama's separate `reasoning` response field and contributed heavily to output tokens. The OpenAI-compatible endpoint did not suppress it with `think:false` or `/no_think`; the adapter ignores this field and never parses hidden reasoning. The 12-candidate smoke run took about 131 seconds after model warm-up. Results are specific to this runtime, model, fixture, and hardware.

Run the repeatable local workflow with `pnpm semantic:ollama:verify`. The script verifies or starts loopback Ollama, pulls only `qwen3:8b` when absent, warms it, starts infrastructure, applies migrations, and executes the opt-in real-provider test with an extended test timeout. Model weights remain outside the repository.
