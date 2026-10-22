import { describe, expect, it } from "vitest";
import { loadConfig } from "@clip/config";
import { CREDIT_UNITS_PER_CREDIT, PLAN_CATALOG, checkoutPlanSchema, editRenderingCreditUnits, rerankingCreditUnits, sourceProcessingCreditUnits } from "@clip/shared";
import { stripeTrialCheckoutParams } from "../../apps/api/src/billing-provider.js";

const base = { DATABASE_URL: "postgresql://x:x@localhost:5432/x", REDIS_URL: "redis://localhost:6379", S3_ENDPOINT: "http://localhost:9000", S3_REGION: "x", S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "x", S3_SECRET_ACCESS_KEY: "x", WEB_ORIGIN: "http://localhost:3000" };

describe("Phase 3E plan and credit rules", () => {
  it("publishes the approved brand-neutral public catalog", () => {
    expect(Object.keys(PLAN_CATALOG)).toEqual(["TRIAL", "STARTER", "CREATOR", "PRO"]);
    expect(PLAN_CATALOG.TRIAL.lifetimeCreditUnits).toBe(15_000n);
    expect(PLAN_CATALOG.TRIAL.monthlyCreditUnits).toBeNull();
    expect(PLAN_CATALOG.STARTER).toMatchObject({ monthlyPriceCents: 1299, monthlyCreditUnits: 100_000n });
    expect(PLAN_CATALOG.CREATOR).toMatchObject({ monthlyPriceCents: 2999, monthlyCreditUnits: 350_000n, popular: true });
    expect(PLAN_CATALOG.PRO).toMatchObject({ monthlyPriceCents: 5999, monthlyCreditUnits: 900_000n });
  });
  it("uses exact integer units and rounds partial minutes up", () => {
    expect(CREDIT_UNITS_PER_CREDIT).toBe(1_000n);
    expect(sourceProcessingCreditUnits(60_000)).toBe(1_000n);
    expect(sourceProcessingCreditUnits(1)).toBe(1n);
    expect(rerankingCreditUnits(60_000)).toBe(300n);
    expect(editRenderingCreditUnits(60_000)).toBe(250n);
  });
  it("hard-rejects live Stripe and incomplete billing configuration", () => {
    expect(() => loadConfig({ ...base, STRIPE_SECRET_KEY: "sk_live_forbidden" })).toThrow(/test-mode/);
    expect(() => loadConfig({ ...base, BILLING_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_x" })).toThrow(/STRIPE_WEBHOOK_SECRET/);
    expect(loadConfig(base).BILLING_ENABLED).toBe(false);
  });
  it("accepts only stable paid plan codes and rejects browser-supplied Stripe identifiers",()=>{expect(checkoutPlanSchema.parse({planCode:"STARTER"})).toEqual({planCode:"STARTER"});expect(()=>checkoutPlanSchema.parse({planCode:"STARTER",priceId:"price_attacker"})).toThrow();expect(()=>checkoutPlanSchema.parse({planCode:"TRIAL"})).toThrow();});
  it("creates trial Setup Checkout in USD for an explicit Stripe customer",()=>{expect(stripeTrialCheckoutParams({workspaceId:"workspace",userEmail:"owner@example.test",successUrl:"http://localhost/success",cancelUrl:"http://localhost/cancel"},"cus_test")).toMatchObject({mode:"setup",currency:"usd",client_reference_id:"workspace",customer:"cus_test"});});
});
