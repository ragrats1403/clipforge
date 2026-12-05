# S2C-1 bounded offline creator-preview diagnosis

Date: 2026-10-29 (Asia/Shanghai).
**Classification: CONFIRMED_BROWSER_CODEC_LIMITATION.**

The exact bundled Chromium headless shell used by the failed gate cannot decode
the captured artifact's H.264/AAC codec identifiers in this environment. The same
complete media bytes parse/decode without errors and play in the already-installed
Google Chrome. No application source correction is justified by this particular
failure. This is not a completed creator-journey or full browser-gate pass.

Approved local commit remains `4ddea2681d97a57210d490cc0f16752723a2e1ba`.
No commit, amendment, push, dependency/browser download, application rerun,
upload, new processing job, transcode, rendering, Stripe or cloud operation was
performed. Original 18 uncommitted paths retain their inventory hashes. This new
report is uncommitted. Remote-tracking main remains
`5e92e7cd065fe11bdc1c87f9cfd75f90975eafd3`; no network Git query was needed in
this offline-first task, and no push was attempted.

## Evidence preservation

Original trace, original gate report, test result and sanitized failure receipt
were inventoried by size/SHA-256 before extraction/analysis and rechecked afterward.
They were not modified. The captured body was extracted to a **new ignored file**;
the original ZIP entry remains unchanged. Full original inventory is retained at
`.deploy-test-s2c1-preview-diagnosis/evidence-inventory.json` and summarized below.
No signed media URL, authenticator secret, reset token or credential is reproduced
in this report. Raw private test traces remain ignored and local.

## Complete response and MP4 identity

Exactly one media response was captured. Its body covers the complete object,
not merely an unknown subset of a larger MP4:

| Observation | Value |
|---|---|
| Request | GET, Range `bytes=0-` |
| Status | 206 Partial Content |
| Content-Type | video/mp4 |
| Content-Range | bytes 0-435962/435963 |
| Content-Length | 435963 |
| Actual captured body | 435963 bytes |
| Coverage | Start 0, inclusive end 435962, total 435963: entire object |
| Accept-Ranges | bytes |
| Content-Encoding | Absent; no encoded/unencoded offset ambiguity observed |
| Cache-Control | Absent in captured response |
| Redirect | No redirect recorded for the captured media response |
| ETag | `2a68a746bb71a7553f9e30fa451d6c39` |
| Body/ETag comparison | Body MD5 equals observed ETag; corroboration only, not a cryptographic authenticity/WORM claim |
| Body SHA-256 | `98da266f2923320098ecd907306194541bdb0efcf388688cc444f6b6461a0245` |
| Trace body entry | resources/b415e921b752b9d4dededab1a1f84dc5bf90ad67.mp4 |

There are no additional media ranges to stitch. The response was delivered through
the authenticated application's existing signed-URL grant; the diagnostic never
reused, changed or weakened that signed access. Access-Control-Allow-Origin was
absent; the inspected video element has no crossorigin setting, and ordinary
cross-origin video display does not itself require canvas-style CORS permission.
The original full application was not replayed in Chrome, so no broader signed
media/browser contract is claimed verified by this diagnosis.

## Media parsing and bounded decode

FFprobe exited 0 with empty stderr using:

`ffprobe -v error -show_format -show_streams -count_frames -of json <captured-preview.mp4>`

| Field | Video | Audio |
|---|---|---|
| Codec / tag | H.264 / avc1 | AAC / mp4a |
| Profile / level | High / 40 (Level 4.0) | LC; no level reported |
| Exact RFC 6381 identifier | avc1.640028 | mp4a.40.2 |
| Pixel format | yuv420p, 8-bit 4:2:0 | — |
| Dimensions / rate | 1080×1920, 24/1 fps | 48000 Hz, mono |
| Duration | 1.833333 s | 1.800000 s |
| Reported frame count | 44 | 86 |
| Read/decoded frame count | 44 | 85 |
| Bit rate | 1764240 bit/s | 127172 bit/s |
| Decoder initialization bytes | avcC extradata 48 bytes | AudioSpecificConfig extradata 5 bytes |

The H.264 identifier was derived from the actual avcC profile/compatibility/level
bytes, not guessed from filename. AAC-LC maps to MPEG-4 audio object type 2.
Audio container/read frame counts are recorded as reported; their difference is
not treated as corruption in the absence of a parsing/decoding error.

Container: mov/mp4, major brand isom, compatible isom/iso2/avc1/mp41, total duration
1.833333 s, size 435963. Complete top-level box walk:

| Box | Offset | Bytes |
|---|---:|---:|
| ftyp | 0 | 32 |
| moov | 32 | 2657 |
| free | 2689 | 8 |
| mdat | 2697 | 433266 |

All box extents fit exactly within the file. Initialization metadata is before
media data (fast-start layout), with no missing fragment/init segment indicated.

Exactly **one** FFmpeg decode validation was executed:

`ffmpeg -nostdin -v error -xerror -threads 1 -protocol_whitelist file -i <captured-preview.mp4> -map 0:v:0 -map 0:a:0? -f null -`

