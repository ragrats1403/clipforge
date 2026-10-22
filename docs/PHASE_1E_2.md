# Phase 1E.2 — Local semantic stability evaluation

## Scope and baseline

This phase evaluates Phase 1E semantic quality and inference behavior only. It adds no clipping, rendering, captioning, vision, audio analysis, or publishing functionality.

The preserved baseline is Ollama 0.35.1 with `qwen3:8b`, `semantic-ranking-prompt-v3`, temperature zero, strict JSON Schema, and no explicit seed, reasoning control, or output limit. Two successful baseline runs each passed 3/5 expected preference relationships but failed different pairs. They used 3,482/4,497 and 3,676/7,675 input/output tokens respectively and took approximately 131 and 230 seconds.

## Investigation findings

`ollama show qwen3:8b` reports an 8.2B-parameter Q4_K_M model, 40,960-token model context, thinking capability with default `true`, and baked defaults of temperature 0.6, top-k 20, and top-p 0.95. The adapter already overrode temperature to zero. The active runtime allocated a 4,096-token context on the RTX 4060.

The Ollama OpenAI-compatible endpoint was probed directly with strict JSON Schema:

- Baseline: 364 completion tokens, 1,631 characters in the separate `reasoning` field, 15.39 seconds.
- `seed=42`, `max_tokens=128`: truncated during reasoning with empty content and `finish_reason=length`.
- `think=false`: ignored by this endpoint and likewise truncated during reasoning.
- `reasoning_effort=none`: supported; returned valid content with no reasoning field content, seven completion tokens, and 0.24 seconds.

The native Ollama chat API also supports disabling thinking, but production verification continues through the OpenAI-compatible endpoint. The application never parses, persists, or exposes model reasoning.

## Final inference configuration

The evaluated local configuration is:

- temperature: `0`
- seed: `42` for repeatable development evaluation
- reasoning effort: `none`
- maximum output tokens: `1024` per request
- structured output: `strict-json-schema`
- batch size: four
- shortlist/global rerank size: 12

The 1,024-token ceiling comfortably fits four compact score objects and is far above the observed valid per-request content while preventing unbounded generation. A 128-token ceiling was proven unsafe because it could truncate before JSON content. The seed reduces evaluation noise but is not an application correctness mechanism.

Score reasons now request one short categorical sentence of approximately 10–30 words and explicitly reject analysis or step-by-step reasoning. Rubric semantics and canonical score weights are unchanged. The provider schemas now constrain both batch and rerank responses to the exact supplied candidate-ID enum and exact item count; application-side membership, duplicate, range, reason, and permutation validation remains unchanged.

These general prompt/transport changes advance the prompt contract to `semantic-ranking-prompt-v4`, so ranking fingerprints change.

## Repeated evaluation method

`pnpm semantic:ollama:evaluate` performs five sequential local runs without creating five production `SemanticRankingSet` records. Every run uses the same 12 rights-safe candidates, stable opaque IDs, rubric, prompt version, score weights, three batches of four, 12-item shortlist, strict schema, inference settings, and real global rerank. Provider outputs still pass the canonical application validators and semantic scores are calculated by application code.

One separate `pnpm semantic:ollama:verify` run exercises the complete PostgreSQL/outbox/BullMQ/leased-worker/persistence path with randomized production-like UUIDs and real transcript context.

## Five-run Qwen results

All five direct evaluations completed with no structured-output or global-rerank failure.

| Metric | Result |
|---|---:|
| Mean pairwise result | 5/5 (100%) |
| Minimum run | 5/5 |
| Maximum run | 5/5 |
| A — complete payoff | 5/5 |
| B — standalone explanation | 5/5 |
| C — calm useful insight | 5/5 |
| D — question and answer | 5/5 |
| E — interesting story | 5/5 |
| Top-1 consistency | `answer-complete`, 5/5 |
| Top-3 membership | `answer-complete`, `calm-value`, `interesting-story`, each 5/5 |
| Structured failures | 0/5 |
| Global-rerank failures | 0/5 |

The durable production-path verification passed 4/5 relationships, with D failing, while completing all three batches and the real global rerank. This difference shows that fixed seed does not make rankings invariant to randomized identifiers and surrounding context.

## Token, latency, and GPU results

Across the five direct runs:

| Metric | Average | Minimum | Maximum |
|---|---:|---:|---:|
| Input tokens | 2,838 | 2,837 | 2,838 |
| Output tokens | 2,069 | 2,067 | 2,070 |
| Total tokens | 4,907 | 4,904 | 4,908 |
| Overall duration | 49.747 s | 49.216 s | 50.512 s |

Individual scoring-batch durations ranged from 12.345 to 13.188 seconds, averaging approximately 12.661 seconds. Global rerank ranged from 11.478 to 12.180 seconds, averaging approximately 11.762 seconds.

The durable run used 3,382 input and 2,014 output tokens and took 50.015 seconds of provider work. Compared with the two baselines, output fell from 4,497–7,675 tokens to approximately 2,014–2,070, and end-to-end provider time fell from approximately 131–230 seconds to about 50 seconds.

Ollama reported 100% GPU placement. Observed RTX 4060 memory usage was approximately 7.1–7.2 GiB of 8,188 MiB total, with utilization observed around 92–93%. No GPU, driver, clock, voltage, BIOS, or power settings were changed.

## Suitability and decision

The controlled five-run evaluation exceeds the development target, structured output and global reranking are reliable, and the durable path passed 4/5 with substantially lower token use and latency. `qwen3:8b` remains the selected local development model. No alternative model was downloaded or evaluated because the instructions require avoiding unnecessary comparison once Qwen meets the target.

This is a tiny development smoke fixture, not a general benchmark or production-accuracy claim. Remaining limitations include sensitivity to identifiers/context, one durable-run preference miss, approximately 50-second latency on this GPU, high VRAM occupancy, and provider-specific support for `reasoning_effort=none`. Broader fixtures and content-class evaluations remain necessary before production model selection.

Phase 1F is technically unblocked by the local semantic boundary, but should begin only with explicit authorization and with the above quality limitations accepted. Phase 1F was not started.
