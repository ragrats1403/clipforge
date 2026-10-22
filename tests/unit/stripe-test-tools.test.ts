import { describe, expect, it } from "vitest";
import { classifyStripeTestConfig } from "../../apps/api/src/stripe-test-tools.js";

describe("Stripe test setup classification", () => {
  it("distinguishes disabled, partial, ready, and rejected configurations", () => {
    expect(classifyStripeTestConfig({})).toBe("DISABLED");
    expect(classifyStripeTestConfig({ STRIPE_SECRET_KEY: "sk_test_fixture" })).toBe("TEST_PARTIAL");
    expect(classifyStripeTestConfig({ STRIPE_SECRET_KEY: "sk_live_fixture" })).toBe("LIVE_REJECTED");
    expect(classifyStripeTestConfig({ STRIPE_SECRET_KEY: "other" })).toBe("MISCONFIGURED");
    expect(classifyStripeTestConfig({ STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "YOUR_LOCAL_SECRET" })).toBe("MISCONFIGURED");
    expect(classifyStripeTestConfig({ STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", STRIPE_STARTER_PRICE_ID: "price_s", STRIPE_CREATOR_PRICE_ID: "price_c", STRIPE_PRO_PRICE_ID: "price_p" })).toBe("TEST_READY");
  });
});
