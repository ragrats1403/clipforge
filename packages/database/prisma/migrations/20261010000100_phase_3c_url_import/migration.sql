CREATE TYPE "MediaSourceType" AS ENUM ('UPLOAD', 'URL_IMPORT');
CREATE TYPE "MediaImportStatus" AS ENUM ('PENDING', 'VALIDATING', 'DOWNLOADING', 'INSPECTING', 'STORING', 'READY', 'FAILED', 'CANCELLED');
ALTER TYPE "JobType" ADD VALUE 'MEDIA_URL_IMPORT';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_URL';
ALTER TYPE "StageKey" ADD VALUE 'DOWNLOAD_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'INSPECT_IMPORTED_MEDIA';
ALTER TYPE "StageKey" ADD VALUE 'STORE_IMPORTED_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_URL_IMPORT';
ALTER TABLE "VideoAsset" ADD COLUMN "sourceType" "MediaSourceType" NOT NULL DEFAULT 'UPLOAD', ADD COLUMN "sourceUrl" TEXT, ADD COLUMN "sourceHost" VARCHAR(255);
CREATE TABLE "MediaImport" (
  "id" UUID NOT NULL, "workspaceId" UUID NOT NULL, "projectId" UUID NOT NULL, "requestedByUserId" UUID NOT NULL,
  "sourceUrl" TEXT NOT NULL, "normalizedUrl" TEXT NOT NULL, "fingerprint" CHAR(64) NOT NULL, "displayUrl" TEXT NOT NULL, "provider" VARCHAR(100) NOT NULL,
  "status" "MediaImportStatus" NOT NULL DEFAULT 'PENDING', "downloadedBytes" BIGINT NOT NULL DEFAULT 0, "expectedBytes" BIGINT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0, "failureCode" VARCHAR(100), "failureMessage" VARCHAR(1000), "completedAt" TIMESTAMP(3),
  "videoAssetId" UUID, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MediaImport_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "ProcessingJob" ADD COLUMN "mediaImportId" UUID;
CREATE UNIQUE INDEX "MediaImport_videoAssetId_key" ON "MediaImport"("videoAssetId");
CREATE UNIQUE INDEX "MediaImport_fingerprint_key" ON "MediaImport"("fingerprint");
CREATE INDEX "MediaImport_workspaceId_projectId_createdAt_idx" ON "MediaImport"("workspaceId", "projectId", "createdAt" DESC);
CREATE INDEX "MediaImport_status_updatedAt_idx" ON "MediaImport"("status", "updatedAt");
CREATE UNIQUE INDEX "ProcessingJob_mediaImportId_key" ON "ProcessingJob"("mediaImportId");
ALTER TABLE "MediaImport" ADD CONSTRAINT "MediaImport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MediaImport" ADD CONSTRAINT "MediaImport_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MediaImport" ADD CONSTRAINT "MediaImport_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MediaImport" ADD CONSTRAINT "MediaImport_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_mediaImportId_fkey" FOREIGN KEY ("mediaImportId") REFERENCES "MediaImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
