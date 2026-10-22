# Phase 1I.1 — Real Local Visual Focus

## Outcome and unchanged boundary

Phase 1I.1 replaces the center-only development limitation with one configurable local face detector. The durable `ReframePlanSet` / `ReframeKeyframe` contract and the Phase 1I planner are unchanged. This phase still produces metadata only: it does not render vertical video or burn captions.

## Selection and licensing

MediaPipe Tasks Vision was considered first, but its web package and image inputs are browser-oriented and were not selected for this headless Node worker. ONNX Runtime Node has an official Node binding, prebuilt Windows x64 CPU support, and a stable TypeScript API.

The selected runtime is `onnxruntime-node` 1.30.0, licensed MIT. The only selected model is ONNX Model Zoo **UltraFace RFB-320**, repository revision `6fd293d22b523ec88959f104b8eef5395e3adfbc`, licensed Apache-2.0 by its model card. The pinned weight URL is under that immutable revision. Its size is 1,270,727 bytes and SHA-256 is `34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017`. Apache-2.0 permits commercial use and redistribution subject to its notice/license conditions. The repository does not redistribute the weight; provisioning downloads it into ignored local storage.

Run `pnpm reframe:model:setup`. The script accepts no user URL, verifies the exact SHA-256 before replacing the local file, and stores it at `.models/reframe/version-RFB-320.onnx`. Jobs never download a model. A missing or mismatched file fails explicitly.

## Provider and configuration

`LOCAL_ONNX_FACE` / `ultraface-provider-v1` implements `VisualFocusProvider`. It reports only `FACE`; it performs no identification, embeddings, demographic, age, gender, or emotion inference. The session is initialized lazily once and reused by the worker process.

Configuration:

- `REFRAME_PROVIDER=local-onnx-face` (the safe default remains `local-center-fallback` until the model is provisioned)
- `REFRAME_MODEL_PATH=.models/reframe/version-RFB-320.onnx`
- `REFRAME_MODEL_SHA256` (approved hash above)
- `REFRAME_DETECTION_CONFIDENCE=0.7`
- `REFRAME_MAX_DETECTIONS=10`
- `REFRAME_EXECUTION_PROVIDER=cpu|dml`

CPU is the verified execution provider and mandatory fallback. DirectML is exposed as an official Windows ONNX Runtime option but was not claimed as tested. Provider initialization/inference failures fail the job; they are not misreported as “no detections.” A successful inference with no faces produces an empty observation and uses the existing hold/center-fallback policy.

## Deterministic image path

`ffmpeg-batch-ppm-v1` uses one shell-free, cancellable FFmpeg process for the complete bounded sample set. Sampling remains 500 ms and 241 frames maximum. The `fps` filter starts at clip time zero; returned timestamps use the same integer sequence `min(durationMs - 1, index * intervalMs)`. Each frame is encoded as binary PPM after aspect-preserving resize into a 320×240 black letterbox. Attempt scratch remains private and is removed in `finally`.

`ultraface-rgb-letterbox-nchw-v1` validates the PPM dimensions, converts RGB to NCHW float32, and normalizes each channel with `(value - 127) / 128`. `ultraface-threshold-nms-v1` reads decoded model boxes/scores, rejects non-finite/impossible values, applies confidence 0.7, deterministic IoU NMS at 0.3, and truncates to 10. Letterbox padding is removed before boxes are mapped to normalized source coordinates. Focus is the face-box center; normalized box area is preserved for the existing planner.

The fingerprint includes provider/model/version, approved model SHA, runtime version, extraction/preprocessing/postprocessing versions, confidence threshold, detection cap, execution provider, and all existing Phase 1I planner inputs. The local filesystem path is intentionally excluded.

## Rights-safe verification fixture

Provisioning also prepares an ignored development fixture from NASA/JSC’s public-domain `Alan Bean NASA portrait (S69-38859)`, with source image SHA-256 `e1da7967ceba95884a169011a3b85f180e1022b1e307eb2b702a6581e14f8c2b`. FFmpeg places the portrait on a 640×360 canvas and moves it left-to-right. This validates a real face rather than geometric rectangles. It is not committed. The download is provisioning-only; model execution is fully offline.

Run `pnpm reframe:local:verify` for the opt-in real tests. It provisions the pinned assets, starts PostgreSQL/Redis/MinIO, migrates the database, and executes the Phase 1I integration and provider-fixture suites. They verify checksum/model initialization, batch frame extraction, ten observations, real `FACE_TRACKED` keyframes, horizontal crop movement, containment, two-face candidate output, temporary disappearance/reacquisition, no-face output, portrait input, and durable READY finalization.

## Measured development results (2026-10-06)

- Previous center-only 5 s fixture: 10 FFmpeg processes and approximately 8.9 s for the full queue path (recorded Phase 1I baseline).
- Same-fixture extraction comparison: the old 10-process JPEG loop took 6,589 ms for 10 frames; the new one-process PPM batch took 687 ms for 10 frames. These are single development-host observations, not benchmarks.
- Current batch center-only fixture: one FFmpeg process and approximately 1.45–1.82 s for the full queue path in focused runs.
- Real moving-face durable run: 10 frames, CPU provider, READY with detected face tracking and nine persisted keyframes. The final recorded plan reported 1,038 ms analysis duration and 195 ms provider duration (19.5 ms per sampled frame when cold initialization is amortized across the batch); the focused processor test took approximately 1.25 s end to end.
- A direct cold model load plus one known face inference also succeeded locally. Peak/RSS memory and separate warm-only inference were not captured, so no memory or warm-only figure is claimed.

No-subject center fallback, exact multi-subject selection, temporary loss, scene reset, portrait, square, and edge containment remain covered by deterministic Phase 1I tests. The real fixture matrix covers center/left/right samples, motion, two faces, temporary disappearance, no face, landscape, and portrait inputs. It does not establish production detector recall or crowd behavior.

## Failure and durability behavior

The provider emits bounded canonical observations only. Existing leases, heartbeats, cancellation checks, retry/recovery, duplicate delivery, and PostgreSQL attempt fencing are unchanged. A stale or cancelled worker cannot finalize a plan. Model absence, checksum mismatch, initialization failure, malformed frames/tensors, and inference failure use bounded domain error codes. No model-specific tensor escapes the adapter.

## Limitations

- UltraFace is face-only and can miss back-facing, tiny, occluded, or stylized subjects; it does not detect a person without a visible face.
- CPU is verified; DirectML remains unverified.
- Scene cuts are not inferred by the detector.
- The public-domain portrait-derived fixture matrix is a smoke test, not a quality benchmark. Difficult gameplay, extreme occlusion, and larger-crowd quality require broader future evaluation.
- PPM scratch is intentionally simple and deterministic but can consume about 230 KiB per sample before cleanup.
- No final 9:16 media is produced in this phase.

The truthful status is: **real local visual detection verified** and **smart-crop development pipeline verified**, not production-grade automatic editing.
