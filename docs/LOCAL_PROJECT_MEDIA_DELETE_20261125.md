# Local project media deletion — 2026-11-25

The project page now offers **Delete project & media**. Confirmation explains
that the original upload and generated media are permanently removed while the
archived processing history remains. The existing archive operation remains
available at `POST /projects/:id/archive`; `DELETE /projects/:id` now performs
the confirmed media deletion flow. The control is available in both the page
header and the terminal workflow panel beside the failure/retry controls.

The API requires terminal project/import/job state, workspace ownership, and
an exclusive source asset. It collects only the source key, artifact keys
owned by the asset or its jobs, and caption keys attached to that asset. It
does not list or recursively delete object-storage paths. Shared, missing, or
unverified assets fail closed. A durable deletion-start timestamp blocks new
processing and keeps the project visible so interrupted object deletion can be
retried idempotently. The VideoAsset row and processing history remain as
deleted/archived records; only the confirmed project's binary media objects
are removed. Untracked objects cannot be proven owned and are not touched.

Focused regression: `pnpm exec vitest run tests/unit/projects-delete-media.test.ts tests/unit/projects-archive.test.ts` — 8 tests passed. API and web typechecks and Prisma schema validation passed. Focused ESLint initially found one unused test parameter; it was removed, and ESLint was rerun. No cleanup endpoint was invoked on any existing project, and no cloud operations occurred.
