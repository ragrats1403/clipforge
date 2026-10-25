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
