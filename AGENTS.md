# Engineering Agent Rules

These rules apply to all future work in this repository.

Start continuation work by reading `docs/PROJECT_STATE.md` and its evidence links.
Keep that checkpoint and `docs/CODEX_HANDOFF.md` current; neither renews cloud or
deployment authorization. Detailed results belong in the linked milestone reports.

1. Read the relevant files in `docs/` before implementation.
2. Do not silently change architecture or recorded decisions; update the appropriate document/ADR and explain the change.
3. Do not expand scope without an explicit, documented justification.
4. Never claim tests passed unless those exact tests were executed successfully.
5. Run targeted tests after modifications and report commands and results.
6. Preserve API and event contracts unless the task explicitly changes them; version breaking contracts.
7. Prefer small, composable modules with explicit inputs and outputs.
8. Do not duplicate business logic across APIs, workers, or clients; put shared domain rules in an appropriate package.
9. Add regression tests for bug fixes.
10. Keep workers idempotent and safe under duplicate delivery.
11. Never expose, log, commit, or embed secrets or access tokens.
12. Treat all uploaded and imported media as untrusted; validate before processing.
13. Update documentation when architectural behavior, contracts, security posture, or operational procedures change.
14. Never commit generated videos, model weights, secrets, credentials, or large binary fixtures. Use small synthetic fixtures or documented external fixture storage.
15. Report every file created or modified at the end of each task.
16. Do not perform long-running video work in an HTTP request lifecycle.
17. Enforce workspace authorization at the service/data-access boundary, not only in UI routes.
18. Use durable job state plus queue delivery; Redis is not the source of truth for user-visible job history.
19. Store provider/model/prompt-contract versions with AI results needed for audit or evaluation.
20. Do not call heuristic clip scores “viral probability”; they are ranking signals and must be presented as such.
21. Avoid new infrastructure until measured load or a concrete reliability boundary justifies it.
22. Before adding a dependency, check license, maintenance status, security posture, bundle/runtime impact, and whether an existing dependency suffices.
23. Separate portable artifact validation from target-native capability validation. Record unavailable local namespaces/filesystems as LOCAL_CAPABILITY_UNAVAILABLE, never PASS or a production security failure. Do not repeat an incompatible probe or weaken restrictions to make it pass. Once the portable gate passes, run only target-specific checks in the explicitly authorized, bounded native session; fail closed there if security capabilities are missing. Preserve diagnostic causes, distinguish recoverable harness errors from genuine boundary failures, and retry ordinary corrections only within the same authorized session and remaining safety budget.
24. Before any bounded cloud acceptance startup, verify package integrity and read-only transport authorization separately. Detect the effective OS Login/metadata policy; provision an identity at most once only with explicit authorization, never through concurrent transfer commands or project-wide key changes. Reuse one pinned, authenticated SSH connection over IAP; transfers must not manage keys or mutate metadata. Give one transport owner classified transient retries with exponential backoff/jitter, coalesced reconnects, operation/phase deadlines and reserved native/cleanup time. Never retry authorization, host-key, fingerprint or integrity failures, or blindly replay native work after output. Preserve verified chunks, record fixed safe failure categories, and always attempt owned connection cleanup plus independently confirmed STOP. Compare existing private staging options before proposing infrastructure; absent/expired authorization is a prerequisite blocker, not permission to start or weaken access controls.

## Autonomous Blocker Resolution

Within the explicitly authorized task, independently diagnose and classify recoverable engineering failures, make the smallest safe fix, add regression coverage, re-run affected validation, and continue the original milestone. Ordinary debugging does not need repeated approval or a new roadmap phase. Change strategy after repeated identical failures instead of blindly increasing retries.

Before repeating a cloud startup, inspect available read-only cloud and retained guest evidence and record the supported root-cause classification. Compute RUNNING alone is not guest readiness: establish backend reachability and guest-command health before SSH transfers. Distinguish environment/readiness failures from proven security-boundary failures, and remediate only within the existing authorization and remaining safety budget.

Authentication, sandboxing, quotas, security tests, data integrity, cloud spending and privileged changes remain hard boundaries. Never bypass them or silently renew previously authorized starts, runtime or cost limits. Escalate only when recovery requires new authorization or a genuine security decision. Claim PASS only from executed tests and actual evidence; keep native Linux-only validation on a supported authorized Linux target, not forced onto Windows/Docker Desktop. Keep detailed milestone state in project documentation and never store credentials, personal account information or temporary environment state here.

## Phase boundary

Phase 0 is specification only. Do not implement application features until explicitly instructed to begin a later phase.
