# Phase 3G — creator UI/UX overhaul

## Initial implementation audit and decisions

| Problem | Surface | Impact / correction | Priority |
|---|---|---|---|
| No overview route; home redirects to project list | `/`, `/projects` | Add an overview using existing project and billing responses; preserve original home redirect and login targets | High |
| Workspace creation occupies a full permanent panel | Projects | Move secondary workspace creation into a disclosure; keep switcher prominent | High |
| Project modal lacks focus containment and pending-submit protection | Projects | Native dialog, restored focus, essential title only, single pending request | High |
| No way to locate a project within loaded results | Projects | Local title/status filtering, clearly scoped to loaded data | Medium |
| Portrait clip placeholders use 9:12, not output aspect | Project results | Consistent 9:16 media cards; keep signed previews on demand | High |
| Security/admin layouts use legacy unbounded `page` wrapper | Security, admin, MFA | Shared spacing, safe wrapping, structured panels; preserve security handlers | High |
| Long captions overflow at minimum size | Caption engine | Investigate width fallback and render a real regression before claiming fixed | High |
| Limited pending/save feedback in editor | Editor | Prevent duplicate pending actions, explicit save state and departure warning | High |
| Paid credit and operational periods are visually conflated | Usage | Explicit independent period explanation, no calculation changes | Medium |

Design remains dark-neutral with restrained violet, compact type/spacing, bordered
surfaces, clear primary action and prominent portrait media. No UI library dependency
or backend architecture change. No fake thumbnails or metrics. Recent project cards
link to their actual clip results; unsupported cross-project clip feeds are not invented.

All functional testing uses disposable E2E data, session authentication and real MFA.
Existing staging is used read-only for baseline screenshots. No canonical database,
protected Stripe subscription, credit grant, MFA key or commercial catalog mutation.
Screenshots must avoid enrollment/recovery material and stay in ignored local output.

## Implemented surfaces and security boundaries

- `/dashboard`: overview of loaded projects, latest-run clip counts and active states,
  current plan and canonical credit balance. Internal allowance is recognized from
  the workspace quota policy, never inferred from a user's administrator role.
- `/projects`: compact workspace switcher, secondary workspace disclosure,
  title/status filtering of loaded projects, timestamps, intentional empty/no-match
  states and native accessible project dialog. Creation blocks duplicate pending
  submissions. No backend filtering or unsupported project operations are implied.
- Project workspace: coherent source/results/progress surfaces, supported-format
  guidance, actual canonical progress, creator-facing stage labels, portrait media
  cards and explicit download controls. Signed previews remain on demand.
- Editor: visible native caption/crop selectors, bounded portrait preview, pending
  save/render controls, explicit save feedback and unsaved-departure warning.
  Original media and immutable revisions remain distinct.
- Usage/plans: shared hierarchy and surfaces, subscription status, decimal GB,
  clear independent operational UTC and paid-credit periods. Catalog, prices,
  OWNER checks, credits and Stripe operations are unchanged.
- Security/auth/admin: shared responsive typography, spacing, forms, wrapped session
  metadata and operational metrics. No authentication endpoint/assurance change.
- Navigation: overview entry, mobile focus containment, inert closed navigation and
  inert background while the drawer is open, Escape and focus restoration. Account
  logout still confirms the real backend revocation before navigating.

Native dialog provides focus containment and inert background. Explicit title-field
focus is applied after opening; Escape respects pending submission rather than
closing an invisible still-mounted dialog. Mobile drawer/account-menu Escape actions
are scoped so closing the account menu does not also close the drawer.

## Caption investigation and correction

There were two contributing factors: the exceptional fallback divided words by
count rather than width, and the container substitutes DejaVu Sans Bold for Arial.
Host-only rendering initially passed, but the actual staging renderer still painted
the representative line at x=51–1025, outside the intended x=96–983 safe area.

The versioned `caption-layout-v2-width-balanced-safe-fit` chooses fallback splits by
maximum estimated visual line width. It adds a per-cue ASS horizontal fit only when
the estimated line exceeds the safe width, accounting for outline. Scale is bounded
to 80–100%; normal short cues stay at 100%. Font height remains at the existing
54px minimum (72px base). Text, cue boundaries, canonical words and highlighting
timing are unchanged. Profile names and output modes are unchanged. New processing
fingerprints change; existing READY outputs are not rewritten.

