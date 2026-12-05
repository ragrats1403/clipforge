# Phase 3H.3B.2 - private-staging Mailpit policy

## Findings recorded before implementation
API and worker both call shared loadConfig before startup. Production explicitly
rejects test-smtp and localhost/Mailpit. Google staging's offline validator also
requires TLS port 465 and credentials. Nodemailer retains normal certificate
verification. Existing verified images contain the old policy and cannot accept
the new exception. No MFA, token, session or notification redesign is needed.

## Decision and exact authorization
Defaults remain DEPLOYMENT_PROFILE=standard and PRIVATE_STAGING_MAIL_SINK=false.
Private acceptance requires both:
```dotenv
DEPLOYMENT_PROFILE=private-staging-acceptance
PRIVATE_STAGING_MAIL_SINK=true
EMAIL_PROVIDER=smtp
EMAIL_FROM=acceptance@clipforge.invalid
SMTP_HOST=private-staging-mailpit
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
```
Additionally require NODE_ENV=production, session authentication, disabled dev
auth, Secure cookies, HTTPS APP_PUBLIC_URL, database path /clip_google_staging,
and queue clip-google-staging. Existing global Stripe TEST-only validation stays
in force. Missing, unknown or conflicting settings fail closed. The staging
validator reuses loadConfig for explicitly configured profiles; normal staging
still requires implicit TLS 465 and SMTP credentials. No existing production
TLS/auth requirement was removed. All ordinary production templates unchanged.

The worker rejects recipients except a single syntactically constrained address
in the reserved .invalid domain before SMTP. No real addresses, recipient lists
or display-name recipient syntax permitted in this profile. Errors omit addresses.
Normal SMTP delivery remains unchanged. MFA, verification/reset token validation,
CSRF, sessions, authorization, audit, durable retries and billing are unchanged.

## Network isolation
The optional LAST overlay compose.private-staging-mail.yml (after production and
Google staging) creates a separate internal Docker network. Only API, worker and
the digest-pinned Mailpit service join it. Mailpit has no published SMTP/UI port,
app env_file, host mount or persistent mail volume. The overlay also removes
proxy port publication. Messages are ephemeral, capped at 200; memory 128 MiB.
Relay/forward configs and upstream hosts are empty; automatic relay is false.
No external network route for Mailpit. Inspect only via trusted private Docker
exec/IAP administration. Never expose the UI via Caddy or publish SMTP ports.

Plain SMTP here has no TLS/authentication and is NOT production-grade delivery.
Variables alone cannot prove network privacy: reviewed rendered Compose plus
VM firewall isolation are required. Do not use this profile with real user data.
A hostile Docker host remains outside this boundary. The ordinary production
and public staging profiles continue rejecting the sink. No generic SMTP
security-disable flag or authentication bypass introduced.

