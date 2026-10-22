# Phase 3F.1D — real-AI reliability and output modes

**Overall: PARTIAL — IMPORTANT ACCEPTANCE GAPS REMAIN.**
Longer-source real ASR still fails strict alignment validation; it was reproduced,
not hidden or repaired with invented timestamps. Other scoped results follow.

## Scope and decisions

October 22, 2026. Isolated Docker project `clip-local-staging-3f1`, database
`clip_staging_3f1`, Redis namespace `local-staging-3f1`, private bucket
`clip-local-staging-3f1`. No canonical reset or Stripe mutation. Provider diagnostics
call real services directly without dispatching workflows: zero commercial credits.
Any rendering acceptance must distinguish existing canonical inputs from a new AI run.

Read-only audit confirms the prior enhanced artifact-key fix and the analogous
baseline/edited collisions. New baseline artifact identity is `composition:<setId>`;
edited identity is `edit:<renderId>`. Existing READY rows are not re-keyed. Database
uniqueness, object keys, fencing and API/event contracts remain intact. No migration.

The prior selection nested 24.4 seconds entirely inside a 38.18-second selection:
IoU 0.6391 is legitimately below 0.65, but shorter-interval coverage is 100%.
This is a limitation of IoU-only suppression, not a broken comparison. Selection
v2 adds deterministic 90% shorter-interval coverage suppression while retaining
IoU and semantic ordering. It may return fewer clips rather than forcing inferior
alternatives; changed selection version creates new fingerprints, never edits old sets.
No baseline Qwen prompt/model change is proposed.

## Initial real-provider diagnostics

Nine-minute FLAC: three repetitions of the original rights-safe 182.657-second
speech fixture, mono 16 kHz; supplied duration 547,972 ms. This is synthesized
source narration, not a fabricated transcript. Real base.en returned 116 segments,
1,362 words in 60,400 ms. Two raw word timestamps were exactly zero-duration:
`First,` at 19.56 and 202.28 seconds. Canonical normalization correctly failed.
The raw equality predates rounding/persistence; no chunk offsets exist in this
implementation. No clamping, token deletion or invented alignment is permitted.
Evidence remains ignored: `.deploy-test-3f1/phase3f1d-long-asr.json`.

Real Qwen replay of the prior failed ranking, two sequential batches of two:
both HTTP 200 and finish_reason stop, but both repeated a candidate ID and failed
strict application validation. Batch 1: 21,166 prompt chars, reported 2,050 input /
212 output tokens, 31,212 ms. Batch 2: 23,131 chars, 2,050 / 338 tokens, 12,009 ms.
These were not timeouts or malformed JSON. Ollama's own server log confirmed
`truncating input prompt`: 4,812 and 5,148 tokens reduced to 2,050 with a 4,096
context slot. This drops required candidate evidence. Union candidate/option schema permits duplicate IDs
and cross-candidate option pairs; application validation correctly rejects them.
Evidence: ignored `.deploy-test-3f1/phase3f1d-boundary-before.json`.

## Bounded Qwen comparison

A repeat with the exact production system message and original option count again
failed both batches (9,989 / 11,664 ms; 2,050 input tokens each; duplicate candidate
IDs). The initial exploratory replay omitted the system message; it is not used as
the sole before/after comparison. The baseline prompt text/version remains unchanged.

Using existing `REFINEMENT_MAX_RANGE_OPTIONS=3` with the exact production prompt,
same model, seed, temperature and 1,024-token output budget passed both sequential
two-candidate batches: 7,444 / 7,159 prompt characters, 1,737 / 1,646 input tokens,
164 / 172 output tokens, 6,963 / 6,766 ms, finish_reason stop. Every candidate/option
pair passed strict application validation. No loose JSON repair or retry of malformed
output was used. Local compose now caps options at three; normal boundary batch
size remains one. This bounded fixture evidence is not a universal context-budget
guarantee for arbitrarily dense transcripts. Option budget is already fingerprinted.

No inference model or baseline prompt changed. No new paid workflow was dispatched.
The provider-only replays do not prove a new end-to-end workflow or charge settlement.

## Rendering scope and finite-credit budget

Supported modes are clean source-resolution clips, baseline 1080×1920 cue captions,
enhanced CLEAN / BOLD_HIGHLIGHT, and immutable edited 1080×1920 revisions with
AUTO / MANUAL_STATIC crop and captions on/off. No 4K, square or landscape social
export preset is implemented or claimed. Video-only/empty-caption edge cases remain
supported. Legacy direct baseline/enhanced POST endpoints are intentionally disabled
in session production mode; integration rendering does not authorize opening them.

