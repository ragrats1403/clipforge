# Product Specification

> Creator experience note: Phase 3B presents the existing end-to-end workflow through a responsive dark creator workspace, media-first review cards, understandable processing states, and a non-destructive editor UI. Phase 3E adds the explicitly test-mode-only TRIAL, STARTER, CREATOR, and PRO billing foundation; publishing remains unavailable.

## Product goal

Build an independent, production-ready SaaS that turns user-authorized long-form video into reviewable, captioned short clips. The product should reduce time spent finding moments, reframing, captioning, and exporting while keeping a human in control of selection and final output.

The system produces ranking heuristics, not objective predictions of virality. Users must be able to understand why a clip was suggested, preview it, adjust basic presentation, and discard it.

## Target users

- Solo creators repurposing podcasts, interviews, webinars, education, and commentary.
- Streamers and gaming creators seeking reactions, clutches, comedy, conversation, and high-action moments.
- Editors who want a first-pass assistant rather than a replacement timeline editor.
- Small content teams and agencies; collaboration is post-MVP.
- Developers/automation operators; API and MCP access are later phases.

## Primary use cases

1. Upload a long video, wait asynchronously, review ranked clip candidates, render a selected candidate in 9:16 with captions, and download MP4.
2. Re-run analysis with a different content goal without retranscribing unchanged media.
3. Adjust boundaries, crop target, caption style, and title before rendering a new immutable version.
4. Inspect progress and recover from a safely retryable failure.
5. Later: import a supported public URL, collaborate, export other ratios, publish/schedule, and automate through API/MCP.

## Terminology

| Term | Meaning |
|---|---|
| Source asset | Original user-uploaded or legally imported media. |
| Processing job | Durable orchestration record for a source-processing request. |
| Job stage | One bounded, observable pipeline operation and its attempts. |
| Transcript | Versioned normalized speech output for a source asset. |
| Candidate | Suggested time range plus heuristic scores, category, signals, and explanation. |
| Clip project | User-editable intent derived from a candidate or manual range. |
| Clip version | Immutable snapshot of edit settings used for preview/render. |
| Render | A concrete encoded output from one clip version. |
| Reframe track | Time-varying crop/subject decisions, separate from encoded media. |
| Caption track | Timed caption data, independent of visual style and renderer. |
| Credit | Product entitlement unit. Financial and processing costs remain separately measured. |

## Feature inventory

### Ingest and assets

- Resumable authenticated upload, integrity hash, validation, metadata inspection, asset library, deletion, retention status.
- Later: allowlisted URL import with ownership/rights confirmation and source-specific policy enforcement.
- Source duration/size/codec limits, cancellation, duplicate detection, and storage lifecycle policies.

### Understanding and recommendations

- Word-timed transcription, language detection, speaker turns where supported, transcript correction later.
- Multisignal candidate generation: semantic completeness, hooks/payoffs, speech boundaries, pauses, audio energy, laughter/excitement, scene/motion, faces, subject position.
- Explainable heuristic dimensions: hook, context, entertainment, retention, confidence, category, and source signals.
- Ranked, diverse candidates with overlap suppression and configurable duration bounds.
- Title, description, and hashtag suggestions; metadata remains editable and untrusted text.

### Editing and rendering

- Clip preview, boundary trim, caption preset and color, automatic 9:16 reframe, manual crop override later, immutable version history.
- Caption phrase grouping, active-word highlighting, safe zones, font/position configuration, wrapping, punctuation cleanup, emoji-compatible fallback fonts.
- MP4/H.264 + AAC export initially; 1:1 and 16:9 later.
- Browser editor remains intentionally basic through V1; no Premiere-style multitrack timeline.

### Operations and commercial controls

- Job dashboard, stage progress, failure reason, safe retry, cancel, duration metrics, support correlation ID.
- Authentication, workspaces, role authorization, usage events, append-only credit ledger, subscription entitlement checks.
- Later: teams/approvals, social OAuth, scheduling/publishing, API keys, webhooks, MCP.

## Scope by release

### MVP

- Email/social authentication and one personal workspace.
- MP4/MOV/WebM upload using signed multipart URLs; pragmatic initial limit: 5 GB and 3 hours, configurable by plan.
- FFprobe inspection, audio extraction, transcription with word timestamps, transcript normalization.
- Transcript/audio-first candidate analysis and ranked explanations; visual signals are optional behind a feature flag if ready.
- Candidate list and low-cost preview proxy.
- Boundary adjustment, one supplied caption preset family with configurable accent color, automatic portrait reframe with safe center/no-face fallback.
- 9:16 1080x1920 downloadable MP4.
- Durable asynchronous jobs, stage progress, retries, cancellation at stage boundaries, usage reservation/finalization/refund.
- Asset/job dashboard and baseline observability/security.

