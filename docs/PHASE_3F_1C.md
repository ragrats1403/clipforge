# Phase 3F.1C — real local AI pipeline acceptance

**REAL-AI PIPELINE ACCEPTANCE: PASS — tested enhanced-output configuration.**
**Phase 3F.1 overall: PARTIAL — broader staging readiness remains qualified.**
The enhanced real-AI path completed with two playable outputs. Provider robustness,
selection quality and unverified sibling output writers remain limitations below;
this is not public-deployment or production-readiness evidence.

## Scope and environment

Local Windows host, Docker Desktop/WSL2, existing project `clip-local-staging-3f1`.
HTTPS `https://localhost:8443`, database `clip_staging_3f1` on private `postgres`,
queue namespace `local-staging-3f1`, private MinIO bucket `clip-local-staging-3f1`.
No canonical database reset, new Stripe payment, public deployment or Phase 3G.
Existing production images and MFA/CSRF/session/billing guards remain enabled.

The user explicitly approved one guarded fixture membership: newly registered,
email-verified, TOTP-enrolled user `22f8b07f-0036-445e-9235-b8cd7d99c099` received
OWNER membership only in disposable workspace `92f701cf-e6ed-4cf6-890f-5683aeda0c5f`.
The helper refuses nonstaging DB/queue/bucket targets before constructing Prisma;
it checks exact subscription/customer/STARTER policy, verified test identity and
nonadministrator status. Existing memberships were retained. This was **trusted
test-fixture provisioning, not the normal customer-invitation flow**. No public
role-assignment endpoint or forged assurance was introduced. Browser cookies came
from legitimate registration/email/TOTP; ignored session storage supports resuming
without another account or processing charge. Never publish that session file.

The first Projects navigation selected the fixture user's personal workspace:
normal session mode uses its saved/current-workspace selector, not the query string.
That uncharged project's source remains as diagnostic fixture data. The harness now
selects the visible Current workspace control and validates access. No unrelated
frontend redesign or workspace authorization change was made.

## Actual providers and resource plan

- Ollama **0.40.6**, installed **qwen3:8b**, digest
  `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`, Q4_K_M.
  Worker → `http://host.docker.internal:11434/v1/chat/completions` returned real
  schema-valid `{"ready":true}`. Cold preflight took 76,780 ms. `/api/ps` reported
  context_length **4096**, model VRAM **5,586,592,726 bytes**. Host binding remains
  `127.0.0.1:11434`; no firewall/binding change or public inference port was needed.
  Spark was listed on disk but never selected, loaded or invoked for this task.
- NVIDIA RTX 4060: **8,188 MiB** total VRAM. Baseline sample: 1,624 MiB used.
  ASR is deliberately **real CPU inference**, leaving the GPU to Qwen. No GPU
  concurrency or synthetic inference fallback is enabled.
- Previously verified pinned CPU Faster-Whisper service image:
  `fedirz/faster-whisper-server@sha256:760e5e43d427dc6cfbbc4731934b908b7de9c7e6d5309c6a1f0c8c923a5b6030`.
  Neither image nor ASR model cache existed locally at preflight; they were checked
  before downloading. New private project cache holds base.en (~141 MiB) and the
  bounded stronger-model diagnostic small.en (~464 MiB); no unrelated large model.
  Faster-Whisper **1.0.3**, CTranslate2 **4.4.0**, FastAPI **0.115.0**. CPU int8,
  two-thread/two-CPU budget and 2 GiB container cap. No published ASR ports.
- Worker FFmpeg/FFprobe **5.1.9-0+deb12u1**. Host FFmpeg is used only to prepare
  test media and inspect downloaded artifacts. Scratch and storage stay private.
- Both API **and** worker receive the same real provider/model configuration via
  `compose.staging-real-ai.yml`; API-created job metadata must not retain the old
  `not-configured` values while a worker invokes a real model.
- Seed 42, temperature 0, strict JSON schema, reasoning effort none, max output
  1024 tokens, 180-second provider timeouts, one worker, at most eight candidate
  proposals/four shortlisted candidates/two final clips. Semantic batch size two.
  Boundary batch size was initially two; a real invalid-pair response motivated
  a new, independently fingerprinted workflow with **boundary batch size one**.
  Failed histories are retained, not rewritten under new configuration.
- Reframing remains the existing **local-center-fallback** provider. This is a real
  configured domain stage, not ONNX/face tracking evidence. The generated source
  has no human face, so a documented center fallback is appropriate.

