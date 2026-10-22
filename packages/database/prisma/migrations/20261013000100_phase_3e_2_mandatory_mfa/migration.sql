CREATE TYPE "SessionAssurance" AS ENUM ('MFA_REQUIRED', 'MFA_VERIFIED', 'ADMIN_MFA_VERIFIED');
CREATE TYPE "SecurityEventType" AS ENUM ('MFA_ENROLLED','MFA_VERIFIED','MFA_FAILED','MFA_RECOVERY_USED','MFA_RECOVERY_REGENERATED','MFA_REPLACED','SESSION_REVOKED','ADMIN_LOGIN','PROTECTED_ROUTE_DENIED');
ALTER TABLE "User" ADD COLUMN "isSystemAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Session" ADD COLUMN "assurance" "SessionAssurance" NOT NULL DEFAULT 'MFA_REQUIRED', ADD COLUMN "challengeExpiresAt" TIMESTAMP(3);
CREATE TABLE "MfaCredential" ("id" UUID NOT NULL,"userId" UUID NOT NULL,"encryptedSecret" TEXT NOT NULL,"keyVersion" VARCHAR(50) NOT NULL,"enrolledAt" TIMESTAMP(3),"lastAcceptedStep" BIGINT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "MfaCredential_pkey" PRIMARY KEY ("id"));
CREATE TABLE "MfaRecoveryCode" ("id" UUID NOT NULL,"userId" UUID NOT NULL,"codeHash" CHAR(64) NOT NULL,"consumedAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id"));
CREATE TABLE "SecurityAuditEvent" ("id" UUID NOT NULL,"userId" UUID,"type" "SecurityEventType" NOT NULL,"ipDigest" CHAR(64),"metadata" JSONB,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "SecurityAuditEvent_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "MfaCredential_userId_key" ON "MfaCredential"("userId");
CREATE UNIQUE INDEX "MfaRecoveryCode_userId_codeHash_key" ON "MfaRecoveryCode"("userId","codeHash");
CREATE INDEX "MfaRecoveryCode_userId_consumedAt_idx" ON "MfaRecoveryCode"("userId","consumedAt");
CREATE INDEX "SecurityAuditEvent_userId_createdAt_idx" ON "SecurityAuditEvent"("userId","createdAt");
CREATE INDEX "SecurityAuditEvent_type_createdAt_idx" ON "SecurityAuditEvent"("type","createdAt");
ALTER TABLE "MfaCredential" ADD CONSTRAINT "MfaCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaRecoveryCode" ADD CONSTRAINT "MfaRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityAuditEvent" ADD CONSTRAINT "SecurityAuditEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Existing password-only sessions become restricted immediately and expire as MFA challenges.
UPDATE "Session" SET "assurance"='MFA_REQUIRED', "challengeExpiresAt"=CURRENT_TIMESTAMP + INTERVAL '10 minutes' WHERE "revokedAt" IS NULL;
