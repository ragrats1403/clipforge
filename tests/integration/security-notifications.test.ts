import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Queue } from "bullmq";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { createRedis } from "@clip/queue";
import type { QueueMessage } from "@clip/shared";
import { queueSecurityNotification } from "../../apps/api/src/security-notifications.js";
import { SecurityNotificationProcessor, type EmailProvider } from "../../workers/jobs/src/email-services.js";
import { OutboxPublisher } from "../../workers/jobs/src/services.js";

const config = loadConfig({
  ...process.env,
  NODE_ENV: "test",
  DATABASE_URL: process.env.INTEGRATION_DATABASE_URL ?? "postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public",
  REDIS_URL: "redis://localhost:6379/1",
  S3_ENDPOINT: "http://localhost:9000",
  S3_REGION: "x",
  S3_BUCKET: "clip-artifacts",
  S3_ACCESS_KEY_ID: "x",
  S3_SECRET_ACCESS_KEY: "x",
  WEB_ORIGIN: "http://localhost:3000",
  EMAIL_DELIVERY_MAX_ATTEMPTS: "2",
});
const db = createPrismaClient(config.DATABASE_URL);
const queueRedis = createRedis(config.REDIS_URL);
const queue = new Queue<QueueMessage>(`security-notification-${randomUUID()}`, { connection: queueRedis });

class RecordingProvider implements EmailProvider {
  calls = 0;
  messages: Array<{ to: string; subject: string; text: string; html: string }> = [];
  constructor(private readonly failures = 0) {}
  async send(input: { to: string; from: string; subject: string; text: string; html: string }) {
    this.calls++;
    this.messages.push(input);
    if (this.calls <= this.failures) throw new Error("temporary smtp failure");
  }
}

async function user() {
  const email = `security-notification-${randomUUID()}@example.test`;
  return db.user.create({ data: { externalId: `security-notification-${randomUUID()}`, displayName: "Security Notification", email, normalizedEmail: email } });
}

async function intent(userId: string, recipientEmail: string, status: "PENDING" | "SENDING" = "PENDING") {
  const id = randomUUID();
  await db.securityNotification.create({
    data: {
      id, userId, type: "MFA_REPLACED", recipientEmail,
      idempotencyKey: `worker:${id}`, status,
      ...(status === "SENDING" ? { attemptCount: 1, lockedAt: new Date(Date.now() - 120_000) } : {}),
    },
  });
  return { notificationId: id, userId, jobType: "SECURITY_NOTIFICATION" as const };
}