## Rights-safe source and observed provider limitations

No clearly authorized repository speech video was available. Downloads/customer
backups were not used as acceptance source. Original educational narration was
authored in the two small text fixtures and spoken by installed Windows System.Speech.
An animated test pattern supplies video. This is synthesized **source speech** that
Whisper actually recognizes, never a static/synthetic provider transcript.

The first source is 182.657 s, 1280×720 H.264/yuv420p, 24 fps, mono AAC, 147,735,729
bytes; SHA-256 `3420e43983ee75ac6acd52cd8d1f7347679e334135236f80ade175bb141f0aa2`.
An upload-friendly recompression is 11,616,046 bytes, 12 fps, SHA-256
`d73914949e61298a86b2fb6a34b108850fa48df98fc631977d9aeb55ee452c06`.
Content: small experiments, attention management and recovery from failed work.

Real 14-second Whisper preflight: HTTP 200, 15,634 ms including cold load, three
segments and 32 timed words. Recognized the authored introduction accurately in
sampled text. Full three-minute base.en response contained 454 words, but lexical
words `First` and `Choose` had zero duration (19.56 s and 171.66 s). small.en returned
454 words with a zero-duration `Second` at 70.76 s; load/download plus inference
took 126,726 ms. Canonical validation rejected the base.en workflow. No timestamps
were invented, zero-duration lexical tokens silently removed, or validation weakened.
The stronger diagnostic was not substituted into an old base.en job's metadata.

One shorter original source was then created: **108.583333 s**, 1280×720, 12 fps,
H.264/yuv420p and mono AAC, **7,284,417 bytes**. It preserves three meaningful topics
with explicit paragraph pauses. Direct base.en preflight returned 255 words with
zero invalid timings in 9,850 ms. This adapts the preferred 3–5 minute source to a
demonstrated ASR timing limitation; it is not a claim that the rejected longer source
passed. Successful real inference, selection, outputs and billing results follow
in the final execution section.

## Durable failures retained

- `df38882e-c546-431d-bf70-fe5191b98dce`: three-minute source. Actual private ASR
  stop caused `PROVIDER_UNAVAILABLE`; browser retry did not duplicate its 3,045-unit
  dispatch charge. Real ASR then failed closed with `PROVIDER_RESPONSE_INVALID`.
- `5cef28ec-80ed-46aa-a738-8bc71ed3a831`: short source. Real Whisper READY; Qwen
  ranked six candidates in four requests (38,786 ms), then batch-two boundary
  refinement failed closed with `MODEL_RESPONSE_INVALID` for an unknown/duplicate
  candidate/range pairing. The separate 1,810-unit charge is retained by dispatch
  policy. No invalid selection or fabricated final clip was persisted.
- Final bounded workflow `91332bd2-0efa-47ba-b706-977d4b26f9c1` uses a new project
  and boundary batch size one; no old transcript/model/fingerprint history was edited.
  This is the third and final charged acceptance workflow, not an uncontrolled loop.

## Commands

```powershell
docker compose --env-file .deploy-test-3f1/provider.env -f infrastructure/compose.production.yml -f infrastructure/compose.local-staging.yml -f infrastructure/compose.staging-real-ai.yml up -d --no-build --no-deps --wait api worker staging-whisper
powershell -ExecutionPolicy Bypass -File scripts/repair-local-staging-ingress.ps1
$env:NEXT_PUBLIC_API_URL='https://localhost:8443/api'
$env:MAILPIT_API_URL='http://127.0.0.1:18025'
$env:REAL_AI_USE_SHORT_SOURCE='true'
$env:REAL_AI_SINGLE_BOUNDARY='true'
pnpm exec playwright test --config playwright.staging-real-ai.config.ts
node scripts/analyze-real-ai.mjs
```

The run/session manifests are ignored and preserve actual progress. Do not delete
them to force another paid run. The harness resumes the same workflow, but an expired
session requires legitimate login/recovery rather than factor/assurance injection.
The ASR outage is scoped to this staging service and restored in `finally`.

## Files created in this phase

