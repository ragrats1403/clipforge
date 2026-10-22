# Acceptance Tests

These criteria are measurable release gates, not claims that tests currently pass. Fixture media must be synthetic or rights-cleared and small enough for CI; larger performance fixtures live in controlled artifact storage.

## Test levels

- Unit: state machines, schemas, scoring, caption grouping, crop smoothing, policy and cost math.
- Integration: real PostgreSQL/Redis/MinIO and pinned FFmpeg; providers mocked through contract-faithful adapters unless a gated provider test is explicitly run.
- Pipeline fixture: deterministic media outputs and invariants.
- E2E: browser/API happy and failure journeys.
- AI eval: versioned datasets/labels and threshold report, separate from deterministic CI.
- Security/load/chaos: gated release suites in isolated environments.

## Upload and asset acceptance

Given an authorized user and valid supported MP4:

- Upload initialization returns a unique asset/session and only permits the declared workspace/object/size envelope.
- Interrupted multipart upload resumes without retransmitting confirmed parts.
- Completion verifies part manifest, size and checksum; exact duplicate completion returns the same asset outcome.
- Asset transitions only through valid states and becomes `READY` only after validation/inspection policy succeeds.
- Another workspace receives `404` or policy-safe denial for metadata, upload completion, signing, deletion, and job creation.

Given invalid input:

- MIME/extension/magic mismatch, corrupt/truncated file, unsupported codec/container, zero-byte file, and configured size/duration excess fail with stable distinct codes.
- Filenames containing traversal/control/shell/HTML characters never alter paths/commands/UI and are safely displayed/downloaded.
- Abandoned multipart uploads and their database sessions expire within configured retention tolerance.

## Inspection and normalization

- FFprobe metadata matches fixture ground truth within tolerances: duration ±100 ms or one frame (whichever greater), exact display dimensions/rotation, expected stream count/codecs.
- VFR, rotation metadata, multiple audio streams, no-audio, no-video, and timestamp-discontinuity fixtures have defined results.
- A media process exceeding CPU/memory/disk/time policy is terminated, classified, and cannot reach network or files outside its scratch/input/output grants.
- Duplicate stage delivery produces one canonical metadata/normalized/audio artifact.
- Killing a worker during output write leaves no ready partial artifact; retry starts from a clean attempt and succeeds or fails consistently.

## Job orchestration

- Job/stage transitions outside the allowed state machine are rejected atomically.
- API and worker restart preserves status/progress/history; Redis loss can be reconciled from PostgreSQL/outbox without duplicating canonical results.
- Every running attempt updates a lease/heartbeat; expired attempts reconcile according to stage retry policy.
- Transient failure retries no more than configured attempts with backoff/jitter; permanent failure never loops.
- Cancellation of queued work reaches `CANCELLED` without execution. Running FFmpeg cancellation terminates the process tree, cleans temp data, and reaches a terminal state within the agreed operational timeout.
- Overall progress is monotonic within an attempt and never reaches 100 before verified output and credit finalization/release.

## Transcription

- Valid speech produces at least one segment/word, detected/configured language, and ordered timestamps satisfying `0 <= start < end <= mediaDuration`.
- Words are ordered; segment/word containment and overlap policies pass invariant tests.
- Chunked transcription does not duplicate overlap text and maintains boundary timing within the accepted provider/fixture tolerance.
- No-audio and no-speech fail distinctly; unsupported language and provider timeout/rate limit are classified correctly.
- Malformed provider responses (missing words, NaN/negative/out-of-range/nonmonotonic times, oversized text) fail validation and never become `READY`.
- Same transcription fingerprint under duplicate delivery creates one canonical transcript and at most one finalized charge.

## AI candidates

- Valid fixture transcript produces a CandidateSet or a valid empty result; infrastructure failure is not misreported as no candidates.
- Every persisted candidate has bounded range/duration, valid category, scores/confidence in `[0,1]`, bounded title/reason, and at least one existing overlapping evidence reference when required by profile.
- Invalid JSON, extra properties, fabricated timestamps/evidence, context overflow, timeout, and prompt-injection content fail or degrade exactly per policy without executing tools/URLs/commands.
- Ranking is deterministic for a fixed feature bundle/algorithm/config and records its version.
- Overlap suppression meets configured maximum IoU except when diversity policy explicitly permits it; no duplicate candidate IDs/ranks.
- UI labels components as heuristics and does not claim objective virality probability.
- AI evaluation report includes top-K useful rate, boundary acceptability, category metrics, duplicate rate, grounding, cost, and latency by content slice; release thresholds are filled and approved before launch.

## Clip editing and versioning

- Selecting a candidate creates a ClipProject and immutable version preserving source/candidate lineage.
- Boundary/caption/crop/settings changes create a new sequential ClipVersion; old versions and their renders do not mutate.
- Invalid range, range beyond source, unsupported aspect/profile, and unauthorized style are rejected with field-level errors.
- Concurrent edits resolve through explicit optimistic version conflict, not last-write data loss.

## Reframing

