CREATE TYPE "VideoAssetStatus" AS ENUM ('PENDING_UPLOAD', 'UPLOADED', 'INSPECTING', 'READY', 'REJECTED', 'FAILED', 'DELETED');
ALTER TYPE "ArtifactType" ADD VALUE 'MEDIA_PROXY';
ALTER TYPE "ArtifactType" ADD VALUE 'MEDIA_THUMBNAIL';
ALTER TYPE "JobType" ADD VALUE 'MEDIA_INGESTION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_OBJECT';
ALTER TYPE "StageKey" ADD VALUE 'HASH_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'INSPECT_MEDIA';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_MEDIA';
ALTER TYPE "StageKey" ADD VALUE 'GENERATE_PROXY';
ALTER TYPE "StageKey" ADD VALUE 'GENERATE_THUMBNAIL';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_MEDIA';

ALTER TABLE "Artifact" ADD COLUMN "processingVersion" TEXT,
ADD COLUMN "sourceSha256" CHAR(64), ADD COLUMN "videoAssetId" UUID;
ALTER TABLE "ProcessingJob" ADD COLUMN "videoAssetId" UUID;

CREATE TABLE "VideoAsset" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "createdByUserId" UUID NOT NULL,
  "status" "VideoAssetStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
  "originalFileName" VARCHAR(255) NOT NULL, "contentType" VARCHAR(100) NOT NULL,
  "declaredSizeBytes" BIGINT NOT NULL, "sizeBytes" BIGINT, "sha256" CHAR(64),
  "storageKey" TEXT NOT NULL UNIQUE, "finalizedAt" TIMESTAMP(3), "readyAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3), "failureCode" TEXT, "failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT
);

CREATE TABLE "MediaMetadata" (
  "id" UUID PRIMARY KEY, "videoAssetId" UUID NOT NULL, "sourceSha256" CHAR(64) NOT NULL,
  "inspectionVersion" TEXT NOT NULL, "containerFormat" TEXT NOT NULL, "durationMs" BIGINT NOT NULL,
  "bitRate" BIGINT, "sizeBytes" BIGINT NOT NULL, "videoStreamCount" INTEGER NOT NULL,
  "audioStreamCount" INTEGER NOT NULL, "videoCodec" TEXT NOT NULL, "audioCodec" TEXT,
  "width" INTEGER NOT NULL, "height" INTEGER NOT NULL, "displayAspectRatio" TEXT,
  "frameRate" TEXT NOT NULL, "pixelFormat" TEXT, "sampleRate" INTEGER, "channelCount" INTEGER,
  "rotationDegrees" INTEGER NOT NULL DEFAULT 0, "streamDurationMs" BIGINT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE,
  UNIQUE ("videoAssetId", "inspectionVersion")
);

CREATE INDEX "VideoAsset_workspaceId_createdAt_idx" ON "VideoAsset"("workspaceId", "createdAt" DESC);
CREATE INDEX "VideoAsset_workspaceId_status_idx" ON "VideoAsset"("workspaceId", "status");
CREATE INDEX "VideoAsset_workspaceId_sha256_sizeBytes_idx" ON "VideoAsset"("workspaceId", "sha256", "sizeBytes");
CREATE INDEX "MediaMetadata_sourceSha256_idx" ON "MediaMetadata"("sourceSha256");
CREATE UNIQUE INDEX "Artifact_videoAssetId_type_key" ON "Artifact"("videoAssetId", "type");
CREATE UNIQUE INDEX "ProcessingJob_videoAssetId_key" ON "ProcessingJob"("videoAssetId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE;
ALTER TABLE "Artifact" ADD CONSTRAINT "Artifact_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE;
