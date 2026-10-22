DO $$ BEGIN CREATE TYPE "ClipRenderStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "ArtifactType" ADD VALUE 'FINAL_CLIP_VIDEO'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "JobType" ADD VALUE 'FINAL_CLIP_RENDERING'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_SELECTIONS'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'PREPARE_SOURCE'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'RENDER_CLIPS'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'VERIFY_CLIPS'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'PERSIST_ARTIFACTS'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_RENDER_SET'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Artifact" DROP CONSTRAINT IF EXISTS "Artifact_jobId_type_key";
ALTER TABLE "Artifact" DROP CONSTRAINT IF EXISTS "Artifact_videoAssetId_type_key";
DROP INDEX IF EXISTS "Artifact_jobId_type_key";
DROP INDEX IF EXISTS "Artifact_videoAssetId_type_key";
ALTER TABLE "Artifact" ADD COLUMN IF NOT EXISTS "artifactKey" VARCHAR(100) NOT NULL DEFAULT 'canonical';
CREATE UNIQUE INDEX "Artifact_jobId_type_artifactKey_key" ON "Artifact"("jobId","type","artifactKey");
CREATE UNIQUE INDEX "Artifact_videoAssetId_type_artifactKey_key" ON "Artifact"("videoAssetId","type","artifactKey");

CREATE TABLE "ClipRenderSet" (
  "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"videoAssetId" UUID NOT NULL,"finalSelectionSetId" UUID NOT NULL,
  "status" "ClipRenderStatus" NOT NULL DEFAULT 'BUILDING',"renderVersion" TEXT NOT NULL,"renderProfileVersion" TEXT NOT NULL,
  "extractionVersion" TEXT NOT NULL,"configurationFingerprint" CHAR(64) NOT NULL,"requestedClipCount" INTEGER NOT NULL DEFAULT 0,
  "renderedClipCount" INTEGER NOT NULL DEFAULT 0,"ffmpegVersion" TEXT,"completedAt" TIMESTAMP(3),"failureCode" TEXT,
  "failureMessage" VARCHAR(1000),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClipRenderSet_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClipRenderSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
  CONSTRAINT "ClipRenderSet_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE,
  CONSTRAINT "ClipRenderSet_finalSelectionSetId_fkey" FOREIGN KEY ("finalSelectionSetId") REFERENCES "FinalClipSelectionSet"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "ClipRenderSet_configurationFingerprint_key" ON "ClipRenderSet"("configurationFingerprint");
CREATE INDEX "ClipRenderSet_finalSelectionSetId_status_createdAt_idx" ON "ClipRenderSet"("finalSelectionSetId","status","createdAt" DESC);
CREATE INDEX "ClipRenderSet_workspaceId_createdAt_idx" ON "ClipRenderSet"("workspaceId","createdAt" DESC);

ALTER TABLE "ProcessingJob" ADD COLUMN "clipRenderSetId" UUID;
CREATE UNIQUE INDEX "ProcessingJob_clipRenderSetId_key" ON "ProcessingJob"("clipRenderSetId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_clipRenderSetId_fkey" FOREIGN KEY ("clipRenderSetId") REFERENCES "ClipRenderSet"("id") ON DELETE CASCADE;

CREATE TABLE "RenderedClip" (
  "id" UUID NOT NULL,"clipRenderSetId" UUID NOT NULL,"finalClipSelectionId" UUID NOT NULL,"artifactId" UUID NOT NULL,"workspaceId" UUID NOT NULL,
  "finalRank" INTEGER NOT NULL,"requestedStartMs" INTEGER NOT NULL,"requestedEndMs" INTEGER NOT NULL,"requestedDurationMs" INTEGER NOT NULL,
  "actualDurationMs" INTEGER NOT NULL,"width" INTEGER NOT NULL,"height" INTEGER NOT NULL,"videoCodec" TEXT NOT NULL,"audioCodec" TEXT,
  "frameRate" TEXT NOT NULL,"fileSizeBytes" BIGINT NOT NULL,"sha256" CHAR(64) NOT NULL,"encodeDurationMs" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "RenderedClip_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RenderedClip_clipRenderSetId_fkey" FOREIGN KEY ("clipRenderSetId") REFERENCES "ClipRenderSet"("id") ON DELETE CASCADE,
  CONSTRAINT "RenderedClip_finalClipSelectionId_fkey" FOREIGN KEY ("finalClipSelectionId") REFERENCES "FinalClipSelection"("id") ON DELETE CASCADE,
  CONSTRAINT "RenderedClip_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "Artifact"("id") ON DELETE CASCADE,
  CONSTRAINT "RenderedClip_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "RenderedClip_artifactId_key" ON "RenderedClip"("artifactId");
CREATE UNIQUE INDEX "RenderedClip_clipRenderSetId_finalClipSelectionId_key" ON "RenderedClip"("clipRenderSetId","finalClipSelectionId");
CREATE UNIQUE INDEX "RenderedClip_clipRenderSetId_finalRank_key" ON "RenderedClip"("clipRenderSetId","finalRank");
CREATE INDEX "RenderedClip_clipRenderSetId_finalRank_idx" ON "RenderedClip"("clipRenderSetId","finalRank");
CREATE INDEX "RenderedClip_workspaceId_createdAt_idx" ON "RenderedClip"("workspaceId","createdAt" DESC);