Staging browser acceptance reuses immutable canonical clean media from Phase 3F.1C,
not another ASR/Qwen run: three five-second edited outputs (CLEAN/AUTO,
BOLD_HIGHLIGHT/AUTO, captions-off/MANUAL_STATIC). Expected maximum new compute
charge **63 units** (3 × ceil(5,000 × 250 / 60,000) = 3 × 21), starting from 93,335.
It uses the prior legitimate MFA session and exact finite paid workspace. Duplicate
render requests must reuse the revision/render and not charge twice. No grants,
unlimited admin policy or Stripe mutations are permitted.

## ASR disposition

Nine-minute actual duration was 547.971625 s (supplied integer validation duration
547,972 ms), FLAC, mono 16 kHz, 16,759,258 bytes; SHA-256
`f1c7ffabf9c5095ba2ce344218dc1d4c9a4a067db30b0978b95b293b2ef37627`.
It deliberately repeats original source content three times and is a diagnostic,
not a natural nine-minute talk/accuracy benchmark. Provider-only execution is not
an application workflow or a canonical persisted READY transcript.

One bounded repeat of the original three-minute audio returned the same historical
454 words and exact invalid `First,` 19.56–19.56 / `Choose` 171.66–171.66, 38
segments, 29,282 ms. This reproduces the previous case across sessions. Raw timing
equality rules out millisecond rounding as the cause of these two failures. The
first invalid word is inside a valid 16.98–23.14 s segment, after a 17.90–18.24 s
word and before a 20.06–20.46 s word. The second is at a 171.66 s segment start,
followed by a valid 171.66–171.94 s word. Therefore this is not exclusively a
segment-boundary issue. Both lexical tokens have nontrivial provider confidence;
deleting them as punctuation or distributing adjacent silence would invent timing.
The precise upstream alignment implementation defect is not patched or proven here.
The
canonical tolerance is 500 ms at source end, starts must be monotonic, positive
word/segment durations are mandatory; genuine speech overlaps are not globally
forbidden. No chunking/offset transform exists. Provider alignment cannot safely
be repaired without trustworthy new timing evidence, so strict failure remains.
Longer-source transcription is **PARTIAL**, not passed by selecting a shorter source.

New deterministic tests cover long multi-segment timelines, near-zero millisecond
rounding, bounded end jitter, true zero intervals and rounding-collapsed intervals.
A durable integration case rejects invalid timing with zero canonical words, then
retries successfully while retaining one canonical audio artifact.

## Diversity evidence

The original selections' shorter-interval coverage was 100%, not two independent
moments. v2 rejects that nested weaker interval, preserves semantic-rank priority,
and returns fewer clips if no other valid candidate remains. Exact-regression inputs
are 66.640–104.820 / 80.420–104.820 seconds. Distinct partially overlapping excerpts
below both limits remain allowed. This is temporal coverage, not a semantic-similarity
or subjective-quality guarantee. No new model was introduced.

Applying v2 offline to the four validated **actual** option-budget-three Qwen choices
selected rank 1 (71.080–104.820 s) and rank 3 (3.700–19.240 s), zero IoU / shorter
coverage. Rank 3 was already in the semantic shortlist; no forced invented filler.
This is real provider evidence plus an offline domain reducer, not a newly persisted
end-to-end workflow. Existing selection rows and rendered files remain unchanged.

## Validation / exact completed gates

- Full unit suite after all domain tests: **200 passed**, 29 files, 43.48 s.
- Typecheck and ESLint passed; Prisma validation passed (23 migrations, no migration change).
- Baseline durability + selection focused rerun: **15 passed**, two files, 66.19 s.
- Earlier sibling run: 13 passed / 1 failed because the existing assertion helper
  accidentally counted all final artifacts (`undefined` job filter). The helper now
  checks exact canonical artifact identity. Consolidated rerun above passed.
- Consolidated 13-file media/auth/billing regression: **79 passed, 1 failed,
  1 intentional ONNX opt-in skip**, 348.62 s. The failure was the legacy ingestion
  cancellation harness calling `execute()` without heartbeat on a two-second lease,
  then waiting indefinitely for a controlled proxy boundary. It now uses normal
  `process()` heartbeats and races early completion against boundary entry.
  The **entire ingestion file rerun passed 6/6**, 21.71 s; cancellation itself 1.2 s.
  No assertion was removed or timeout increased. This is a targeted recovery of the
  failed file, not a claim that the original consolidated command exited green.
- All 80 non-skipped cases in the 13-file target set have now passed across the
  consolidated execution plus corrected-file rerun. Full unrelated integration and
  external-provider matrices were not rerun; the ONNX detector is not this phase's
  configured center-fallback mode.

## Files changed this phase

