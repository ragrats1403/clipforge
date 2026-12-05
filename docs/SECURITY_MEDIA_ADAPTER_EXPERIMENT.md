# S2D upload probe integration experiment — PARTIAL

Continuation on 2026-11-01: see [recovered state, implementation and validation](SECURITY_MEDIA_INTEGRATION_CONTINUATION.md).
The identity contract is now callable from ingestion through an injected broker;
a database-authorized broker service core stages and verifies finalized objects.
There is still no production peer-authenticated transport/native executor composition.
Default production proxy and thumbnail execution also fail closed, including resumed
jobs that skip inspection. Isolation unavailability marks an asset FAILED rather than
rejecting it as invalid customer media. Do not deploy this tree.

The existing staged P1/P2/P3 prototypes were preserved; no adapter had been implemented at continuation. Read P3 acceptance, P2 and prototype operation contracts, video-engine probe implementation and worker media-services. The prototype broker supports only a fixed synthetic input; no production sealed-asset resolver, authenticated transport or configured production quota policy exists.

Added packages/video-engine/src/isolated-probe.ts: strict identity-only probe contract, fixed operation, no paths/executables/arguments, bounded output, deadline/cancellation and sanitized failures. Existing parseFfprobeJson supplies MediaProbe. Identity fields are claims requiring independent broker authorization; this client does not establish workspace authorization. Abort bounds caller waiting but cannot prove remote process termination without a real broker/watchdog.

Changed workers/jobs/src/media-services.ts default upload probe to reject production execution with MEDIA_ISOLATION_UNAVAILABLE before unrestricted FFprobe. Development remains unchanged. Injected MediaToolchain is trusted internal test composition; production main supplies none. No real broker is wired: production uploads are deliberately unavailable at probing in this experimental tree. Do not deploy it. Proxy and thumbnail operations are not isolated by this change. Durable state machines/artifact logic unchanged.

Tests: isolated-probe 8, media 5, media-process 21: 34 passed. Video-engine typecheck and targeted ESLint passed. Worker typecheck and Gitleaks results recorded in execution output. No database integration, Docker sandbox or live FFprobe-through-broker test ran; mock success is contract evidence only. Production fallback guard lacks direct runtime regression coverage and is a remaining gap.

Invocation inventory inspected: packages/video-engine/src/index.ts (FFprobe and FFmpeg helpers), workers/jobs/src/media-services.ts (uploaded source), url-import-services.ts (imported source), transcription-services.ts (source extraction), render-services.ts, composition-services.ts, enhanced-composition-services.ts, clip-edit-services.ts (derived media verification/rendering). These remaining paths still require isolation. This inventory is not a claim that every helper invocation was exhaustively audited.

Files modified: packages/video-engine/src/isolated-probe.ts; workers/jobs/src/media-services.ts; tests/unit/isolated-probe.test.ts; this report. Prior index and unrelated changes preserved. No commits, pushes or cloud operations.

Classification PARTIAL: safe contract layer and fail-closed upload boundary only. Missing production host capabilities prevent end-to-end acceptance. Stronger-model review should focus on broker authorization, immutable input sealing, cancellation acknowledgment and the production composition seam; model identity alone establishes no correctness. Overall S2D production milestone remains incomplete.
