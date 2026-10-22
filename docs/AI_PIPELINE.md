# AI Pipeline

## Principles

- AI proposes; deterministic validation and domain rules decide what may persist or render.
- Scores are ranking heuristics, calibrated only against named evaluation sets. Never label them objective virality predictions.
- Transcript, features, provider response, normalized result, and ranking are separate versioned layers.
- Provider output is untrusted: schema-validate, bound, sanitize, and verify evidence against source data.
- Human acceptance/rejection is product feedback, not automatic permission to train shared models.

## Transcription flow

1. Select a provider through capability/cost/residency policy (language, word timestamps, diarization, max duration, hosted/local).
2. Submit normalized audio or process chunks with overlaps for long media.
3. Map provider response into a neutral adapter schema.
4. Stitch chunks: remove overlap duplicates, preserve timing, and resolve speaker labels cautiously.
5. Validate monotonic times, media bounds, token/segment containment, language, and coverage.
6. Normalize whitespace and Unicode; retain source token/text alongside display normalization.
7. Persist provider/model/adapter versions, usage/cost, timing-quality flags, and request fingerprint.

Punctuation cleanup must not rewrite meaning. Caption display cleanup is a derived track, not destructive transcript mutation.

## Feature bundle

```json
{
  "schemaVersion": "feature-bundle.v1",
  "assetId": "uuid",
  "durationMs": 3600000,
  "language": "en",
  "availableSignals": ["transcript", "speaker_turns", "audio_energy", "scenes"],
  "transcriptWindows": [{
    "startMs": 120000,
    "endMs": 180000,
    "text": "...",
    "sentenceBoundariesMs": [128400, 141200],
    "speakerTurns": [{"speakerId": "spk_1", "startMs": 120000, "endMs": 139000}]
  }],
  "audioEvents": [{"type": "laughter", "startMs": 141000, "endMs": 144000, "confidence": 0.82}],
  "scenes": [{"startMs": 119500, "endMs": 151000, "motion": 0.67}],
  "subjects": [{"trackId": "face_1", "startMs": 120000, "endMs": 150000, "meanConfidence": 0.91}]
}
```

Large frame-level data stays in compressed artifacts; prompts receive bounded summaries with stable source references.

## Candidate generation

Use a hybrid pipeline:

1. Deterministic proposal windows around sentence/turn boundaries, audio events, scene/action peaks, and user search intent.
2. LLM semantic review for standalone context, hook/payoff, category, and explanation using timestamped windows.
3. Boundary refinement snaps to word/sentence/pause boundaries while preserving pre-roll and payoff.
4. Rule validation removes invalid/unsafe/out-of-range proposals.
5. Feature-based scoring produces named components; LLM scores may be signals but not sole authority.
6. Diversity selection suppresses near-duplicates and balances category/topic/speaker.

Long sources are processed hierarchically: window-level proposals followed by a global rerank over compact candidate summaries. Never place an entire multi-hour transcript into a prompt by default.

## Structured candidate contract

```json
{
  "schemaVersion": "candidate-proposals.v1",
  "analysisProfile": "general-shortform.v1",
  "proposals": [
    {
      "startMs": 123400,
      "endMs": 166800,
      "category": "INSIGHT",
      "title": "The constraint that changed the launch",
      "reason": "The segment opens with a clear problem and reaches a self-contained resolution.",
      "confidence": 0.84,
      "heuristics": {
        "hook": 0.78,
        "context": 0.91,
        "entertainment": 0.62,
        "retention": 0.74
      },
      "evidence": [
        {"signal": "transcript", "startMs": 123400, "endMs": 128900, "reference": "tw_0042"},
        {"signal": "audio_energy_change", "startMs": 145000, "endMs": 148000, "reference": "ae_0017"}
      ],
      "contentWarnings": []
    }
  ]
}
```

Validation rules include allowed categories, integer bounded times, minimum/maximum duration, numeric scores in `[0,1]`, bounded string lengths, evidence references that exist and overlap, no unknown properties, and maximum proposal count. Titles/reasons are sanitized when rendered as text.

## Ranking

An initial configurable formula may be:

`score = wH*hook + wC*context + wE*entertainment + wR*retention + signalBonuses - penalties`