Created: `docs/PHASE_3F_1D.md`, `scripts/diagnose-long-asr.mjs`,
`scripts/diagnose-staging-boundaries.mjs`, `scripts/analyze-boundary-diversity.ts`,
`playwright.staging-output-modes.config.ts`, `tests/e2e/staging-output-modes.spec.ts`.

Modified: `packages/ai-engine/src/final-selection.ts`,
`workers/jobs/src/composition-services.ts`, `workers/jobs/src/clip-edit-services.ts`,
`infrastructure/compose.staging-real-ai.yml`, `tests/unit/final-selection.test.ts`,
`tests/unit/transcription.test.ts`, `tests/integration/final-selection.test.ts`,
`tests/integration/transcription.test.ts`, `tests/integration/clip-edit.test.ts`,
`tests/integration/final-composition-durability.test.ts`,
`tests/integration/media-ingestion.test.ts`.

Ignored diagnostics, sessions, generated media and provider payloads are not source
deliverables. No dependency, database migration, billing price or baseline prompt change.

## Production image and actual staging browser results

`docker compose ... build api worker` passed, including frozen lockfile installation,
Prisma generation and complete monorepo production builds. No GPU inference or
integration processing ran during this heavy build. Only owned API/worker containers
were recreated; both became healthy. Current image runtime: Node 24.22.1,
FFmpeg 5.1.9-0+deb12u1. The existing floating Node 24 base resolved to
`sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205`;
pinning a release image remains a deployment reproducibility consideration.

`pnpm exec playwright test --config playwright.staging-output-modes.config.ts`:
**1 passed, 0 failed/skipped**, 39.5 s (test 34.5 s). This is genuine native Edge
browser playback plus authorized application-API editing, not a claim that every
Studio control was clicked. It reused legitimate MFA_VERIFIED session cookies,
never forged assurance or privileged identity. Before first render the owned worker
was stopped, the API committed BUILDING render / QUEUED job, then the worker was
started and completed the persisted job. This is a real queued-boundary restart,
not an in-flight process crash test. Existing integration tests cover expired leases,
stale finalization, active cancellation and duplicate delivery separately.

The harness was made safe to repeat with already-READY revisions: it skips the
queued-boundary assertion/restart in that case and reuses immutable results.
**Repeat: 1 passed**, 11.6 s (test 9.5 s), no new revisions, charges or artifacts.
Initial accounting evidence is preserved separately from the repeat.

| Output | Render ms | MP4 bytes | SHA-256 |
|---|---:|---:|---|
| CLEAN / AUTO | 2,497 | 1,015,071 | `d0e829ea8c37c0593b25916781385c1c2653930956e6ec1a06cf77b7108bff51` |
| BOLD_HIGHLIGHT / AUTO | 2,730 | 1,039,008 | `c178348b934d4caf95434503f2d392ce734a77a7c9fb0046eae2894c339c1255` |
| Captions off / MANUAL_STATIC | 3,757 | 2,537,970 | `be5fdf6c796b74d51fe63e99b36577de9eacb73bf1a1637bbc396a71ffa28fd9` |

All three: exactly 5.000 s, H.264 High, 1080×1920, yuv420p, 12 fps / 60 frames,
mono AAC LC 48 kHz, zero audio/video stream start. Audio mean -21.4 dB / max
-0.4 dB in each: non-silent preserved audio, not human listening evidence.
Extracted frames were inspected: readable two-line CLEAN, yellow active-word BOLD
at 0.5 s, no captions plus visibly different manual crop. No blank video observed.
AUTO here is the existing center fallback, not subject-tracking acceptance.

All files were downloaded through actual signed private URLs and played in Edge.
Foreign-workspace revision reads returned 404. Legacy direct baseline composition
creation returned 404, preserving the production entry restriction. Repeated render
requests did not create further canonical artifacts or charges. Three artifact keys
`edit:<renderId>` and object keys were distinct; original enhanced artifacts' hashes
remained exactly their Phase 3F.1C values.

Final accounting: same single 100,000-unit PAID_PERIOD grant, total consumed
**6,728**, available **93,272**, reserved **0**. Exactly three edit consumption
entries of **21** units, all three credit reservations SETTLED. The 63-unit delta
matches the stated budget; repeated acceptance consumed zero additional units.
Protected canonical PRO remained ACTIVE with its original subscription mapping
and exactly one 900,000-unit grant. No Stripe transaction or subscription mutation.

## Output-mode inventory and evidence levels

