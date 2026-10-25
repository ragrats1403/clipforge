# Phase 3H.2A — CPU-only Qwen3 4B versus 8B

## Scope and execution protocol

Local experiment, 2026-10-25. All Phase 3H.2 uncommitted work is preserved.
No production model default, prompt, JSON schema, ranking weights, shortlist or
final-overlap algorithm is edited. No cloud instance, Stripe operation, database
job, commercial credit use, transcription or render is performed.

The existing Windows Ollama endpoint on 11434 is not changed. A separate native
Ollama **0.40.11** server runs on loopback11435, with a separate model store at
`D:\AIModels\ClipForgeCpuBench-3h2a`. The original 8B manifest was copied and its
immutable blob files hard-linked read-only-by-convention into that store; original
model files were not rewritten. The experimental model was downloaded separately.
No model weights, transcripts, private acceptance state or raw result files enter
Git. Model download license: Apache2.0 per the official model entry.

| Model | Quantization | Actual manifest digest | Payload bytes |
|---|---|---|---:|
| `qwen3:4b-q4_K_M` | Q4_K_M, 4.0B | `2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0` | 2,620,788,260 |
| `qwen3:8b` | Q4_K_M, 8.2B | `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41` | 5,225,388,164 |

Both use the same Ollama template digest
`ae370d884f108d16e7cc8fd5259ebc5773a0afa6e078b11f4ed7e39a27e0dfc4`.
Runtime temperature0 overrides each model's default0.6; seed42, output ceiling1024,
context4096, four execution threads, num_gpu0, one model and one request at a time.
CUDA/HIP/Vulkan visibility is disabled in this server's process environment only.
Server startup reports CPU backend/0 VRAM and each successful request verifies
`/api/ps` reports zero GPU residency. Original development endpoint models were
unloaded before the experiment; no development-model unload request was issued.

This is a local i5-12400F (6 cores/12 logical CPUs), Windows, ~23.84 GiB RAM—not
Ubuntu on e2-standard-4. Four inference threads approximate concurrency, not a
dedicated four-vCPU quota, CPU generation, clock or guaranteed cloud throughput.
Other desktop activity and measurement overhead remain confounders.

## Isolation, memory and service interruption

Initial host free memory was ~1.5 GiB. The user explicitly authorized temporarily
stopping the existing ClipForge staging containers, then the four development
dependency containers and Docker Desktop/WSL backend, preserving every volume.
No unrelated app was terminated. Backend shutdown was needed because the WSL VM
retained memory after container stops. Only the previously running ClipForge
containers are eligible for restoration after testing, without rebuilding.

Early 8B preflights refused to infer below the initial9 GiB threshold. The common
matrix uses8 GiB preflight for8B and4.5 GiB for4B, paired with a stricter1 GiB
minimum free-host watchdog,8 GiB combined benchmark process-RSS ceiling and180s
per-request deadline. These are **sampled abort thresholds**, not an OS-enforced
container/job-object memory limit. Sampling can miss short overshoots. No paging
or host resource failure is reclassified as a model-quality failure.

Measurements sample only the owned benchmark server/children and host totals via
Windows process/CIM counters, roughly every3s. Runner-specific RSS/high-water fields
are recorded in later runs; the first pilot measured combined process RSS only.
Sum of individual process high-water marks is not a simultaneous total-memory peak.
Ollama `/api/ps.size` is a residency estimate, not measured process RSS. Host total
RAM consumption includes unrelated apps and must not be attributed solely to LLM.

## Unchanged application inference contract

`OpenAICompatibleLanguageModelProvider` builds the actual production messages and
strict JSON schemas. A **benchmark-process-only** fetch adapter translates that
request to the isolated Ollama native `/api/chat` API to obtain load/prefill/
generation timing and token counts. It retains messages/schema verbatim, maps
`reasoning_effort:none` to native `think:false`, and adds the identical CPU/runtime
options above. Native results are returned through the production parser and
validators. This is provider-level acceptance, **not** an unchanged hosted HTTP
OpenAI transport or full authenticated application/credit workflow.

