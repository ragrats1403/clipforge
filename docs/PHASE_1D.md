# Phase 1D — Deterministic Structural Clip Candidates

## Implemented boundary

Phase 1D converts one immutable `READY` transcript into a bounded, immutable set of structurally plausible short-form windows:

`READY Transcript → ProcessingJob/outbox → BullMQ → leased worker → boundaries → bounded windows → deterministic features/scores → overlap reduction → temporal diversity → CandidateSet READY`

This phase performs **no semantic or LLM ranking**. It has no LLM SDK, prompt, embedding, vector database, external model call, or claim that a candidate is interesting, viral, or likely to retain viewers. Phase 1E may rank these structural proposals semantically without changing their Phase 1D provenance.

## CandidateSet rationale and lifecycle

`CandidateSet` groups one deterministic run for one transcript/configuration. It preserves generation lineage instead of attaching mutable suggestions directly to a transcript. Stored lineage includes workspace, asset, transcript, generation version, configuration fingerprint, algorithm fingerprint, raw boundary/window counts, final count, failure information, and timestamps.

Lifecycle is `BUILDING → READY | FAILED | CANCELLED`. Candidate APIs reject non-`READY` sets. The final fenced transaction deletes any noncanonical rows from an earlier interrupted attempt, bulk-inserts the complete candidate list, stores counts, advances the set to `READY`, and succeeds the job. Thus candidate rows and canonical readiness become visible atomically.

`ClipCandidate` stores only deterministic values with current consumers: rank and word/segment range, millisecond range and duration, source-derived text, structural component scores, word/sentence/segment counts, speech rate, and inferred-gap metrics. `(candidateSetId, rank)` is unique; indexes support ranked/time-ordered retrieval and workspace lineage checks.

## Version and fingerprint

The explicit algorithm version is `candidate-generation-v1`. Material behavior changes require a new version and lineage.

The unique SHA-256 generation fingerprint covers the immutable transcript fingerprint, generation version, and the complete typed generation configuration: minimum/target/maximum duration, boundary radius, raw/final limits, IoU threshold, minimum words, inferred/strong gap thresholds, and temporal-diversity parameters. An algorithm fingerprint separately records the named algorithm version. Identical transcript/configuration requests return the existing set and job.

## Configuration

Default values are:

- Minimum / target / maximum duration: 15 / 35 / 60 seconds
- Boundary search radius: 5 seconds
- Maximum raw windows: 500
- Maximum final candidates: 50
- Overlap IoU threshold: 0.65
- Minimum candidate words: 8
- Inferred / strong speech gap: 500 / 1200 ms
- Diversity radius / maximum within radius: 60 seconds / 3 candidates
- Candidate page maximum: 100

Configuration validation enforces `minimum ≤ target ≤ maximum`, normalized IoU, positive bounded limits, and `strong gap ≥ inferred gap`.

## Boundary extraction

Every boundary ultimately references canonical word timing. Start boundaries use the first word, segment starts, the word after terminal punctuation, and the word after an inferred speech gap. End boundaries use the final word, segment ends, terminal punctuation, and the word before an inferred gap. Unicode terminal punctuation includes `.`, `!`, `?`, `…`, `！`, and `？`.

Boundary strengths are deterministic in `[0,1]`: transcript edges and strong gaps are strongest; terminal punctuation, segment alignment, and ordinary inferred gaps provide successively weaker structural evidence. Multiple signals at one word retain the strongest value.

An inferred speech gap is exactly `nextWord.startMs - previousWord.endMs`. It is a transcript-timing heuristic, not acoustic silence detection.

## Bounded raw-window strategy and complexity

The implementation never enumerates `start × end` boundary pairs. Boundaries are extracted in one word scan and sorted. The start list is evenly sampled to a limit derived from `MAX_RAW_WINDOWS`. For each retained start, only the three closest ends around each of minimum, target, and maximum duration are considered within the boundary-search radius. A keyed map removes duplicate word ranges and stops at the configured raw limit.

Complexity is `O(n + b log b + R log b)` in practical terms, where `n` is word count, `b` is boundary count, and `R ≤ MAX_RAW_WINDOWS`; the constant number of end probes prevents quadratic growth. The test fixture representing two hours contains 12,000 words and more than 1,000 boundaries while still generating at most 500 raw windows and 50 final candidates.

## Short-transcript policy

When usable speech is shorter than the configured minimum but positive, Phase 1D emits at most one word-aligned candidate covering all usable timed words if the minimum word count is met. It does not pad, invent words, use negative time, or extend past the transcript. Too little speech produces a valid empty CandidateSet.

## Boundary refinement and text

Approximate targets are refined by selecting the nearest qualifying natural end boundaries within the configured radius. Starts and ends always equal canonical word start/end values, so candidates never split a word. Candidate text is the ordered canonical word text joined without rewriting, summarizing, or adding semantic content; Unicode is preserved. Database text is bounded to 10,000 characters.

## Deterministic features and scores

All component scores use `[0,1]` and are rounded to six decimals:

