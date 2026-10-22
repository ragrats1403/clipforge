# Stripe test-mode setup on Windows

Phase 3E accepts Stripe test mode only. Never put credentials in Git or chat. The canonical local configuration file is the repository-root `.env`; it is ignored by Git. `.env.example` contains placeholders only.

## One-time toolchain setup

The repository requires Node 24 and pnpm 11.19.0. Verify a fresh PowerShell session:

```powershell
node --version
npm --version
pnpm --version
pnpm install --frozen-lockfile
```

## Stripe setup

1. Add `STRIPE_SECRET_KEY=sk_test_...` to `.env` locally.
2. Run `pnpm billing:stripe:doctor`.
3. Run `powershell -ExecutionPolicy Bypass -File scripts/setup-stripe-test.ps1`.
4. Copy the three non-secret `STRIPE_*_PRICE_ID` lines printed by the bootstrap into `.env`.
5. Install/login to Stripe CLI: `winget install --id Stripe.StripeCli --exact`, then `stripe login`.
6. Start forwarding: `stripe listen --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed --forward-to http://localhost:3001/billing/webhooks/stripe`.
7. Put the displayed signing secret in `.env` as `STRIPE_WEBHOOK_SECRET=whsec_...`; do not commit or share it.
8. Set `BILLING_ENABLED=true`, rerun `pnpm billing:stripe:doctor`, then start the app normally.
9. Run `pnpm billing:stripe:acceptance`. For remote Price validation, set `RUN_STRIPE_E2E=true` in that PowerShell process first.
10. Exercise trial setup and a paid Checkout using Stripe test cards. The browser return is not authoritative; signed webhook reconciliation is.

The bootstrap is idempotent, creates no recurring Trial price, and validates Starter ($12.99), Creator ($29.99), and Pro ($59.99) as monthly USD test Prices. Stripe-hosted authentication and card entry remain intentional manual browser steps.