Penalties include incomplete start/end, long dead air, repetition, poor timestamp confidence, missing payoff, unsafe crop feasibility, and overlap with a stronger choice. Weights are versioned by content profile and learned/tuned only against evaluation results. Confidence measures evidence/model certainty, not performance probability.

Selection uses maximum marginal relevance or an equivalent deterministic method to balance score with diversity. Store raw components, final score, rank, algorithm version, and exclusion reason for audit.

## Validation and graceful degradation

- Parse strict JSON/structured response; no regex extraction from prose as the normal path.
- Reject or repair once with explicit schema errors. Never silently coerce a wildly invalid range.
- Cross-check all time/evidence references and derive text snippets server-side.
- If LLM is unavailable, deterministic transcript/audio candidates may be presented as lower-confidence if the profile supports it.
- If visual signals fail, analysis can continue transcript/audio-only with an explicit availability flag; reframe uses a safe fallback.
- A valid empty set means “no suitable clips found”; users can create a manual range.

## Title, description, and hashtag contract

```json
{
  "schemaVersion": "social-metadata.v1",
  "title": "A concise editable title",
  "description": "A factual description grounded in the clip.",
  "hashtags": ["#VideoEditing", "#CreatorTips"],
  "language": "en",
  "groundingReferences": ["cw_9a8c"]
}
```

Apply per-field/platform length limits later. Never invent names, claims, or links not present in approved workspace context. Metadata is a draft and cannot publish without the later publishing workflow's validation.

## Provider abstraction and routing

The application calls domain interfaces, not vendor SDKs outside adapters. A provider registry advertises languages, timestamps, diarization, structured output, batch mode, data residency, max size, price model, and health. Policy selects an adapter based on workspace plan, content, complexity, quality tier, recent health, residency, and budget.

Fallback changes provenance and may change quality/cost, so policy must cap it and record the reason. Provider/model changes create new transcript/candidate versions; they never mutate past results.

## Cost optimization

- Hash audio and reuse compatible transcripts/features/candidate sets.
- Use voice activity detection to avoid transcribing silence where provider billing/policy allows.
- Chunk once, summarize signals compactly, and send only relevant evidence to LLMs.
- Use deterministic proposal generation and smaller models for screening; stronger models rerank a small candidate set when justified.
- Cache by privacy-scoped request fingerprint; no cross-workspace content reuse unless explicitly safe/contracted.
- Enforce token/output limits, maximum candidates/windows, source duration, per-workspace concurrency, reservations, and daily spend circuit breakers.
- Analyze low-resolution sampled visual proxies; run expensive vision only on likely windows.
- Render proxies cheaply and final quality only when requested.
- Record estimated and actual provider cost per stage for routing and margin analysis.

## Gaming-specific future signals

- Audio: screams, laughter, cheering, sudden energy, silence-before-impact, speech sentiment shift.
- Visual: optical flow, rapid cuts, damage/death/victory screens, boss health changes, score/HUD changes, facecam expression, kill feed where game-specific OCR is permitted.
- Temporal patterns: build-up → event → reaction/payoff; include sufficient pre-roll and post-roll.
- Semantic: banter, explanations, interesting conversation, callouts, surprise, frustration.
- Optional integrations: game telemetry/replay markers only through authorized APIs/files.

Gaming contract extension:

```json
{
  "profile": "gaming-general.v1",
  "category": "CLUTCH",
  "eventWindow": {"startMs": 501200, "endMs": 516400},
  "contextWindow": {"startMs": 493000, "endMs": 523000},
  "signals": [
    {"type": "ACTION_PEAK", "confidence": 0.88, "reference": "motion_77"},
    {"type": "PLAYER_REACTION", "confidence": 0.79, "reference": "facecam_19"}
  ],
  "gameHint": null
}
```

Do not ship game-specific detectors without licensed data, versioned labels, false-positive analysis, and tests across resolutions, overlays, languages, genres, and streamer layouts.

## Evaluation

Maintain versioned, rights-cleared fixtures and blind human labels. Metrics: proposal recall at temporal IoU thresholds, top-K useful rate, boundary acceptability, standalone-context rating, category precision/recall, duplicate rate, explanation grounding, reframe subject coverage/jitter, caption timing error, cost/source minute, and latency/source minute. Segment results by content type/language/duration. Promotion requires non-regression thresholds and documented qualitative review; online engagement is confounded and should not be called ground truth for virality.
