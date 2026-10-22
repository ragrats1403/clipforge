ALTER TYPE "JobType" ADD VALUE 'VIDEO_REFRAME_PLANNING';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_REFRAME_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'EXTRACT_ANALYSIS_FRAMES';
ALTER TYPE "StageKey" ADD VALUE 'ANALYZE_VISUAL_FOCUS';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_FOCUS_TRACK';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_REFRAME_PLAN';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_REFRAME_PLAN';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_REFRAME_PLAN';
CREATE TYPE "ReframePlanStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
CREATE TYPE "ReframeStrategy" AS ENUM ('FACE_TRACKED','SUBJECT_TRACKED','HELD_LAST_FOCUS','CENTER_FALLBACK','SCENE_RESET');
CREATE TABLE "ReframePlanSet" (
  "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"renderedClipId" UUID NOT NULL,"status" "ReframePlanStatus" NOT NULL DEFAULT 'BUILDING',
  "targetAspectNumerator" INTEGER NOT NULL,"targetAspectDenominator" INTEGER NOT NULL,"analysisVersion" TEXT NOT NULL,"plannerVersion" TEXT NOT NULL,"trackingVersion" TEXT NOT NULL,"compressionVersion" TEXT NOT NULL,
  "providerType" TEXT NOT NULL,"providerModel" TEXT,"providerVersion" TEXT NOT NULL,"configurationFingerprint" CHAR(64) NOT NULL,
  "sourceWidth" INTEGER NOT NULL,"sourceHeight" INTEGER NOT NULL,"sourceDurationMs" INTEGER NOT NULL,"sampleIntervalMs" INTEGER NOT NULL,
  "sampledFrameCount" INTEGER NOT NULL DEFAULT 0,"analyzedFrameCount" INTEGER NOT NULL DEFAULT 0,"keyframeCount" INTEGER NOT NULL DEFAULT 0,
  "analysisDurationMs" INTEGER,"inferenceDurationMs" INTEGER,"executionProvider" TEXT,"completedAt" TIMESTAMP(3),"failureCode" TEXT,"failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReframePlanSet_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ReframeKeyframe" (
  "id" UUID NOT NULL,"reframePlanSetId" UUID NOT NULL,"workspaceId" UUID NOT NULL,"sequence" INTEGER NOT NULL,"timestampMs" INTEGER NOT NULL,
  "cropX" INTEGER NOT NULL,"cropY" INTEGER NOT NULL,"cropWidth" INTEGER NOT NULL,"cropHeight" INTEGER NOT NULL,"focusX" DOUBLE PRECISION NOT NULL,"focusY" DOUBLE PRECISION NOT NULL,
  "confidence" DOUBLE PRECISION,"strategy" "ReframeStrategy" NOT NULL,"sceneCut" BOOLEAN NOT NULL DEFAULT false,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReframeKeyframe_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "ProcessingJob" ADD COLUMN "reframePlanSetId" UUID;
CREATE UNIQUE INDEX "ProcessingJob_reframePlanSetId_key" ON "ProcessingJob"("reframePlanSetId");
CREATE UNIQUE INDEX "ReframePlanSet_configurationFingerprint_key" ON "ReframePlanSet"("configurationFingerprint");
CREATE INDEX "ReframePlanSet_renderedClipId_status_createdAt_idx" ON "ReframePlanSet"("renderedClipId","status","createdAt" DESC);
CREATE INDEX "ReframePlanSet_workspaceId_createdAt_idx" ON "ReframePlanSet"("workspaceId","createdAt" DESC);
CREATE UNIQUE INDEX "ReframeKeyframe_reframePlanSetId_sequence_key" ON "ReframeKeyframe"("reframePlanSetId","sequence");
CREATE UNIQUE INDEX "ReframeKeyframe_reframePlanSetId_timestampMs_key" ON "ReframeKeyframe"("reframePlanSetId","timestampMs");
CREATE INDEX "ReframeKeyframe_reframePlanSetId_timestampMs_idx" ON "ReframeKeyframe"("reframePlanSetId","timestampMs");
CREATE INDEX "ReframeKeyframe_workspaceId_createdAt_idx" ON "ReframeKeyframe"("workspaceId","createdAt" DESC);
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_reframePlanSetId_fkey" FOREIGN KEY ("reframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReframePlanSet" ADD CONSTRAINT "ReframePlanSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReframePlanSet" ADD CONSTRAINT "ReframePlanSet_renderedClipId_fkey" FOREIGN KEY ("renderedClipId") REFERENCES "RenderedClip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReframeKeyframe" ADD CONSTRAINT "ReframeKeyframe_reframePlanSetId_fkey" FOREIGN KEY ("reframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReframeKeyframe" ADD CONSTRAINT "ReframeKeyframe_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
