# Phase 3F.1E — targeted Whisper alignment recovery

## Measured root cause and scoped decision

The pinned Faster-Whisper 1.0.3 / CTranslate2 4.4.0 CPU int8 service uses
temperature 0, VAD disabled, native 30-second decode windows, beam size 5 and
word timestamps. HTTP serialization preserves its native timestamps. A read-only
native `find_alignment` diagnostic reproduced exactly equal start/end values for
`First` and `Choose` **before** the service's two-decimal timestamp rounding.
Thus these cases are not ClipForge millisecond conversion, punctuation-only
metadata or application chunk-offset errors. Original media is mono 16 kHz FLAC.

Small real-audio re-transcriptions demonstrate recovery feasibility: the first
16-second crop still returned zero-width `First`; a 12-second crop starting at
13.56 seconds returned actual relative timing 5.40–6.00 seconds. Another region
returned `First` 7.66–8.22 seconds relative to a 194-second offset. The lexical
tokens are spoken source content, not disposable punctuation.

Decision: bounded, same-model targeted re-transcription, triggered only by
zero/rounding-collapsed spoken-word intervals. Require unique surrounding lexical
anchors, genuine positive provider timing, exact source-offset restoration,
conservative neighbor/source/movement bounds, and strict full-transcript validation.
Never delete a word, assign a minimum duration or extend a word across silence.
If evidence cannot establish timing, fail explicitly and retain original evidence.
No Qwen, rendering, billing, MFA or prompt architecture changes.

Recovery version and normalization fingerprint change for newly created transcripts;
old READY rows remain immutable. Existing transcription job/lease/outbox remains the
only pipeline. One additive artifact enum value records private, attempt-scoped
provider evidence, including the original response before recovery, region responses
and source offsets/hashes. It does not introduce a parallel job hierarchy.
Backups must complete before applying the additive migration; canonical data is
never reset. Tests only use disposable databases and isolated queues/buckets.

Execution evidence below distinguishes real provider/browser results from injected-provider regression tests.

## Additional segment-boundary defect

After zero-word recovery, full validation exposed seven previously hidden segment
membership failures. Native nested provider words start 20–140 ms before their
segment's reported start. The HTTP adapter formerly discarded nested membership
and inferred membership solely from interval containment. It now verifies that
flattened nested words exactly equal the top-level word list (text and original
timestamps), retaining those explicit owner indexes. Inconsistent lists fail closed.

The canonical recovery path computes a segment envelope from its verified actual
member words only when text also matches, with at most 500 ms discrepancy. It does
not change any of those word timestamps. Larger/unproven discrepancies fail.
Normal validation now checks interval containment even for explicit segment indexes;
membership cannot bypass timestamp validation. This is narrow, versioned provenance
normalization, distinct from the acoustic correction of zero-width words.

Real provider-only recovery of the prior immutable nine-minute response completed
in 12,307 ms using two new 12-second audio crops: all 1,362 words retained, 116
segments, zero invalid accepted words. Recovered First intervals were
18.960–19.560 and 201.580–202.220 seconds; confidences are actual provider values.
This replay is not yet a new canonical workflow. Original and regional evidence
are ignored locally; the production worker will persist private audit artifacts.

## Backups and initial regressions

Before schema changes, consistent custom-format dumps were created under ignored
`.backups/phase3f1e-20261022-033556/`. Both archives list 517 catalog lines and
fully decoded using `pg_restore --file /dev/null`, without database writes.

- canonical.dump SHA-256: `06528c41dda8559155a471d9b02d69f096ae94981900b19a96316722aea39c4d`
- staging.dump SHA-256: `0965a40da90cf8331e9264e35d4c40ef6db068ea06af098d3ff836473a411e8c`

Migration `20261022000100_transcription_alignment_evidence` adds only
`TRANSCRIPTION_ALIGNMENT_EVIDENCE` to ArtifactType. It changes no account, ledger,
membership or historical row. No migration is applied to canonical clip_platform
as part of local staging acceptance. Disposable integration databases applied all
24 migrations successfully.

