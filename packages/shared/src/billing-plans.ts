import { z } from "zod";

export const PRODUCT_BRAND = "ClipForge";
export const BILLING_CATALOG_VERSION = "billing-catalog-v1";
export const CREDIT_ACCOUNTING_VERSION = "credit-accounting-v1";
export const CREDIT_UNITS_PER_CREDIT = 1_000n;
export const publicPlanCodes = ["TRIAL", "STARTER", "CREATOR", "PRO"] as const;
export type PublicPlanCode = (typeof publicPlanCodes)[number];
export type PlanDefinition = { code: PublicPlanCode; displayName: string; monthlyPriceCents: number; currency: "usd"; monthlyCreditUnits: bigint | null; lifetimeCreditUnits: bigint | null; storageBytes: bigint; workflowConcurrency: number; maxUploadBytes: bigint; popular: boolean };

export const PLAN_CATALOG: Record<PublicPlanCode, PlanDefinition> = {
  TRIAL: { code: "TRIAL", displayName: "Trial", monthlyPriceCents: 0, currency: "usd", monthlyCreditUnits: null, lifetimeCreditUnits: 15_000n, storageBytes: 1_000_000_000n, workflowConcurrency: 1, maxUploadBytes: 500_000_000n, popular: false },
  STARTER: { code: "STARTER", displayName: "Starter", monthlyPriceCents: 1_299, currency: "usd", monthlyCreditUnits: 100_000n, lifetimeCreditUnits: null, storageBytes: 20_000_000_000n, workflowConcurrency: 1, maxUploadBytes: 3_000_000_000n, popular: false },
  CREATOR: { code: "CREATOR", displayName: "Creator", monthlyPriceCents: 2_999, currency: "usd", monthlyCreditUnits: 350_000n, lifetimeCreditUnits: null, storageBytes: 75_000_000_000n, workflowConcurrency: 2, maxUploadBytes: 5_000_000_000n, popular: true },
  PRO: { code: "PRO", displayName: "Pro", monthlyPriceCents: 5_999, currency: "usd", monthlyCreditUnits: 900_000n, lifetimeCreditUnits: null, storageBytes: 200_000_000_000n, workflowConcurrency: 4, maxUploadBytes: 10_000_000_000n, popular: false },
};

export const checkoutPlanSchema = z.object({ planCode: z.enum(["STARTER", "CREATOR", "PRO"]) }).strict();
export const changePlanSchema = z.object({ planCode: z.enum(publicPlanCodes) }).strict();
export function sourceProcessingCreditUnits(durationMs: bigint | number): bigint { const ms = typeof durationMs === "bigint" ? durationMs : BigInt(Math.ceil(durationMs)); return (ms * CREDIT_UNITS_PER_CREDIT + 59_999n) / 60_000n; }
export function rerankingCreditUnits(durationMs: bigint | number): bigint { const ms = typeof durationMs === "bigint" ? durationMs : BigInt(Math.ceil(durationMs)); return (ms * 300n + 59_999n) / 60_000n; }
export function editRenderingCreditUnits(durationMs: bigint | number): bigint { const ms = typeof durationMs === "bigint" ? durationMs : BigInt(Math.ceil(durationMs)); return (ms * 250n + 59_999n) / 60_000n; }
export function publicPlanJson(plan: PlanDefinition) { return { ...plan, monthlyCreditUnits: plan.monthlyCreditUnits?.toString() ?? null, lifetimeCreditUnits: plan.lifetimeCreditUnits?.toString() ?? null, storageBytes: plan.storageBytes.toString(), maxUploadBytes: plan.maxUploadBytes.toString() }; }
