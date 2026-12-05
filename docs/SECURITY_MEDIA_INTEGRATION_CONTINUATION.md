# S2D production integration continuation — PARTIAL

Later runtime work on 2026-11-01 is recorded in
[SECURITY_MEDIA_RUNTIME_INTEGRATION.md](SECURITY_MEDIA_RUNTIME_INTEGRATION.md).
The historical "no transport/native implementation" statements below describe
this report's original checkpoint. Production bootstrap is now wired, but full
native host-chain/XFS acceptance remains unproven and release remains blocked.

Date: 2026-11-01, Asia/Shanghai. No cloud operations or deployment.

## Recovered repository state

Branch `main`, HEAD `b81abe652c5a9ab1922bb93d4d6e41b13f987a88`.
The index was already populated: `.gitignore`, six isolation reports, the
controlled-startup/media-isolation/native-XFS prototypes and their tests/fixtures.
Existing unstaged modifications were eleven prior cloud/security reports and
`workers/jobs/src/media-services.ts`. Existing untracked files were:

```text
docs/PHASE_3H_3B.md
docs/PHASE_3H_3B_1.md
docs/PHASE_3H_3B_4.md
docs/PHASE_3H_3B_6.md
docs/PHASE_3H_3B_7.md
docs/PHASE_3H_3B_7B.md
docs/PHASE_3H_3B_7B_DIAGNOSIS.md
docs/SECURITY_AUDIT_BASELINE.md
docs/SECURITY_MEDIA_ADAPTER_EXPERIMENT.md
docs/SECURITY_REMEDIATION_S2C_1_BROWSER_DIAGNOSIS.md
infrastructure/releases/private-mail-api-worker.gar-transfer.json
infrastructure/releases/staging-7d39f98.gar-transfer.json
packages/video-engine/src/isolated-probe.ts
tests/unit/isolated-probe.test.ts
```

The existing unstaged reports were PHASE_3H_2B, PHASE_3H_3A,
PHASE_3H_3B_2/_3/_5/_7A, SECURITY_REMEDIATION_S1/S2A/S2C_1/
S2C_1_BROWSER_FIX/S2C_2. These and all staged work were preserved.
No checkout, reset, commit, push, merge, rebase or index mutation occurred.

Read repository instructions, architecture/security/video-pipeline documentation,
isolation ADR, P1/P2/P3 reports and experimental adapter report. Inspected
broker/executor/journal/watchdog, native-XFS verification, worker composition,
storage integrity, ingestion and existing tests. P3's final native PASS supersedes
its historical pending sections; it does not attest a production executor.

Previous adapter claims verified in source: identity-only fixed probe contract,
256 KiB output check, bounded caller wait, AbortSignal propagation, sanitized
failure, production upload-probe fail-closed guard. Its reported 34 tests were
rerun as part of the 58-test targeted command below. No production broker was
wired in `main.ts`; no new claim of native execution follows from these tests.

## Implemented behavior and trust boundaries

`MediaJobProcessor` now accepts a `ProbeBroker` separately from the trusted test
toolchain. Inspection passes workspace/asset/attempt/SHA-256 identity to
`isolatedProbe`; the local worker path is not sent to the broker. Live claim
checks fence both sides of the call. Ingestion explicitly compares asset and
job workspace, job asset lineage and job type before reading source bytes.

`AuthorizedProbeBroker` implements actual database lookup, object download,
descriptor hashing and staging cleanup. Its worker identity must be supplied by
the authenticated host peer mapping, never a caller field. A single relational
query requires the matching worker, live lease, RUNNING attempt/job, current
attempt fence, workspace, ingestion job type, asset lineage/status/hash and no
cancellation intent. The finalized object identity is independently loaded from
job input and matched against the asset and configured upload-size limit.
Authorization is repeated before executor entry and before releasing a result.