describe("security-notification durability and routing", () => {
  afterAll(async () => { await queue.close(); queueRedis.disconnect(); await db.$disconnect(); });

  it("creates one intent/outbox under concurrent duplicate enqueue and rolls back atomically", async () => {
    const owner = await user(), key = `operation:${randomUUID()}`;
    await Promise.all(Array.from({ length: 4 }, () => db.$transaction((tx) => queueSecurityNotification(tx, { userId: owner.id, type: "MFA_ENROLLED", idempotencyKey: key }))));
    const rows = await db.securityNotification.findMany({ where: { idempotencyKey: key } });
    expect(rows).toHaveLength(1);
    expect(await db.outboxEvent.count({ where: { aggregateId: rows[0]!.id } })).toBe(1);
    const rollbackKey = `rollback:${randomUUID()}`;
    await expect(db.$transaction(async (tx) => { await queueSecurityNotification(tx, { userId: owner.id, type: "MFA_REPLACED", idempotencyKey: rollbackKey }); throw new Error("rollback"); })).rejects.toThrow("rollback");
    expect(await db.securityNotification.count({ where: { idempotencyKey: rollbackKey } })).toBe(0);
  });

  it("claims concurrent duplicate deliveries once and binds delivery to canonical user and recipient", async () => {
    const owner = await user(), attacker = await user(), message = await intent(owner.id, owner.email!), provider = new RecordingProvider(), processor = new SecurityNotificationProcessor(db, provider, config);
    await processor.process({ ...message, userId: attacker.id });
    expect(provider.calls).toBe(0);
    await Promise.all([processor.process(message), processor.process(message), processor.process(message)]);
    expect(provider.calls).toBe(1);
    expect(provider.messages[0]!.to).toBe(owner.email);
    expect((await db.securityNotification.findUniqueOrThrow({ where: { id: message.notificationId } })).status).toBe("SENT");
  });

  it("recovers stale SENDING after a worker interruption and then sends", async () => {
    const owner = await user(), message = await intent(owner.id, owner.email!, "SENDING"), provider = new RecordingProvider(), processor = new SecurityNotificationProcessor(db, provider, config);
    await processor.reconcile();
    const recovered = await db.securityNotification.findUniqueOrThrow({ where: { id: message.notificationId } });
    expect(recovered).toMatchObject({ status: "FAILED", lockedAt: null });
    expect(await db.outboxEvent.count({ where: { aggregateId: message.notificationId, eventType: "account.security-notification.recovered.v1" } })).toBe(1);
    await processor.process(message);
    expect(provider.calls).toBe(1);
    expect(await db.securityNotification.findUniqueOrThrow({ where: { id: message.notificationId } })).toMatchObject({ status: "SENT", attemptCount: 2 });
  });

  it("retries temporary SMTP failure without repeating the committed security operation", async () => {
    const owner = await user(), operation = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.securityAuditEvent.create({ data: { userId: owner.id, type: "MFA_REPLACED", metadata: { operation } } });
      await queueSecurityNotification(tx, { userId: owner.id, type: "MFA_REPLACED", idempotencyKey: `committed:${operation}` });
    });
    const row = await db.securityNotification.findUniqueOrThrow({ where: { idempotencyKey: `committed:${operation}` } }), message = { notificationId: row.id, userId: owner.id, jobType: "SECURITY_NOTIFICATION" as const }, provider = new RecordingProvider(1), processor = new SecurityNotificationProcessor(db, provider, config);
    await expect(processor.process(message)).rejects.toThrow("temporary smtp failure");
    expect(await db.securityAuditEvent.count({ where: { userId: owner.id, metadata: { equals: { operation } } } })).toBe(1);
    await db.securityNotification.update({ where: { id: row.id }, data: { availableAt: new Date(Date.now() - 1) } });
    await processor.process(message);
    expect(await db.securityAuditEvent.count({ where: { userId: owner.id, metadata: { equals: { operation } } } })).toBe(1);
    expect(provider.calls).toBe(2);
    expect(await db.securityNotification.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "SENT", attemptCount: 2 });
  });

  it("exposes bounded terminal failure and publishes each outbox event once", async () => {
    const owner = await user(), message = await intent(owner.id, owner.email!), provider = new RecordingProvider(10), processor = new SecurityNotificationProcessor(db, provider, config);
    await expect(processor.process(message)).rejects.toThrow();
    await db.securityNotification.update({ where: { id: message.notificationId }, data: { availableAt: new Date(Date.now() - 1) } });
    await expect(processor.process(message)).rejects.toThrow();
    const failed = await db.securityNotification.findUniqueOrThrow({ where: { id: message.notificationId } });
    expect(failed).toMatchObject({ status: "FAILED", attemptCount: 2 });
    expect(failed.lastFailureCode).toBeTruthy();
    expect(await db.outboxEvent.count({ where: { aggregateId: message.notificationId, eventType: "account.security-notification.retry.v1" } })).toBe(1);

    const queuedOwner = await user(), id = randomUUID();
    await db.outboxEvent.create({ data: { aggregateId: id, eventType: "account.security-notification.queued.v1", payload: { notificationId: id, userId: queuedOwner.id, jobType: "SECURITY_NOTIFICATION" } } });
    const publisher = new OutboxPublisher(db, queue, 500);
    // Other files legitimately leave pending outbox records in the shared test DB.
    // Drain bounded batches until this operation is observably published.
    for(let batch=0;batch<100;batch++){
      await publisher.publishBatch();
      if((await db.outboxEvent.findFirstOrThrow({where:{aggregateId:id}})).status==='PUBLISHED')break;
    }
    await publisher.publishBatch();
    expect(await queue.getJobCounts("waiting", "active", "completed", "failed", "delayed").then((counts) => Object.values(counts).reduce((sum, value) => sum + value, 0))).toBeGreaterThanOrEqual(1);
    expect((await db.outboxEvent.findFirstOrThrow({ where: { aggregateId: id } })).publishAttempts).toBe(1);
  });
});
