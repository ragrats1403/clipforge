import Stripe from "stripe";
import { PLAN_CATALOG, type PublicPlanCode } from "@clip/shared";

export const PAID_PLAN_CODES = [
  "STARTER",
  "CREATOR",
  "PRO"
] as const satisfies readonly Exclude<PublicPlanCode, "TRIAL">[];

export type StripeTestStatus =
  | "DISABLED"
  | "TEST_PARTIAL"
  | "TEST_READY"
  | "LIVE_REJECTED"
  | "MISCONFIGURED";

export function classifyStripeTestConfig(
  env: NodeJS.ProcessEnv
): StripeTestStatus {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) return "DISABLED";
  if (key.startsWith("sk_live_")) return "LIVE_REJECTED";
  if (!key.startsWith("sk_test_")) return "MISCONFIGURED";
  if (
    env.STRIPE_WEBHOOK_SECRET &&
    !env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")
  )
    return "MISCONFIGURED";
  const ready = Boolean(
    env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") &&
    PAID_PLAN_CODES.every(code =>
      env[`STRIPE_${code}_PRICE_ID`]?.startsWith("price_")
    )
  );
  return ready ? "TEST_READY" : "TEST_PARTIAL";
}

export function requireStripeTestKey(env: NodeJS.ProcessEnv): string {
  const key = env.STRIPE_SECRET_KEY;
  if (key?.startsWith("sk_live_")) throw new Error("LIVE STRIPE KEY REJECTED");
  if (!key?.startsWith("sk_test_"))
    throw new Error(
      "STRIPE_SECRET_KEY must be a Stripe test-mode sk_test_ key"
    );
  return key;
}

export async function validateStripeTestPrice(
  stripe: Stripe,
  code: (typeof PAID_PLAN_CODES)[number],
  priceId: string
): Promise<Stripe.Price> {
  const price = await stripe.prices.retrieve(priceId);
  const expected = PLAN_CATALOG[code];
  if (
    price.livemode ||
    !price.active ||
    price.currency !== "usd" ||
    price.unit_amount !== expected.monthlyPriceCents ||
    price.recurring?.interval !== "month"
  ) {
    throw new Error(
      `${code} Stripe Price does not match the test catalog contract`
    );
  }
  return price;
}