Only the database-resolved object key reaches storage. Staging uses an
operator-provisioned private broker directory, rejects symlink roots/ancestors,
uses a fresh private per-operation directory and fixed input name, and checks
regular-file type, link count, inode/device, length and SHA-256 through an opened
descriptor. Linux additionally uses O_NOFOLLOW and checks directory mode/owner.
Storage receives the finalized ETag, length, SHA-256 and abort signal. The core
does not accept arbitrary paths, executables or command arguments.

The executor port receives a read-only descriptor, identity, timeout and combined
abort/deadline signal. Descriptor reads must use position zero explicitly. The
trusted runtime must copy/hash/seal that input into its own read-only mount;
chmod on broker staging alone is NOT immutable sealing against a compromised
same-UID process. The runtime must settle after teardown, including cancellation.
The core bounds accepted output to 256 KiB, discards late/stale results and has
no database artifact-publication or READY authority. Existing publication logic
and queue/event/database contracts are unchanged.

There is deliberately no default executor. The new class is not constructed in
production `main.ts`: no peer-authenticated production transport and no combined
native production runtime currently exist. This is a concrete service-core and
worker integration, **not a connected live production broker/executor path**.
The existing fixture broker cannot consume this contract: it accepts a fixed
synthetic WAV, test nonces/operations and prototype policies, not production
asset identities. Its SQLite journal is not ClipForge job authority.

Production default upload probe, proxy and thumbnail operations fail closed.
Extending the guard to proxy/thumbnail is necessary because a resumed job can
skip the already-completed inspection stage, or a supplied broker can succeed
before reaching unisolated FFmpeg. This guard does not integrate those operations.
Isolation unavailability keeps its error code and marks an asset FAILED rather
than REJECTED as invalid user media. Development parsing and trusted test
toolchain injection remain available. No new dependency or quota default added.

## Validation executed

Final targeted command:

```text
pnpm exec vitest run tests/unit/media-probe-boundary.test.ts tests/unit/authorized-probe-broker.test.ts tests/unit/isolated-probe.test.ts tests/unit/media.test.ts tests/unit/media-process.test.ts
```

PASS: 58 tests across five files (9 + 15 + 8 + 5 + 21), zero skips.
The new broker tests use real temporary files/descriptors and mocked Prisma,
object storage and executor. Worker tests use mocked database/storage/broker.
Existing process-runner tests execute real local subprocesses, including process
tree cancellation; they are not Linux confinement evidence.

An initial broker test run failed two tests because its synthetic finalized
identity omitted required `version: 1`; the fixture was corrected to match the
existing strict schema. Production validation was retained. Subsequent runs pass.
An inventory command initially used Bash brace syntax in PowerShell and failed
to parse; corrected to an rg directory/glob search.

Security-negative assertions cover invalid operation/extra path/identity/deadline,
authorization-query rejection, finalized-object mismatch, corrupted bytes,
symlink staging root, lost authorization after execution, propagated cancellation,
oversized output and sanitized simulated executor crash/quota failures.
Worker assertions cover lineage mismatches, stale completion, production probe
without broker, and resumed production proxy/thumbnail without executor.
Mock query rejection is not a live PostgreSQL cross-workspace matrix.
Simulated quota/crash errors are not kernel quota/crash acceptance.

Other commands executed:

```text
python -m unittest discover -s prototypes/native-xfs -p test_verify.py
pnpm --filter @clip/jobs-worker typecheck
pnpm --filter @clip/video-engine typecheck
pnpm exec eslint workers/jobs/src/authorized-probe-broker.ts workers/jobs/src/media-services.ts tests/unit/authorized-probe-broker.test.ts tests/unit/media-probe-boundary.test.ts vitest.config.ts --max-warnings=0
pnpm test:integration tests/integration/media-ingestion.test.ts tests/integration/upload-integrity.test.ts tests/integration/media-process-security.test.ts
docker info --format '{{.OSType}}'
```