| Implemented mode | Evidence executed this phase | Result |
|---|---|---|
| Clean source-aspect clip extraction | Real FFmpeg integration, signed downloads / ownership / A/V checks | PASS — integration |
| Baseline vertical cue captions | Nine real-render durability tests, same-source sibling keys, video-only and zero captions | PASS — integration; production direct entry intentionally disabled |
| Enhanced CLEAN / BOLD_HIGHLIGHT | Six real-render integration tests including preserved collision regression | PASS — integration |
| Edited CLEAN / AUTO | Actual canonical real-AI media, staged API job, Edge playback | PASS — staging |
| Edited BOLD / AUTO | Same canonical source, actual rendering / signed download / playback | PASS — staging |
| Edited captions-off / manual crop | Same canonical source, actual rendering / signed download / playback | PASS — staging |
| Video-only / empty cues | Real FFmpeg baseline/enhanced integration, no fabricated audio/captions | PASS — integration |
| ONNX face/subject tracking | Optional real provider not invoked; center fallback only | NOT RUN — intentional provider opt-in |

## Resource observations and limits

Bounded real inference used only the existing qwen3:8b model on the RTX 4060;
Whisper used CPU int8. No model download, host inference binding change or global
Docker/WSL restart. Qwen context remained 4,096; reported model VRAM 5,586,592,726
bytes. A system GPU point sample was 7,526 MiB used / 14% utilization; it includes
other host activity and is not a dedicated inference peak. Whisper post-request
resident sample was approximately 414 MiB, not a peak. The nine-minute provider
request took 60.4 s, approximately 0.1102 RTF, including request/normalization overhead.

During staging rendering, 63-second observation `observation-1792609362770.json`
contained five samples: zero engine-unavailable, OOM, HTTPS or Mailpit failures.
Worker sampled maximum 630.4 MiB / 148.50% CPU; these sparse measurements are not
guaranteed peaks. The deliberate worker stop/start was not an engine failure and
does not increment Docker's automatic restart counter. No unrelated container was
stopped or removed. The old exited synthetic-provider orphan was not used.

Generated long FLAC adds 16.76 MB; edited downloads total 4.59 MB. Measured C:
free space was 57.05 GB before build and 66.78 GB afterward; filesystem-wide changes
are not attributable solely to this task. Docker reported 21.3 GB images, 6.563 GB
volumes and 47.95 GB build cache; no broad prune/deletion was performed.

## Reproduction and final classification

Safe commands (existing ignored environment/session required; never publish them):

```powershell
pnpm test
pnpm test:integration tests/integration/media-ingestion.test.ts
pnpm typecheck
pnpm lint
pnpm db:validate
docker compose --env-file .deploy-test-3f1/provider.env -f infrastructure/compose.production.yml -f infrastructure/compose.local-staging.yml -f infrastructure/compose.staging-real-ai.yml build api worker
docker compose --env-file .deploy-test-3f1/provider.env -f infrastructure/compose.production.yml -f infrastructure/compose.local-staging.yml -f infrastructure/compose.staging-real-ai.yml up -d --no-build --no-deps --wait api worker
pnpm exec playwright test --config playwright.staging-output-modes.config.ts
pnpm exec tsx scripts/analyze-boundary-diversity.ts
```

The longer diagnostic scripts run **inside the verified isolated worker**, not
against arbitrary endpoints. Copy a documented original FLAC to `/tmp/real-ai-*.flac`,
copy the script to `/app`, and supply the actual probed duration in milliseconds.
They never create jobs/grants. Provider payload evidence stays ignored.

| Acceptance | Classification | Qualification |
|---|---|---|
| Longer-source transcription | PARTIAL | Real nine-minute and repeated three-minute ASR failed strict word timing; safe unresolved upstream alignment limitation |
| Multi-batch Qwen inference | PASS — bounded configuration | Both sequential batches passed with supported three-option budget; original larger requests demonstrably truncated |
| Clip selection diversity | PASS — domain / provider replay | Nested duplicates suppressed; actual provider choices reduced to two nonoverlapping excerpts offline; no new end-to-end run claimed |
| Supported output modes | PASS — evidence levels above | Actual rendering / probe / access / playback coverage; legacy entry restrictions retained |
| Real-AI durability and accounting | PASS — scoped | Durable queued restart, fenced integration recovery, strict failures and exact commercial charges; previous actual ASR outage from 3F.1C retained as historical evidence |

**Phase 3F.1: PARTIAL — IMPORTANT ACCEPTANCE GAPS REMAIN.**
Longer valid speech cannot reliably become a canonical transcript with the current
provider alignment. Fixing this requires trustworthy upstream alignment/configuration
or a separately validated approach, not relaxed validation. The three-option budget
is proven on this bounded fixture, not arbitrary transcript density. Subjective
natural-speech quality and broader input diversity remain unverified. Cloud staging
still needs approved provisioning, separate secrets/resources, DNS/HTTPS, secure GPU
connectivity, operational backups and public-endpoint smoke acceptance; none was
performed or implied here. No public release or production readiness is claimed.

Seventeen source/config/test/doc files changed, listed above. No next phase begins.
