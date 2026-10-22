# Phase 3B — Creator experience and frontend productization

## Frontend architecture

Phase 3B adds a small shared presentation layer under `apps/web/app/components` while retaining the existing Next.js routes and direct API integration. `AppShell` owns authenticated navigation and responsive mobile behavior. Shared status, page header, loading, empty, error, icon, and authentication primitives keep product language and interaction states consistent without adding a UI framework dependency.

No backend, API, database, workflow, media, or Phase 3A domain contract changed.

## Design system

The design uses a dark neutral workspace, restrained violet accent, semantic success/warning/error colors, an explicit spacing and radius scale, elevated media surfaces, visible focus rings, and compact type hierarchy. Icons are repository-native SVG components, avoiding an additional runtime dependency.

## Product surfaces

- **App shell:** persistent Projects and Usage navigation, active-route state, workspace identity, sign-out access, and a mobile drawer.
- **Projects:** creator-oriented header, modal project creation, intentional empty state, responsive project cards, and real workflow/clip summaries.
- **Project workspace:** drag-and-drop source upload, durable source status, creator-language pipeline, real progress, cancellation/retry, portrait clip cards, signed preview dialog, download, and editor links.
- **Editor:** portrait preview stage, grouped trim/caption/crop inspector, clear style and crop choices, and a revision history that separates the original from immutable edits.
- **Usage:** real accounting fields rendered as accessible summary cards and meters, with a semantic table retained for assistive/test access.
- **Authentication:** shared focused layout and consistent validation/success feedback across sign-in, registration, verification, and password recovery.

## Responsive behavior

At widths below 900px the sidebar becomes an accessible drawer and the project/editor grids collapse. At mobile widths actions remain reachable, cards become denser, form fields stack, and the portrait preview stays bounded. Reduced-motion preferences disable decorative transitions and shimmer.

## Accessibility

The implementation retains native links, buttons, labels, and form inputs; adds visible focus treatment, semantic navigation, labeled icon buttons, modal roles, live workflow status, status text in addition to color, and responsive keyboard-reachable actions.

## Browser validation

Phase 3B must be visually inspected at 1440×900, 1280×800, 768×1024, and 390×844. The real creator workflow and Phase 3A revision workflow remain the final acceptance paths; deterministic browser tests protect their accessible names and routes.

Final validation executed against the local PostgreSQL, Redis/BullMQ, MinIO, API, worker, and Next.js stack:

- Creator journey passed: project creation, real upload, full workflow, clip preview/download, Phase 3A trim/caption/profile/manual-crop revision, render, download, and reload persistence.
- Retry journey passed with the deterministic one-time provider failure and authoritative retry path.
- Session suite passed all four scenarios: authenticated workflow/usage, quota rejection, password reset/session revocation, and expiry/throttling/workspace isolation.
- Visual review covered the required 1440×900, 1280×800, 768×1024, and 390×844 viewports. All four reported `scrollWidth == innerWidth`; desktop navigation collapsed to the mobile menu as intended and no horizontal overflow was observed.

## Known limitations

- Source thumbnail and detailed metadata are not shown because the current project response does not expose a project-level signed thumbnail grant or complete media metadata.
- Clip cards use a media placeholder until the user requests a signed preview; this avoids eagerly issuing grants or loading every video.
- Upload transfer progress is not exposed by the current fetch-based signed upload path, so the UI reports a truthful busy state rather than a fabricated percentage.
- The mobile editor provides a stacked preview and inspector rather than a full multi-track timeline, which remains outside Phase 3B scope.