Initial focused transcription/caption/semantic/credit integration: **27 passed**,
four files, 40.27 s. Recovery tests explicitly cover real FFmpeg region extraction
with injected provider responses, retained original evidence, exhaustion, interrupted
claim recovery, duplicate delivery, one audio artifact and one canonical transcript.
These are integration fixtures, not labeled real Whisper inference.

Full unit suite: **216 passed**, 30 files, 47.13 s. Typecheck, lint and Prisma
validation passed. The new standalone browser test is separately typechecked.

## Bounded canonical acceptance budget

The new rights-safe MP4 contains the exact nine-minute FLAC audio losslessly, with
the original animated source video repeated three times: H.264 1280×720, FLAC mono
16 kHz, duration 547.971625 s, 45,718,464 bytes. This remains synthesized source
speech, with actual Whisper inference. No unrelated/private source is used.

Only one new workflow was executed. Expected charge: ceil(547,972 × 1,000 / 60,000)
= **9,133 units**, starting balance 93,272, expected remaining 84,139. No fresh
subscription, invoice or credit grant. Retries must reuse the same workflow and
never debit again. The measured charge and remaining balance matched exactly.

## Real canonical workflow and browser acceptance

The new workflow `a450ee93-d15a-407b-8251-a12f3b10c3d5` completed all twelve
jobs successfully in isolated staging workspace `92f701cf-e6ed-4cf6-890f-5683aeda0c5f`.
The legitimate MFA-verified OWNER session was reused; no authentication bypass,
membership change, Stripe operation or additional grant occurred.

The canonical audio has exactly the same decoded PCM hash as the original failing
FLAC. Transcript `4c490482-dfd8-47e9-a23f-0e5dcdff1df5` is READY with 1,362 words
and 116 segments. Its fresh full provider response again contained two zero-width
words. Two real 12-second same-model recovery requests corrected only those word
intervals to 18.960–19.560 and 201.580–202.220 seconds. All other word intervals
and all recognized words were preserved. Source/segment containment, ordering and
positive-duration checks found zero invalid accepted words.

Three private attempt-scoped evidence artifacts retain the original response and
both regional responses; downloaded object hashes match PostgreSQL artifact hashes.
One canonical audio artifact, one transcript and one successful transcription attempt
exist. The complete authored word sequence matches after normalizing only number
formatting (six fifty/50 and ten/10 differences across the repeated source).

Correctly trimmed waveform inspection of both recovered regions confirms actual
speech in the recovered spans. This is supporting acoustic/provider evidence, not
human listening, forced-alignment precision or a universal accuracy benchmark.
The source is rights-safe synthesized narration repeated three times, not nine
minutes of independent natural conversation.

Real Qwen3:8B ranking and selection consumed the recovered transcript. FFmpeg
rendering, captions, reframing and enhanced composition produced two downloadable
H.264/audio 1080×1920 outputs, 60.083 and 52.917 seconds. Edge downloaded both
signed URLs and advanced actual video playback beyond 0.25 seconds. Caption cue
times are positive and within clip bounds. A cross-workspace transcript request
returned 404.

Fresh Playwright acceptance passed in 6.8 minutes (test 6.7 minutes). The first
browser attempt was interrupted after selecting a file before its disabled hydration
gate became enabled: it created only a DRAFT project, no source job or charge.
The harness now waits for the enabled input and upload response, resumes that same
project and detects terminal ingestion failures. This was a test synchronization
defect, not an application or ASR pass. No additional workflow was created.

### Timing and resource evidence

| Operation | Measured duration |
|---|---:|
| Ingestion | 38,105 ms |
| Transcription job | 161,177 ms |
| Audio extraction | 2,807 ms |
| Full TRANSCRIBE stage | 139,508 ms |
| NORMALIZE including two recovery requests, extraction and audit persistence | 17,901 ms |
| Semantic ranking | 81,381 ms |
| Final selection | 21,869 ms |
| Clean rendering | 18,948 ms |
| Two caption jobs | 276 / 210 ms |
| Two enhanced compositions | 23,472 / 21,867 ms |
| Workflow start to completion, excluding ingestion | 337,732 ms |

