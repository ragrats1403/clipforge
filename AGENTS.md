# Engineering Agent Rules

These rules apply to all future work in this repository.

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

## Phase boundary

Phase 0 is specification only. Do not implement application features until explicitly instructed to begin a later phase.
