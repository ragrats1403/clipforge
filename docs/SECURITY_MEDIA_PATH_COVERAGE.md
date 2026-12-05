# S2D production media-path coverage

2026-11-09 final sprint. This is an implementation inventory, not native security
acceptance. Runtime invariants and evidence live in SECURITY_MEDIA_RUNTIME_INTEGRATION.md.
API/event contracts remain unchanged. No cloud startup or deployment is authorized.

| Operation / application entry | Calling worker/service | Broker contract | Authorization / immutable input | Execution and output validation | Tests | Remaining native proof |
| --- | --- | --- | --- | --- | --- | --- |
| Upload inspection / upload finalization | MediaJobProcessor | v1 probe | Live pinned worker/attempt; INSPECTING asset and finalized object identity; SHA-verified descriptor | Fixed FFprobe, readonly sealed input; strict metadata admission | authorized-probe-broker; isolated-probe-authorization; isolated-derived-flow | Actual target mTLS -> DB -> sealed FD -> XFS/confined FFprobe |
| URL import / project import | UrlImportJobProcessor | Existing v1 probe, import ID before asset creation | Live MEDIA_URL_IMPORT attempt and INSPECTING import; exact workspace/import/attempt/SHA quarantine key, ETag/size binding | Same sealed FFprobe; validate duration/size before canonical storage; delete own quarantine; later ingestion unchanged | import-probe-authorization; isolated-derived-flow URL case; existing URL/DNS/redirect tests | Same native probe with import authorization; actual HTTP transport remains independently tested |
| Proxy | MediaJobProcessor | v2 proxy | Finalized ingestion object and source SHA | Fixed video/audio maps, H.264/AAC profile, output cap; separately confined output probe; duration validation | media_operation_gate; isolated-derived-flow; media-ingestion | Native FFmpeg, quota/cgroup/filesystem/network and cleanup proofs |
| Thumbnail | MediaJobProcessor | v2 thumbnail | Same ingestion lineage; host derives timestamp | Fixed JPEG and bounded scale; probe codec/dimensions/bytes | Same real command and worker flow tests | Native FFmpeg/output probe and quota lifecycle |
| Canonical transcription audio | TranscriptionJobProcessor | v2 audio | READY asset; BUILDING transcript of same asset/workspace/source SHA | Fixed mono 16kHz FLAC; separate output probe, duration/hash | isolated-media-authorization; transcription; media_operation_gate | Native FLAC operation, abort and reclamation |
| Alignment recovery windows | recoverWhisperAlignment | v2 audio-window | Same live transcript/asset; canonical FLAC artifact ID/type/version/source hash; bounded <=30s range | Integer 16kHz sample offsets; canonical FLAC probe and duration | import/derived authorization negatives; isolated-media-authorization window cases; transcription-recovery; real command gate | Native sample window and cancellation |
| Clean selected clip / clip render API | RenderJobProcessor | v2 clip, selection ID | Live rendering set, READY final selections and canonical asset metadata; host range/profile | Fixed accurate trim/scale/audio maps; H.264/AAC probe and duration; render-set/selection artifact keys | rendering; clip-rendering; real command parity/gate; isolated-derived-flow | Native clean clip and result fences |
| Reframe planning / reframe API | ReframeJobProcessor | v2 reframe-frame, sample index | Live reframe set and READY clean-clip artifact/set; exact workspace/asset/SHA/dimensions/duration; DB sampling interval matches operator policy | Fixed fps/letterbox/select -> one 320x240 PPM; bounded size, separate probe, provider's strict PPM parser; per-request cleanup | derived-media-authorization; reframe; real command gate and integrated worker flow | Native frame encode/probe and filesystem restrictions |
| Final composition / composition API | CompositionJobProcessor | v2 composition | Live composition set; shared clean clip, READY caption/reframe sets and transcript lineage; bounded numeric crop timeline | Host serializes existing caption style; quota-owned readonly plan/ASS; fixed crop/1080x1920 encode/fonts; separately probed duration/audio/dimensions | derived-media-authorization; composition-engine; command parity/gate, visible-caption pixel comparison; isolated-derived-flow | Native libass/font reads, resource bounds and output/reclamation |
| Enhanced composition / presentation API | EnhancedCompositionJobProcessor | v2 enhanced-composition | Same lineage plus fixed presentation profile and canonical transcript words | Existing caption presentation serializer; same sealed plan/ASS, closed encoder and validated output | Same command/authorization/worker tests; enhanced-composition integration | Same native composition boundary and word-highlight/caption output |
| Clip edit / immutable revision render API | ClipEditJobProcessor | v2 clip-edit | Live edit render -> immutable revision -> workflow clip/clean artifact/caption/reframe; same workspace/asset; host derives trim/overrides/crop | Existing timeline projection/manual crop helpers; optional sealed ASS; no worker filters/paths; output probe; fenced usage/credit transaction | clip-edit; derived-media-authorization; parity/gate; real flow, duplicate accounting, stale publication/resume | Native trim/manual/auto crop, captions on/off, cancellation and result fences |
| Derived output inspection | NativeMediaExecutor.probeOutput | Private host derivedProbe CLI, never a worker-selected path | Host-owned descriptor with actual output SHA; fresh operation ID | Same fixed confined FFprobe with mov/flac/jpeg/ppm whitelist | authorized-media-broker mutation/path negatives; real output probes | Native output descriptor sealing and restrictions |
| Binary readiness/version | assertMediaTools and version records | Exact -version only | Operator-configured binary; no media argument | Production process runner rejects all other direct media execution; executor image ID stored for isolated results | media-process; runtime-package-exports; production startup | Target image/source/entrypoint and kernel self-tests |

