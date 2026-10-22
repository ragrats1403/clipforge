# Phase 1J — Final Vertical Composition

## Outcome

Phase 1J derives one canonical social-video MP4 from three immutable READY inputs: a Phase 1G `RenderedClip`, its Phase 1H `CaptionSet`, and its Phase 1I `ReframePlanSet`. It never changes those inputs. Work follows the existing PostgreSQL job/outbox → BullMQ → leased worker path.

## Contract and lineage

`FinalCompositionSet` is the idempotent request/lineage record. `FinalRenderedVideo` is the verified result and references the private `FINAL_SOCIAL_VIDEO` artifact. All three inputs must belong to the same rendered clip and workspace, be READY, and have matching clip-local durations. The SHA-256 fingerprint includes the rendered clip identity/hash, caption identity/fingerprint/hash, reframe identity/fingerprint, render profile, and all composition/version constants.

Versions are `final-composition-v1`, `vertical-social-1080x1920-v1`, `piecewise-linear-even-v1`, and `safe-bottom-ass-v1`. A behavior-changing future implementation must introduce new versions instead of changing historical meaning.

## Composition behavior

The worker downloads the canonical Phase 1G MP4 and verifies its SHA-256. Reframe keyframes are interpreted on the clip-local timeline. Crop X/Y are piecewise-linearly interpolated, held at the first/last values outside the keyed range, rounded to the nearest even pixel, and clamped inside source bounds. Phase 1I v1 supplies a constant even 9:16 crop size.

Caption cues come from canonical `CaptionCue` rows, not from reparsing WebVTT. A deterministic scratch ASS document uses clip-local cue times, escaped Unicode text, explicit wrapping, white bold 72px Arial text, black outline, centered bottom alignment, and 300px bottom margin. Empty cue sets produce a valid header and therefore an uncaptioned video. The ASS file is ephemeral and caption text is never interpolated into the filter graph.

One FFmpeg process performs dynamic crop, 1080×1920 Lanczos scale, ASS/libass burn-in, H.264 encoding (`libx264`, CRF 21, `fast`, `yuv420p`), optional AAC audio (48 kHz, 160 kbit/s), metadata removal, and fast-start relocation. Sources without audio remain without audio; silence is not synthesized.

## Validation and atomicity

Before rendering, the worker validates workspace/clip lineage, READY states, timeline equality, cue ordering/ranges, and keyframe ordering/bounds. After rendering, FFprobe must report MP4, exactly one H.264 1080×1920 yuv420p video stream, expected audio presence (AAC when present), positive bounded size, and duration within 250 ms. The object is stored at `workspaces/{workspaceId}/final-compositions/{compositionSetId}/final.mp4`; SHA-256 is calculated independently of ETag.

`FinalCompositionSet` becomes READY only in the same PostgreSQL transaction that creates the canonical artifact metadata and `FinalRenderedVideo`, completes the stage/job, and succeeds the owning attempt. Failed or partial work stays non-READY.

## Durability

Stages are `VALIDATE_INPUTS`, `PREPARE_SOURCE`, `BUILD_COMPOSITION_PLAN`, `RENDER_FINAL_VIDEO`, `VERIFY_FINAL_VIDEO`, `PERSIST_FINAL_ARTIFACT`, and `FINALIZE_COMPOSITION`. Claim, heartbeat, cancellation, retries, expired-lease recovery, and finalization use the existing attempt ID/worker lease as the PostgreSQL fencing token. A stale worker cannot finalize. The unique fingerprint, one job per set, deterministic object key, artifact uniqueness, and one video per set make duplicate requests/deliveries safe.

## API and development UI

- `POST /rendered-clips/:clipId/final-compositions` with `captionSetId` and `reframePlanSetId`
- `GET /rendered-clips/:clipId/final-compositions`
- `GET /final-compositions/:id`
- `GET /final-compositions/:id/download`

All access is workspace-scoped. Downloads use short-lived signed URLs; objects are not public. The development console can start, refresh, preview, and download final compositions after captions and reframing are READY.

## Verified local prerequisite and limitations

The installed FFmpeg exposes libass-backed `ass` and `subtitles` filters, and the host supplies Arial. Font availability remains a deployment prerequisite and should be packaged explicitly in a production image. This phase has fixed cue-level styling only. It does not implement karaoke highlighting, style editing, smart face tracking beyond the supplied plan, publishing, overlays, or translated captions.

## Verification record (2026-10-07)

- Existing development database: the Phase 1J forward migration applied successfully.
- Fresh `clip_phase1j_fresh` PostgreSQL database: all 11 migrations applied from zero successfully; the temporary database was then removed.
- Unit suite: 85 passed, 0 failed.
- Integration suite: 63 passed, 0 failed, 10 opt-in provider tests skipped. The Phase 1J real-media test executed (not skipped) against installed FFmpeg/libass and produced a verified 1080×1920 H.264/AAC MP4.
- Typecheck, lint, Prisma validation, and all package/application builds passed.

## Phase 1J.1 durability closure (2026-10-07)

`tests/integration/final-composition-durability.test.ts` now exercises Phase 1J specifically against real PostgreSQL, Redis/BullMQ, MinIO, FFmpeg, FFprobe, and libass:

- Identical API requests reused the same fingerprint, `FinalCompositionSet`, and `ProcessingJob`.
- Duplicate BullMQ delivery did not create another owning attempt or canonical row.
- Cancellation while a paced real FFmpeg process was active terminated processing, cleaned scratch space, and left no final video or artifact.
- Expired-attempt reconciliation preserved the failed attempt, created a durable outbox event, delivered it through BullMQ, and allowed a second leased worker to complete.
- A stale worker that had already rendered a valid file was rejected before upload/finalization after ownership moved to a recovered attempt.
- Recovery converged to one composition set, one final video, and one canonical `FINAL_SOCIAL_VIDEO` artifact.
- Missing rendered clips, non-READY render sets, missing caption/reframe sets, and BUILDING/FAILED/CANCELLED caption or reframe inputs were rejected without output.
- Same-workspace and cross-workspace caption/reframe lineage permutations were rejected.
- A real durable video-only job produced H.264 1080×1920 yuv420p output with no audio stream.
- A real durable zero-cue job produced valid output and preserved source AAC audio without synthetic captions.
- READY assertions verified atomic video/artifact lineage, MinIO existence and size, downloaded-byte SHA-256, FFprobe metadata, duration tolerance, signed download resolution, and workspace isolation.

The cancellation test uses a test-only `CompositionTools` injection to add FFmpeg input pacing so cancellation timing is deterministic. The stale-finalization test pauses after a real FFmpeg render and before the next fenced stage. These hooks are constructor dependencies used only by tests and expose no production API or environment control.

No production correctness defect was found and no Phase 1J.1 production or schema change was required. The one failed development run was a harness issue: a manually executed recovered worker was not heartbeating while using an intentionally two-second test lease. Giving that manually driven attempt a test-local lease long enough for its real encode corrected the experiment without changing application behavior.

Final verification after adding the durability suite: 85 unit tests passed; 71 integration tests passed and 10 explicitly opt-in provider tests skipped; all nine Phase 1J-specific tests passed (eight durability tests plus the separate real-media test). Typecheck, lint, Prisma validation, and build passed. Phase 1J now satisfies its documented acceptance gate and is READY for use by a later phase.
