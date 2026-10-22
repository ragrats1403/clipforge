# Phase 3E — Plans, subscriptions, and billing foundation

## Scope and authority

Phase 3E adds Stripe Checkout and Customer Portal integration in **Stripe test mode only**. PostgreSQL remains the application authority: Stripe evidence is reconciled into a workspace billing account, a versioned quota policy, and an integer credit ledger. Phase 2C remains authoritative for storage, upload, concurrency, and deployment safety constraints. No browser redirect grants an entitlement; signed webhooks do.

The public brand is currently configured as `ClipForge`, but database identity and entitlement logic use the stable brand-neutral codes `TRIAL`, `STARTER`, `CREATOR`, and `PRO`. The existing `internal-owner-quota-v1` policy is not a commercial plan and billing reconciliation never changes it.

## Initial beta catalog

| Plan | Price | Credits | Storage | Concurrency | Maximum upload |
|---|---:|---:|---:|---:|---:|
| TRIAL | $0 | 15 lifetime | 1 GB | 1 | 500 MB |
| STARTER | $12.99/month | 100/billing period | 20 GB | 1 | 3 GB |
| CREATOR | $29.99/month | 350/billing period | 75 GB | 2 | 5 GB |
| PRO | $59.99/month | 900/billing period | 200 GB | 4 | 10 GB |

Creator is the recommended plan. Prices and quotas are initial beta decisions and should be revisited using observed inference, storage, bandwidth, rendering, source-duration, clip-count, and customer-usage costs.

Commercial limits never override deployment hard limits. Effective upload and URL-import limits are the minimum of the plan entitlement and the configured infrastructure ceiling.

## Credit accounting

One displayed AI credit is 1,000 integer credit units. No balance uses floating point. Initial cost rules are:

- standard source processing: 1,000 units per source minute;
- semantic re-analysis: 300 units per source minute;
- edited rendering: 250 units per output minute;
- URL provider resolution, metadata lookup, preview, and download: zero.

Durations are charged with integer arithmetic and partial units round up. Before expensive work, the API obtains a workspace advisory lock, calculates the duration-derived requirement, verifies the active grant, and creates an idempotent reservation in the same database transaction as workflow creation. Completion writes an immutable negative ledger entry and settles the reservation; failure or cancellation releases it.

Reservations and consumption entries identify their specific credit grant. Therefore consumption from an earlier Stripe period cannot reduce a later period. Paid grants use Stripe subscription period boundaries and do not roll over. The trial grant has no period and is issued exactly once. Trial eligibility requires a verified application email and successful Stripe Setup Checkout; a SHA-256 digest of Stripe's card fingerprint is globally unique. The raw fingerprint is not stored.

Trial exhaustion preserves projects and completed downloads but blocks new credit-consuming work. It never starts a subscription automatically.

## Stripe lifecycle

Checkout sessions and portal sessions are created server-side and require a workspace OWNER. The client supplies only `STARTER`, `CREATOR`, or `PRO`; the server maps that code to configured Price IDs. Existing subscribers are directed to the Stripe portal instead of creating a second subscription.

Webhook bodies are signature verified from Nest's raw request body. Live-mode events and live secret keys are rejected. Event IDs and credit-grant idempotency keys prevent duplicate application. Reconciliation retrieves current subscription state, so stale or out-of-order events cannot overwrite a newer `latestStripeEventCreatedAt` state. Credits are issued on `invoice.paid`, once for the retrieved billing period.

Active subscriptions grant their plan. A `past_due` subscription retains its current entitlement through the already-recorded current period; no new period credit grant is created without `invoice.paid`. Canceled/otherwise non-entitled subscriptions fall back to TRIAL hard limits without creating a new trial grant. Cancellation-at-period-end is represented by `pendingPlan=TRIAL` and `pendingPlanEffectiveAt`.

Downgrades never delete media. If existing usage exceeds the new quota, Phase 2C blocks additional consuming operations.

## Configuration and test bootstrap

Billing is disabled by default. To configure a Stripe test environment, inject `STRIPE_SECRET_KEY=sk_test_...` outside Git and run:

```text
pnpm billing:stripe:bootstrap
```

The idempotent bootstrap reconciles products identified by stable plan-code metadata and monthly USD prices. It prints only non-secret Price IDs. Configure `STRIPE_WEBHOOK_SECRET`, the three resulting Price IDs, and then explicitly set `BILLING_ENABLED=true`. Forward Stripe test events to `/billing/webhooks/stripe` using Stripe CLI or an equivalent test webhook endpoint.

The configuration parser rejects `sk_live_` and rejects enabling billing without the webhook secret and all Price IDs. Phase 3E contains no live-mode override.

## API and UI

- `GET /billing/plans` returns the public catalog.
- `GET /billing/summary` returns the authorized workspace plan and integer-unit balance.
- `POST /billing/trial/setup` creates trial card-verification Checkout.
- `POST /billing/checkout` creates paid subscription Checkout.
- `POST /billing/portal` creates an OWNER-authorized portal session.
- `POST /billing/webhooks/stripe` accepts signed Stripe events.

The pricing page presents human-readable limits and the Usage & Limits page reuses Phase 2C usage while adding current plan, credit balance, renewal/pending state, upgrade, and portal actions.

## Known limitations

- This phase has monthly billing only and test mode only.
- Portal plan-change timing depends on the Stripe test portal configuration; ClipForge reconciles the plan actually reported by Stripe.
- Taxes, coupons, trials that become subscriptions, annual billing, metered overages, credit packs, seats, refunds, and live charging are intentionally absent.
- Deployment hard limits can be lower than commercial catalog limits.
