ALTER TYPE "JobType" ADD VALUE 'FINAL_VIDEO_COMPOSITION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_INPUTS';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_COMPOSITION_PLAN';
ALTER TYPE "StageKey" ADD VALUE 'RENDER_FINAL_VIDEO';
ALTER TYPE "StageKey" ADD VALUE 'VERIFY_FINAL_VIDEO';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_FINAL_ARTIFACT';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_COMPOSITION';
ALTER TYPE "ArtifactType" ADD VALUE 'FINAL_SOCIAL_VIDEO';

CREATE TYPE "FinalCompositionStatus" AS ENUM ('BUILDING', 'READY', 'FAILED', 'CANCELLED');

ALTER TABLE "ProcessingJob" ADD COLUMN "finalCompositionSetId" UUID;

CREATE TABLE "FinalCompositionSet" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "renderedClipId" UUID NOT NULL,
  "captionSetId" UUID NOT NULL,
  "reframePlanSetId" UUID NOT NULL,
  "status" "FinalCompositionStatus" NOT NULL DEFAULT 'BUILDING',
  "configurationFingerprint" CHAR(64) NOT NULL,
  "compositionVersion" TEXT NOT NULL,
  "renderProfileVersion" TEXT NOT NULL,
  "cropInterpolationVersion" TEXT NOT NULL,
  "captionStyleVersion" TEXT NOT NULL,
  "outputWidth" INTEGER NOT NULL DEFAULT 1080,
  "outputHeight" INTEGER NOT NULL DEFAULT 1920,
  "requestedDurationMs" INTEGER NOT NULL,
  "cueCount" INTEGER NOT NULL DEFAULT 0,
  "keyframeCount" INTEGER NOT NULL DEFAULT 0,
  "ffmpegVersion" TEXT,
  "completedAt" TIMESTAMP(3),
  "failureCode" TEXT,
  "failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FinalCompositionSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FinalRenderedVideo" (
  "id" UUID NOT NULL,
  "finalCompositionSetId" UUID NOT NULL,
  "artifactId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "videoCodec" TEXT NOT NULL,
  "audioCodec" TEXT,
  "pixelFormat" TEXT NOT NULL,
  "frameRate" TEXT NOT NULL,
  "fileSizeBytes" BIGINT NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "encodeDurationMs" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinalRenderedVideo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProcessingJob_finalCompositionSetId_key" ON "ProcessingJob"("finalCompositionSetId");
CREATE UNIQUE INDEX "FinalCompositionSet_configurationFingerprint_key" ON "FinalCompositionSet"("configurationFingerprint");
CREATE INDEX "FinalCompositionSet_renderedClipId_status_createdAt_idx" ON "FinalCompositionSet"("renderedClipId", "status", "createdAt" DESC);
CREATE INDEX "FinalCompositionSet_workspaceId_createdAt_idx" ON "FinalCompositionSet"("workspaceId", "createdAt" DESC);
CREATE UNIQUE INDEX "FinalRenderedVideo_finalCompositionSetId_key" ON "FinalRenderedVideo"("finalCompositionSetId");
CREATE UNIQUE INDEX "FinalRenderedVideo_artifactId_key" ON "FinalRenderedVideo"("artifactId");
CREATE INDEX "FinalRenderedVideo_workspaceId_createdAt_idx" ON "FinalRenderedVideo"("workspaceId", "createdAt" DESC);

ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_finalCompositionSetId_fkey" FOREIGN KEY ("finalCompositionSetId") REFERENCES "FinalCompositionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalCompositionSet" ADD CONSTRAINT "FinalCompositionSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalCompositionSet" ADD CONSTRAINT "FinalCompositionSet_renderedClipId_fkey" FOREIGN KEY ("renderedClipId") REFERENCES "RenderedClip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalCompositionSet" ADD CONSTRAINT "FinalCompositionSet_captionSetId_fkey" FOREIGN KEY ("captionSetId") REFERENCES "CaptionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalCompositionSet" ADD CONSTRAINT "FinalCompositionSet_reframePlanSetId_fkey" FOREIGN KEY ("reframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalRenderedVideo" ADD CONSTRAINT "FinalRenderedVideo_finalCompositionSetId_fkey" FOREIGN KEY ("finalCompositionSetId") REFERENCES "FinalCompositionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalRenderedVideo" ADD CONSTRAINT "FinalRenderedVideo_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "Artifact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalRenderedVideo" ADD CONSTRAINT "FinalRenderedVideo_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
