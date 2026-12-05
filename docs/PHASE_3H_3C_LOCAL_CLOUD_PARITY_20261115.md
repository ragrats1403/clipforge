# Phase 3H.3C — local/cloud deployment parity, 2026-11-15

## Result

Application-component rehearsal PASS; full local deployment NOT_READY. The accepted
native S2D broker is unavailable on this Windows/Docker Desktop target. The actual
worker fails closed with MEDIA_ISOLATION_UNAVAILABLE; registration/email/MFA and
upload-to-download E2E were NOT RUN. No native S2D or cloud E2E acceptance is claimed.
No GCE/cloud operations, startup, deployment or infrastructure changes occurred.

Final executed result: D:/CodexData/clipforge-deployment-parity-20261115/result.json.
Full local runner returns exit2 when readiness is incomplete; it cannot report PASS
merely because portable fixtures or eleven service lifecycles pass.

## Parity gaps and corrections

The old local path started four mutable supporting services and ran host application
code. GCE used twelve immutable containers, five overlays and separate inline guest
normalization. Offline fixture checks did not execute the full configuration or the
pinned images' runtime configuration parser. The previous candidate also omitted
retained authority/cache-restoration metadata; those fail-closed gates are retained.

The existing infrastructure/private-gce-deployment.contract.json is now the shared
contract:all12 services/10 volumes, overlay order, stage groups, resource/readiness/
mount/dependency rules, model-cache identities and private-mail environment names.
No replacement stack or new application architecture was introduced.

scripts/private-deployment.py supplies the same side-effect-free resolver, model
paths and service-stage lists to source rendering, the native guest and the local
runner. Only reviewed target differences are projected away:owned project/network/
volume names, fresh credentials, protected bind paths, private gateway addresses
and Docker Desktop manifest identities versus classic Linux config identities.
Images are checked against their pinned index/manifest/config chain; missing repo
aliases can resolve only already-cached pinned content. No retag or unverified
replacement is permitted. Authorization/engine failures are not cache misses.

Actual local execution found and corrected these issues before another GCE run:
- Private-mail safety requires database clip_google_staging and queue namespace
  clip-google-staging. The old candidate's disposable name strings were rejected
  by the actual API. Preserve the existing application safety guard and use those
  canonical names inside fresh isolated containers/volumes/networks. Remote or
  production database inputs cannot be redirected by the normalizer.
- Bind Caddy's bucket to the same freshly initialized S3 bucket as API/worker/init.
- Pinned Whisper starts with uv run, which attempted to install/build hatchling on
  the isolated network. The same image already contains its virtual environment.
  Canonical launch now uses uv run --no-sync; actual offline server import and HTTP
  startup pass. No package, image version, network boundary or image rebuild changed.
- Local Ollama seeding originally copied one directory too high. The native and
  local writers now share the exact models/blobs and models/manifests layout.
- Prisma DB checksums must use actual immutable image bytes (all24 use CRLF).
  Normalized LF hashes establish checkout parity only. Verify both, then verify all
  finished/non-rolled-back database records and a safe second migrate deploy.
- Desktop host-published loopback transport did not provide the private TLS path.
  The owned observer now makes loopback TCP forwards inside the owned private
  networks, equivalent to the IAP client path. Application services publish no
  ports. CA/SNI verification stays enabled; no hosts file or trust store changes.

No API/web source, application mail authorization policy, accepted executor,
S2D isolation/resource limits, existing Compose development resources or databases
were changed. The worker was never replaced with a permissive media provider.

## Executed full-configuration rehearsal

Docker Desktop existing Linux engine; no Linux distribution installed. Exact release
images are reused; only the missing exact pinned Ollama image was pulled. The
migrator remains config45c6cf95ae1576cabbf00336779f288cd516e8a0bc1ff8fd6c1df7e14b804424.
Public model copies are hash-verified into new owned volumes. Existing ClipForge
Whisper source volume and D:/AIModels/Ollama are read-only sources; no existing
model/database volume is written, adopted or relabeled.

Final run project:clip-parity-f52de9e5267a.
- Current five-overlay render versus the source-bound candidate:zero differences.
- Actual immutable API and worker configuration parsing before resource writes:PASS.
- Complete canonical12-container/10-volume ownership, image, readonly bind, named
  mount and attachment inventory:PASS, including Caddy /data,/config and MinIO init.
- PostgreSQL/Redis/MinIO/private Mailpit health:PASS.
- Actual migrator image:all24 migrations/checksums PASS;safe second execution PASS.
- Storage initialization:PASS.
- API and Next.js health:PASS;Whisper HTTP/OpenAPI startup:200.
- Actual Qwen3:8b inference with verified copied weights:PASS.
- Private CA-verified Caddy login/static/API routing:PASS;S3 route remains private
  (unsigned403);metrics denial404 PASS.
- Actual worker:NOT_READY/exit1. Read-only same-image diagnosis verifies FFmpeg/
  FFprobe, model and credential readability;broker connect ECONNREFUSED proves the
  unavailable endpoint. Startup code is MEDIA_ISOLATION_UNAVAILABLE, not an ignored
  configuration/TLS failure. No fake broker or fallback executor was started.
- Registration/email/MFA and video submission:NOT_RUN, explicitly gated on actual
  worker readiness. Worker bootstrap currently requires the native broker before
  it can process email delivery; that accepted behavior was not redesigned.