These are wall-clock stage durations, not pure model inference benchmarks. Whisper
used CPU int8 with two CPU threads; no additional heavyweight model was introduced.
Qwen used the existing RTX 4060, Q4_K_M model and bounded Phase 3F.1D settings.
Sparse observers recorded worker memory up to 502.7 MiB and Whisper up to 634.5 MiB;
these are sampled maxima, not guaranteed whole-run peaks. Ollama reported about
5.59 GB model VRAM. A host GPU point was 7,847/8,188 MiB including other activity.
Observers recorded no Docker-engine, OOM, HTTPS or Mailpit failures. No WSL restart
or unrelated process cleanup was needed.

### Accounting and data protection

Exactly one 9,133-unit source-processing consumption settled. Available credits
changed from 93,272 to **84,139**, reserved credits are zero, and cumulative
consumption is 15,861. The original single 100,000-unit paid grant is unchanged.
No new subscription, invoice, payment, trial grant or internal exemption was used.

`node scripts/verify-canonical-backup.mjs` compares logical rows against the verified
pre-change canonical backup without restoring it. All 55 tables and sequences are
unchanged. Canonical remains at 23 migrations; staging/disposable tests have 24.

## Additional durable failure-fencing correction

Review found a related pre-existing error path: an expired worker's late provider
error could fail the transcript even though its conditional job update lost ownership.
The failure transaction now requires a current RUNNING attempt with an unexpired
lease before changing any stage, attempt or transcript. No authoritative failure
is logged when that ownership CAS loses. A deterministic integration race releases
the old provider error after lease recovery, proves the new owner's transcript
remains BUILDING, and lets the new attempt finalize READY. Valid-result and recovery
artifact finalization also retain their ownership fences.

## Limitations and closure assessment

- Recovery is deliberately bounded: at most eight affected words, two context
  attempts per word and a 120-second recovery budget. Ambiguous or unsupported
  alignment still fails explicitly with retained evidence; no universal long-video
  reliability claim is made.
- A rendered BOLD-caption frame shows horizontal clipping of a long caption line.
  Cue timing is valid; this is a visible caption-layout/font-width limitation, not
  transcript corruption. It remains unfixed in this narrowly scoped ASR phase and
  must be addressed before claiming polished public-release output quality.
- The known Windows/WSL host-forwarding limitation remains separately documented;
  it did not recur in this execution. No claim of public Linux/cloud deployment.
- Provider-opt-in integration tests remain intentionally skipped; actual Whisper
  and Qwen evidence here is the staging workflow, not those skipped tests.

**LONG-SOURCE ASR ACCEPTANCE: PASS.** Original zero-width timestamps are recovered
from real source audio without invented durations, strict validation remains active,
and the real downstream workflow and finite-credit accounting passed.

The local Phase 3F.1 technical milestone is **READY**: final regression/build gates
passed, and original production-stack, billing-enabled, real-AI, output-mode
and long-source requirements have execution evidence. This is not public staging
deployment, production readiness or a claim that the caption-layout limitation is fixed.

## Final executed regression and closure matrix