`infrastructure/compose.staging-real-ai.yml`, `playwright.staging-real-ai.config.ts`,
`scripts/create-real-ai-source.ps1`, `scripts/create-real-ai-source-short.ps1`,
`scripts/analyze-real-ai.mjs`, `scripts/diagnose-staging-preview.mjs`, `tests/fixtures/real-ai-source.txt`,
`tests/fixtures/real-ai-source-short.txt`, `tests/e2e/staging-real-ai.spec.ts`,
`docs/PHASE_3F_1C.md`. Generated media, downloads, evidence and session data remain
in ignored directories. No database migration changed.

## Verified multi-output artifact defect and correction

The final real-AI run passed Whisper, semantic ranking, single-candidate boundary
selection, clip rendering, captions and reframing, then failed during the second
enhanced output's finalization. PostgreSQL rejected
`Artifact_videoAssetId_type_artifactKey_key`: both output jobs wrote
`artifactKey='canonical'` with the same source asset/type. Job-scoped upsert identity
did not avoid the independent source-scoped unique constraint. This was a real
application defect, distinct from rejected provider output and the browser selector.

The narrow worker fix uses `enhanced:${compositionSetId}` in both the upsert selector
and new artifact row. It preserves source lineage, uniqueness, deterministic retry,
lease fencing and existing READY artifacts; there is no historical re-key or migration.
Downloads use artifact identities and do not change API/event contracts.

Modified runtime file: `workers/jobs/src/enhanced-composition-services.ts`.
Regression added to `tests/integration/enhanced-composition.test.ts`: two distinct
enhanced compositions for the same source both persist; duplicate delivery creates
no third artifact. The entire affected file passed **6/6**, 46.66 s including setup,
on disposable `clip_integration_20261019042923_24620`. Cancellation and stale-worker
fencing still passed. The production worker is rebuilt before retrying the same
charged workflow; no fourth paid workflow is authorized by this harness run.

## Final executed acceptance — October 19, 2026

| Stage | Result | Actual evidence |
|---|---|---|
| Normal identity / email / MFA | PASS | Disposable registered, verified, TOTP-enrolled user; backend OWNER access |
| Paid staging workspace | PASS | Exact authorized fixture membership; STARTER, finite commercial balance |
| Upload / durable ingestion | PASS | 108.583333 s H.264/AAC original narrated fixture, 7,284,417 bytes |
| Real transcription | PASS | Faster-Whisper base.en, 255 words; positive, ordered, bounded timestamps |
| Real semantic ranking | PASS | qwen3:8b; six candidates, four requests, 22,977 ms provider duration |
| Final selection | PASS with quality limitation | Real Qwen boundary refinement, four requests, 14,526 ms |
| Clip rendering | PASS | FFmpeg, two selected ranges; no placeholder output |
| Captions | PASS | 14 / 10 bounded cues, authorized WEBVTT downloads, visible burned caption inspected |
| Reframing | PASS — fallback only | Configured center fallback; not ONNX face/subject-tracking acceptance |
| Enhanced output persistence | PASS after fix | Two READY artifacts; duplicate delivery regression passes |
| Private download / playback | PASS | Actual authenticated downloads and Edge playback; foreign workspace returns 404 |
| Controlled outage / retry | PASS | Private ASR outage produced durable failure; UI retry recovered same charged run |
| Credit accounting | PASS | Exactly one 1,810-unit charge for successful run, no retry double charge |

Successful run: `91332bd2-0efa-47ba-b706-977d4b26f9c1`; project
`b72a3749-7800-492e-bf06-6f48065fd7de`. Total elapsed **457,067 ms** includes
the operator diagnosis/build/redeployment pause and is not a clean throughput
benchmark. Successful transcription job took 11,965 ms (approximately 0.1102 RTF);
the provider-duration column is null, not zero. Rendering took 5,732 ms; first
enhanced composition 8,409 ms and successful second retry 6,486 ms.

Source SHA-256: `674cbec604c7698bf905e4597017f17e89807c1dad2fcd3d1eb582b0991c55b6`.

| Output | Source range | MP4 duration | Bytes | SHA-256 |
|---|---|---:|---:|---|
| 1 | 66.640–104.820 s | 38.186 s | 8,175,852 | `f76ce7fecffabbebb78b08b1ac0aebc0ae6cd4190d5b71863b5bd8ce5ec00995` |
| 2 | 80.420–104.820 s | 24.405 s | 5,253,820 | `8f1954c83c1e053d0f80533f0c2efefcb2ca74a9a9478a9be71ab7a19c49c8e9` |

