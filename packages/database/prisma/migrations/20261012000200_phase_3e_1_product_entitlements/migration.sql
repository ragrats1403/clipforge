CREATE TYPE "ProductCode" AS ENUM ('CLIPPING', 'FACELESS');

CREATE TABLE "WorkspaceProductEntitlement" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "productCode" "ProductCode" NOT NULL,
  "currentPlan" "PublicPlanCode" NOT NULL DEFAULT 'TRIAL',
  "pendingPlan" "PublicPlanCode",
  "pendingPlanEffectiveAt" TIMESTAMP(3),
  "status" "BillingSubscriptionStatus" NOT NULL DEFAULT 'NONE',
  "stripeSubscriptionId" VARCHAR(255),
  "stripeSubscriptionItemId" VARCHAR(255),
  "stripePriceId" VARCHAR(255),
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "latestStripeEventCreatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkspaceProductEntitlement_pkey" PRIMARY KEY ("id")
);

INSERT INTO "WorkspaceProductEntitlement" (
  "id", "workspaceId", "productCode", "currentPlan", "pendingPlan",
  "pendingPlanEffectiveAt", "status", "stripeSubscriptionId", "stripePriceId",
  "currentPeriodStart", "currentPeriodEnd", "cancelAtPeriodEnd",
  "latestStripeEventCreatedAt", "createdAt", "updatedAt"
)
SELECT gen_random_uuid(), "workspaceId", 'CLIPPING', "currentPlan", "pendingPlan",
  "pendingPlanEffectiveAt", "status", "stripeSubscriptionId", "stripePriceId",
  "currentPeriodStart", "currentPeriodEnd", "cancelAtPeriodEnd",
  "latestStripeEventCreatedAt", "createdAt", "updatedAt"
FROM "WorkspaceBillingAccount";

CREATE UNIQUE INDEX "WorkspaceProductEntitlement_workspaceId_productCode_key" ON "WorkspaceProductEntitlement"("workspaceId", "productCode");
CREATE UNIQUE INDEX "WorkspaceProductEntitlement_stripeSubscriptionId_key" ON "WorkspaceProductEntitlement"("stripeSubscriptionId");
CREATE UNIQUE INDEX "WorkspaceProductEntitlement_stripeSubscriptionItemId_key" ON "WorkspaceProductEntitlement"("stripeSubscriptionItemId");
CREATE INDEX "WorkspaceProductEntitlement_workspaceId_productCode_status_idx" ON "WorkspaceProductEntitlement"("workspaceId", "productCode", "status");
ALTER TABLE "WorkspaceProductEntitlement" ADD CONSTRAINT "WorkspaceProductEntitlement_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "WorkspaceBillingAccount_stripeSubscriptionId_key";
ALTER TABLE "WorkspaceBillingAccount"
  DROP COLUMN "currentPlan",
  DROP COLUMN "pendingPlan",
  DROP COLUMN "pendingPlanEffectiveAt",
  DROP COLUMN "status",
  DROP COLUMN "stripeSubscriptionId",
  DROP COLUMN "stripePriceId",
  DROP COLUMN "currentPeriodStart",
  DROP COLUMN "currentPeriodEnd",
  DROP COLUMN "cancelAtPeriodEnd",
  DROP COLUMN "latestStripeEventCreatedAt";
