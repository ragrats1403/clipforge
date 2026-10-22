# Phase 1F.1 — Local Boundary-Choice Quality

## Scope

This phase investigated local semantic boundary-choice quality only. It did not change the durable job, outbox, lease, fencing, cancellation, persistence, timestamp, or overlap architecture. No media was rendered.

## Preserved baseline

- Runtime/model: Ollama 0.35.1, `qwen3:8b`
- Contract: `final-clip-selection-prompt-v1`, `range-options-v1`
- Inference: temperature 0, seed 42, `reasoning_effort=none`, strict JSON Schema, 1,024 output-token ceiling
- Result: 3/5, choosing semantic ranges `R0,R0,R0,R1,R0` instead of `R1,R1,R0,R1,R0`
- Provider metrics: 1,228 input tokens, 376 output tokens, approximately 8.8 seconds

## Root-cause investigation

The v1 request made the original option structurally privileged in three ways: the generator always assigned it `R0`, always placed it first, and the prompt explicitly said that `R0` was the unchanged original. The request already included the complete text of every range and the necessary failed-fixture setup/payoff text was within the supplied pre/post context, so context-window size was not the cause.

The initial evaluation fixture also contained inaccurate synthetic adjustment metadata: every alternative was described as adding five seconds before, including a post-payoff extension and a contraction. Production-generated metadata was correct. The fixture was corrected before final measurement.

### v1 ablations

Using identical text and inference settings:

| Presentation | Result | First presented option selected |
|---|---:|---:|
| Original `R0,R1` | 3/5 | 4/5 |
| Reversed `R1,R0` | 4/5 | 5/5 |
| Remapped ordinal IDs and reversed | 3/5 | 2/5 |

This showed strong position bias and material ID-label sensitivity. A reversed order happened to improve accuracy but was not a defensible production fix.

## General request-format changes

The production prompt advanced to `final-clip-selection-prompt-v2`, and range-option generation advanced to `range-options-v2`. Fingerprints therefore change and historical results retain their recorded v1 lineage.

The v2 request:

- compares the actual bounded text of every valid range;
- provides factual duration, added/removed-before, added/removed-after, opening text, closing text, full bounded range text, and non-default boundary types;
- caps each materialized range text at 2,000 characters while preserving separate opening and closing excerpts;
- omits raw start/end timestamps and word indices from the model prompt;
- removes wording that identifies one option as the original/default;
- states a general priority: required referent/context, complete answer/result/payoff, natural boundaries, then removal of unnecessary material;
- explicitly says that IDs and list position are not preferences;
- retains compact output containing only candidate ID, opaque option ID, and one short reason.

Canonical options now use deterministic opaque IDs derived from candidate identity, canonical bounds, and the option-generation version. This removes ordinal `R0/R1` semantics without weakening exact membership validation. The database still resolves and persists only application-generated canonical options; the model cannot return timestamps.

Presentation order is deterministic but neutral, derived from a stable hash of candidate and option identity. Reversing the caller's option array therefore produces the same prompt ordering and result. This makes behavior independent of incidental generator/list order without using randomness.

## Context and batch findings

The needed context was present in both failed fixtures, and each RangeOption already materialized its actual selected text. Increasing transcript windows was therefore unnecessary and would only increase cost.

The five-fixture diagnostic had originally sent all five candidates in one request, while production uses `REFINEMENT_BATCH_SIZE=4`. With v2 evidence and opaque IDs, a five-candidate request remained 3/5, but the production-shaped 4+1 batching produced 5/5. The model emitted identical generic reasons for many candidates in the five-item request, suggesting cross-candidate/template collapse at that request shape. The real-provider test and repeated evaluation now use the actual production batch size.

## Five-run real evaluation

Five complete sequential evaluations used the same five fixtures and production 4+1 batching.

| Metric | Result |
|---|---:|
| Mean expected choices | 5/5 |
| Minimum run | 5/5 |
| Maximum run | 5/5 |
| Fixture 1 — include setup | 5/5 |
| Fixture 2 — include payoff | 5/5 |
| Fixture 3 — preserve complete original | 5/5 |
| Fixture 4 — remove excessive lead-in | 5/5 |
| Fixture 5 — constrained valid option | 5/5 |
| Structured-output failures | 0/5 |
| Raw timestamp outputs | 0/5 |

Every run selected the same five opaque option IDs. This is development evaluation consistency, not production accuracy.

### Tokens and latency

| Metric | Average | Minimum | Maximum |
|---|---:|---:|---:|
| Input tokens | 1,686 | 1,686 | 1,686 |
| Output tokens | 415 | 415 | 415 |
| Provider duration | 11.390 s | 10.548 s | 12.157 s |

Each run made two provider calls. The four-candidate batch took approximately 8.2–9.4 seconds; the one-candidate batch took approximately 2.3–2.8 seconds.

During evaluation, the RTX 4060 reported 7,050 MiB used of 8,188 MiB and 67% instantaneous GPU utilization. This is a point observation, not a benchmark.

## Order robustness

One additional real evaluation reversed every input option array while retaining the same semantic ranges. Deterministic neutral presentation restored the canonical order, and the model again selected 5/5 expected choices. It used 1,686 input tokens, 415 output tokens, and 10.565 seconds.

## Decision

`qwen3:8b` now meets the Phase 1F development gate on this small fixture: 5/5 on every repeated run, strict output validity, no timestamps, and stable choices under reversed input order. No alternative model was downloaded or tested because the instructions require exactly one alternative only if Qwen remains below threshold.

Known limitations remain: five fixtures are not representative of production content; the model is sensitive to request shape; deterministic seeds do not guarantee universal determinism; and real transcripts may contain poor punctuation, transcription errors, multiple speakers, or context needs outside bounded options.

Phase 1G may begin only when explicitly authorized. Phase 1F.1 adds no rendering functionality.