Official Mailpit references reviewed:
- [Runtime options](https://mailpit.axllent.org/docs/configuration/runtime-options/)
- [Relay](https://mailpit.axllent.org/docs/configuration/smtp-relay/)
- [Forwarding](https://mailpit.axllent.org/docs/configuration/smtp-forward/)
No dependencies added.

## Executed local validation
- New policy tests: 28/28 PASS. Includes authorized shared startup config, ordinary
  production/public or unknown profile denial, missing authorization/opt-in,
  bad/external host and port, conflicting TLS/auth, dev auth/insecure cookies,
  wrong DB/queue, HTTP URL, real sender, live Stripe, token/MFA key validation,
  recipient refusal and unchanged normal SMTP behavior.
- Staging safety: 31/31 PASS, including five new offline/shared-policy cases.
- Focused policy + staging + auth-security + account-action run: 66/66 PASS.
- Entire unit directory: 489/489 PASS, 41 files, no failures/skips; 67.36 seconds.
- Typecheck and ESLint: PASS.
- Release-lock validator: PREPARATION_VALIDATED; four images; deploymentAuthorized=false.
- Merged Compose JSON: PASS; internal network, no proxy/SMTP/UI published ports,
  API/worker network membership and exact sink host verified.
- Final Gitleaks/staged diff checks performed before commit. Initial scan flagged
  hard-coded synthetic crypto test strings; replaced with runtime-random fixture
  keys rather than suppressing the findings. No actual credential was discovered.

Commands executed:
```text
pnpm exec vitest run tests/unit --exclude '**/.deploy-test-*/**'
pnpm exec vitest run tests/unit/private-staging-mail.test.ts tests/unit/google-staging-safety.test.ts tests/unit/auth-security.test.ts tests/unit/account-actions.test.ts --exclude '**/.deploy-test-*/**'
pnpm typecheck
pnpm lint
node scripts/validate-staging-release.mjs --evidence-file infrastructure/releases/staging-7d39f98.evidence.json
node .deploy-test-3h3b2/compose-check.mjs
```
Ignored helper renders production + Google + private-mail overlays with a synthetic
ignored env file and asserts the parsed config. No real credentials loaded.
Full unit run preceded final explicit-flag validator strengthening and random-key
fixture edit; final focused tests rerun afterward. No semantic source changes
made after those focused checks.

Not run: real SMTP/Mailpit delivery, API/worker runtime bootstrap, MFA/database
integration, browser workflows, production image builds or cloud runtime tests.
Docker daemon is unavailable (dockerDesktopLinuxEngine pipe absent); Compose
rendering does not require it. Provider tests mock sendMail and prove the gate,
not actual delivery. Existing MFA/email integration results are not claimed here.
No canonical DB or cloud database access occurred.

## Image compatibility and remaining work
New API and worker images REQUIRED (shared configuration and worker provider
changed). Web/migrate need no behavioral changes for this policy; future release
scope must be separately reviewed. Existing four verified image digests unchanged.
Required sequence: review local commit, approve push/CI, separately approve an
immutable private image release, verify GHCR privacy/digests/association, separately
approve GAR transfer/integrity checks, prepare a new reviewed lock, then obtain
bounded deployment authorization. Nothing published, transferred or deployed here.
Old images correctly retain the old Mailpit rejection.

Silo runtime compatibility and Ollama alias correction remain pending, unchanged.
No VM restart, new cloud resource, IAM change, Stripe operation, MFA factor change,
protected database operation, commit push or release workflow execution performed.
No fresh cloud-state claim: last verified VM state remains TERMINATED.

## Files changed in this local commit
1. packages/config/src/index.ts
2. workers/jobs/src/email-services.ts
3. scripts/validate-staging-release.mjs
4. infrastructure/compose.private-staging-mail.yml
5. tests/unit/private-staging-mail.test.ts
6. tests/unit/google-staging-safety.test.ts
7. docs/PHASE_3H_3B_2.md

Ignored synthetic helper/env/log/scan files: .deploy-test-3h3b2/.
Prior Phase 3H.2B, 3H.3A, 3H.3B, 3H.3B.1 documentation and GAR transfer receipt
preserved outside this commit; working tree retains those preexisting changes.

Classification: LOCAL POLICY/OFFLINE VALIDATION PASS. Runtime/cloud acceptance
PENDING. No assertion of deployed full-stack readiness.

## Approved push and remote CI (2026-10-26)
Approved commit `3e81a17ba3178cad4292e63253f6b6ed80786d52` pushed normally to
private `ragrats1403/clipforge`, branch main. Parent matched remote main
`a66b690a770f94732da89444fcdc2d8e1181a3a6`; exactly the seven reviewed files.
One-commit Gitleaks scan passed; diff check passed. Local and remote main match.
Authenticated GitHub repository page visibly showed Private. Connector access
returned 404 (not evidence of repository deletion); browser session verified it.
CI run: https://github.com/ragrats1403/clipforge/actions/runs/40227519724
Remote CI **SUCCESS**, total duration **5m 19s**, validate job **5m 14s**.
Hosted unit suite: **494 passed**, 42 files, no failures/skips (standard pnpm test
also includes five tests outside the earlier local tests/unit directory).
Hosted integration: **168 passed, 10 intentional provider skips**, 29 files passed
and four skipped (33 total). No unexpected skips or unhandled-rejection failures
reported; production builds ran after successful integration. Prisma validation,
TypeScript and ESLint PASS. Production application/shared-package builds PASS.
Hosted dedicated regressions observed: private-staging-mail 28 PASS, Google
staging safety 31 PASS, GHCR release-policy 44 PASS, registry-transfer 18 PASS,
auth-security 4 PASS. Full unfiltered integration command includes MFA/auth,
security concurrency, key rotation and durable mail/security-notification tests;
MFA core 2 PASS observed directly. No browser/live SMTP acceptance claimed.
Screenshot: ignored .deploy-test-3h3b2/remote-ci-success.png.
This section is a local, uncommitted/unpushed post-CI documentation update.

### Mail-path preflight
Repository search across apps/workers/packages/scripts found only one Nodemailer
transport, in workers/jobs/src/email-services.ts. API AuthService.issue creates
verification/reset token, EmailDelivery and EMAIL_DELIVERY outbox intent in the
transaction. queueSecurityNotification likewise persists SECURITY_NOTIFICATION.
The worker dispatcher routes both types through processors sharing one
SmtpEmailProvider. Therefore API-triggered flows cross the same .invalid recipient
gate before sendMail; API does not send SMTP directly. Operator security commands
queue the same notifications. No alternate application SMTP transport found.
This is a source architecture audit, not a live non-delivery network test.

### Exact image dependency graph and proposed release
Required rebuilds:
- clip-api: depends on @clip/config, deployed into its runtime package by Dockerfile.api.
- clip-worker: depends on @clip/config and contains changed email-services provider.

Can retain existing verified digests:
- clip-web: Next standalone runtime, only Next/React dependencies, no @clip/config
  imports in Web; shared config not part of its application behavior.
- clip-migrate: deploys @clip/database/Prisma only; no @clip/config dependency,
  migration/schema change or changed migration runtime.
Docker COPY of the entire checkout may invalidate build cache but does not imply
all four runtime images require a functional rebuild.

Proposed sequence, not authorized or executed:
1. Successful exact-SHA trusted-main CI prerequisite.
2. Review whether to retain Web/migrate and approve two manual publishing runs,
   input image=api then image=worker, both main at exact approved SHA. Existing
   workflow supports one image or all, not the pair in one execution. Alternatively
   explicitly approve one all-images run, acknowledging two unnecessary rebuilds.
   Do not silently dispatch all or change workflow. Immutable SHA tags, linux/amd64,
   ephemeral GITHUB_TOKEN; preserve actor/private/main/CI gates.
3. Verify each new image index digest, AMD64 manifest, revision/source labels,
   authenticated digest pull, compressed registry sizes and private package identity.
   Review actual package settings for repository association/inherited Actions
   access for each exact digest. Missing REST repository metadata is INCONCLUSIVE,
   not approval. Retain verified old-image evidence for retained Web/migrate.
4. Prepare separately reviewed new release evidence/lock, with per-image source
   revisions explicit if retaining older images. Current lock/evidence and transfer
   policy assume a single four-image historical source, so mixed-revision releases
   are NOT supported automatically; approve a narrowly scoped tooling change first
   or approve a coherent all-four rebuild. Never relabel old content as new source.
5. Transfer preparation also needs a reviewed update: transfer-staging-images.mjs
   pins historical source 7d39f98 and evidence hash. Existing transfer workflow has
   no dependency installation, while validate-staging-release now imports shared
   config/Zod. Future execution requires an approved dependency/bootstrap correction
   or a reviewed dependency-free release-only validation separation. Do not execute
   the old transfer workflow against this new release or expand IAM to fix code.
6. After approved private GHCR release and separately approved GAR transfer, verify
   exact index/content preservation, privacy, source metadata and all manifest gates.
   Record new destination digests in a newly reviewed deployment lock; preserve the
   historical receipt. Separately authorize VM start and deployment afterward.

Rollback: retain previous application digest set and env/Compose snapshots; change
application images back only under deployment approval. Do not delete volumes or
roll back database migrations automatically. No migrations introduced here. Old
images reject private mail sink settings: rollback must restore their permitted
SMTP config, or leave API/worker stopped; never evade validation. Do not claim
rollback can restore a healthy mail stack with incompatible sink settings.

Remaining blockers: unverified Silo runtime contracts, invalid original Ollama
alias, no new image release yet, private mail runtime acceptance pending, transfer
bootstrap/new-release policy preparation above. No publishing/transfer/cloud/VM,
Silo/Ollama, Stripe/MFA, database or volume changes in this push task.
