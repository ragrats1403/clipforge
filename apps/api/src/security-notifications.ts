import { randomUUID } from "node:crypto";
import type { Prisma, SecurityNotificationType } from "@clip/database";

export async function queueSecurityNotification(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    type: SecurityNotificationType;
    idempotencyKey: string;
  }
) {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { email: true }
  });
  if (!user?.email) return;
  const id = randomUUID();
  const created = await tx.securityNotification.createMany({
    data: {
      id,
      userId: input.userId,
      type: input.type,
      recipientEmail: user.email,
      idempotencyKey: input.idempotencyKey
    },
    skipDuplicates: true
  });
  if (created.count)
    await tx.outboxEvent.create({
      data: {
        aggregateId: id,
        eventType: "account.security-notification.queued.v1",
        payload: {
          notificationId: id,
          userId: input.userId,
          jobType: "SECURITY_NOTIFICATION"
        },
        status: "PENDING"
      }
    });
}
