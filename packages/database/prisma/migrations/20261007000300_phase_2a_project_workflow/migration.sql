CREATE TYPE "ProjectStatus" AS ENUM ('DRAFT','UPLOADING','READY_TO_PROCESS','PROCESSING','NEEDS_ATTENTION','COMPLETED','CANCELLED','FAILED');
CREATE TYPE "ProjectWorkflowStatus" AS ENUM ('QUEUED','RUNNING','WAITING','COMPLETED','FAILED','CANCELLED');
CREATE TYPE "WorkflowTargetOutputProfile" AS ENUM ('ENHANCED');
CREATE TYPE "ProjectWorkflowClipStatus" AS ENUM ('WAITING','PROCESSING','READY','FAILED','CANCELLED');

CREATE TABLE "Project" (
  "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"createdByUserId" UUID NOT NULL,"title" VARCHAR(160) NOT NULL,
  "sourceVideoAssetId" UUID,"status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',"archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ProjectWorkflowRun" (
  "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"projectId" UUID NOT NULL,"sourceVideoAssetId" UUID NOT NULL,
  "status" "ProjectWorkflowStatus" NOT NULL DEFAULT 'QUEUED',"workflowVersion" TEXT NOT NULL,
  "targetOutputProfile" "WorkflowTargetOutputProfile" NOT NULL DEFAULT 'ENHANCED',
  "presentationProfile" "CaptionPresentationProfileId" NOT NULL DEFAULT 'BOLD_HIGHLIGHT',
  "configurationFingerprint" CHAR(64) NOT NULL,"currentStage" TEXT NOT NULL DEFAULT 'MEDIA_INGESTION',"progress" INTEGER NOT NULL DEFAULT 0,
  "transcriptId" UUID,"candidateSetId" UUID,"semanticRankingSetId" UUID,"finalSelectionSetId" UUID,"clipRenderSetId" UUID,
  "startedAt" TIMESTAMP(3),"completedAt" TIMESTAMP(3),"cancelledAt" TIMESTAMP(3),"failureStage" TEXT,"failureCode" TEXT,"failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectWorkflowRun_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ProjectWorkflowClip" (
  "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"workflowRunId" UUID NOT NULL,"renderedClipId" UUID NOT NULL,"finalRank" INTEGER NOT NULL,
  "status" "ProjectWorkflowClipStatus" NOT NULL DEFAULT 'WAITING',"captionSetId" UUID,"reframePlanSetId" UUID,"enhancedCompositionSetId" UUID,"failureCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectWorkflowClip_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectWorkflowRun_configurationFingerprint_key" ON "ProjectWorkflowRun"("configurationFingerprint");
CREATE INDEX "Project_workspaceId_updatedAt_idx" ON "Project"("workspaceId","updatedAt" DESC);
CREATE INDEX "Project_workspaceId_status_idx" ON "Project"("workspaceId","status");
CREATE INDEX "ProjectWorkflowRun_projectId_createdAt_idx" ON "ProjectWorkflowRun"("projectId","createdAt" DESC);
CREATE INDEX "ProjectWorkflowRun_status_updatedAt_idx" ON "ProjectWorkflowRun"("status","updatedAt");
CREATE INDEX "ProjectWorkflowRun_workspaceId_updatedAt_idx" ON "ProjectWorkflowRun"("workspaceId","updatedAt" DESC);
CREATE UNIQUE INDEX "ProjectWorkflowClip_workflowRunId_renderedClipId_key" ON "ProjectWorkflowClip"("workflowRunId","renderedClipId");
CREATE UNIQUE INDEX "ProjectWorkflowClip_workflowRunId_finalRank_key" ON "ProjectWorkflowClip"("workflowRunId","finalRank");
CREATE INDEX "ProjectWorkflowClip_workspaceId_status_idx" ON "ProjectWorkflowClip"("workspaceId","status");

ALTER TABLE "Project" ADD CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_sourceVideoAssetId_fkey" FOREIGN KEY ("sourceVideoAssetId") REFERENCES "VideoAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_sourceVideoAssetId_fkey" FOREIGN KEY ("sourceVideoAssetId") REFERENCES "VideoAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_candidateSetId_fkey" FOREIGN KEY ("candidateSetId") REFERENCES "CandidateSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_semanticRankingSetId_fkey" FOREIGN KEY ("semanticRankingSetId") REFERENCES "SemanticRankingSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_finalSelectionSetId_fkey" FOREIGN KEY ("finalSelectionSetId") REFERENCES "FinalClipSelectionSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowRun" ADD CONSTRAINT "ProjectWorkflowRun_clipRenderSetId_fkey" FOREIGN KEY ("clipRenderSetId") REFERENCES "ClipRenderSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "ProjectWorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_renderedClipId_fkey" FOREIGN KEY ("renderedClipId") REFERENCES "RenderedClip"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_captionSetId_fkey" FOREIGN KEY ("captionSetId") REFERENCES "CaptionSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_reframePlanSetId_fkey" FOREIGN KEY ("reframePlanSetId") REFERENCES "ReframePlanSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectWorkflowClip" ADD CONSTRAINT "ProjectWorkflowClip_enhancedCompositionSetId_fkey" FOREIGN KEY ("enhancedCompositionSetId") REFERENCES "EnhancedCompositionSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