- For a single-face fixture, the selected face bounding box remains fully within the configured subject-safe area for at least the agreed frame percentage.
- Crop rectangles always stay within source bounds, meet target aspect ratio within pixel tolerance, and never expose invalid dimensions.
- Crop velocity/acceleration and scene-switch behavior stay below configured jitter thresholds; hard scene cuts may reset immediately.
- Multi-speaker fixture does not switch focus more often than hysteresis policy permits.
- No-face/tracker-loss fixture uses the declared stable fallback and records it; no random pan occurs.
- Manual override wins over automatic tracking for its time range and interpolates without discontinuity beyond threshold.

## Captions

- Caption tokens preserve word timing within the configured tolerance and active-word highlighting selects no more than the permitted simultaneous words.
- Layout never exceeds configured frame/safe boundaries on representative short/long words, two lines, punctuation, emoji, CJK, and supported RTL fixtures.
- Missing glyph invokes declared fallback or fails validation; it never renders invisible text as success.
- Restyling the same CaptionTrack requires no retranscription and leaves caption data unchanged.
- Caption data contract contains no renderer-specific executable code.

## Rendering and delivery

Given a selected valid clip:

- Render runs asynchronously and outputs one canonical asset for a render fingerprint under duplicate queue delivery.
- MVP output is exactly 1080x1920, MP4 with supported H.264 video and AAC audio profiles, expected frame rate policy, and duration within ±100 ms or one frame of the RenderPlan.
- FFprobe can parse output; decode sampling includes first/middle/last frames; output has nonzero video and expected audio.
- A/V sync error stays within the approved tolerance on fixtures.
- Captions remain within frame/safe boundaries and reframe meets its acceptance metrics.
- Signed download requires workspace authorization to mint, is bound to exact object/disposition, expires within configured tolerance, and can be refreshed by an authorized user.
- Render crash/node eviction/storage outage retries safely; invalid plan/output fails without exposing partial media.

## Usage, credits, and cost

- Job creation reserves quoted credits transactionally or fails before enqueue when balance is insufficient.
- Success finalizes exactly once; pre-bill cancellation releases; defined failure policy refunds/releases; duplicate events do not alter net balance.
- Concurrent reservations cannot make available balance negative.
- Sum/reconciliation of ledger entries equals displayed balance; UsageEvents separately record provider tokens/seconds/compute/storage.
- Source-duration, concurrency, retry, provider-spend, and workspace quota limits reject or pause work before unbounded cost.

## Security

- Authorization matrix covers every role/resource/action and all cross-workspace cases.
- Upload/object/media sandbox tests meet the gates in `SECURITY.md`.
- When URL import is enabled, SSRF suite blocks private/loopback/link-local/metadata/reserved IPv4/IPv6, redirects to blocked targets, DNS rebinding, encoded IPs, userinfo, non-HTTPS schemes, excess redirects/bytes/time.
- Logs/traces/errors contain no bearer/session/OAuth/API secrets, signed query strings, raw transcript, or raw provider response.
- CSRF/CORS/CSP/cookie controls pass automated checks; webhook signatures and replay windows pass when introduced.
- Dependency/container/IaC scan meets release severity policy.

## UI and accessibility

- E2E covers sign-in, upload/resume, progress, candidate review, preview, edit, render, download, cancel, safe retry, no-candidate, and each user-actionable failure.
- Keyboard-only users can complete the MVP flow; focus order/visible focus/dialog behavior are valid; labels/errors/progress have accessible semantics.
- Color contrast meets WCAG 2.2 AA for core flows; caption style preview does not rely only on color.
- Browser refresh/network interruption does not lose server-confirmed state.

## Failure and chaos scenarios

- Database transient failure, Redis restart/loss, object-storage timeout, provider 429/5xx, expired worker lease, disk full, OOM, renderer crash, API restart, duplicate/out-of-order outbox delivery, and cleanup crash each have deterministic expected state and recovery.
- No scenario may leave a job permanently `RUNNING` without an active lease beyond reconciliation tolerance.
- No failure may expose cross-tenant media, double-charge, double-publish, or mark an unverified output ready.
- Backup restore exercise recovers database references and documented object-storage consistency point; irrecoverable gaps are detected and reported.

## MVP release gate placeholders

Before Phase 6 completion, product/engineering must assign numeric targets for: availability/SLO, max time-to-first-candidate by source-minute bands, max render real-time factor, caption timing tolerance, reframe subject coverage/jitter, AI top-K usefulness, provider cost/source minute, total cost/completed source minute, retention deletion completion, and worker reconciliation time. A blank target is an open decision, not a passing result.


## Phase 1G — final clip media

- Given a READY selection and source, one durable render job produces one verified private MP4 per selection.
- A non-keyframe-aligned requested range is decode-and-encode trimmed and its probed duration remains within configured tolerance.
- Output video is H.264/yuv420p with even bounded dimensions; source audio becomes AAC and an audio-less source remains valid.
- Source SHA mismatch, out-of-bounds ranges, invalid codecs, oversized/empty output, probe failure, timeout, and cancellation never expose a READY render set.
- Duplicate delivery and retry reuse deterministic object keys and unique metadata rows.
- Expired attempts are fenced and recovered through the outbox; cancellation wins and retry count is bounded.
- Cross-workspace reads and download capabilities return not found; authorized downloads use expiring signed URLs.
# Phase 1H caption timeline acceptance

