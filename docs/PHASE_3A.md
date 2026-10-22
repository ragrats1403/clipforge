# Phase 3A — Non-Destructive Clip Editor and Render Revisions

## Scope

Phase 3A adds an immutable editing layer above a READY `ProjectWorkflowClip`. It does not mutate Phase 1 media, caption, selection, or reframe records. Each saved edit is a `ClipEditRevision` snapshot referencing the clean Phase 1G `RenderedClip`, canonical `CaptionSet`, and canonical `ReframePlanSet`.

Supported edits are bounded trim, caption enable/disable, CLEAN or BOLD_HIGHLIGHT presentation, per-cue text overrides, automatic projected crop, and a normalized manual static crop center. There is no arbitrary timeline, layered media, freeform crop animation, or mutation of source timestamps.

## Versions and fingerprint

- Edit specification: `clip-edit-spec-v1`
- Edit render: `clip-edit-render-v1`
- Output artifact: `EDITED_SOCIAL_VIDEO`
- Durable job: `CLIP_EDIT_RENDERING`

The revision fingerprint covers the workflow clip and complete immutable Phase 1 lineage/fingerprints, clean rendered-clip SHA-256, normalized edit specification, and caption overrides sorted by cue ID. Identical requests reuse the same revision. A revision has at most one canonical `ClipEditRender`.

## Timeline projection

Trim values are relative to the clean rendered clip and must satisfy `0 <= trimStartMs < trimEndMs <= actualDurationMs`. Caption cues overlapping the trim are clamped to the trim interval and shifted so the edited output begins at zero. Canonical transcript words are copied into an in-memory projected timeline; their stored timestamps are never changed.

An unchanged cue retains canonical word lineage and can use word highlighting. A text override keeps the cue timing but intentionally fails the exact word/text match, so presentation falls back to cue-level rendering rather than fabricating word timestamps. Captions may be disabled entirely, in which case FFmpeg receives no subtitle filter.

## Crop projection

`AUTO` interpolates the canonical reframe plan at both trim boundaries, retains interior keyframes, and shifts their timestamps to the edited zero-based timeline. `MANUAL_STATIC` accepts normalized center coordinates in `[0,1]`, derives the largest even 9:16 crop inside the clean source, clamps it to the frame, and uses the same crop for the full output.

## Durable render lifecycle

The API atomically creates `ClipEditRender`, `ProcessingJob`, stage rows, a usage reservation, and an outbox event. PostgreSQL is authoritative; BullMQ is delivery only. The worker uses the established conditional claim, lease, heartbeat, cancellation, recovery, and current-attempt fencing rules. It downloads and hashes the Phase 1G clean clip, projects captions and crop, renders with FFmpeg/libass, validates with FFprobe, stores a deterministic private object, and atomically commits artifact metadata, READY render state, successful job/attempt state, and edit-render usage.

Storage layout:

`workspaces/{workspaceId}/clip-edits/{revisionId}/final.mp4`

The object remains private and is exposed only through a short-lived authorized signed URL.

## Usage accounting

Rendering reserves and settles `EDIT_RENDER_SECONDS`, rounded up from the requested edited duration. Identical render requests reuse the existing render/job and do not reserve or meter twice. Failed and cancelled attempts release active reservations. Successful metering is idempotent by render ID.

## API

- `POST /project-workflow-clips/:clipId/edit-revisions`
- `GET /project-workflow-clips/:clipId/edit-revisions`
- `GET /clip-edit-revisions/:id`
- `POST /clip-edit-revisions/:id/render`
- `GET /clip-edit-revisions/:id/download`

All lookups enforce workspace isolation at the service/data boundary. Rendering requires a verified account when production authentication is enabled.

## Verification

Focused unit coverage verifies schema bounds, deterministic fingerprints, zero-based caption/word projection, immutable source timestamps, fallback behavior, automatic/manual crop projection, captions-off FFmpeg arguments, and rejection of timestamp fields outside the contract.

Focused real-infrastructure integration coverage uses PostgreSQL, MinIO, real FFmpeg/FFprobe/libass, and the durable job state. It verifies immutable/idempotent revision creation, one canonical render/artifact, workspace isolation, signed download, usage metering, manual crop, captions off, duplicate delivery, invalid trim/override rejection, active cancellation, expired-lease recovery, and stale ownership fencing.

Final verification on 2026-10-09 used the local Docker PostgreSQL, Redis/BullMQ, MinIO, and Mailpit stack. The focused Phase 3A suite passed 10/10 tests; the full unit suite passed 117/117; the full integration suite passed 101 tests with 10 explicitly opt-in real-provider tests skipped; and all six browser tests passed. The editor journey exercised clean-media preview, a shortened trim, caption text override, CLEAN presentation, manual static crop, real durable rendering, MP4 download/FFprobe checks, and persisted history after reload. Typecheck, lint, Prisma validation, and the production build passed. A fresh E2E database applied all 17 migrations successfully.

Browser acceptance exposed and fixed three transport-layer defects: explicit Nest injection was missing for the new clip-edit controller/service and for older clip-render/caption controllers reached by the editor, and Prisma `BigInt` media sizes required JSON normalization. No media algorithm or Phase 1 canonical contract changed.

## Known limitations

- The development editor exposes the safe baseline controls and revision history but is not a frame-accurate multitrack UI.
- Preview overlays are intentionally approximate; the verified server render remains authoritative.
- Hard process failure after object upload can leave a noncanonical deterministic object; PostgreSQL canonical state remains unique and a later authoritative retry safely overwrites/reuses the same key.
