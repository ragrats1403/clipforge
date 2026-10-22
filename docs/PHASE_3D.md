# Phase 3D — Social provider URL adapters

## Outcome

Phase 3D adds a side-effect-free provider-resolution layer in front of the Phase 3C direct-media importer. It recognizes direct HTTP media, YouTube, and TikTok links, communicates truthful capabilities, and gives creators a safe next action. It does not download social-platform media and does not change the canonical `VideoAsset` pipeline.

## Provider registry

| Provider | Recognize | Metadata | Official preview | Media import | Authentication |
|---|---:|---:|---:|---:|---:|
| `DIRECT_HTTP` | Yes | No | No | Yes, through Phase 3C | No |
| `YOUTUBE` | Yes | Optional official Data API | YouTube embed | No | Server API key for optional metadata |
| `TIKTOK` | Yes | Not enabled | TikTok player for stable video IDs | No | Required for any future user-owned integration |
| `UNKNOWN` | No | No | No | No | No |

The registry result includes a canonical URL, stable provider content ID where known, explicit capability flags, resolution status, safe metadata, and optional official embed URL. Resolution creates no job, reservation, import, asset, or object.

## YouTube

Supported forms are `youtube.com/watch?v=…`, `youtu.be/…`, `/shorts/…`, and `/embed/…`. IDs are validated and normalized to a canonical watch URL. A configured server-side `YOUTUBE_API_KEY` may query the fixed official `videos.list` endpoint for `snippet`, `contentDetails`, and `status`; the client never receives the key. Provider throttling, quota exhaustion, unavailable/private/deleted content, and malformed responses map to stable errors. Metadata calls are bounded to two attempts for transient HTTP status codes.

YouTube media is never passed to Phase 3C. The only creator actions are an official preview and uploading the original file that the creator is authorized to use.

## TikTok decision

Standard `@creator/video/<id>` links and official short-link hosts are recognized. ClipForge does not follow a TikTok page to discover media, download page media, import cookies, decipher signatures, or invoke an unofficial downloader.

The official Display API requires an approved TikTok application, Login Kit, user authorization, and approved scopes. The Data Portability API additionally requires approval and an asynchronous export lifecycle. Those prerequisites and a real approved test application are not available in this repository, so OAuth, token persistence, portability requests, and media import are deliberately not implemented. `TIKTOK_PORTABILITY_IMPORT_ENABLED` defaults to `false` and currently authorizes no execution path. A configured provider is reported as authentication-required; otherwise the creator is asked to upload the original file.

## Security and authorization

- Resolution is an authenticated API operation and enforces workspace membership plus project ownership at the service boundary.
- Provider URLs are parsed and normalized with the Phase 3C URL primitives.
- Provider IDs use strict syntax; malformed provider pages fail before network access.
- The YouTube adapter can call only the hard-coded Google API endpoint. User input cannot choose the API host.
- Social URLs are rejected again by `MediaImportsService`, so a direct API caller cannot bypass the registry and create a durable social import.
- No provider secret is logged, returned, stored in a browser bundle, or committed.
- Phase 3C DNS pinning, SSRF defense, streaming limits, durability, and quotas remain unchanged for direct-media URLs.

## API and UX

`POST /projects/:projectId/media/resolve-url` accepts `{ "url": "…" }` and returns only safe provider resolution data. The project source panel now performs resolution before import. Direct media receives an **Import video** action. YouTube and TikTok receive an official preview when supported and **Upload original**. Unknown webpages receive an explicit unsupported message. The UI never claims that a recognized social link is downloadable.

## Configuration

All provider features are disabled by default:

```text
YOUTUBE_PROVIDER_ENABLED=false
YOUTUBE_API_KEY=
TIKTOK_PROVIDER_ENABLED=false
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
TIKTOK_REDIRECT_URI=
TIKTOK_PORTABILITY_IMPORT_ENABLED=false
```

`URL_IMPORT_ENABLED` remains the independent Phase 3C direct-media feature flag. Enabling YouTube metadata does not enable import. Enabling the TikTok provider only changes the truthful status to authentication-required; it does not create OAuth or import behavior.

## Testing and limitations

Unit coverage validates supported URL forms, normalization, malformed URLs, optional official YouTube metadata, provider failures, disabled TikTok behavior, and server-side social-import rejection. Browser coverage exercises the actual creator UI for direct import resolution, YouTube, TikTok, unknown webpages, upload-original fallback, and target viewport overflow.

Known limitations:

- No YouTube or TikTok media import.
- No TikTok OAuth/token storage or Data Portability workflow.
- TikTok short URLs are recognized but not expanded, because expansion would require a separately controlled official redirect policy.
- Direct media without a recognizable file extension is reported as unknown by the side-effect-free resolver; Phase 3C still validates actual media after a permitted direct import request.
- Optional YouTube metadata consumes the operator's API quota and depends on provider availability.

These are deliberate safety boundaries, not hidden degraded modes.
