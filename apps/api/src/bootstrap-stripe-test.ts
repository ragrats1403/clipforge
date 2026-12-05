import "@clip/config/load-repository-env";
import Stripe from "stripe";
import { PLAN_CATALOG, PRODUCT_BRAND, type PublicPlanCode } from "@clip/shared";
import { validateStripeTestPrice } from "./stripe-test-tools.js";

const key = process.env.STRIPE_SECRET_KEY;
if (!key?.startsWith("sk_test_"))
  throw new Error("STRIPE_SECRET_KEY must be a Stripe test-mode secret key");
const stripe = new Stripe(key);
const brand = process.env.PRODUCT_NAME?.trim() || PRODUCT_BRAND;
const codes: Exclude<PublicPlanCode, "TRIAL">[] = ["STARTER", "CREATOR", "PRO"];
const products = await stripe.products.list({ active: true, limit: 100 });
const output: Record<string, string> = {};

for (const code of codes) {
  const plan = PLAN_CATALOG[code];
  let product = products.data.find(
    value => value.metadata.internalPlanCode === code
  );
  product ??= await stripe.products.create({
    name: `${brand} ${plan.displayName}`,
    metadata: { internalPlanCode: code, catalogVersion: "billing-catalog-v1" }
  });
  if (product.livemode) throw new Error("Live Stripe product rejected");
  const prices = await stripe.prices.list({
    product: product.id,
    active: true,
    type: "recurring",
    limit: 100
  });
  let price = prices.data.find(
    value =>
      value.currency === "usd" &&
      value.unit_amount === plan.monthlyPriceCents &&
      value.recurring?.interval === "month"
  );
  price ??= await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: plan.monthlyPriceCents,
    recurring: { interval: "month" },
    metadata: { internalPlanCode: code, catalogVersion: "billing-catalog-v1" }
  });
  if (price.livemode) throw new Error("Live Stripe price rejected");
  await validateStripeTestPrice(stripe, code, price.id);
  output[`STRIPE_${code}_PRICE_ID`] = price.id;
}

console.log(
  "Stripe TEST MODE catalog is ready. Configure these non-secret Price IDs:"
);
for (const [name, value] of Object.entries(output))
  console.log(`${name}=${value}`);
