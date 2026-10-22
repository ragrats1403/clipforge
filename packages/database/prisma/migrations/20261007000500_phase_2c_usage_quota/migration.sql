CREATE TYPE "UsageMetric" AS ENUM ('VIDEO_SECONDS_PROCESSED','WORKFLOW_RUNS','FINAL_CLIPS_GENERATED','FINAL_OUTPUT_SECONDS','STORAGE_BYTES');
CREATE TYPE "UsageReservationStatus" AS ENUM ('ACTIVE','SETTLED','RELEASED','EXPIRED');

CREATE TABLE "UsageEvent" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "metric" "UsageMetric" NOT NULL,
  "quantity" BIGINT NOT NULL, "unit" VARCHAR(32) NOT NULL, "periodStart" TIMESTAMP(3),
  "sourceType" VARCHAR(64) NOT NULL, "sourceId" VARCHAR(128) NOT NULL,
  "idempotencyKey" VARCHAR(255) NOT NULL, "accountingVersion" VARCHAR(64) NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UsageEvent_pkey" PRIMARY KEY ("id"), CONSTRAINT "UsageEvent_quantity_check" CHECK ("quantity" >= 0)
);
CREATE TABLE "WorkspaceUsagePeriod" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL, "videoSecondsProcessed" BIGINT NOT NULL DEFAULT 0,
  "workflowRuns" BIGINT NOT NULL DEFAULT 0, "finalClipsGenerated" BIGINT NOT NULL DEFAULT 0,
  "finalOutputSeconds" BIGINT NOT NULL DEFAULT 0, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkspaceUsagePeriod_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "WorkspaceQuotaPolicy" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "policyVersion" VARCHAR(64) NOT NULL,
  "videoSecondsPerPeriod" BIGINT, "workflowRunsPerPeriod" BIGINT, "finalClipsPerPeriod" BIGINT,
  "finalOutputSecondsPerPeriod" BIGINT, "storageBytes" BIGINT, "maxConcurrentWorkflows" INTEGER,
  "maxSourceUploadBytes" BIGINT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "WorkspaceQuotaPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WorkspaceQuotaPolicy_nonnegative" CHECK ("videoSecondsPerPeriod" >= 0 AND "workflowRunsPerPeriod" >= 0 AND "finalClipsPerPeriod" >= 0 AND "finalOutputSecondsPerPeriod" >= 0 AND "storageBytes" >= 0 AND "maxConcurrentWorkflows" >= 0 AND "maxSourceUploadBytes" >= 0)
);
CREATE TABLE "UsageReservation" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "metric" "UsageMetric" NOT NULL,
  "quantity" BIGINT NOT NULL, "sourceType" VARCHAR(64) NOT NULL, "sourceId" VARCHAR(128) NOT NULL,
  "idempotencyKey" VARCHAR(255) NOT NULL, "status" "UsageReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "expiresAt" TIMESTAMP(3) NOT NULL, "settledAt" TIMESTAMP(3), "releasedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UsageReservation_pkey" PRIMARY KEY ("id"), CONSTRAINT "UsageReservation_quantity_check" CHECK ("quantity" >= 0)
);
CREATE UNIQUE INDEX "UsageEvent_idempotencyKey_key" ON "UsageEvent"("idempotencyKey");
CREATE INDEX "UsageEvent_workspaceId_metric_occurredAt_idx" ON "UsageEvent"("workspaceId","metric","occurredAt");
CREATE INDEX "UsageEvent_workspaceId_periodStart_idx" ON "UsageEvent"("workspaceId","periodStart");
CREATE UNIQUE INDEX "WorkspaceUsagePeriod_workspaceId_periodStart_key" ON "WorkspaceUsagePeriod"("workspaceId","periodStart");
CREATE INDEX "WorkspaceUsagePeriod_workspaceId_periodStart_idx" ON "WorkspaceUsagePeriod"("workspaceId","periodStart" DESC);
CREATE UNIQUE INDEX "WorkspaceQuotaPolicy_workspaceId_key" ON "WorkspaceQuotaPolicy"("workspaceId");
CREATE UNIQUE INDEX "UsageReservation_idempotencyKey_key" ON "UsageReservation"("idempotencyKey");
CREATE INDEX "UsageReservation_workspaceId_metric_status_expiresAt_idx" ON "UsageReservation"("workspaceId","metric","status","expiresAt");
CREATE INDEX "UsageReservation_sourceType_sourceId_idx" ON "UsageReservation"("sourceType","sourceId");
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceUsagePeriod" ADD CONSTRAINT "WorkspaceUsagePeriod_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceQuotaPolicy" ADD CONSTRAINT "WorkspaceQuotaPolicy_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UsageReservation" ADD CONSTRAINT "UsageReservation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
