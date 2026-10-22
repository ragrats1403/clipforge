CREATE TYPE "AccountActionPurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');
CREATE TYPE "EmailDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED');

ALTER TABLE "OutboxEvent" ALTER COLUMN "jobId" DROP NOT NULL;

CREATE TABLE "AccountActionToken" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "purpose" "AccountActionPurpose" NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "requestedFromIpDigest" CHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccountActionToken_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmailDelivery" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "tokenId" UUID NOT NULL,
  "purpose" "AccountActionPurpose" NOT NULL,
  "recipientEmail" VARCHAR(254) NOT NULL,
  "status" "EmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastFailureCode" VARCHAR(100),
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountActionToken_tokenHash_key" ON "AccountActionToken"("tokenHash");
CREATE INDEX "AccountActionToken_userId_purpose_expiresAt_idx" ON "AccountActionToken"("userId", "purpose", "expiresAt");
CREATE INDEX "AccountActionToken_expiresAt_idx" ON "AccountActionToken"("expiresAt");
CREATE INDEX "EmailDelivery_status_availableAt_idx" ON "EmailDelivery"("status", "availableAt");
CREATE INDEX "EmailDelivery_userId_purpose_createdAt_idx" ON "EmailDelivery"("userId", "purpose", "createdAt");

ALTER TABLE "AccountActionToken" ADD CONSTRAINT "AccountActionToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailDelivery" ADD CONSTRAINT "EmailDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailDelivery" ADD CONSTRAINT "EmailDelivery_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "AccountActionToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;
