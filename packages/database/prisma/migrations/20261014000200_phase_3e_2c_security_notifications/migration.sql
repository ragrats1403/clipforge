CREATE TYPE "SecurityNotificationType" AS ENUM ('MFA_ENROLLED', 'MFA_REPLACED', 'RECOVERY_CODES_REGENERATED', 'PASSWORD_RESET', 'SESSIONS_REVOKED', 'ADMIN_MFA_RECOVERY', 'ADMIN_PRIVILEGE_CHANGED');

CREATE TABLE "SecurityNotification" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "type" "SecurityNotificationType" NOT NULL,
  "recipientEmail" VARCHAR(254) NOT NULL,
  "idempotencyKey" VARCHAR(200) NOT NULL,
  "status" "EmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastFailureCode" VARCHAR(100),
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SecurityNotification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SecurityNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SecurityNotification_idempotencyKey_key" ON "SecurityNotification"("idempotencyKey");
CREATE INDEX "SecurityNotification_status_availableAt_idx" ON "SecurityNotification"("status", "availableAt");
CREATE INDEX "SecurityNotification_userId_type_createdAt_idx" ON "SecurityNotification"("userId", "type", "createdAt");