### V1

- 1:1 and 16:9, multiple caption presets, manual crop keyframes, transcript correction.
- More visual/audio signals, face/active-speaker tracking, candidate feedback, batch render settings.
- Workspace members and basic roles; public REST API and webhook events after internal contracts stabilize.
- Direct supported-URL imports only where legal/technical policy is complete.

### V1.5

- Brand kits, approvals, richer editor controls, title/description/hashtag workflows.
- Gaming analysis profiles and evaluation set; overlays/facecam-aware layouts.
- Provider routing by cost/quality and user-selectable quality tiers.

### V2

- OAuth publishing and scheduling for selected platforms, delivery retries, platform validation.
- Automation rules, API/MCP, service accounts, team usage controls.
- More capable composition layouts without becoming a full NLE.

### Future

- Additional languages/models, live/near-live workflows, enterprise SSO/audit export, marketplace caption templates, advanced gaming event models.

## User journeys

### Upload to download

1. User creates an upload session; API checks entitlement and quota.
2. Client uploads directly to object storage and completes the session with checksum/parts.
3. API creates a processing job and returns immediately.
4. Dashboard subscribes/polls for persisted stage progress.
5. Candidates appear when analysis completes; each shows duration, category, heuristic components, confidence, and reason.
6. User previews a proxy, selects a candidate, adjusts settings, and requests a render.
7. Render completes asynchronously; user receives a short-lived signed download URL.

### Recoverable failure

1. A stage records a stable error code, sanitized message, attempt metadata, and retryability.
2. Transient errors retry with bounded backoff; permanent errors stop without retry loops.
3. User sees the failed stage and can retry from the last valid artifact when safe.
4. Reserved credits are finalized only for billable work per policy; unused reservation is released.

## Edge cases

- No audio, no speech, unsupported codec, corrupted/truncated container, variable frame rate, rotation metadata, HDR, multiple audio tracks, very low resolution.
- Wrong language, overlapping speech, music-only sections, profanity, background TV/audio, long silence, poor timestamps.
- No face, many faces, face leaves frame, screen shares, gameplay with facecam, scene cuts during speech.
- Candidate range outside media duration, insufficient context, duplicate/overlapping candidates, invalid model JSON.
- Duplicate upload/job delivery, worker crash mid-write, provider timeout/rate limit, storage outage, cancellation race.
- Credit reset during job, insufficient balance, deleted workspace/user, retention expiry while processing.
- Browser closes mid-upload, expired multipart session, hash mismatch, user deletes source with dependent renders.

## Success criteria

- At least 95% of the curated MVP fixture set completes end-to-end without manual intervention; all failures have stable codes.
- 100% of completed transcripts pass timestamp monotonicity/bounds validation.
- Duplicate delivery creates no duplicate canonical transcript, candidate set, charge, or rendered asset.
- 9:16 output is exactly 1080x1920, decodable, has synchronized audio, and caption geometry stays within configured safe areas on fixtures.
- P95 API write endpoint latency under normal load is below 500 ms excluding signed-upload initialization; all long work is asynchronous.
- Job progress is persisted and reconstructible after Redis/worker restart.
- Human evaluation baseline is defined before claiming quality: top-5 usefulness, boundary acceptability, and category precision on a versioned set, segmented by content type.
- No cross-workspace object access in automated authorization tests.

## Product unknowns

- Initial supported languages and acceptable word-timestamp accuracy.
- Exact plan quotas, source duration/size limits, retention periods, and refund policy.
- Whether MVP requires diarization or can defer it.
- Browser preview latency target and whether preview uses source proxy or rendered draft.
- User-supplied font licensing and content moderation/DMCA process.
- Gaming launch genres, capture layouts, and labeled training/evaluation data availability.

## Phase 3D social-link policy

Creators may paste YouTube or TikTok links for identification and an official preview, but ClipForge does not download platform media. The product asks the creator to upload an original file they are authorized to use. Optional official provider metadata improves the card without changing that policy. Direct HTTP media remains the only URL-import capability and continues through the hardened Phase 3C boundary.
