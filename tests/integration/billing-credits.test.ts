import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { CreditService } from "../../apps/api/src/credit.service.js";

const config = loadConfig({ ...process.env, NODE_ENV: "test", DATABASE_URL: (process.env.INTEGRATION_DATABASE_URL ?? 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public'), REDIS_URL: "redis://localhost:6379", S3_ENDPOINT: "http://localhost:9000", S3_REGION: "us-east-1", S3_BUCKET: "clip-artifacts", S3_ACCESS_KEY_ID: "clip_dev_access", S3_SECRET_ACCESS_KEY: "clip_dev_secret_key", S3_FORCE_PATH_STYLE: "true", WEB_ORIGIN: "http://localhost:3000", BILLING_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", STRIPE_STARTER_PRICE_ID: "price_starter", STRIPE_CREATOR_PRICE_ID: "price_creator", STRIPE_PRO_PRICE_ID: "price_pro" });
const db = createPrismaClient(config.DATABASE_URL), credits = new CreditService(db, config);
let workspaceId = "";

describe("Phase 3E grant-scoped credit accounting", () => {
  beforeAll(async () => { workspaceId = (await db.workspace.create({ data: { name: `Billing ${randomUUID()}`, quotaPolicy: { create: { policyVersion: "plan-trial-v1" } }, creditGrants: { create: { kind: "TRIAL_LIFETIME", units: 15_000n, sourceId: "trial", idempotencyKey: `trial:${randomUUID()}` } } } })).id; });
  afterAll(async () => { await db.workspace.delete({ where: { id: workspaceId } }); await db.$disconnect(); });
  it("atomically prevents concurrent overspending and settles once", async () => {
    const reserve = (sourceId: string) => db.$transaction((tx) => credits.reserve(tx, workspaceId, "PROJECT_WORKFLOW_RUN", sourceId, 10_000n, `credit:${sourceId}`));
    const results = await Promise.allSettled([reserve("a"), reserve("b")]);
    expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((value) => value.status === "rejected")).toHaveLength(1);
    const row = await db.creditReservation.findFirstOrThrow({ where: { workspaceId, status: "ACTIVE" } });
    await Promise.all([credits.settle(row.sourceType, row.sourceId), credits.settle(row.sourceType, row.sourceId)]);
    expect(await db.creditLedgerEntry.count({ where: { workspaceId } })).toBe(1);
    expect((await credits.balance(workspaceId)).available).toBe(5_000n);
  });
  it("does not carry old-period consumption into a new paid grant", async () => {
    const now = Date.now();
    await db.creditGrant.create({ data: { workspaceId, kind: "PAID_PERIOD", units: 100_000n, periodStart: new Date(now - 1_000), periodEnd: new Date(now + 86_400_000), sourceId: "sub", idempotencyKey: `paid:${randomUUID()}` } });
    expect(await credits.balance(workspaceId)).toMatchObject({ granted: 100_000n, consumed: 0n, available: 100_000n });
  });
  it("bypasses commercial credits for the internal owner policy", async () => {
    await db.workspaceQuotaPolicy.update({ where: { workspaceId }, data: { policyVersion: "internal-owner-quota-v1" } });
    await expect(db.$transaction((tx) => credits.reserve(tx, workspaceId, "PROJECT_WORKFLOW_RUN", "internal", 999_999n, "internal-reservation"))).resolves.toBeNull();
  });
  for (const boundary of ['before-transaction', 'after-commit'] as const) it(`retries settlement safely after ${boundary} connection loss`, async () => {
    const fixture = await db.workspace.create({ data: { name: `Settlement boundary ${randomUUID()}`, quotaPolicy: { create: { policyVersion: 'plan-trial-v1' } }, creditGrants: { create: { kind: 'TRIAL_LIFETIME', units: 15000n, sourceId: 'boundary-fixture', idempotencyKey: randomUUID() } } } });
    const sourceId = randomUUID();
    try {
      await db.$transaction(tx => credits.reserve(tx, fixture.id, 'PROJECT_WORKFLOW_RUN', sourceId, 1000n, `boundary:${sourceId}`));
      let fail = true;
      const faulty = new Proxy(db, { get(target, key) {
        if (key === '$transaction') return async (action: Parameters<typeof db.$transaction>[0]) => {
          if (fail && boundary === 'before-transaction') { fail = false; throw new Error('Controlled database unavailable'); }
          const result = await db.$transaction(action);
          if (fail) { fail = false; throw new Error('Controlled connection lost after commit'); }
          return result;
        };
        const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
      } });
      const recovering = new CreditService(faulty, config);
      await expect(recovering.settle('PROJECT_WORKFLOW_RUN', sourceId)).rejects.toThrow('Controlled');
      await recovering.settle('PROJECT_WORKFLOW_RUN', sourceId);
      await recovering.settle('PROJECT_WORKFLOW_RUN', sourceId);
      expect(await db.creditLedgerEntry.count({ where: { workspaceId: fixture.id } })).toBe(1);
      expect((await credits.balance(fixture.id)).available).toBe(14000n);
      expect(await db.creditReservation.count({ where: { workspaceId: fixture.id, status: 'ACTIVE' } })).toBe(0);
    } finally { await db.workspace.delete({ where: { id: fixture.id } }); }
  });
});
