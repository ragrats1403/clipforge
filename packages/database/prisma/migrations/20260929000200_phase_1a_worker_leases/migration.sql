ALTER TABLE "ProcessingJob" ADD COLUMN "currentAttemptId" UUID;
ALTER TABLE "JobAttempt" ADD COLUMN "heartbeatAt" TIMESTAMP(3);
ALTER TABLE "JobAttempt" ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);

UPDATE "JobAttempt" SET "heartbeatAt" = "startedAt", "leaseExpiresAt" = COALESCE("finishedAt", "startedAt") WHERE "heartbeatAt" IS NULL OR "leaseExpiresAt" IS NULL;

ALTER TABLE "JobAttempt" ALTER COLUMN "heartbeatAt" SET NOT NULL;
ALTER TABLE "JobAttempt" ALTER COLUMN "leaseExpiresAt" SET NOT NULL;
CREATE INDEX "JobAttempt_status_leaseExpiresAt_idx" ON "JobAttempt"("status", "leaseExpiresAt");
