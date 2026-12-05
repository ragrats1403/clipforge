import Stripe from "stripe";
import type { AppConfig } from "@clip/config";
import type { PublicPlanCode } from "@clip/shared";

export type ProviderSubscription = {
  id: string;
  workspaceId: string | null;
  customerId: string;
  priceId: string;
  status: string;
  periodStart: Date;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
};
export interface BillingProvider {
  createCheckout(input: {
    workspaceId: string;
    userEmail: string;
    planCode: Exclude<PublicPlanCode, "TRIAL">;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    customerId?: string | null;
  }): Promise<{ id: string; url: string }>;
  createTrialSetup(input: {
    workspaceId: string;
    userEmail: string;
    successUrl: string;
    cancelUrl: string;
    customerId?: string | null;
  }): Promise<{ id: string; url: string }>;
  createPortal(customerId: string, returnUrl: string): Promise<{ url: string }>;
  constructEvent(body: Buffer, signature: string, secret: string): Stripe.Event;
  retrieveSubscription(id: string): Promise<ProviderSubscription>;
  retrieveSetupFingerprint(
    setupIntentId: string
  ): Promise<{ customerId: string; fingerprint: string }>;
}

export function stripeTrialCheckoutParams(
  input: Parameters<BillingProvider["createTrialSetup"]>[0],
  customerId: string
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: "setup",
    currency: "usd",
    client_reference_id: input.workspaceId,
    customer: customerId,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata: { workspaceId: input.workspaceId, purpose: "TRIAL_ELIGIBILITY" },
    setup_intent_data: {
      metadata: { workspaceId: input.workspaceId, purpose: "TRIAL_ELIGIBILITY" }
    }
  };
}

export class StripeTestBillingProvider implements BillingProvider {
  private readonly stripe: Stripe;
  constructor(config: AppConfig) {
    if (!config.STRIPE_SECRET_KEY?.startsWith("sk_test_"))
      throw new Error("Stripe test-mode secret key is required");
    this.stripe = new Stripe(config.STRIPE_SECRET_KEY);
  }
  async createCheckout(
    input: Parameters<BillingProvider["createCheckout"]>[0]
  ) {
    const customer = input.customerId
      ? { customer: input.customerId }
      : { customer_email: input.userEmail };
    const session = await this.stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: input.priceId, quantity: 1 }],
      client_reference_id: input.workspaceId,
      ...customer,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata: { workspaceId: input.workspaceId, planCode: input.planCode },
      subscription_data: {
        metadata: { workspaceId: input.workspaceId, planCode: input.planCode }
      }
    });
    if (!session.url || session.livemode)
      throw new Error("Stripe returned an invalid test Checkout session");
    return { id: session.id, url: session.url };
  }
  async createTrialSetup(
    input: Parameters<BillingProvider["createTrialSetup"]>[0]
  ) {
    const customerId =
      input.customerId ??
      (
        await this.stripe.customers.create({
          email: input.userEmail,
          metadata: {
            workspaceId: input.workspaceId,
            purpose: "TRIAL_ELIGIBILITY"
          }
        })
      ).id;
    const session = await this.stripe.checkout.sessions.create(
      stripeTrialCheckoutParams(input, customerId)
    );
    if (!session.url || session.livemode)
      throw new Error("Stripe returned an invalid test Setup session");
    return { id: session.id, url: session.url };
  }
  createPortal(customerId: string, returnUrl: string) {
    return this.stripe.billingPortal.sessions
      .create({ customer: customerId, return_url: returnUrl })
      .then(value => ({ url: value.url }));
  }
  constructEvent(body: Buffer, signature: string, secret: string) {
    return this.stripe.webhooks.constructEvent(body, signature, secret);
  }
  async retrieveSubscription(id: string): Promise<ProviderSubscription> {
    const sub = await this.stripe.subscriptions.retrieve(id, {
      expand: ["items.data.price"]
    });
    if (sub.livemode) throw new Error("Live Stripe subscription rejected");
    const item = sub.items.data[0];
    if (!item) throw new Error("Subscription has no recurring item");
    const raw = sub as unknown as {
      current_period_start?: number;
      current_period_end?: number;
    };
    const start = raw.current_period_start ?? item.current_period_start,
      end = raw.current_period_end ?? item.current_period_end;
    return {
      id: sub.id,
      workspaceId: sub.metadata.workspaceId ?? null,
      customerId:
        typeof sub.customer === "string" ? sub.customer : sub.customer.id,
      priceId: item.price.id,
      status: sub.status,
      periodStart: new Date(start * 1000),
      periodEnd: new Date(end * 1000),
      cancelAtPeriodEnd: sub.cancel_at_period_end
    };
  }
  async retrieveSetupFingerprint(setupIntentId: string) {
    const setup = await this.stripe.setupIntents.retrieve(setupIntentId, {
      expand: ["payment_method"]
    });
    if (setup.livemode) throw new Error("Live Stripe SetupIntent rejected");
    const method =
      typeof setup.payment_method === "string"
        ? await this.stripe.paymentMethods.retrieve(setup.payment_method)
        : setup.payment_method;
    const fingerprint =
      method && method.type === "card" ? method.card?.fingerprint : null;
    const customerId =
      typeof setup.customer === "string" ? setup.customer : setup.customer?.id;
    if (!fingerprint || !customerId)
      throw new Error("Verified card fingerprint was unavailable");
    return { customerId, fingerprint };
  }
}
