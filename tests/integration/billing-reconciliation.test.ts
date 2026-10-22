import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { BillingService } from "../../apps/api/src/billing.service.js";
import { CreditService } from "../../apps/api/src/credit.service.js";
import type { BillingProvider, ProviderSubscription } from "../../apps/api/src/billing-provider.js";

const config = loadConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: (process.env.INTEGRATION_DATABASE_URL ?? 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public'), REDIS_URL: "redis://localhost:6379", S3_ENDPOINT: "http://localhost:9000", S3_REGION: "us-east-1", S3_BUCKET: "clip-artifacts", S3_ACCESS_KEY_ID: "clip_dev_access", S3_SECRET_ACCESS_KEY: "clip_dev_secret_key", S3_FORCE_PATH_STYLE: "true", WEB_ORIGIN: "http://localhost:3000", APP_PUBLIC_URL: "http://localhost:3000", BILLING_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", STRIPE_STARTER_PRICE_ID: "price_starter", STRIPE_CREATOR_PRICE_ID: "price_creator", STRIPE_PRO_PRICE_ID: "price_pro" });
const db = createPrismaClient(config.DATABASE_URL);
class FakeProvider implements BillingProvider {
  event!: Stripe.Event; subscription!: ProviderSubscription; fingerprint = "card-fixture"; checkoutPrice = "";
  createCheckout = async (input: Parameters<BillingProvider["createCheckout"]>[0]) => { this.checkoutPrice = input.priceId; return { id: "cs_test", url: "https://checkout.stripe.test/session" }; };
  createTrialSetup = async () => ({ id: "cs_setup", url: "https://checkout.stripe.test/setup" });
  createPortal = async () => ({ url: "https://billing.stripe.test/portal" });
  constructEvent = () => this.event;
  retrieveSubscription = async () => this.subscription;
  retrieveSetupFingerprint = async () => ({ customerId: "cus_test", fingerprint: this.fingerprint });
}
const provider = new FakeProvider(), credits = new CreditService(db, config), service = new BillingService(db, config, provider, credits);
let userId = "", workspaceId = "", externalUserId = "";
const eventPrefix = randomUUID();
const event = (id: string, type: string, created: number, object: object) => ({ id, type, created, livemode: false, data: { object } }) as Stripe.Event;

describe("Phase 3E Stripe test-mode reconciliation", () => {
  beforeAll(async () => {
    externalUserId = `billing-${randomUUID()}`;
    const workspace = await db.workspace.create({ data: { name: "Billing workspace", quotaPolicy: { create: { policyVersion: "plan-trial-v1" } } } });
    const user = await db.user.create({ data: { externalId: externalUserId, displayName: "Billing Owner", email: `${externalUserId}@example.test`, normalizedEmail: `${externalUserId}@example.test`, emailVerifiedAt: new Date(), memberships: { create: { role: "OWNER", workspaceId: workspace.id } } } });
    userId = user.id; workspaceId = workspace.id;
  });
  afterAll(async () => { await db.workspace.delete({ where: { id: workspaceId } }); await db.user.delete({ where: { id: userId } }); await db.$disconnect(); });
  it("grants a verified-card trial once and handles duplicate delivery", async () => {
    provider.event = event(`${eventPrefix}-trial`, "checkout.session.completed", 100, { mode: "setup", setup_intent: "seti_test", client_reference_id: workspaceId, metadata: { workspaceId } });
    await expect(service.webhook(Buffer.from("signed"), "signature")).resolves.toMatchObject({ duplicate: false });
    await expect(service.webhook(Buffer.from("signed"), "signature")).resolves.toMatchObject({ duplicate: true });
    expect(await db.trialPaymentIdentity.count({ where: { workspaceId } })).toBe(1);
    expect(await db.creditGrant.findMany({ where: { workspaceId, kind: "TRIAL_LIFETIME" } })).toEqual([expect.objectContaining({ units: 15_000n })]);
  });
  it("authorizes only owners and maps plan codes to server-controlled prices", async () => {
    await service.checkout({ externalUserId, workspaceId }, { planCode: "PRO" });
    expect(provider.checkoutPrice).toBe("price_pro");
    const viewerExternalId = `viewer-${randomUUID()}`, viewer = await db.user.create({ data: { externalId: viewerExternalId, displayName: "Viewer", memberships: { create: { workspaceId, role: "VIEWER" } } } });
    await expect(service.checkout({ externalUserId: viewerExternalId, workspaceId }, { planCode: "STARTER" })).rejects.toMatchObject({ status: 404 });
    await db.user.delete({ where: { id: viewer.id } });
  });
  it("uses invoice-paid period grants once and ignores stale entitlement updates", async () => {
    const start = new Date(Date.now() - 60_000), end = new Date(Date.now() + 86_400_000);
    provider.subscription = { id: "sub_test", workspaceId, customerId: "cus_test", priceId: "price_creator", status: "active", periodStart: start, periodEnd: end, cancelAtPeriodEnd: false };
    provider.event = event(`${eventPrefix}-invoice`, "invoice.paid", 300, { id: "in_test", parent: { subscription_details: { subscription: "sub_test" } } });
    await service.webhook(Buffer.from("signed"), "signature");
    provider.event = event(`${eventPrefix}-stale`, "customer.subscription.updated", 200, { id: "sub_test" });
    provider.subscription = { ...provider.subscription, priceId: "price_starter" };
    await service.webhook(Buffer.from("signed"), "signature");
    expect(await db.workspaceProductEntitlement.findUniqueOrThrow({ where: { workspaceId_productCode: { workspaceId, productCode: "CLIPPING" } } })).toMatchObject({ currentPlan: "CREATOR", stripePriceId: "price_creator" });
    expect(await db.creditGrant.count({ where: { workspaceId, kind: "PAID_PERIOD" } })).toBe(1);
    expect((await credits.balance(workspaceId)).granted).toBe(350_000n);
  });
  it('rejects live events before persisting or granting anything', async () => {
    const before = await db.creditGrant.count({ where: { workspaceId } });
    provider.event = { ...event(`${eventPrefix}-live`, 'invoice.paid', 400, { id: 'in_forbidden' }), livemode: true } as Stripe.Event;
    await expect(service.webhook(Buffer.from('fixture'), 'signature')).rejects.toMatchObject({ code: 'BILLING_LIVE_EVENT_REJECTED' });
    expect(await db.creditGrant.count({ where: { workspaceId } })).toBe(before);
    expect(await db.billingWebhookEvent.count({ where: { stripeEventId: provider.event.id } })).toBe(0);
  });
  it('reconciles a distinct duplicate invoice notification without another period grant', async () => {
    provider.subscription = { ...provider.subscription, priceId: 'price_creator' };
    provider.event = event(`${eventPrefix}-second-paid-notification`, 'invoice.paid', 500, { id: 'in_test', parent: { subscription_details: { subscription: 'sub_test' } } });
    await service.webhook(Buffer.from('fixture'), 'signature');
    expect(await db.creditGrant.count({ where: { workspaceId, kind: 'PAID_PERIOD' } })).toBe(1);
  });
});