`pnpm exec tsx scripts/verify-staging-caption-layout.ts` renders a synthetic black
frame through the existing Linux staging worker's actual FFmpeg/libass/font stack,
without jobs, database mutations or credit consumption. Both CLEAN and BOLD results
paint x=120–957 at 54px. The representative long text is completely visible inside
the requested margins. Real render PNGs and measured JSON are ignored locally under
`.deploy-test-3f1/phase3g-caption/`.

This remains bounded presentation fitting, not font-metric perfection: extremely long
unbreakable tokens, arbitrary paragraphs or unavailable Unicode glyphs can exceed
the conservative fit budget. The renderer does not compress below 80% or silently
delete text to claim universal support. No global font-size reduction was introduced.

## Browser findings and targeted corrections

The first new UI test failed before registration: API request connection refused.
Playwright considered Web HTTP 200 ready before the supervisor finished waiting for
API readiness. Web is now started only after API `/ready` succeeds. Normal development
startup and application authentication were not changed. The supervisor redacts
action-token query values from forwarded development-server output.

The next UI run caught initial dialog focus on Close instead of the title input;
explicit post-open field focus fixed this. A subsequent creator run found real 375px
editor overflow: hidden absolute selects retained full width beyond the viewport.
Visible native selectors remove both the overflow and duplicate keyboard controls.

The first explicit playback assertion failed in bundled Chromium despite HTTP 206
media delivery. A direct codec probe reported no H.264/AAC support there and
`probably` in local Edge. `E2E_BROWSER_CHANNEL=msedge` is an explicit local acceptance
option; the default test browser is unchanged. No codec or media-access safeguard
was weakened to accommodate the test browser.

Resize screenshots initially caught the mobile sidebar during its transition. Capture
now waits for its observable off-canvas position, not an arbitrary sleep. Full-page
dialog captures are avoided because native backdrops cover the viewport, not the
extra off-screen area of a full-page screenshot.

## Visual evidence and performance

Read-only pre-change staging captures are in ignored
`.deploy-test-3f1/phase3g-before/`: projects, creation dialog, results, editor, usage,
plans and security. They use existing staging data; after captures use disposable
E2E identities, so this is a layout comparison, not identical project content.
There is no pre-existing dashboard route to capture, and no authenticated before
capture of admin or an in-flight processing state. These evidence gaps are explicit.

After captures under ignored `test-results/phase3g/` cover 375, 768, 1280 and 1920px:
overview, empty/populated projects, creation, upload/link selection, processing,
results, editor, plans, usage, security and admin as their test scenarios execute.
Screenshots avoid MFA enrollment secrets and recovery-code screens. Interaction and
backend assertions, not screenshots alone, establish functional acceptance.

No frontend dependency added. No eager signed grants or video downloads per project
card, invented thumbnails, animation library or additional dashboard polling. Overview
reads existing project/billing/usage endpoints once per selected workspace; requests
abort on transition. Counts explicitly describe latest loaded project runs, not
global job totals. Existing durable-workflow polling is retained. Shared auth restoration
still has page-level duplication on some routes; this phase does not rewrite identity
architecture for caching. Reduced-motion support and focus outlines are preserved.

## Execution record (updated as commands complete)

- Initial complete unit run: 217 passed before the additional library/fit tests.
- Host real FFmpeg/libass caption regression and existing media tests: 3 passed.
- Direct unguarded invocation of an integration file was refused by database safety
  setup; rerunning through `pnpm test:integration` passed. No unsafe database access.
- Responsive UI interaction test: 1 passed after the startup/focus corrections.
- First creator playback run failed on bundled-browser codec support; a later Edge
  run found and fixed actual mobile editor overflow. These failures are not omitted.
- Final full unit suite: **224 passed**, 32 files, 33.78 seconds. Eight new
  presentation/library tests cover width balancing/fit, unchanged timing/font floor,
  real latest-run summaries, canonical WAITING status, search and filters.
- Final relevant isolated integration: **29 passed**, seven files, 102.45 seconds,
  **zero skips**. This covers actual libass rendering and safe-area pixel measurement,
  caption timing, durable enhanced composition/cancellation/stale-worker fencing,
  edited rendering and billing credit/reconciliation fixtures. Billing provider
  fixtures here are integration evidence, not new external Stripe acceptance.