It decoded to the null sink, with no encoded/media output: exit **0**, **0.978 s**,
empty stderr, within a 20-second subprocess limit. FFmpeg/FFprobe local version
9.0.2 (Gyan Windows build). This proves the captured streams are decodable by that
FFmpeg build; it does not certify every browser/decoder or every future artifact.

## One isolated playback probe, two existing binaries

After complete-body parsing and decoding, a browser probe was necessary to
distinguish runtime codec availability from application behavior. Exactly one
orchestrated probe was run, with one playback attempt per permitted binary, a
60-second overall limit and an 8-second playback bound per browser. It completed
without hitting those limits. No retry or third browser was used.

The exact extracted bytes were served on an ephemeral **127.0.0.1-only** HTTP
fixture with range support. Both browsers requested bytes=0- and received 206,
bytes 0-435962/435963, 435963 bytes from the identical SHA-256 source. Fresh
isolated profiles/contexts were used; non-fixture page requests were blocked,
background networking/component updates disabled. Existing user browser profiles
were not accessed. Fixture server, contexts and browser processes were closed.

| Measurement | Failed-gate bundled headless shell | Existing Google Chrome |
|---|---|---|
| Browser version, measured via Playwright | 140.0.7339.186 | 156.0.8078.48 |
| Executable | `%LOCALAPPDATA%/ms-playwright/chromium_headless_shell-1193/chrome-win/headless_shell.exe` | `C:/Program Files/Google/Chrome/Application/chrome.exe` |
| Executable bytes | 181579264 | 4522648 |
| Executable SHA-256 | 3d5547b70b2e39c5154754172a2c0cd0dc2aaa950f47b00f5184008fcb084e3e | 480f275b63d1ea39113cbc8344ac395578acc25b432bd39af5fbc77005179aca |
| canPlayType, exact H.264 | empty string | probably |
| canPlayType, exact AAC-LC | empty string | probably |
| canPlayType, combined codecs | empty string | probably |
| MediaCapabilities, video supported | false | true |
| MediaCapabilities, audio supported | false | true |
| MediaCapabilities, combined supported | false | true |
| Actual play() | NotSupportedError | Resolved; playback advanced |
| Video error | code 4: DEMUXER_ERROR_NO_SUPPORTED_STREAMS: FFmpegDemuxer: no supported streams | null |
| readyState | 0: HAVE_NOTHING | 4: HAVE_ENOUGH_DATA |
| networkState | 3: NETWORK_NO_SOURCE | 1: NETWORK_IDLE |
| currentTime | 0 | 0.467617 s |
| Video dimensions after load | 0×0 | 1080×1920 |
| Video frames / dropped | 0 / 0 | 15 / 0 |

Exact queried types were `video/mp4; codecs="avc1.640028"`,
`audio/mp4; codecs="mp4a.40.2"`, and the combined MP4 codec list. MediaCapabilities
used the measured dimensions, rates, bit rates and mono channel count. Chrome
reported smooth/powerEfficient=true; those are capability hints, not benchmark
measurements. Successful Chrome playback exceeded the maintained >0.25-second
criterion; end-to-end playback of all frames in Chrome was not attempted.

Probe currentSrc was the owned `/artifact.mp4` fixture, with the identical body
hash above, not a newly granted application URL. Exact local URL, event transitions
and range receipts are in the ignored browser results. Original failed-run
readyState/networkState/error.code were not sampled in that trace: the table
records the new bounded reproduction on its exact binary. The original trace
records NotSupportedError and the original signed-resource response separately.

## Application/player review and cause assessment

Source references:

- `apps/web/app/projects/[projectId]/page.tsx:306-319`: authorized request obtains
  the existing clip download grant; preview state is assigned its returned URL.
- Same file `:720-742`: conditional preview dialog uses native video controls,
  autoPlay and src=preview. Close clears the state. No player effect rewrites the
  URL, no MediaSource append pipeline and no player-specific React effect were found.
- `tests/e2e/creator-journey.spec.ts:17`: src assertion passed, then the test muted
  the video and awaited play(), which rejected. This was NotSupportedError, not
  an autoplay-policy NotAllowedError.

The bare native video probe contains no Next.js or React application code and
reproduces the same unsupported-stream error with the same media in the same
bundled executable. Therefore application/React initialization is not necessary
to explain this failure. Muted playback avoids autoplay-policy ambiguity and
matches the maintained test's playback setup.

The captured complete/consistent response, error-free full local decode and Chrome
playback provide no confirmed media-content or HTTP-contract defect. Codec absence
in the exact bundled binary is positively measured and sufficient to explain the
failure. **CONFIRMED_BROWSER_CODEC_LIMITATION** is the supported classification;
there is no second confirmed cause. The reason that binary lacks these decoders
(build configuration versus runtime components) was not independently isolated.
The comparison also differs in browser version, so it does not establish that
every Chromium build lacks codecs or that branding alone is responsible.
No evidence attributes this to the Next.js upgrade.

