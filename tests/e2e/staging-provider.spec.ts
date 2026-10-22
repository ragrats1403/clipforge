import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerAndEnroll } from './mfa.js';
import { stagingOperation } from './local-staging-operator.js';
const apiRequire = createRequire(resolve('apps/api/package.json'));
const Stripe = apiRequire('stripe');
const statePath = '.deploy-test-3f1/provider-resource.json';
const config = Object.fromEntries(readFileSync('.deploy-test-3f1/provider.env', 'utf8').split(/\r?\n/).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)]; }));
test('resume the same paid fixture with no second subscription', async ({ page }) => {
  test.skip(!existsSync(statePath), 'No existing resource to resume');
  const saved = JSON.parse(readFileSync(statePath, 'utf8'));
  expect(config.STRIPE_SECRET_KEY.startsWith('sk_test_')).toBe(true);
  const stripe = new Stripe(config.STRIPE_SECRET_KEY);
  expect((await stripe.accounts.retrieve()).id).toBe('acct_1UPgBuB3qGhJjnlw');
  let subscription = await stripe.subscriptions.retrieve(saved.subscriptionId);
  expect(subscription).toMatchObject({ livemode: false, status: 'active', customer: saved.customerId, metadata: { workspaceId: saved.workspaceId, acceptanceRun: saved.run } });
  expect(['sub_1UQ4H9B3qGhJjnlwOqAuTx20', 'sub_1UPjSLB3qGhJjnlwHMDoulJa']).not.toContain(subscription.id);
  if (process.env.ALLOW_ONE_APPROVED_STAGING_RENEWAL === 'true' && !saved.renewalInvoiceId) {
    // Separately approved single test invoice. Stable provider idempotency key
    // makes an interrupted request safe to resume without a second renewal.
    subscription = await stripe.subscriptions.update(subscription.id, { billing_cycle_anchor: { type: 'now' }, proration_behavior: 'none', payment_behavior: 'error_if_incomplete', expand: ['latest_invoice'] }, { idempotencyKey: `${saved.run}-approved-renewal-once` });
    saved.renewalInvoiceId = subscription.latest_invoice.id;
    saved.originalInvoiceId = saved.invoiceId;
    saved.invoiceId = saved.renewalInvoiceId;
    writeFileSync(statePath, JSON.stringify(saved, null, 2));
  }
  if (process.env.ALLOW_ONE_APPROVED_STAGING_RENEWAL === 'true' && saved.renewalInvoiceId === saved.originalInvoiceId) {
    // Flexible billing reset did not invoice. Issue the separately approved
    // single catalog-priced TEST invoice, linked to this same subscription.
    // This is manual provider billing, NOT an automatic-renewal claim.
    if (!saved.additionalInvoiceId) {
      const additional = await stripe.invoices.create({ customer: saved.customerId, subscription: subscription.id, auto_advance: false, metadata: { acceptanceRun: saved.run } }, { idempotencyKey: `${saved.run}-additional-invoice` });
      expect(additional.livemode).toBe(false);
      saved.additionalInvoiceId = additional.id;
      writeFileSync(statePath, JSON.stringify(saved, null, 2));
    }
    let additional = await stripe.invoices.retrieve(saved.additionalInvoiceId);
    expect(additional).toMatchObject({ livemode: false, customer: saved.customerId, metadata: { acceptanceRun: saved.run } });
    if (additional.status === 'draft') {
      const price = await stripe.prices.retrieve(config.STRIPE_STARTER_PRICE_ID);
      expect(price).toMatchObject({ livemode: false, currency: 'usd', unit_amount: 1299, recurring: { interval: 'month' } });
      // Invoice items do not accept recurring Price IDs. Use the independently
      // verified catalog amount without creating another Stripe Product/Price.
      expect(additional.lines.data).toHaveLength(0);
      await stripe.invoiceItems.create({ customer: saved.customerId, invoice: additional.id, amount: price.unit_amount, currency: price.currency, description: 'Approved staging TEST acceptance invoice', metadata: { catalogPriceId: price.id, acceptanceRun: saved.run } }, { idempotencyKey: `${saved.run}-additional-catalog-amount-line` });
      additional = await stripe.invoices.finalizeInvoice(additional.id, {}, { idempotencyKey: `${saved.run}-additional-finalize` });
    }
    expect(additional.amount_due).toBe(1299);
    if (additional.status === 'open') additional = await stripe.invoices.pay(additional.id, { payment_method: subscription.default_payment_method }, { idempotencyKey: `${saved.run}-additional-pay` });
    expect(additional.status).toBe('paid');
    saved.invoiceId = additional.id;
    writeFileSync(statePath, JSON.stringify(saved, null, 2));
  }
  const invoice = await stripe.invoices.retrieve(saved.invoiceId);
  expect(invoice).toMatchObject({ livemode: false, status: 'paid', amount_paid: 1299, amount_remaining: 0 });
  // Provider-generated update, no new payment or subscription. Tests repeated
  // canonical reconciliation while preserving the original paid-period identity.
  await stripe.subscriptions.update(subscription.id, { metadata: { acceptanceVerification: 'post-paid-idempotency-v1' } });
  await expect.poll(() => stagingOperation<number>(`return db.workspaceProductEntitlement.count({where:{workspaceId:${JSON.stringify(saved.workspaceId)},stripeSubscriptionId:${JSON.stringify(subscription.id)},currentPlan:'STARTER',status:'ACTIVE'}});`), { timeout: 60_000 }).toBe(1);
  const events = await stripe.events.list({ type: 'invoice.paid', limit: 20 });
  const event = events.data.find((e: { data: { object: { id: string } } }) => e.data.object.id === invoice.id);
  expect(event).toBeTruthy();
  await expect.poll(() => stagingOperation<number>(`return db.billingWebhookEvent.count({where:{stripeEventId:${JSON.stringify(event.id)}}});`), { timeout: 90_000 }).toBe(1);
  const grants = stagingOperation<{ count: number; units: string }>(`const where={workspaceId:${JSON.stringify(saved.workspaceId)},kind:'PAID_PERIOD',sourceId:${JSON.stringify(subscription.id)}};return{count:await db.creditGrant.count({where}),units:(await db.creditGrant.findFirstOrThrow({where})).units};`);
  expect(grants).toEqual({ count: 1, units: '100000' });
  await registerAndEnroll(page, 'Staging Stripe Isolation Observer');
  expect((await page.request.get('https://localhost:8443/api/billing/summary', { headers: { 'x-workspace-id': saved.workspaceId } })).status()).toBe(404);
  expect((await page.request.post('https://localhost:8443/api/billing/webhooks/stripe', { headers: { 'stripe-signature': 'invalid' }, data: { id: event.id } })).status()).toBe(400);
  const current = subscription.items.data[0];
  const canonical = stagingOperation<{ start: string; end: string; customer: string }>(`const row=await db.workspaceProductEntitlement.findUniqueOrThrow({where:{workspaceId_productCode:{workspaceId:${JSON.stringify(saved.workspaceId)},productCode:'CLIPPING'}}});return{start:row.currentPeriodStart.toISOString(),end:row.currentPeriodEnd.toISOString(),customer:(await db.workspaceBillingAccount.findUniqueOrThrow({where:{workspaceId:${JSON.stringify(saved.workspaceId)}}})).stripeCustomerId};`);
  expect(canonical).toEqual({ start: new Date(current.current_period_start * 1000).toISOString(), end: new Date(current.current_period_end * 1000).toISOString(), customer: saved.customerId });
  writeFileSync(statePath, JSON.stringify({ ...saved, eventId: event.id, phase: 'verified', grantCount: grants.count, grantUnits: grants.units }, null, 2));
});
test('genuine Stripe TEST paid invoice reconciles across HTTPS to exactly one staging grant', async ({ page }) => {
  test.skip(existsSync(statePath), 'Existing resource: resume test prevents another purchase');
  expect(config.STRIPE_SECRET_KEY.startsWith('sk_test_')).toBe(true);
  const stripe = new Stripe(config.STRIPE_SECRET_KEY);
  expect((await stripe.accounts.retrieve()).id).toBe('acct_1UPgBuB3qGhJjnlw');
  const price = await stripe.prices.retrieve(config.STRIPE_STARTER_PRICE_ID);
  expect(price).toMatchObject({ livemode: false, currency: 'usd', unit_amount: 1299, recurring: { interval: 'month' } });
  await registerAndEnroll(page, 'Staging Stripe Disposable');
  const api = 'https://localhost:8443/api', origin = { Origin: 'https://localhost:8443' };
  const me = await (await page.request.get(`${api}/auth/me`)).json(), workspaceId = me.workspaces[0].workspace.id;
  expect(me.session.assurance).toBe('MFA_VERIFIED');
  const headers = { ...origin, 'x-workspace-id': workspaceId }, run = `staging-3f1b1-${workspaceId}`;
  const customer = await stripe.customers.create({ metadata: { workspaceId, acceptanceRun: run } }, { idempotencyKey: `${run}-customer` });
  expect(customer.livemode).toBe(false);
  writeFileSync(statePath, JSON.stringify({ run, workspaceId, customerId: customer.id, phase: 'customer-created' }, null, 2));
  const method = await stripe.paymentMethods.attach('pm_card_visa', { customer: customer.id });
  expect(method.livemode).toBe(false);
  const subscription = await stripe.subscriptions.create({ customer: customer.id, default_payment_method: method.id, items: [{ price: price.id }], payment_behavior: 'error_if_incomplete', metadata: { workspaceId, acceptanceRun: run }, expand: ['latest_invoice'] }, { idempotencyKey: `${run}-subscription` });
  expect(subscription.livemode).toBe(false);
  expect(['sub_1UQ4H9B3qGhJjnlwOqAuTx20', 'sub_1UPjSLB3qGhJjnlwHMDoulJa']).not.toContain(subscription.id);
  writeFileSync(statePath, JSON.stringify({ run, workspaceId, customerId: customer.id, subscriptionId: subscription.id, invoiceId: subscription.latest_invoice.id, phase: 'subscription-created' }, null, 2));
  expect(subscription.status).toBe('active');
  expect(subscription.latest_invoice).toMatchObject({ status: 'paid', amount_remaining: 0, amount_paid: 1299, currency: 'usd', livemode: false });
  await expect.poll(async () => (await (await page.request.get(`${api}/billing/summary`, { headers })).json()).credits.availableUnits, { timeout: 90_000 }).toBe('100000');
  const summary = await (await page.request.get(`${api}/billing/summary`, { headers })).json();
  expect(summary.account).toMatchObject({ currentPlan: 'STARTER', status: 'ACTIVE', stripeSubscriptionId: subscription.id, stripePriceId: price.id });
  const events = await stripe.events.list({ type: 'invoice.paid', limit: 20 });
  const event = events.data.find((e: { data: { object: { id: string } } }) => e.data.object.id === subscription.latest_invoice.id);
  expect(event).toBeTruthy(); expect(event.livemode).toBe(false);
  const evidence = stagingOperation<{ grants: number; units: string; events: number; account: string; trial: number }>(`const workspaceId=${JSON.stringify(workspaceId)};return{grants:await db.creditGrant.count({where:{workspaceId,kind:'PAID_PERIOD'}}),units:(await db.creditGrant.findFirstOrThrow({where:{workspaceId,kind:'PAID_PERIOD'}})).units,events:await db.billingWebhookEvent.count({where:{stripeEventId:${JSON.stringify(event.id)}}}),account:(await db.workspaceBillingAccount.findUniqueOrThrow({where:{workspaceId}})).stripeCustomerId,trial:await db.creditGrant.count({where:{workspaceId,kind:'TRIAL_LIFETIME'}})};`);
  expect(evidence).toEqual({ grants: 1, units: '100000', events: 1, account: customer.id, trial: 0 });
  // Re-fetching canonical UI and normal periodic reconciliation cannot issue a grant.
  await page.goto(`/usage?workspace=${workspaceId}`); await page.reload();
  await expect(page.getByText('STARTER', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('100 AI credits available', { exact: false })).toBeVisible();
  const invalid = await page.request.post(`${api}/billing/webhooks/stripe`, { headers: { 'stripe-signature': 'invalid' }, data: { id: event.id } }); expect(invalid.status()).toBe(400);
  expect((await page.request.get(`${api}/billing/summary`, { headers: { ...headers, 'x-workspace-id': '00000000-0000-4000-8000-000000000001' } })).status()).toBe(404);
  expect(stagingOperation<number>(`return db.creditGrant.count({where:{workspaceId:${JSON.stringify(workspaceId)}}});`)).toBe(1);
  writeFileSync(statePath, JSON.stringify({ run, workspaceId, customerId: customer.id, subscriptionId: subscription.id, invoiceId: subscription.latest_invoice.id, eventId: event.id, grantUnits: evidence.units, grantCount: evidence.grants, phase: 'verified', evidenceType: 'REAL_STRIPE_API_AND_SIGNED_CLI_DELIVERY_NOT_HOSTED_CHECKOUT' }, null, 2));
});