- Diagnostic CLI ESLint and standalone TypeScript checks passed after correcting
  an unconfigured MJS console global and a standalone module-resolution import.

### Actual browser execution

All runs below use local Edge via Playwright's Chromium engine, isolated resources,
legitimate registration/email verification and mandatory MFA; no forged sessions.

| Final distinct scenarios | Result | Evidence |
|---|---:|---|
| Automatic creator upload/process/preview/download/edit/save/render/reload | 1 passed | `creator-journey.spec.ts`; real H.264 playback and FFprobe/hash assertions |
| Authoritative failed-stage retry | 1 passed | `retry-journey.spec.ts` |
| Direct URL import / refresh and provider-recognition UI | 4 passed | `url-import.spec.ts`, `social-url-providers.spec.ts` |
| Ordinary security management | 3 passed | `mfa-security-management.spec.ts` |
| Session/MFA, quotas, password reset, expiry and workspace isolation | 4 passed | `session-auth.spec.ts` |
| Consolidated administrator suite after capture fix | 4 passed | `admin-mfa.spec.ts`, 1.9 minutes |
| Final responsive UI, focus, search, simulated 503 recovery, billing display and mobile logout | 1 passed | `creator-ui.spec.ts`, 48.9 seconds |
| **Distinct browser scenarios** | **18 passed** | Sequential groups, not one consolidated 18-test invocation |

The initial combined administrator/MFA/session run reported **10 passed / 1 failed**
(6.4 minutes). Its sole failure was the new screenshot helper waiting for a sidebar
on the intentionally standalone admin page. The helper now checks whether a sidebar
exists; the subsequent complete four-admin run passed. The seven ordinary security/
session scenarios all completed successfully in the combined run; they are not
claimed as an independently repeated seven-test run. Earlier codec, editor-overflow,
registration-readiness and dialog-focus failures are described above, not hidden.

Creator AI providers were deterministic, while media processing, browser interaction,
Mailpit verification, PostgreSQL, queues, object storage and signed downloads were
real local operations. No external AI or social-provider acceptance is inferred from
these tests. Previous real-AI evidence remains unchanged.

There are **56 after screenshots** (14 surfaces × four widths) and **seven before
screenshots**. All captured after surfaces passed document-width assertions at
375/768/1280/1920px. Representative desktop overview/projects/processing and mobile
dialog/security/editor/results/admin frames were visually inspected. No unintended
page scrolling or clipped essential controls remain in those captures. The original
caption defect also has separate actual-container pixel evidence.

Accessibility acceptance includes title-field focus, native dialog Shift+Tab/Tab,
Escape and trigger-focus restoration, labeled selectors, live status, mobile drawer
background inertness, Escape/focus restoration and actual server-confirmed logout.
This is not a comprehensive WCAG certification, screen-reader audit or real iOS/
Safari device test.

The normal development database remained read-only. A staging read check still shows
STARTER/ACTIVE, the same protected staging subscription, exactly one 100,000-unit
grant, ledger total -15,861, 84,139 available and zero active reservations. No new
Stripe operation occurred.

## Final gates and classification

| Gate | Final result |
|---|---|
| Full unit suite | 224 passed; zero failed/skipped |
| Relevant isolated integration suite | 29 passed; zero failed/skipped |
| Distinct required browser scenarios | 18 passing across sequential groups, including corrected admin rerun |
| Responsive widths | 375 / 768 / 1280 / 1920px passed |
| Typecheck | Passed |
| ESLint | Passed; diagnostic scripts separately linted |
| Diagnostic CLI standalone TypeScript | Passed |
| Prisma validation | Passed; no migration introduced |
| Production monorepo build | Passed, including Web, API and worker |
| Canonical backup comparison after all gates | 55/55 tables identical; sequences equal |
| Protected staging credit baseline | One 100,000-unit grant; 84,139 available; no active reservations |
| Test lifecycle teardown | No E2E listeners left on 3100/3101 |

The full integration/provider matrix and real nine-minute AI acceptance were not
unnecessarily rerun: no API, identity, quota, subscription or inference contract
changed. The seven selected integration files directly cover the modified caption
runtime, durable/edited outputs and preserved billing invariants. No provider-opt-in
test is represented as executed in this phase. Production builds ran only after
browser and integration work completed.