| Gate | Actual result |
|---|---|
| Focused recovery/transcription unit tests | 25 passed, including 16 new recovery tests |
| Full unit suite (`pnpm test`) | 216 passed; repeated 216 passed |
| Initial consolidated isolated integration (`pnpm test:integration`) | 160 passed, 10 intentional provider-opt-in skips; no first-run failures |
| Final consolidated isolated integration after late-error fencing fix | 161 passed, 10 intentional provider-opt-in skips; no failures |
| Focused transcription/caption/semantic/credit integration | 27 passed before the additional late-error regression |
| Fresh real-AI browser workflow | 1 passed, 6.8 minutes total |
| Same completed workflow after final worker deployment | 1 passed, 17.4 seconds total; no new processing or debit |
| `pnpm typecheck` | Passed after final source change |
| `pnpm lint` | Passed after final source change |
| `pnpm db:validate` | Passed after final source change |
| Production API / worker / migration images | Built successfully; final worker rebuild also passed |
| Final worker deployment/readiness | Healthy |
| Forward migration | Staging and disposable databases: 24 applied; canonical untouched |
| Final canonical logical backup comparison | 55/55 tables identical, sequences equal |

The final integration run adds the stale-provider-error race to the previous 160
passing cases. It was rerun as one complete suite, not assembled from individual
file passes. Builds, integration tests and live inference ran sequentially. The
intentional skips cover external-provider opt-in cases, not failed required tests.
An unused prior synthetic-provider orphan container was reported by Compose; it
was not started or used for the real-provider evidence.

Safe repeat commands (from the repository root; existing ignored staging config
and legitimate MFA session are prerequisites):

```powershell
pnpm test
pnpm test:integration
pnpm typecheck
pnpm lint
pnpm db:validate
$composeArgs = @('--env-file', '.deploy-test-3f1/provider.env', '-f', 'infrastructure/compose.production.yml', '-f', 'infrastructure/compose.local-staging.yml', '-f', 'infrastructure/compose.staging-real-ai.yml')
docker compose @composeArgs build worker
docker compose @composeArgs up -d --no-build --no-deps --wait --wait-timeout 90 worker
$env:NEXT_PUBLIC_API_URL = 'https://localhost:8443/api'
pnpm exec playwright test --config playwright.staging-long-asr.config.ts
node scripts/verify-canonical-backup.mjs
```

The browser harness resumes the exact recorded source/project/run when its ignored
manifest exists. Do not delete that manifest to repeat playback: removing it would
allow a new workflow and charge. Backup comparison uses this phase's retained
backup and must be updated deliberately for any future baseline.

| Original local milestone evidence | Closure |
|---|---|
| 3F.1 isolated production stack, persistence, backup/restore and HTTPS/session rehearsal | Previously verified; preserved |
| 3F.1B / B.1 real signed TEST billing reconciliation and one paid grant | Previously verified; no Stripe mutation in E |
| 3F.1C real Whisper / Qwen / FFmpeg and finite-credit pipeline | Previously verified; longer real run also passed here |
| 3F.1D bounded two-batch Qwen, diversity and output modes | Previously verified; not unnecessarily rerun |
| 3F.1E previously failing nine-minute ASR and downstream consumption | PASS — real provider and browser |
| Windows/WSL host-forwarding reliability | Separate known local limitation; not observed this run |
| Public staging deployment / production release | Not performed or claimed |

## Files created or modified in this phase

Created:

- `docs/PHASE_3F_1E.md`
- `scripts/diagnose-native-whisper.py`
- `scripts/diagnose-alignment-recovery.ts`
- `scripts/analyze-staging-asr.ts`
- `scripts/verify-canonical-backup.mjs`
- `packages/ai-engine/src/transcription-recovery.ts`
- `workers/jobs/src/transcription-alignment.ts`
- `packages/database/prisma/migrations/20261022000100_transcription_alignment_evidence/migration.sql`
- `tests/unit/transcription-recovery.test.ts`
- `tests/e2e/staging-long-asr.spec.ts`
- `playwright.staging-long-asr.config.ts`

Modified:

- `packages/ai-engine/src/index.ts`
- `workers/jobs/src/transcription-services.ts`
- `packages/database/prisma/schema.prisma`
- `tests/integration/transcription.test.ts`
- `docs/PHASE_3F_1.md`

Generated media, backups, private provider evidence and session material stay ignored
locally and are not source deliverables. No dependency, environment key, pricing,
MFA or Stripe configuration change is part of this phase.
