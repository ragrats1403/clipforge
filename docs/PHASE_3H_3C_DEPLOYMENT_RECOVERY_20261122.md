# Phase 3H.3C deployment recovery, November 22, 2026

Last verified deployment stage remains the November 15 local component rehearsal.
Its candidate checksum matched and the Git HEAD and index matched the recorded
baseline. The worktree already contained changes to the controller and its tests
for consumed startup grants. These changes are included in the recovery candidate.
Native broker readiness and cloud upload-to-download acceptance remain pending.

The protected operator directory now records source-bound stage snapshots under
evidence/checkpoint-*.json alongside the flushed stages.jsonl. Snapshots cover
verified artifacts/images, owned container/volume inventories, live migration
count, initializer exits, broker/worker readiness, video result, cleanup and
failure. shutdown.json is published atomically after provider STOP handling.
Source hashes, protected input, guest packet and the original start claim bind
the evidence. Snapshots are historical observations. The existing native checks
still establish live ownership, image integrity and readiness on execution.

A durable execution intent precedes the native command. An interrupted native
command with missing or failed cleanup cannot enter the retry path. The existing
same-start recovery path remains available following verified cleanup, reusing
digest-verified caches where ownership is proven. Cleaned test databases,
storage and services need fresh initialization. Whole-stack reattachment after
loss of the native supervisor is not implemented. Independent STOP still owns
that failure path. A disconnected Codex client can inspect persisted evidence
without rerunning the launch command.

The video intent is exclusive and precedes the client. A recorded workflow can
be polled and downloaded again using live authenticated GET requests. The
fixture, owner, workspace, release and workflow/source relationship must match.
An ambiguous POST without a durable run ID requires independent reconciliation.
A recovery client needs a still-valid MFA session and existing private forward.

From the protected operator directory, inspect a claimed run with:
    ./node private-gce-controller.cjs --checkpoint-status

While the original authorized window and private forward remain valid, recover
an already-recorded workflow into a fresh evidence directory:
    ./node scripts/private-gce-upload-e2e.mjs --plan evidence/client/bound-plan.json --session-file /protected/existing-mfa-session.json --fixture real-ai-short.mp4 --ca ca.crt --resume-result evidence/client/result.json --evidence-dir evidence/recovered-video

The recorded desktop worker verified local tools, model and certificate
readability but received ECONNREFUSED from the broker endpoint. The accepted
broker requires the Linux host runtime and its owned VFS/XFS project-quota
mount, watchdog, seccomp and Landlock enforcement, and pinned mTLS peer, with
256 MiB and 16 tasks. Docker Desktop container reachability and a writable
volume do not establish these capabilities. Prior S2D evidence remains accepted.
This turn did not re-run that capability probe or start Docker Desktop.

Offline candidate:
D:/CodexData/clipforge-deployment-recovery-20261122/deployment-recovery-candidate.zip
SHA256 429579024e7006179c36b3e2f2b0a87be8208305f39d7d40b0cc67453a2f42a3.
All 88 source bindings and archive members were checked. The original executed
parity proof is preserved and the rebinding explicitly identifies recovery
sources that have no new native runtime evidence. No private TLS keys included.
Next, refresh and bind session TLS, obtain a fresh bounded startup grant, verify
live billing and STOP controls, and reconcile current quarantine before native
startup. Verify the 24 migrations, worker, one real video and final cleanup.

Checks run: node --test tests/native/private-gce-controller.test.cjs (10 PASS);
pnpm exec vitest run tests/unit/private-gce-upload-e2e.test.ts
tests/unit/private-gce-deployment.test.ts (60 PASS);
python -m unittest discover -s tests/native -p 'private_*test.py'
(82 PASS, one capability skip). An initial stale deadline-test expectation was
updated to the existing supported 30-minute limit. Python compilation passed.
Production SSH interruption and native runtime recovery were not exercised.

Files changed:
- scripts/private-gce-control.py
- scripts/private-gce-operator.mjs
- scripts/private-gce-upload-e2e.mjs
- tests/native/private-gce-controller.cjs
- tests/native/private-gce-controller.test.cjs
- tests/native/private_gce_guest.py
- tests/unit/private-gce-upload-e2e.test.ts
- docs/PROJECT_STATE.md
- docs/CODEX_HANDOFF.md
- This report
- External candidate ZIP and receipt.json in the recovery directory above