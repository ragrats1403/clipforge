ALTER TYPE "JobType" ADD VALUE 'CLIP_EDIT_RENDERING';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_EDIT_REVISION';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_EDIT_TIMELINE';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_EDIT_CROP_PLAN';
ALTER TYPE "StageKey" ADD VALUE 'RENDER_EDIT_REVISION';
ALTER TYPE "StageKey" ADD VALUE 'VERIFY_EDIT_RENDER';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_EDIT_ARTIFACT';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_EDIT_RENDER';
ALTER TYPE "ArtifactType" ADD VALUE 'EDITED_SOCIAL_VIDEO';
ALTER TYPE "UsageMetric" ADD VALUE 'EDIT_RENDER_SECONDS';

CREATE TYPE "ClipEditRenderStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
CREATE TYPE "ClipEditCropMode" AS ENUM ('AUTO','MANUAL_STATIC');

ALTER TABLE "WorkspaceUsagePeriod" ADD COLUMN "editRenderSeconds" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "WorkspaceQuotaPolicy" ADD COLUMN "editRenderSecondsPerPeriod" BIGINT;
ALTER TABLE "ProcessingJob" ADD COLUMN "clipEditRenderId" UUID;

CREATE TABLE "ClipEditRevision" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "projectWorkflowClipId" UUID NOT NULL,
  "revisionNumber" INTEGER NOT NULL,
  "parentRevisionId" UUID,
  "baseRenderedClipId" UUID NOT NULL,
  "baseCaptionSetId" UUID NOT NULL,
  "baseReframePlanSetId" UUID NOT NULL,
  "editSpecVersion" VARCHAR(64) NOT NULL,
  "trimStartMs" INTEGER NOT NULL,
  "trimEndMs" INTEGER NOT NULL,
  "captionsEnabled" BOOLEAN NOT NULL DEFAULT true,
  "captionPresentationProfile" "CaptionPresentationProfileId" NOT NULL DEFAULT 'BOLD_HIGHLIGHT',
  "cropMode" "ClipEditCropMode" NOT NULL DEFAULT 'AUTO',
  "manualCenterX" DOUBLE PRECISION,
  "manualCenterY" DOUBLE PRECISION,
  "configurationFingerprint" CHAR(64) NOT NULL,
  "createdByUserId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClipEditRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClipEditRevision_trim_check" CHECK ("trimStartMs" >= 0 AND "trimEndMs" > "trimStartMs"),
  CONSTRAINT "ClipEditRevision_manual_crop_check" CHECK (("cropMode" = 'AUTO' AND "manualCenterX" IS NULL AND "manualCenterY" IS NULL) OR ("cropMode" = 'MANUAL_STATIC' AND "manualCenterX" BETWEEN 0 AND 1 AND "manualCenterY" BETWEEN 0 AND 1))
);

CREATE TABLE "ClipEditCaptionOverride" (
  "id" UUID NOT NULL,
  "revisionId" UUID NOT NULL,
  "captionCueId" UUID NOT NULL,
  "replacementText" VARCHAR(1000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClipEditCaptionOverride_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClipEditRender" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "revisionId" UUID NOT NULL,
  "artifactId" UUID,
  "status" "ClipEditRenderStatus" NOT NULL DEFAULT 'BUILDING',
  "renderVersion" VARCHAR(64) NOT NULL,
  "requestedDurationMs" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "durationMs" INTEGER,
  "videoCodec" TEXT,
  "audioCodec" TEXT,
  "pixelFormat" TEXT,
  "frameRate" TEXT,
  "fileSizeBytes" BIGINT,
  "sha256" CHAR(64),
  "encodeDurationMs" INTEGER,
  "ffmpegVersion" TEXT,
  "completedAt" TIMESTAMP(3),
  "failureCode" TEXT,
  "failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClipEditRender_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClipEditRender_duration_check" CHECK ("requestedDurationMs" > 0)
);

CREATE UNIQUE INDEX "ProcessingJob_clipEditRenderId_key" ON "ProcessingJob"("clipEditRenderId");
CREATE UNIQUE INDEX "ClipEditRevision_configurationFingerprint_key" ON "ClipEditRevision"("configurationFingerprint");
CREATE UNIQUE INDEX "ClipEditRevision_projectWorkflowClipId_revisionNumber_key" ON "ClipEditRevision"("projectWorkflowClipId","revisionNumber");
CREATE INDEX "ClipEditRevision_workspaceId_projectWorkflowClipId_createdAt_idx" ON "ClipEditRevision"("workspaceId","projectWorkflowClipId","createdAt" DESC);
CREATE UNIQUE INDEX "ClipEditCaptionOverride_revisionId_captionCueId_key" ON "ClipEditCaptionOverride"("revisionId","captionCueId");
CREATE INDEX "ClipEditCaptionOverride_captionCueId_idx" ON "ClipEditCaptionOverride"("captionCueId");
CREATE UNIQUE INDEX "ClipEditRender_revisionId_key" ON "ClipEditRender"("revisionId");
CREATE UNIQUE INDEX "ClipEditRender_artifactId_key" ON "ClipEditRender"("artifactId");
CREATE INDEX "ClipEditRender_workspaceId_createdAt_idx" ON "ClipEditRender"("workspaceId","createdAt" DESC);
CREATE INDEX "ClipEditRender_status_updatedAt_idx" ON "ClipEditRender"("status","updatedAt");

ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_clipEditRenderId_fkey" FOREIGN KEY ("clipEditRenderId") REFERENCES "ClipEditRender"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_projectWorkflowClipId_fkey" FOREIGN KEY ("projectWorkflowClipId") REFERENCES "ProjectWorkflowClip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_parentRevisionId_fkey" FOREIGN KEY ("parentRevisionId") REFERENCES "ClipEditRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_baseRenderedClipId_fkey" FOREIGN KEY ("baseRenderedClipId") REFERENCES "RenderedClip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_baseCaptionSetId_fkey" FOREIGN KEY ("baseCaptionSetId") REFERENCES "CaptionSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_baseReframePlanSetId_fkey" FOREIGN KEY ("baseReframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClipEditRevision" ADD CONSTRAINT "ClipEditRevision_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClipEditCaptionOverride" ADD CONSTRAINT "ClipEditCaptionOverride_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "ClipEditRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditCaptionOverride" ADD CONSTRAINT "ClipEditCaptionOverride_captionCueId_fkey" FOREIGN KEY ("captionCueId") REFERENCES "CaptionCue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClipEditRender" ADD CONSTRAINT "ClipEditRender_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditRender" ADD CONSTRAINT "ClipEditRender_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "ClipEditRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClipEditRender" ADD CONSTRAINT "ClipEditRender_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "Artifact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
