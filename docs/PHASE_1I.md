# Phase 1I — Vertical Reframe Planning

## Scope

Phase 1I creates validated crop-plan metadata for a READY Phase 1G `RenderedClip`. It does not mutate the clip or Phase 1H captions.

**NO FINAL VERTICAL VIDEO IS RENDERED IN PHASE 1I.**

**NO CAPTION BURN-IN IS PERFORMED.**

The durable path is API → PostgreSQL plan/job/outbox → BullMQ → leased worker → private clip download → bounded FFmpeg frame sampling → visual-focus provider → validated deterministic planner → atomic keyframe persistence → READY.

## Representation and geometry

`ReframePlanSet` owns one immutable fingerprinted configuration. `ReframeKeyframe` is a piecewise-linear plan: Phase 1J may interpolate crop centers between adjacent timestamps and hold the last keyframe. Keyframes avoid one database row per decoded/sample frame.

Target ratio is the exact rational `9:16`, stored as numerator and denominator. Crop rectangles use integer source pixels; focus uses normalized `[0,1]` coordinates. The largest exact-ratio crop fitting the source is selected with an even scale, making both dimensions even. Crop origins are rounded to even pixels and clamped. Portrait 1080×1920 remains the full frame; landscape, square, and unusual ratios are cropped without stretching. Upscaling is not decided here.

## Provider abstraction and local choice

`VisualFocusProvider` receives bounded analysis-frame descriptors and returns validated observations containing timestamp, optional scene-cut flag, and bounded focus candidates. Provider output never supplies crop rectangles.

The Phase 1I baseline provider is `LOCAL_CENTER_FALLBACK` / `center-fallback-provider-v1`. Phase 1I.1 adds the optional verified `LOCAL_ONNX_FACE` provider without changing the planner contract; see `PHASE_1I_1.md` for the pinned model, licensing, setup, and real-provider results.

The current provider uses CPU and has no GPU requirement. There is no cloud or paid fallback.

## Sampling

Phase 1I used one FFmpeg JPEG extraction per sample. Phase 1I.1 replaces the production path with one bounded FFmpeg process that emits deterministic 320×240 letterboxed PPM analysis frames at the same typed 500 ms interval and 241-frame cap. Frames are never uploaded and attempt scratch is removed in `finally`. Exact source dimensions remain authoritative for crop calculation.

## Focus selection and tracking

Candidates below confidence 0.55 are ignored. Deterministic scoring considers confidence, truthful type priority (face, then person, then generic subject), normalized area when supplied, centrality, and continuity with the previous focus. Stable proximity therefore outweighs small confidence fluctuations between competing subjects.

Focus uses exponential smoothing factor 0.35 plus a maximum normalized speed of 0.8 per second. A dead zone equal to 20% of the crop extent suppresses micro-jitter. Vertical and horizontal coordinates use the same general geometry; landscape sources naturally have little or no vertical freedom.

At a provider-marked hard cut the focus resets immediately and the keyframe is marked `SCENE_RESET`. Missing detections hold the previous focus for 1,500 ms, then move gradually toward center using factor 0.15. A clip with no valid detections reaches READY with `CENTER_FALLBACK`; identical boundary keyframes describe one static segment for the clip duration.

## Compression and limits

Intermediate keyframes are retained on meaningful pixel movement, strategy change, scene cut, or a maximum 2,000 ms gap. Output is capped at 120 keyframes per minute. Compression and tracking are versioned independently.

## Fingerprint and idempotency

The SHA-256 fingerprint includes rendered clip ID/SHA, source dimensions/duration, target rational, analysis/planner/tracking/compression versions, provider/model/version, sampling interval, confidence, smoothing, speed, dead zone, loss behavior, analysis dimension/frame cap, and compression settings. A unique fingerprint and one-to-one job relation reuse identical requests.

## Durability

Stages are `VALIDATE_REFRAME_SOURCE`, `EXTRACT_ANALYSIS_FRAMES`, `ANALYZE_VISUAL_FOCUS`, `BUILD_FOCUS_TRACK`, `BUILD_REFRAME_PLAN`, `PERSIST_REFRAME_PLAN`, and `FINALIZE_REFRAME_PLAN`.

The worker heartbeats through extraction and provider work. Ownership is checked at every stage and before the final transaction. Cancellation aborts active FFmpeg work, marks plan/job/attempt cancelled, and prevents READY. Lease recovery resets all stages and publishes another durable outbox event. Expired attempts remain historical; a stale worker cannot replace keyframes or finalize. Keyframes, metrics, plan status, job, final stage, and attempt become successful atomically.

## API and development visualization

- `POST /rendered-clips/:clipId/reframe-plans`
- `GET /rendered-clips/:clipId/reframe-plans`
- `GET /reframe-plans/:planId`
- `GET /reframe-plans/:planId/keyframes`

Workspace isolation is enforced in the service/data layer. The development console overlays the active crop rectangle and focus/strategy metadata on the existing clean Phase 1G video while it is scrubbed. It does not render another video and offers no manual keyframe editing.

## Development evaluation and limitations

`pnpm reframe:evaluate` covers center, left-to-right motion, both edges, competing subjects, temporary loss, no detection, hard cut, portrait, and square inputs. Metrics are development diagnostics only: edge safety, keyframe count, movement, reset, and fallback behavior.

The initial local provider does not detect real subjects; production plans therefore center-fallback until an explicitly evaluated local detector is selected. Scene cuts currently come from provider observations; no pixel-difference cut detector is enabled. Piecewise-linear interpolation semantics must be implemented by Phase 1J. The planner does not add headroom beyond the provider's focus point, render vertical media, burn captions, or permit manual edits.

## Verification (2026-10-06)

- Focused Phase 1I: 14 passed (10 planner unit tests and 4 real-infrastructure integration tests).
- Full unit suite: 75 passed across 10 files.
- Full integration suite: 62 passed and 5 pre-existing opt-in provider tests skipped across 12 files.
- Real Phase 1I integration used PostgreSQL, Redis/BullMQ, MinIO, and FFmpeg. The 5-second 640×360 synthetic fixture completed its complete queue/sampling/planning path in approximately 8.9 seconds on this development host; this is not a benchmark.
- Development evaluation: 10/10 synthetic scenarios remained inside source bounds; moving focus, hold, scene reset, center fallback, portrait, and square behavior executed successfully.
- Existing database upgrade, Prisma generation/validation, typecheck, lint, and production build passed.
- A fresh database applied all 10 migrations from zero successfully and was then removed.

No opt-in real detector/model test was run because Phase 1I intentionally adds no detector model. The tested local provider is the deterministic CPU center-fallback provider, plus deterministic injected observations for planner quality.