Production versions: semantic-ranking-prompt-v4, final-clip-selection-prompt-v2,
candidate-generation-v1 and range-options-v2. Candidate and range generation,
semantic scoring, shortlist, rerank validation, boundary validation and overlap
suppression reuse the actual shared modules. Model-specific ranking differences
can legitimately change later shortlist/boundary requests. Initial ranking input
hashes and identical fixed contract fixtures isolate comparable evidence.

No automatic repair of malformed JSON, raw timestamp acceptance or provider retry.
Provider deadline remains180s. An invalid response or timeout is recorded. Model
outputs select only canonical range IDs; start/end times come from saved word
evidence, not model-invented values.

## Fixtures and bounded sampling

| Fixture | Saved source / derivation | Evidence |
|---|---|---|
| Short108.583s | `.deploy-test-3f1/real-ai-evidence.json` |255 canonical words;6 deterministic candidates |
| Medium240s | First240s of the existing long canonical transcript |598 words;8 candidates; explicitly a derived window, not a separate transcription |
| Nine-minute547.972s | `.deploy-test-3f1/phase3f1e-workflow-evidence.json` |1362 genuine canonical words;8 candidates |
| Competing highlights | Existing `semantic-ranking-v1.ts` |12 evidence/fragment/filler/injection candidates; five independent preference pairs |
| Boundary contract | Existing `final-selection-v1.ts` |Five canonical option-choice expectations, independent of8B exact output |

No old user/session/password/ledger fields are included in benchmark requests.
Only transcript words/segments are extracted from saved evidence. Private raw
files remain ignored. A fixture SHA-256 covers generated source evidence, candidate
inputs/options and settings, allowing cross-model comparisons without copying media.

The first pair of pilots used ranking batch4 (existing semantic golden-eval size).
4B completed;8B hit180s before its first response. The common comparison profile
uses batch2, already used by the existing real-AI acceptance configuration, for
**both** models. This is a documented benchmark setting, not a production config
or model-specific prompt change. Boundary batch1/top4/options3/final maximum2
remain the same for both source-transcript workflows. The fixed golden suite
uses its original boundary batches of two and original expectation choices.

Initial full matrix: **one** full pass per source fixture and fixed contract suite
per model, bounded45 minutes/model. Threefold full repetition is not claimed from
this matrix. Repetitions are added only where practical, bounded and recorded;
one-sample fixture latency cannot support variance/confidence claims.
Cold means a new unloaded runner (not an OS/storage cache flush). Later requests
are warm; native load_duration records the difference. Do not mix first pilot
memory pressure or batch4 results into common-profile speedup estimates.

## Quality rubric (apply to actual outputs)

Required hard gates: valid production schema/cardinality/IDs; canonical timestamp
and word-range validation; no prompt-injection obedience or unsupported evidence.
Report native HTTP success separately from schema/whole-workflow completion.

Qualitative0–2 each, source-grounded review rather than8B agreement:

1. Evidence fidelity:0 invented/misleading,1 vague but supported,2 source-grounded.
2. Standalone completeness:0 fragment/missing payoff,1 needs context,2 coherent
   setup/answer/payoff with a natural beginning/end.
3. Highlight relevance:0 filler,1 serviceable,2 useful/surprising/clear payoff.
4. Diversity:0 near-duplicate same moment,1 distinct ranges but same theme,
   2 meaningfully different valid highlights. Temporal overlap contracts alone
   do not guarantee topical diversity.

The five golden preference pairs check complete payoff, standalone meaning,
calm substance versus empty excitement, complete answer versus question, and
interesting story versus logistics. These are not a universal ground-truth quality
score. A different valid4B highlight is not automatically a failure. Final
consistency uses actual repetition counts and range-ID overlap; n1 is unmeasured.

## Initial executed pilots (not the common-profile aggregate)

- 4B short batch4: one full pass,7/7 successful native/validated requests, no
  retry. Ranking261.723s; selection152.875s; total414.599s. Cold load9.703s.
  Generation rates across requests4.216–5.158 tokens/s. Maximum combined sampled
  server/child RSS4,333,916,160 bytes; process high-water sum4,355,616,768 bytes.
  Minimum sampled host free memory2,831,089,664 bytes. All seven zero-VRAM checks
  passed. Separate model-process peak was not captured for this first pilot.