- A READY rendered clip with word timestamps produces ordered clip-local cues and a strictly validated private WebVTT.
- Words crossing start/end boundaries are clamped; source transcript timing remains unchanged.
- Empty overlap produces a valid zero-cue WebVTT.
- Duplicate requests and queue delivery retain one canonical caption set, job, artifact, and cue sequence.
- Non-READY render lineage and unavailable word-timed transcripts are rejected.
- Malformed artifacts cannot transition the caption set to READY.
- Cancellation, lease recovery, attempt limits, and stale-worker fencing use the shared durable job rules.
- Workspace B cannot read workspace A caption metadata, cues, or signed download grants.

# Phase 1I reframe-plan acceptance

- READY clips create fingerprinted 9:16 plans through the durable outbox/BullMQ worker path.
- Landscape, square, portrait, and edge focus produce exact-ratio even rectangles wholly inside source bounds.
- Center fallback succeeds without detections; movement is speed-limited; jitter is dead-zoned; brief loss holds; hard cuts reset.
- Competing detections use deterministic continuity-aware selection.
- Duplicate requests/delivery retain one plan and job.
- Cancellation, expired-lease recovery, bounded attempts, and stale-worker fencing preserve atomic READY state.
- Workspace isolation prevents cross-workspace plan and keyframe reads.
- Phase 1G MP4 and Phase 1H caption data remain unchanged.

# Phase 1J

- Identical READY input lineage creates one `FinalCompositionSet`, one job, and one canonical artifact.
- Dynamic crop coordinates interpolate on the clip-local timeline, round to even pixels, and remain in bounds.
- Web-safe cue-level captions, Unicode, punctuation, wrapping, and empty cue sets serialize deterministically to scratch ASS.
- Real FFmpeg/libass output is 1080×1920 H.264 yuv420p MP4, retains AAC only when source audio exists, and remains within duration tolerance.
- Wrong workspace or cross-clip caption/reframe lineage is not observable/accepted.
- Cancellation, duplicate delivery, expired-lease recovery, and stale-worker fencing preserve the existing durable job guarantees.
- Existing and zero-state migrations apply without editing old migrations.

# Phase 1K

- CLEAN and BOLD_HIGHLIGHT derive directly from the clean Phase 1G clip while Phase 1J remains unchanged.
- Canonical words map by explicit cue lineage, clamp to clip-local bounds, preserve genuine gaps, and select the latest-start containing word when provider intervals overlap.
- Missing or mismatched word lineage falls back to cue-level rendering without fabricated word times.
- Balanced layout preserves order/source association, uses no more than two lines where a legal split exists, and applies bounded font/safe-area rules.
- Transcript braces, backslashes, newlines, punctuation, Unicode, and ASS-like text serialize as literal data rather than override commands.
- Real FFmpeg/libass output combines moving crop and active word changes in one 1080×1920 H.264/yuv420p encode; AAC exists iff source audio exists.
- Zero-cue and video-only sources succeed without synthetic captions or audio.
- Duplicate request/delivery, cancellation, recovery, stale-worker fencing, canonical artifact uniqueness, signed download, SHA-256, and workspace isolation pass through the distinct durable enhanced-composition path.
- Existing and zero-state migrations apply without editing the prior 11 migrations.

# Phase 2A

- A workspace member can create a project, attach exactly one owned source, and start one fingerprinted `project-workflow-v1` run.
- Reconciliation advances only from READY authoritative Phase 1 resources and creates downstream work through existing service/job/outbox contracts.
- Caption and reframe jobs fan out independently for every rendered clip; enhanced composition waits for both.
- Duplicate starts/reconciliation reuse one run and canonical Phase 1 resources.
- A run completes only when every tracked clip has a READY enhanced composition with canonical video lineage.
- Failed work records the failing product stage and delegates retry to the existing bounded `ProcessingJob` mechanism.
- Workflow cancellation delegates to active jobs; stale workers remain fenced by Phase 1 ownership rules.
- Workspace B cannot read, mutate, retry, cancel, review, or mint download URLs for workspace A projects.
- Browser/API restart does not lose confirmed workflow progress because the coordinator reconstructs it from PostgreSQL.
# Phase 3A non-destructive edit acceptance

- Saving an identical edit reuses its immutable fingerprinted revision; a different normalized edit creates a new revision number.
- Trim values are bounded by the clean Phase 1G clip and projected captions/crop begin at zero without changing canonical transcript timestamps.
- Caption text overrides retain cue timing and fall back from word highlighting when canonical word/text correspondence no longer exists.
- AUTO crop projects canonical keyframes; MANUAL_STATIC produces a clamped even 9:16 crop; captions may be disabled without a subtitle filter.
- A real durable edit job produces one private 1080×1920 H.264 derivative, one canonical `EDITED_SOCIAL_VIDEO` artifact, matching SHA-256, and an authorized signed URL.
- Duplicate request/delivery, cancellation, lease recovery, stale ownership, quota reservation/metering, and workspace isolation retain the established durability guarantees.
