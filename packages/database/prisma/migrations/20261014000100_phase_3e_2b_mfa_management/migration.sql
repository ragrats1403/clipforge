ALTER TABLE "Session" ADD COLUMN "stepUpVerifiedAt" TIMESTAMP(3);
ALTER TABLE "MfaCredential" ADD COLUMN "pendingEncryptedSecret" TEXT, ADD COLUMN "pendingKeyVersion" VARCHAR(50), ADD COLUMN "pendingExpiresAt" TIMESTAMP(3);
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId","revokedAt");