Both are H.264 High / yuv420p, 1080×1920, 12 fps, AAC LC 48 kHz. Audio/video
stream start deltas are zero; output duration differs from selected duration by
6 / 5 ms. Independent real Whisper transcription of output 1 recovered its selected
speech (92 words). Playback was muted; no human listening or perceptual lip-sync
assessment is claimed. An actual active-caption frame was visually inspected.

Bundled Chromium initially failed the added playback assertion: both video requests
returned HTTP 206 video/mp4, but that browser reported no H.264/AAC support and
media error 4. Installed Edge reported codec support and played both videos. The
dedicated config now selects Edge. Final resumed Playwright execution **passed**;
its recorded invocation elapsed 9,128 ms and `.last-run.json` reports passed with
no failed tests. This resumed verification is not the full inference duration.

Read-only final database checks found exactly one staging PAID_PERIOD grant of
100,000 units and the original ACTIVE STARTER subscription. Across the three
bounded workflows consumption is **6,665**, reserved **0**, available **93,335**
units. No Trial/admin grant or Stripe operation was used. The canonical protected
reference remains PRO / ACTIVE / `sub_1UQ4H9B3qGhJjnlwOqAuTx20`, with exactly
one 900,000-unit grant. No canonical database migration/reset or subscription
mutation occurred.

## Resources and stability observations

Real inference point samples reached 6,892 MiB GPU memory / 96% GPU utilization;
the cold preflight sample was 6,957 MiB on an 8,188 MiB RTX 4060. These are samples,
not guaranteed peaks. Ollama reported approximately 5.59 GB model VRAM. The final
183-second observation window recorded worker sampled memory 660.2 MiB and CPU
258.23%, without OOM, engine, HTTPS or Mailpit failures. A prior observation had
one inspect/stats failure and HTTPS 502 exactly during the deliberate API/worker
recreation; this does not establish an unexplained Docker-engine crash. An earlier
183-second window also had no failures. No Windows/WSL restart or global cleanup
was performed. Resumed browser resource samples exclude earlier inference and must
not be presented as full-pipeline peak measurements.

## Regression executed

- Affected enhanced-composition integration file: **6 passed**, 46.66 s.
- Ingestion, transcription, ranking, selection, rendering, captions, reframe,
  enhanced composition, billing credits, MFA and auth integration files together:
  **64 passed, 1 intentional ONNX provider-opt-in skip**, 11 files, 120.25 s.
- Entire unit suite (`pnpm test`): **196 passed**, 29 files, 28.56 s.
- `pnpm typecheck`, `pnpm lint`, `pnpm db:validate`: passed.
- Production worker Docker build: passed, including monorepo production build
  and Prisma generation. Heavy build and integration/GPU work ran sequentially.
- Dedicated staging browser test: **1 passed**, final native Edge execution;
  preceding bundled-Chromium codec failure is documented above, not hidden.

The full integration suite and unrelated browser/provider matrices were not rerun;
the focused list above is the exact executed coverage. All destructive integration
setup targeted disposable `clip_integration_*` databases, never staging/canonical.

## Remaining limitations and disposition

1. The original three-minute speech source returned invalid zero-duration lexical
   timestamps with real base.en and diagnostic small.en. Strict validation correctly
   rejected them. Shorter source success does not prove longer-source robustness.
2. Qwen boundary batch size two produced invalid candidate/range output. Batch one
   succeeded; no malformed provider response was accepted or manually rewritten.
3. Selected clips have IoU 0.6391 (below the existing 0.65 threshold), but are near
   duplicates. Output 1 also starts with a context-dependent sentence. Selection
   quality is not established merely by schema validity; no threshold was changed.
4. The fixed enhanced writer is verified. Baseline/edited output writers still use
   similar canonical-key patterns and were not exercised for this multi-output
   condition; broader output-mode readiness needs a separate targeted review.
5. Synthetic *source narration* was used with original text and animated imagery;
   all transcription/ranking/rendering was real. Natural speech, face tracking,
   human audio review, cloud deployment and sustained load remain unverified.
6. Historical Windows forwarding instability is not conclusively root-caused by
   these bounded healthy windows. No public deployment readiness is inferred.

No new backup/restore exercise was performed in this phase; no migration was needed.
Generated media, browser session and evidence remain ignored, not committed.
Ten files were created (listed above); the only two existing files modified are
the enhanced worker and its integration test. No dependency or pricing change.
Stop here; no Phase 3G, public deployment or additional paid workflow begins.
