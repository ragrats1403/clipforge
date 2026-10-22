// Read-only provider audit. Never prints keys or customer personal information.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const Stripe = require('stripe');
const values = Object.fromEntries((await readFile('.env', 'utf8')).split(/\r?\n/).filter(line => /^[A-Z_][A-Z_0-9]*=/.test(line)).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).replace(/^(["'])(.*)\1$/, '$2')]; }));
const key = values.STRIPE_SECRET_KEY;
if (!key?.startsWith('sk_test_')) throw new Error('TEST key required; no provider requests made');
const stripe = new Stripe(key);
const account = await stripe.accounts.retrieve();
const protectedIds = new Set(['sub_1UQ4H9B3qGhJjnlwOqAuTx20', 'sub_1UPjSLB3qGhJjnlwHMDoulJa']);
const subscriptions = await stripe.subscriptions.list({ limit: 100, status: 'all' });
if (subscriptions.data.some(s => s.livemode)) throw new Error('Unexpected live subscription');
const candidates = subscriptions.data.filter(s => !protectedIds.has(s.id) && (s.metadata.acceptanceRun || s.metadata.workspaceId));
console.log(JSON.stringify({ evidence: 'READ_ONLY_REAL_PROVIDER', accountId: account.id, testKey: true, boundedSubscriptionCount: subscriptions.data.length, more: subscriptions.has_more, candidates: candidates.map(s => ({ id: s.id, status: s.status, workspaceId: s.metadata.workspaceId ?? null, acceptanceRun: s.metadata.acceptanceRun ?? null, priceId: s.items.data[0]?.price.id, customerId: typeof s.customer === 'string' ? s.customer : s.customer.id })), protectedIdsExcluded: true }, null, 2));
if (process.argv.includes('--staging-fixture')) {
  const saved = JSON.parse(await readFile('.deploy-test-3f1/provider-resource.json', 'utf8'));
  if (protectedIds.has(saved.subscriptionId)) throw new Error('Protected target refused');
  const sub = await stripe.subscriptions.retrieve(saved.subscriptionId);
  if (sub.livemode || sub.metadata.workspaceId !== saved.workspaceId || sub.metadata.acceptanceRun !== saved.run) throw new Error('Wrong fixture');
  const invoices = await stripe.invoices.list({ subscription: sub.id, limit: 5 });
  console.log(JSON.stringify({ fixtureSubscription: sub.id, billingMode: sub.billing_mode, anchor: sub.billing_cycle_anchor, items: sub.items.data.map(i => ({ id: i.id, start: i.current_period_start, end: i.current_period_end })), invoices: invoices.data.map(i => ({ id: i.id, status: i.status, amountPaid: i.amount_paid, amountDue: i.amount_due, reason: i.billing_reason })) }, null, 2));
}