The audit covers actual call sites in media-services.ts, url-import-services.ts,
transcription-services.ts, transcription-alignment.ts, render-services.ts,
reframe-services.ts, composition-services.ts, enhanced-composition-services.ts and
clip-edit-services.ts; shared helpers in video-engine; the native Python compiler
and executor. No API handler runs media processing. `main.ts` supplies the one
authenticated broker to every production caller. Compatibility helpers and
injected test tools are not an unrestricted production fallback: the shared
process runner rejects direct production decoding, and startup fails if broker
configuration/readiness is unavailable. Worker requests cannot provide input or
output paths, argv, filters, captions, fonts or encoder settings.

Faster-Whisper is an existing separate provider: it consumes canonical FLAC through
its private provider interface and performs library decoding/inference, not a
worker FFmpeg/FFprobe subprocess. Its service containment and real inference
performance remain separate cloud E2E prerequisites; this matrix does not claim
the provider library runs under this host broker's Landlock/XFS policy. ONNX focus
inference consumes fixed validated PPM and an operator-checksummed model; no
uploaded model or FFmpeg subprocess is involved. These distinctions preserve the
selected inference architecture rather than silently moving model execution.

All media publication uses attempt-scoped immutable keys. Final render/edit/
composition/reframe transactions conditionally lock the still-live current job
before committing. Unreferenced attempt outputs are deleted only after a bounded
DB reference check; unknown DB state retains data for existing retention. Broker
temporary outputs are removed after hash-verified worker materialization. Quota,
watchdog, container-removal and kernel reclamation failures remain fail-closed.

Native project IDs are deliberately monotonic within an operator-reserved range.
No automatic project-ID recycling is claimed. Exhaustion denies admission; a
quarantined record denies new work even if another ID is numerically available.
The native plan proves zero counters and denial of unsafe admission, not an
unimplemented recycling algorithm. Changing this ownership model requires an
explicitly reviewed generation/reclamation design; it is not needed to expose a
new unprotected media path. The prepared fixture's count stays within its 64 IDs.

Tests must keep their scopes separate: actual local Docker commands/processes,
actual PostgreSQL/S3/mTLS/worker behavior, injected executor failures, unit mocks,
and NOT_RUN target-native enforcement. See the current checkpoint for exact
executed counts and external machine-readable receipts. Production startup tests
leave the selected Qwen3:8B/Faster-Whisper endpoints idle; they are not inference
or browser-facing storage acceptance. Stripe TEST remote acceptance also needs
its own authorized credentials/session and is not implied by mocked billing tests.