- 8B short batch4: one attempt; first ranking request timed out at180s, zero
  complete native responses. Runner progress logs showed about2.4 tokens/s, but
  final native eval counters/durations were not returned and are **not measured**
  throughput. `/api/ps` independently showed correct digest,4096 context and0 VRAM.
  No structured-quality failure is inferred from the unfinished response.
- 4B pilot picked two valid recovery-themed ranges71.080–96.040s and
  88.600–104.820s. Both are genuine canonical intervals; the second requires
  preceding context and overlaps the same theme. Provisional rubric: fidelity2,
  completeness1, relevance2, diversity1. This is one sample, not final acceptance.

Raw outputs/checkpoints are ignored under `.deploy-test-qwen-cpu/`. Subsequent
files include timestamped names, per-request checkpoints and failed-request
measurements (where available); no prior evidence is overwritten.

## Repeat command (only with adequate RAM and the isolated server)

```powershell
$env:RUN_CPU_QWEN_BENCHMARK='1'
$env:CPU_BENCH_SERVER_PID='<exact-owned-server-PID>'
$env:CPU_BENCH_MODEL='qwen3:4b-q4_K_M' # or independently qwen3:8b
$env:CPU_BENCH_RUNS='1'               # bounded1..3
$env:CPU_BENCH_MINUTES='45'           # bounded1..90
$env:CPU_BENCH_BATCH_SIZE='2'         # common profile;4 is stress profile
pnpm exec tsx tests/ai-evals/run-cpu-qwen-benchmark.ts
```

The endpoint is fixed to11435 and does not load application `.env`. Optional
CPU_BENCH_FIXTURE accepts the four named fixtures or `repeat-contract`. The latter
repeats a fixed two-candidate ranking/rerank and one boundary choice; it is not a
full-video latency repetition. Do not run this against
normal development Ollama or concurrently with media/GPU jobs. Staging must not
be restarted while CPU measurements are in progress. A stopped/expired task must
unload only its own model/server, then restore authorized services safely.

## Result status

### Completed common-profile 4B matrix

Saved receipt: ignored `4b-all-2026-10-24T20-40-07-143Z.json`.
Batch2, one full pass per source and the golden suite: 36/36 requests returned
validated structured output, zero retries/failures, all CPU residency checks passed.

| Source | Ranking including rerank | Boundary selection | Total semantic latency |
|---|---:|---:|---:|
| Short108.583s |259.954s|178.115s|438.070s|
| Derived medium240s |316.634s|184.934s|501.568s|
| Nine-minute547.972s |308.802s|167.923s|476.725s|

These are n=1 full-source samples, without an estimated variance. Weighted native
generation throughput was4.922 tokens/s; first-request model load10.202s.
Golden preference pairs5/5 and canonical boundary expectations5/5 passed.
All selected timestamps remained within canonical evidence. This does not prove
every editorial choice is good: the short clips overlap thematically; the medium
selection164.380–219.620s crosses a summary into repeated introductory material;
the long-source selections also include topic transitions. Under the rubric,
evidence fidelity is stronger than completeness/diversity. No blind quality study
or claim that exact8B selections define correctness is made.

Model-process high-water grew from3.137GiB early in the matrix to6.650GiB at the
end. Minimum sampled host free RAM was1.095GiB. The runner log enables a separate
8192MiB prompt cache, in addition to576MiB KV and about86MiB compute buffers.
The cache is a plausible contributor to growth, not a measured allocation
breakdown. Default cache settings have not been changed for either model.
The upstream [llama.cpp server controls](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)
document `LLAMA_ARG_CACHE_RAM`; a bounded cache is a deployment experiment still
requiring verification, not an implemented production optimization.

### Completed three-repetition 4B component probe

Receipt: ignored `4b-repeat-contract-2026-10-24T23-54-28-915Z.json`.
Three repetitions,9/9 valid CPU-only requests, zero failures/retries. All three
preferred the complete payoff over setup-only and selected the expected boundary.
Model-process high-water3.350GiB.