## Proposed minimal correction — NOT implemented

Keep the original S2C-1 source commit unchanged for this diagnosis. Correct the
reviewed browser-gate environment/coverage strategy, not the canonical encoder or
the playback assertion:

1. Explicitly select an approved codec-capable Chrome/Chromium distribution for
   the full real-media gate and record its binary/version. The maintained
   playwright.config.ts already supports E2E_BROWSER_CHANNEL; the ignored failed
   gate used browserName=chromium without a channel. No earlier configured Chrome
   channel is assumed or claimed lost.
2. Add a fail-fast codec-capability preflight for the actual required codec IDs
   before expensive account/media journeys. Unsupported capability must not become
   a skipped playback assertion or a passing media test.
3. Preserve bundled Chromium coverage for the non-media security/UI surface and
   explicitly report its unsupported media capability. If generic Chromium MP4
   playback is a product requirement, test a codec-capable Chromium distribution;
   do not silently claim this unsupported headless shell meets that requirement.
4. Keep actual playback-time advancement, download byte/hash checks, rendered
   codec/dimensions, signed-URL authorization/ranges and cross-workspace denial
   assertions intact. A passing standalone Chrome probe is not full app acceptance.
5. After separate approval, rerun the **complete** 24-scenario production-built
   isolated matrix, supplementary Strict Mode reset scenario, and request-security
   checks, including backend malformed/consumed reset-token rejection. The previous
   gate stopped before those phases; this diagnosis does not replace them.

No automatic switch, fallback transcode, assertion removal, application source fix,
test skip, commit amendment or gate rerun was made. Any product format-fallback
strategy or unsupported-browser UI is a separate decision, not this narrow fix.
Original commit may remain unchanged pending that approved environment correction
and complete gate. Push authorization remains conditional on passing the gate.
Public beta remains **NOT READY**.

## Commands, artifacts and limitations

New ignored artifacts live in `.deploy-test-s2c1-preview-diagnosis/`:
evidence-inventory.json, captured-preview.mp4, ffprobe.json/ffprobe-errors.log,
media-summary.json, single-decode.json/decode-errors.log, http-integrity.json,
trace-player-events.json, playback-probe.cjs, playback-probe.started.json,
browser-probe-results.json and browser-probe.log. Probe code was syntax-checked
before its single execution: `node --check .../playback-probe.cjs`, then
`node .../playback-probe.cjs`. Original trace/report were only read, never altered.
No new dependency, browser installation or media output was created.

This diagnosis concerns one preserved synthetic artifact and two installed browser
binaries. No full creator journey, signed-URL reissue, API request, account login,
database query, full regression suite or cloud operation was performed. The local
loopback fixture is not a deployed service. The remaining non-Web dependency risks,
parser isolation and pending production/staging acceptance are unchanged.

## Evidence hashes and final preservation check

| Original evidence | Bytes | SHA-256 |
|---|---:|---|
| .deploy-test-s2c1-browser-gate\artifacts\standard\creator-journey-creator-co-64bc8-and-retains-it-after-reload\trace.zip | 9806747 | 700f27422c74c7c569a80f671aa0259089d5adce5e134439e0f3f1b448cb23db |
| .deploy-test-s2c1-browser-gate\REPORT.md | 7507 | 18e2ff95565d3c05c8d6ab0f9a1330c4b144de236872887cd81df1740b49432f |
| .deploy-test-s2c1-browser-gate\standard-results.json | 43900 | 56f4e07af587f680df5425d13912876808d8f717ab8ea09e600be4fedf3c2e66 |
| .deploy-test-s2c1-browser-gate\preview-failure-sanitized.json | 712 | 352e14cb56f498238686b8db9e65428e6c544d4de7c839751a448e4d6a82c9b7 |

| New diagnostic artifact | Bytes | SHA-256 |
|---|---:|---|
| .deploy-test-s2c1-preview-diagnosis\captured-preview.mp4 | 435963 | 98da266f2923320098ecd907306194541bdb0efcf388688cc444f6b6461a0245 |
| .deploy-test-s2c1-preview-diagnosis\ffprobe.json | 4608 | 2e507c15f54e06e3e388536157225a6ca1a25bf377d122ce6b49ff801a06f66c |
| .deploy-test-s2c1-preview-diagnosis\media-summary.json | 1757 | d584c017e09a03eb4393a70ffedf438bbe612203850b2797e14a7cd51aef6a05 |
| .deploy-test-s2c1-preview-diagnosis\single-decode.json | 422 | ee0cfe72d7d0dfee9f2a62043803c8230637c4ee9526ef901d710bb995caf291 |
| .deploy-test-s2c1-preview-diagnosis\http-integrity.json | 935 | 1117dcd95ce23ea718ea488f3ad9953616f0ceb45bda36de48ebd8744d11e5a5 |
| .deploy-test-s2c1-preview-diagnosis\browser-probe-results.json | 7131 | 58ca51861ce25a206de96efbe967e08bd7363459d8dc23b8c6ed02d08d6bfaf2 |