Every disposable run was reconciled by exact identity/owner before cleanup.
Final inventory returns to the original23 containers and23 volumes, with zero
added/missing volumes and zero running containers. Baseline container state/mounts/
labels and all existing volume metadata are unchanged. Owned observer/helper
containers, databases, ten test volumes and two networks removed. Docker Desktop
is restored to its initially stopped state when no unrelated running work exists.

Focused regressions executed:
- python tests/native/deployment_parity_test.py:26 PASS.
- python tests/native/private_authority_binding_test.py:10 PASS.
- python tests/native/private_preconfiguration_cleanup_test.py:3 PASS.
- python tests/native/private_operator_compose_test.py:4 PASS.
- pnpm exec vitest run tests/unit/private-gce-deployment.test.ts
  tests/unit/private-gce-profile.test.ts:53 PASS.
Total96 PASS. Covers prior Caddy/initializer/foreign-volume errors, interrupted and
incomplete inventories, raw SQL checksums, cache paths, source/image drift,
private-mail names, offline Whisper launch and private local transport constraints.
Syntax/compile checks and actual protected GCE payload admission also PASS.
No S2D suite or unsupported native capability probe was repeated.

## Source-bound candidate and use

D:/CodexData/clipforge-deployment-parity-20261115/deployment-parity-candidate.zip
471128bytes SHA256
2f60d85aef4659ab44abc80ba66856541e88499a5d107e3e4a3337c2e7b2b790.
88 source files and every packaged member verified. Canonical resolved graph SHA256:
44607123020b2c2a45f9cf4710a64d5669611175fe2a1f1795d3c6bd2c7ea63d.
Private input/keys, authorization, weights, images and generated media are excluded.
Original artifacts and source/Git backups remain untouched.

New GCE preflight requires a matching source-bound component receipt:source/image/
private-input/config changes, failed cleanup or ordinary/TLS worker failures deny
admission. Only the explicitly proven native-broker availability prerequisite can
remain pending for target-native verification. The receipt explicitly says local
full-stack readiness=false and native/cloud E2E accepted=false; it grants no start.

Reproduce with the existing engine and reviewed cache sources (private paths):
```
python scripts/test-deployment-parity.py --context desktop-linux --execute \
  --candidate D:/CodexData/clipforge-deployment-parity-20261115/candidate-current \
  --private-input D:/CodexData/clipforge-deployment-parity-20261115/canonical-private/candidate.private.json \
  --evidence <new-private-output-directory>
```
Default read-only model sources are D:/AIModels/Ollama and the verified
clip-local-staging-3f1_staging-whisper-cache volume. Unknown ownership/hash mismatches
deny seeding. A real workflow additionally requires actual worker/native broker
readiness and --fixture bound to the reviewed speech/motion fixture. There is no
silent mock or acceptance override.

## Remaining native and GCE-specific checks

Native Linux requirements, not intrinsically GCE-specific:accepted S2D runtime and
broker readiness, Linux key ownership/permissions, XFS/VFS/quota/watchdog enforcement,
worker readiness, authentication delivery and real media workflow. Windows/Desktop
is LOCAL_CAPABILITY_UNAVAILABLE; no new distribution or weakened boundary is used.
Previously accepted S2D remains PASS;this task grants no new native acceptance.

GCE-specific requirements:live billing/trial and independent STOP controls,
OS Login/IAP transport/private staging, and current retained guest cache/volume/
container ownership and quiescence. Those cannot be accepted from local evidence.
Application configuration, migrations, routing, image startup and inference are not
GCE-only checks and must use this shared rehearsal rather than another VM experiment.

Exact next cloud action requires fresh bounded authorization:use this candidate and
receipt, verify live billing/independent STOP, prove current native quarantine
inventory/quiescence, start the accepted broker and the same service plan, then
finish registration/MFA and one speech/motion upload-to-playable-MP4 workflow.
No new GCE startup/deployment or persistent staging is authorized by this report.

## Preservation and file inventory

HEAD b81abe652c5a9ab1922bb93d4d6e41b13f987a88;index SHA256
332b21107840fe46a1c7b1f48e288bf9722c4b78e65cf3e96c0725727c757f9b preserved.
No staging, commits, pushes, API/web formatting changes or unrelated cleanup.

Created:
- scripts/private-deployment.py
- scripts/test-deployment-parity.py
- scripts/seed-parity-models.py
- scripts/probe-parity-routing.mjs
- scripts/diagnose-parity-worker.py
- scripts/parity-private-transport.py
- tests/native/deployment_parity_test.py
- This report.
Modified:
- infrastructure/compose.private-gce-e2e.yml
- infrastructure/private-gce-deployment.contract.json
- scripts/private-gce-profile.mjs
- scripts/private-gce-deployment.mjs
- scripts/prepare-private-gce-candidate.py
- scripts/private-gce-control.py
- tests/native/private_gce_guest.py
- tests/unit/private-gce-deployment.test.ts
- docs/PROJECT_STATE.md;docs/CODEX_HANDOFF.md;docs/CLOUD_E2E_ACCEPTANCE.md.
External only:protected rendered inputs/TLS, bounded diagnostics and baseline
receipts, model-copy identities, executed results, candidate package and verified
source/index backups in the task evidence directory. No large binaries committed.