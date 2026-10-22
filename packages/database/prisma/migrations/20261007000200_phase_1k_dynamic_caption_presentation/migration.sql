ALTER TYPE "JobType" ADD VALUE 'ENHANCED_VIDEO_COMPOSITION';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_CAPTION_PRESENTATION';
ALTER TYPE "StageKey" ADD VALUE 'RENDER_ENHANCED_VIDEO';
ALTER TYPE "StageKey" ADD VALUE 'VERIFY_ENHANCED_VIDEO';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_ENHANCED_ARTIFACT';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_ENHANCED_COMPOSITION';
ALTER TYPE "ArtifactType" ADD VALUE 'FINAL_ENHANCED_SOCIAL_VIDEO';
CREATE TYPE "EnhancedCompositionStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
CREATE TYPE "CaptionPresentationProfileId" AS ENUM ('CLEAN','BOLD_HIGHLIGHT');
ALTER TABLE "ProcessingJob" ADD COLUMN "enhancedCompositionSetId" UUID;
CREATE TABLE "EnhancedCompositionSet" (
 "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"renderedClipId" UUID NOT NULL,"captionSetId" UUID NOT NULL,"reframePlanSetId" UUID NOT NULL,
 "status" "EnhancedCompositionStatus" NOT NULL DEFAULT 'BUILDING',"presentationProfile" "CaptionPresentationProfileId" NOT NULL,"configurationFingerprint" CHAR(64) NOT NULL,
 "compositionVersion" TEXT NOT NULL,"renderProfileVersion" TEXT NOT NULL,"presentationVersion" TEXT NOT NULL,"layoutVersion" TEXT NOT NULL,"wordHighlightVersion" TEXT NOT NULL,"cropInterpolationVersion" TEXT NOT NULL,
 "outputWidth" INTEGER NOT NULL DEFAULT 1080,"outputHeight" INTEGER NOT NULL DEFAULT 1920,"requestedDurationMs" INTEGER NOT NULL,"cueCount" INTEGER NOT NULL DEFAULT 0,
 "highlightableWordCount" INTEGER NOT NULL DEFAULT 0,"fallbackCueCount" INTEGER NOT NULL DEFAULT 0,"keyframeCount" INTEGER NOT NULL DEFAULT 0,"ffmpegVersion" TEXT,
 "completedAt" TIMESTAMP(3),"failureCode" TEXT,"failureMessage" VARCHAR(1000),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "EnhancedCompositionSet_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "EnhancedRenderedVideo" (
 "id" UUID NOT NULL,"enhancedCompositionSetId" UUID NOT NULL,"artifactId" UUID NOT NULL,"workspaceId" UUID NOT NULL,"width" INTEGER NOT NULL,"height" INTEGER NOT NULL,
 "durationMs" INTEGER NOT NULL,"videoCodec" TEXT NOT NULL,"audioCodec" TEXT,"pixelFormat" TEXT NOT NULL,"frameRate" TEXT NOT NULL,"fileSizeBytes" BIGINT NOT NULL,
 "sha256" CHAR(64) NOT NULL,"encodeDurationMs" INTEGER NOT NULL,"realTimeFactor" DOUBLE PRECISION NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "EnhancedRenderedVideo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProcessingJob_enhancedCompositionSetId_key" ON "ProcessingJob"("enhancedCompositionSetId");
CREATE UNIQUE INDEX "EnhancedCompositionSet_configurationFingerprint_key" ON "EnhancedCompositionSet"("configurationFingerprint");
CREATE INDEX "EnhancedCompositionSet_renderedClipId_status_createdAt_idx" ON "EnhancedCompositionSet"("renderedClipId","status","createdAt" DESC);
CREATE INDEX "EnhancedCompositionSet_workspaceId_createdAt_idx" ON "EnhancedCompositionSet"("workspaceId","createdAt" DESC);
CREATE UNIQUE INDEX "EnhancedRenderedVideo_enhancedCompositionSetId_key" ON "EnhancedRenderedVideo"("enhancedCompositionSetId");
CREATE UNIQUE INDEX "EnhancedRenderedVideo_artifactId_key" ON "EnhancedRenderedVideo"("artifactId");
CREATE INDEX "EnhancedRenderedVideo_workspaceId_createdAt_idx" ON "EnhancedRenderedVideo"("workspaceId","createdAt" DESC);
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_enhancedCompositionSetId_fkey" FOREIGN KEY ("enhancedCompositionSetId") REFERENCES "EnhancedCompositionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedCompositionSet" ADD CONSTRAINT "EnhancedCompositionSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedCompositionSet" ADD CONSTRAINT "EnhancedCompositionSet_renderedClipId_fkey" FOREIGN KEY ("renderedClipId") REFERENCES "RenderedClip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedCompositionSet" ADD CONSTRAINT "EnhancedCompositionSet_captionSetId_fkey" FOREIGN KEY ("captionSetId") REFERENCES "CaptionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedCompositionSet" ADD CONSTRAINT "EnhancedCompositionSet_reframePlanSetId_fkey" FOREIGN KEY ("reframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedRenderedVideo" ADD CONSTRAINT "EnhancedRenderedVideo_enhancedCompositionSetId_fkey" FOREIGN KEY ("enhancedCompositionSetId") REFERENCES "EnhancedCompositionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedRenderedVideo" ADD CONSTRAINT "EnhancedRenderedVideo_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "Artifact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EnhancedRenderedVideo" ADD CONSTRAINT "EnhancedRenderedVideo_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