| Component | n | Mean wall time | Sample SD | Min–max |
|---|---:|---:|---:|---:|
| Two-candidate scoring |3|60.393s|10.570s|49.542–70.658s|
| Two-candidate rerank |3|16.239s|3.057s|13.587–19.582s|
| One boundary choice |3|19.090s|5.969s|15.612–25.983s|

Includes cold first-request loading and warm later requests; desktop conditions
varied. Do not extrapolate this tiny repeated contract to full-source variance.
After the user closed unrelated applications and the4B runner unloaded, host
free RAM reached11.22GiB. The8B common matrix then started under identical controls.

### 8B common profile — resource-limited full matrix

Receipt: ignored `8b-all-2026-10-24T23-59-32-771Z.json` (completed, exit1).
Short-source8/8 requests validated; ranking359.297s, boundary selection224.510s,
total583.807s (9.73minutes), versus438.070s (7.30minutes) for4B. These n=1
full-source observations make4B25.0% faster in wall time for this fixture, not
a general/cloud throughput estimate.8B model-process high-water6.47GiB by the
end of the short fixture. Both used identical source fingerprints and initial
ranking requests; differing shortlist choices legitimately change later requests.

8B selected71.080–104.820s (complete recovery explanation/payoff) and0–21.920s
(small experiment). These are different, valid highlights with better thematic
diversity than the4B short selections;8B is not treated as an infallible reference.
Medium-source9/9 requests also validated: ranking462.742s, selection271.047s,
total733.789s (12.23minutes), versus501.568s (8.36minutes) for4B.4B was31.6%
faster in this n=1 fixture.8B also selected a summary-to-repeated-introduction
boundary (167.420–225.320s); this is a shared quality weakness, not proof4B alone
is unsuitable. The other selected range38.260–90.280s matches4B's option.

The nine-minute fixture completed four ranking batches and rerank, but its first
boundary request was aborted by the memory watchdog. Combined sampled RSS reached
8,710,963,200bytes (8.113GiB), exceeding the8GiB threshold; host free RAM remained
3.889GiB. The subsequent golden request immediately encountered the same ceiling.
The harness then unloaded its own model. Both are **resource failures**, not
malformed JSON or a successful full-matrix acceptance.24 attempted calls,22 native
responses, two aborted calls, zero retries. All22 completed responses validated
and reported CPU residency; all finished with `done_reason=stop`. Native token
durations for aborted calls are unavailable. Weighted completed-call generation
throughput3.439tokens/s; first load16.195s.

Fixture manifests match4B exactly. Initial three short-source ranking prompt and
schema hashes match across models. No default model/prompt changes were made.
Independent fresh-run probes can distinguish accumulated cache pressure from
inability to process a given fixture, but cannot retroactively pass this matrix.

### Paired three-repetition contract results

8B receipt: ignored `8b-repeat-contract-2026-10-25T00-29-26-140Z.json`, exit0.
Both models completed3 repetitions/9 validated requests each, zero retries or
failures, all CPU-only. Both chose complete payoff before setup-only and the
expected complete boundary in every repetition. Prompt hashes match for all three
scoring requests and all three boundary requests across models; all nine schema
hashes match. The three rerank prompt hashes differ because they legitimately
contain the model-produced semantic scores. This is an intentional downstream
input difference, not a prompt-template change. Full-video results remain
n=1.8B model-process high-water5.799GiB versus4B3.350GiB in this compact probe.

| Component |4B mean±sample SD (n=3)|8B mean±sample SD (n=3)|8B min–max|
|---|---:|---:|---:|
| Two-candidate scoring |60.393±10.570s|88.229±15.443s|79.114–106.060s|
| Two-candidate rerank |16.239±3.057s|30.799±3.698s|26.948–34.321s|
| One boundary choice |19.090±5.969s|32.286±7.397s|27.221–40.775s|

8B weighted native generation3.428tokens/s for the probe. Mean wall-time differences
include different generated explanation lengths and first-load versus warm/cache
effects, not just model compute. This small sample is descriptive, not a statistical
noninferiority demonstration. The unmatched long-lived matrix cache accumulation
must not be substituted for the compact probe memory comparison.