**READY — CREATOR UI/UX ACCEPTANCE PASSED.** The primary surfaces share a consistent
presentation, project creation is compact and keyboard accessible, authenticated
creator/editing workflows pass, and billing/security remain intact. The discovered
mobile overflow, focus, startup and representative caption-clipping defects are fixed.

Remaining limitations:

- Before evidence exists for seven surfaces, not every historical in-flight/admin
  state. After evidence covers all requested surfaces and widths; those missing
  historical captures are not fabricated.
- Media/project cards do not invent unsupported private thumbnails. Signed video
  preview remains on demand, avoiding eager grants and large downloads.
- Search/counts describe loaded projects and their latest runs. No new backend
  pagination, aggregate metrics service or cross-project clip feed was introduced.
- Very long unbreakable captions and missing font glyphs still require a broader
  typography policy; the reported representative line is verified fixed in the
  actual staging renderer. Horizontal fit never compresses below 80%.
- Accessibility/browser evidence is local Edge and responsive viewport testing,
  not comprehensive WCAG certification or physical mobile-device testing.
- Existing page-level auth restoration duplication remains; no identity/cache
  architecture rewrite was justified in this UI phase.

No public deployment or production-release readiness is claimed. Existing staging
images were not redeployed with the new frontend; the source and production build
are ready for the next explicitly authorized rollout. No next product phase started.

## Safe repeat commands

Run from the repository root. Edge is used for actual H.264/AAC playback; no AI
model or Stripe service is needed. The first command prepares only the guarded
`clip_e2e` resources; subsequent groups reuse them. Tests register disposable users,
verify through Mailpit and enroll real disposable TOTP factors.

```powershell
$env:E2E_BROWSER_CHANNEL = 'msedge'
powershell -ExecutionPolicy Bypass -File scripts/run-creator-mfa-acceptance.ps1 -Suite All
powershell -ExecutionPolicy Bypass -File scripts/run-admin-acceptance.ps1 -Suite All -SkipPreparation
powershell -ExecutionPolicy Bypass -File scripts/run-creator-mfa-acceptance.ps1 -Suite UI -SkipPreparation
pnpm test
pnpm test:integration tests/integration/caption-safe-area.test.ts tests/integration/enhanced-composition-media.test.ts tests/integration/enhanced-composition.test.ts tests/integration/clip-edit.test.ts tests/integration/captions.test.ts tests/integration/billing-credits.test.ts tests/integration/billing-reconciliation.test.ts
pnpm typecheck
pnpm lint
pnpm db:validate
pnpm build
```

The optional staging-font probe requires the existing isolated worker container:
`pnpm exec tsx scripts/verify-staging-caption-layout.ts`. It creates only bounded
synthetic presentation files. It does not enqueue workflows or touch a database.
The baseline capture command records the currently deployed staging frontend; it
cannot recreate historical before screenshots after that deployment is upgraded.

## Source files created or modified

Created:

- `docs/PHASE_3G.md`
- `apps/web/app/creator.css`
- `apps/web/app/dashboard/page.tsx`
- `apps/web/app/components/dialog.tsx`
- `apps/web/app/components/projects-workspace.tsx`
- `apps/web/lib/creator-presentation.ts`
- `scripts/capture-phase3g-baseline.mjs`
- `scripts/verify-staging-caption-layout.ts`
- `tests/e2e/creator-ui.spec.ts`
- `tests/e2e/creator-visual.ts`
- `tests/unit/creator-library.test.ts`
- `tests/unit/creator-presentation.test.ts`
- `tests/integration/caption-safe-area.test.ts`

Modified:

- `apps/web/app/layout.tsx`
- `apps/web/app/components/product-ui.tsx`
- `apps/web/app/projects/page.tsx`
- `apps/web/app/projects/[projectId]/page.tsx`
- `apps/web/app/projects/[projectId]/clips/[clipId]/edit/page.tsx`
- `apps/web/app/usage/page.tsx`
- `apps/web/app/admin/page.tsx`
- `apps/web/next.config.ts`
- `packages/caption-engine/src/index.ts`
- `scripts/e2e-stack.mjs`
- `scripts/run-creator-mfa-acceptance.ps1`
- `playwright.config.ts`
- `tests/e2e/creator-journey.spec.ts`
- `tests/e2e/admin-mfa.spec.ts`

No migration, environment secret, package manifest/lockfile, Stripe record or
canonical development data was changed. Generated screenshots, traces, media,
pixel arrays and local execution logs remain ignored and must not be committed.