Python: PASS, 26 offline tests. Worker/video-engine typechecks and targeted ESLint:
PASS. Database integration: FAILED to start, ECONNREFUSED; no test cases executed.
The disposable-database guard was retained. Docker: Linux-engine named pipe
absent; no container or prototype broker/executor suite executed. No native XFS,
Landlock, seccomp, SO_PEERCRED or real sandboxed FFprobe test ran here. Prior
cloud acceptance is historical evidence only. Full suite/browser tests not run.

Targeted Gitleaks on all eight changed files: PASS, no leaks. `git diff --check`:
PASS. `git diff --cached --check`: FAIL on pre-existing staged whitespace in
`docs/SECURITY_MEDIA_ISOLATION_P3.md` and a blank EOF line in
`prototypes/native-xfs/test_verify.py`; these user changes were preserved.
New-file no-index checks emitted no whitespace diagnostics (exit 1 denotes
different files). A final cleanup change initially failed ESLint's
`no-unsafe-finally`; moved sanitization outside the cleanup scope, then reran
validation. No secret values or environment files were dumped.

## Coverage and outstanding release gates

| Media entry point | Current classification |
|---|---|
| Upload finalization | Existing API object freeze/identity binding; runtime not revalidated here |
| Upload metadata probing | Worker/broker service-core connection tested with mocks; production unavailable |
| Upload proxy and thumbnail | Default production fail closed; executor integration missing |
| URL import probe (`url-import-services.ts`) | Direct FFprobe, unintegrated |
| Transcription audio (`transcription-services.ts`) | Direct FFmpeg, unintegrated |
| Alignment recovery windows (`transcription-alignment.ts`) | Direct FFmpeg, unintegrated |
| Analysis frames (`reframe-services.ts`) | Direct extraction helper, unintegrated |
| Initial rendering (`render-services.ts`) | Direct FFmpeg/probe helpers, unintegrated |
| Final/enhanced composition | Direct FFmpeg and output verification probe, unintegrated |
| Clip-edit render and verification | Direct FFmpeg/FFprobe, unintegrated |
| Version/health calls | Existing direct fixed binary calls; not media decoding |
| ONNX/PPM/Whisper decoding boundaries | Separate unresolved coverage, not addressed by this probe work |

These are inspected source classifications, not runtime acceptance of other paths.
Do not deploy this tree or call S2D, full-cloud E2E, or public-beta readiness PASS.

Next engineering action: implement and review a production Linux host composition
that maps SO_PEERCRED to worker identity, hosts this authorized core, reserves
durable operations with independent watchdog/reconciliation, provisions explicit
validated production resource policy/XFS project quotas, seals descriptors into
per-operation read-only input, and runs a fixed FFprobe under the P3-compatible
confinement policy. The P3 Python syscall allowlist is not a ready-to-use FFprobe
allowlist. Prove runtime teardown/cancellation, byte/inode inheritance and mutation
protection, missing-capability rejection, authentication, corrupt-media rejection,
stale-result/publication races and successful real FFprobe on supported Linux.
Production policies must be explicit; 8 MiB/32-inode prototype limits are not defaults.
Then wire production main and complete the remaining invocation inventory before
consolidated release acceptance. Cloud work still requires separate approval.

## Files changed by this continuation

- `packages/video-engine/package.json` — expose existing isolated-probe subpath.
- `workers/jobs/src/media-services.ts` — worker connection, lineage fencing and production guards.
- `workers/jobs/src/authorized-probe-broker.ts` — new authorized staging service core.
- `tests/unit/authorized-probe-broker.test.ts` — new broker service-core regressions.
- `tests/unit/media-probe-boundary.test.ts` — new ingestion boundary regressions.
- `vitest.config.ts` — resolve isolated-probe package subpath.
- `docs/SECURITY_MEDIA_ADAPTER_EXPERIMENT.md` — continuation pointer and behavior correction.
- `docs/SECURITY_MEDIA_INTEGRATION_CONTINUATION.md` — this recovery/implementation report.

Python validation can generate ignored `__pycache__` files. No generated media,
binary fixture, deployment/release lock or infrastructure configuration changed.