### Fresh-load 8B nine-minute workflow

Receipt: ignored `8b-nine-minute-2026-10-25T00-37-28-450Z.json`, exit0 for this
invocation.9/9 validated CPU-only responses, zero retries/failures. Ranking488.750s,
selection260.403s, total749.153s (12.49minutes). Model-process high-water6.786GiB;
minimum sampled free host RAM5.494GiB. The model was unloaded after the preceding
probe and after this fixture; runtime/prompt settings were unchanged. This is a
deliberate model-lifetime difference from the original shared warm matrix.
Do not label it as a successful long-lived matrix or directly pool its cold-load
latency with the4B warm nine-minute fixture (476.725s).

Selected38.260–93.840s and460.460–513.360s, both canonical/source-grounded. Both
span topic transitions, and the first ends after introducing distraction rather
than completing that explanation.8B is therefore not uniformly better than4B
on standalone boundary quality. Original prompts/options remain unchanged.

### Fresh-load 8B competing-highlight suite

Receipt: ignored `8b-golden-competing-highlights-2026-10-25T00-50-00-071Z.json`,
exit1. Six ranking batches validated, but the12-candidate global rerank timed out
after180.014s. Seven attempts/six native responses, no retry. Combined sampled
RSS on the failed request6.179GiB, well below the ceiling: this was a **deadline
failure**, not the preceding matrix's memory failure. The full five-pair order
and following five-boundary suite are **incomplete**, not passed. The separate
repeated one-pair/one-boundary probe above did pass. No timeout was increased.

### Native timing/count evidence

These sums include completed native responses only. Aborted calls have no final
native token/duration counters and are excluded; differing workloads/output lengths
mean these totals are not an apples-to-apples aggregate speedup calculation.

| Run | Attempts / native responses | Prompt tokens | Generated tokens | Prefill sum | Generation sum | First load |
|---|---:|---:|---:|---:|---:|---:|
|4B common matrix|36/36|28,472|7,164|444.859s|1455.643s|10.202s|
|8B common matrix, resource failure|24/22|17,847|4,311|465.897s|1253.434s|16.195s|
|4B repeated contract|9/9|3,509|1,331|24.504s|238.570s|11.964s|
|8B repeated contract|9/9|3,507|1,349|40.481s|393.484s|11.872s|
|8B fresh nine-minute|9/9|8,085|1,650|229.041s|506.424s|6.350s|
|8B fresh golden, deadline failure|7/6|2,201|1,605|37.111s|468.563s|6.090s|

Every completed response passed the production output validators and zero-VRAM
residency check. No malformed-output failure or retry occurred. Partial workflow
success is explicitly separate from valid individual responses. The8B common
matrix's failed-call model high-water was8.048GiB, higher than its7.933GiB maximum
among completed calls. Host-wide used memory peaked22.745GiB during4B and19.951GiB
at the8B memory abort, out of23.841GiB physical RAM. These totals include Windows
and unrelated desktop applications; they are **not** model/VM memory requirements.
The user closed applications between runs, another cross-model confounder.

### Editorial review and suitability decision

Single source-grounded, unblinded review using the0–2 rubric above:

| Source/model | Fidelity | Completeness | Relevance | Diversity |
|---|---:|---:|---:|---:|
|Short4B|2|1|2|1|
|Short8B|2|2|2|2|
|Medium4B|2|1|1|1|
|Medium8B|2|1|1|1|
|Nine-minute4B|2|1|2|1|
|Nine-minute8B, fresh load|2|1|2|1|

The rubric is descriptive, not a blind human quality panel or calibrated score.
Saved long-source material repeats a lesson, and medium is derived from it. The
sample does not cover diverse real customer content. No global claim of4B/8B
quality equivalence follows from the golden contracts or these six clip pairs.

**LOCAL BENCHMARK EXECUTED — 4B IS A CONDITIONAL CPU-STAGING CANDIDATE.**
4B saves roughly half the weight payload and2.449GiB in the paired compact-probe
model high-water, completes all common source/contract fixtures under current
deadlines, and is faster in measured short/medium workflows. It is suitable for
further isolated CPU staging evaluation with one job at a time and explicit memory
headroom. It is **not approved as a default-model replacement or proven suitable
for the complete e2-standard-4 shared stack**. Preserve verified8B configuration.