- `boundaryScore`: mean strength of selected start and end boundaries.
- `contextScore`: conservative structural completeness from transcript edges, prior/final punctuation, inferred gaps, and a continuation-punctuation penalty.
- `speechDensityScore`: closeness of words/second to the structural reference rate of 2.4 words/second; it is not a content-quality judgment.
- `gapScore`: penalty derived from total inferred-gap ratio and largest internal inferred gap.
- `hookHeuristicScore`: weak structural signal from opening question/exclamation punctuation, a short opening phrase, and early speech rate. It contains no clickbait vocabulary.
- `candidateScore`: `0.35 boundary + 0.30 context + 0.20 speech density + 0.10 gap + 0.05 hook`.

Persisted objective features include word count, words/second, largest gap, gap ratio, sentence count, and segment count. Scores describe structural suitability only.

## Overlap reduction, diversity, and ordering

Temporal IoU is `intersection duration / union duration`; no overlap and touching edges produce zero, identical ranges produce one, and containment uses the containing union.

Scored windows sort by:

1. `candidateScore DESC`
2. `boundaryScore DESC`
3. `startMs ASC`
4. `endMs ASC`
5. candidate text lexical order

Greedy overlap reduction keeps a window only when its IoU with every stronger kept window is at or below the configured threshold. Temporal diversity then permits at most three selected centers within the configured 60-second radius. This prevents one dense region from consuming the complete list while retaining several distinct nearby proposals. Final rank is the deterministic retained order.

## Durable job, fencing, cancellation, and recovery

`CLIP_CANDIDATE_GENERATION` uses the existing queue and stages: `VALIDATE_TRANSCRIPT`, `EXTRACT_BOUNDARIES`, `GENERATE_WINDOWS`, `SCORE_WINDOWS`, `REDUCE_OVERLAP`, `PERSIST_CANDIDATES`, and `FINALIZE_CANDIDATES`.

Claim, heartbeat, stage mutation, candidate persistence, set readiness, and job success require the current PostgreSQL attempt fence. A stale worker may finish deterministic calculation but cannot persist or finalize. Cancellation is checked between meaningful stages and immediately before authoritative persistence; it cancels the set/job/stages/attempt and removes noncanonical rows. Lease reconciliation retains the expired attempt, observes cancellation first, otherwise requeues through the durable outbox within existing retry limits. Computation reconstructs entirely from PostgreSQL.

## API and validation UI

- `POST /transcripts/:transcriptId/candidate-sets`
- `GET /transcripts/:transcriptId/candidate-sets`
- `GET /candidate-sets/:candidateSetId`
- `GET /candidate-sets/:candidateSetId/candidates?after=<rank>&limit=<n>`

All operations enforce workspace membership at the service/data boundary and use not-found behavior across workspace boundaries. Candidate pages use stable rank cursors and a configured hard maximum. The development console can request/refresh sets, inspect structural scores, and seek the existing proxy player to a selected start time; it creates no clip asset.

## Evaluation fixtures and verified behavior

Programmatic fixtures cover monologue/conversation-like sentence structure, short sentences, inferred gaps, short transcripts, repetitive tokens, Unicode punctuation, questions, dense overlapping windows, and a two-hour/12,000-word transcript. No large transcript or media fixture is committed.

Unit tests verify boundary extraction, Unicode terminal punctuation, inferred gaps, word alignment, duration rules, short policy, natural-boundary preference, features and normalized scores, Temporal IoU edge cases, overlap reduction, temporal diversity, tie-breaking, fingerprints, text preservation, invalid timing, determinism, and bounded two-hour behavior.

Real PostgreSQL and Redis/BullMQ integration tests verify eligibility and workspace isolation, transactional job/outbox and actual queue delivery, CandidateSet/candidate persistence, pagination, duplicate request/delivery, cancellation, lease recovery, stale-worker fencing, one canonical result, short transcripts, overlap limits, and persisted long-transcript bounds.

## Verification performed

Verification on 2026-10-04 used the healthy Docker Compose PostgreSQL 17, Redis 8/BullMQ, and MinIO services. The complete unit suite passed 28/28 tests. The complete integration suite passed 31/31 executed tests; the two opt-in real-ASR smoke cases were skipped because their temporary external runtime was intentionally removed after Phase 1C verification and Phase 1D does not invoke ASR. All six Phase 1D integration cases executed against real PostgreSQL and Redis/BullMQ.

The synthetic two-hour measurement used 12,000 words and 1,200 segments. It extracted 2,400 start/end boundary records, generated 165 raw windows, retained 165 after IoU suppression, capped final output at 50, and completed the in-memory algorithm in approximately 11.3 ms on this development host. Timing is diagnostic only; the structural raw/final caps and constant end probes provide the complexity guarantee.

Prisma generation and validation, upgrade-in-place migration, all five migrations against a fresh temporary PostgreSQL database, typecheck, lint, and all package builds passed. A source/dependency scan found no OpenAI, Anthropic, Gemini, LangChain, embedding, or vector dependency in application/worker/package TypeScript and package manifests.

## Limitations

- Structural punctuation/gap heuristics cannot determine whether content is meaningful, self-contained, entertaining, or factually coherent.
- There is no diarization, acoustic silence analysis, audio energy, vision, or gaming-event signal.
- Joining canonical word tokens with spaces may not be typographically ideal for every language; tokens themselves remain unchanged.
- Temporal diversity uses one simple center-radius cap rather than semantic topic diversity.
- Candidate settings are deployment-wide in Phase 1D; no per-request profiles are exposed.
- Candidate text is bounded at 10,000 characters, although the 60-second duration cap normally keeps it much smaller.
