CREATE TYPE "PublicPlanCode" AS ENUM ('TRIAL', 'STARTER', 'CREATOR', 'PRO');
CREATE TYPE "BillingSubscriptionStatus" AS ENUM ('NONE', 'INCOMPLETE', 'ACTIVE', 'PAST_DUE', 'CANCELED');
CREATE TYPE "CreditGrantKind" AS ENUM ('TRIAL_LIFETIME', 'PAID_PERIOD');
CREATE TYPE "CreditReservationStatus" AS ENUM ('ACTIVE', 'SETTLED', 'RELEASED', 'EXPIRED');

CREATE TABLE "WorkspaceBillingAccount" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "currentPlan" "PublicPlanCode" NOT NULL DEFAULT 'TRIAL',
  "pendingPlan" "PublicPlanCode", "pendingPlanEffectiveAt" TIMESTAMP(3), "status" "BillingSubscriptionStatus" NOT NULL DEFAULT 'NONE',
  "stripeCustomerId" VARCHAR(255), "stripeSubscriptionId" VARCHAR(255), "stripePriceId" VARCHAR(255),
  "currentPeriodStart" TIMESTAMP(3), "currentPeriodEnd" TIMESTAMP(3), "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "latestStripeEventCreatedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkspaceBillingAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceBillingAccount_workspaceId_key" ON "WorkspaceBillingAccount"("workspaceId");
CREATE UNIQUE INDEX "WorkspaceBillingAccount_stripeCustomerId_key" ON "WorkspaceBillingAccount"("stripeCustomerId");
CREATE UNIQUE INDEX "WorkspaceBillingAccount_stripeSubscriptionId_key" ON "WorkspaceBillingAccount"("stripeSubscriptionId");

CREATE TABLE "BillingWebhookEvent" (
  "id" UUID NOT NULL, "stripeEventId" VARCHAR(255) NOT NULL, "eventType" VARCHAR(120) NOT NULL,
  "stripeCreatedAt" TIMESTAMP(3) NOT NULL, "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillingWebhookEvent_stripeEventId_key" ON "BillingWebhookEvent"("stripeEventId");

CREATE TABLE "CreditGrant" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "kind" "CreditGrantKind" NOT NULL, "units" BIGINT NOT NULL,
  "periodStart" TIMESTAMP(3), "periodEnd" TIMESTAMP(3), "sourceId" VARCHAR(255) NOT NULL, "idempotencyKey" VARCHAR(255) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CreditGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CreditGrant_idempotencyKey_key" ON "CreditGrant"("idempotencyKey");
CREATE INDEX "CreditGrant_workspaceId_periodStart_idx" ON "CreditGrant"("workspaceId", "periodStart");

CREATE TABLE "CreditLedgerEntry" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "grantId" UUID NOT NULL, "units" BIGINT NOT NULL, "entryType" VARCHAR(64) NOT NULL,
  "sourceType" VARCHAR(64) NOT NULL, "sourceId" VARCHAR(128) NOT NULL, "idempotencyKey" VARCHAR(255) NOT NULL,
  "accountingVersion" VARCHAR(64) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CreditLedgerEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CreditLedgerEntry_idempotencyKey_key" ON "CreditLedgerEntry"("idempotencyKey");
CREATE INDEX "CreditLedgerEntry_workspaceId_createdAt_idx" ON "CreditLedgerEntry"("workspaceId", "createdAt");

CREATE TABLE "CreditReservation" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "grantId" UUID NOT NULL, "units" BIGINT NOT NULL, "sourceType" VARCHAR(64) NOT NULL,
  "sourceId" VARCHAR(128) NOT NULL, "idempotencyKey" VARCHAR(255) NOT NULL, "status" "CreditReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "expiresAt" TIMESTAMP(3) NOT NULL, "settledAt" TIMESTAMP(3), "releasedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CreditReservation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CreditReservation_idempotencyKey_key" ON "CreditReservation"("idempotencyKey");
CREATE INDEX "CreditReservation_workspaceId_status_expiresAt_idx" ON "CreditReservation"("workspaceId", "status", "expiresAt");
CREATE INDEX "CreditReservation_sourceType_sourceId_idx" ON "CreditReservation"("sourceType", "sourceId");

CREATE TABLE "TrialPaymentIdentity" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "stripeCustomerId" VARCHAR(255) NOT NULL,
  "paymentMethodFingerprintHash" CHAR(64) NOT NULL, "grantedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TrialPaymentIdentity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TrialPaymentIdentity_workspaceId_key" ON "TrialPaymentIdentity"("workspaceId");
CREATE UNIQUE INDEX "TrialPaymentIdentity_paymentMethodFingerprintHash_key" ON "TrialPaymentIdentity"("paymentMethodFingerprintHash");

ALTER TABLE "WorkspaceBillingAccount" ADD CONSTRAINT "WorkspaceBillingAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CreditGrant" ADD CONSTRAINT "CreditGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CreditLedgerEntry" ADD CONSTRAINT "CreditLedgerEntry_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CreditLedgerEntry" ADD CONSTRAINT "CreditLedgerEntry_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "CreditGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditReservation" ADD CONSTRAINT "CreditReservation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CreditReservation" ADD CONSTRAINT "CreditReservation_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "CreditGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrialPaymentIdentity" ADD CONSTRAINT "TrialPaymentIdentity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