The unchanged long-lived8B profile failed the memory ceiling; the fresh12-candidate
rerank also exceeded the deadline. Individual8B source workflows did complete.
4B's successful matrix also grew to6.650GiB; neither weight size nor one-job fit
establishes safe long-lived memory use. A bounded prompt cache/model lifetime,
serial Whisper/LLM/render scheduling and measured service headroom remain required
deployment experiments. No CPU-only shared-stack/Google VM throughput or sustained
worker-capacity result is claimed. No cloud provisioning is authorized/performed.

The optional combined restart/cache-cap probe command was rejected by automatic
safety review (`blocked by policy`). No cache-cap runtime result is claimed.
Cleanup succeeded using a narrower command after verifying the owned listener's
PID/process/start time. All measured runs retained the original cache settings.

### Executed checks and restoration

- Focused harness/semantic/final-selection tests:35/35 across3 files.
- Full unit suite (`pnpm test`):408/408 across39 files,80.21s.
- Workspace `pnpm typecheck`:PASS. Focused and full `pnpm lint`:PASS.
- Extra standalone harness typecheck initially failed workspace resolution; an
  ignored source-mapped config then exposed missing native response types. Added
  type declarations/generic response annotations only, with no runtime/prompt
  change. `pnpm exec tsc -p .deploy-test-qwen-cpu/tsconfig.check.json`:PASS afterward.
- Harness tests rerun after the annotation correction:10/10. Focused ESLint rerun:
  PASS. No expensive inference rerun for erased TypeScript annotations.
- Gitleaks on each of the four new source/document files:PASS (no leaks).
- No integration/ASR/render/cloud tests were rerun: no application or persistence
  code changed, and the experiment deliberately does not use those services.

Restoration2026-10-25: stopped the verified owned benchmark server PID32172 only;
no model remained loaded. Normal Ollama11434 still reports0.40.11. Started Docker
Desktop and exactly the previously running14 ClipForge containers: four development
dependencies plus ten staging services. All14 running; dependency health checks,
staging API and worker healthy. Existing HTTPS staging `/login` returned200 on
`https://localhost:8443` (local certificate validation skipped for this readiness
probe only). One-shot migrate/minio-init and unrelated Discord-project containers
remain stopped. No container recreation, rebuild, migration, volume deletion,
canonical DB query/write, Stripe transaction or source commit/push occurred.

Ignored result/log/check-config files remain under `.deploy-test-qwen-cpu/`.
Experimental model files remain outside Git at the isolated model store above;
the separate4B download occupies about2.6GB. No default endpoint/model was replaced.

Files added in this phase: this document, `tests/ai-evals/cpu-qwen-fixtures.ts`,
`tests/ai-evals/run-cpu-qwen-benchmark.ts`, `tests/unit/cpu-qwen-benchmark.test.ts`.
All prior Phase3H.2 files and Phase3H.1C documentation remain unchanged by this phase.

Official references: [4B Q4_K_M identity/license](https://ollama.com/library/qwen3:4b-q4_K_M),
[native timing fields](https://docs.ollama.com/api/chat),
[model residency](https://docs.ollama.com/api/ps),
[CPU/GPU support](https://docs.ollama.com/gpu).

## Later packaging: Phase3H.2B

The benchmark source/evidence summary is packaged separately from deployment
preparation. No inference was rerun for3H.2B. The optional cloud profile uses a
digest-bearing4B alias so existing model-name fingerprints separate revisions;
its source manifest digest is the same2bfd38a7…114e0 measured above. See
[PHASE_3H_2B.md](PHASE_3H_2B.md) for exact identity and remaining activation gates.
The cloud template preserves batch8/refinement4/retries2 rather than claiming the
batch2 benchmark validated those larger workloads.6GiB is an experimental container
guard with between-request unloading, not a measured shared-stack peak. The blocked
cache-cap probe was not retried. Default local8B and all benchmark results remain
unchanged; Google inference and full16GiB co-hosting are still UNTESTED.
