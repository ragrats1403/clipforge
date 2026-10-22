ALTER TYPE "JobType" ADD VALUE 'FINAL_CLIP_SELECTION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_RANKING';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_RANGE_OPTIONS';
ALTER TYPE "StageKey" ADD VALUE 'REFINE_BOUNDARIES';
ALTER TYPE "StageKey" ADD VALUE 'REDUCE_FINAL_OVERLAP';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_SELECTIONS';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_SELECTIONS';

CREATE TYPE "FinalClipSelectionStatus" AS ENUM ('BUILDING', 'READY', 'FAILED', 'CANCELLED');

ALTER TABLE "ProcessingJob" ADD COLUMN "finalSelectionSetId" UUID;

CREATE TABLE "FinalClipSelectionSet" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "videoAssetId" UUID NOT NULL,
  "transcriptId" UUID NOT NULL,
  "candidateSetId" UUID NOT NULL,
  "semanticRankingSetId" UUID NOT NULL,
  "status" "FinalClipSelectionStatus" NOT NULL DEFAULT 'BUILDING',
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "selectionVersion" TEXT NOT NULL,
  "promptVersion" TEXT NOT NULL,
  "boundaryOptionsVersion" TEXT NOT NULL,
  "configurationFingerprint" CHAR(64) NOT NULL,
  "requestedCandidateCount" INTEGER NOT NULL DEFAULT 0,
  "refinedCandidateCount" INTEGER NOT NULL DEFAULT 0,
  "selectedClipCount" INTEGER NOT NULL DEFAULT 0,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "providerDurationMs" INTEGER NOT NULL DEFAULT 0,
  "providerRequestCount" INTEGER NOT NULL DEFAULT 0,
  "completedAt" TIMESTAMP(3),
  "failureCode" TEXT,
  "failureMessage" VARCHAR(1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FinalClipSelectionSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FinalClipSelection" (
  "id" UUID NOT NULL,
  "selectionSetId" UUID NOT NULL,
  "clipCandidateId" UUID NOT NULL,
  "semanticScoreId" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "finalRank" INTEGER NOT NULL,
  "originalStartMs" INTEGER NOT NULL,
  "originalEndMs" INTEGER NOT NULL,
  "finalStartMs" INTEGER NOT NULL,
  "finalEndMs" INTEGER NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "selectedRangeOptionId" VARCHAR(20) NOT NULL,
  "boundaryAdjustmentReason" VARCHAR(500) NOT NULL,
  "text" VARCHAR(10000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinalClipSelection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProcessingJob_finalSelectionSetId_key" ON "ProcessingJob"("finalSelectionSetId");
CREATE UNIQUE INDEX "FinalClipSelectionSet_configurationFingerprint_key" ON "FinalClipSelectionSet"("configurationFingerprint");
CREATE INDEX "FinalClipSelectionSet_semanticRankingSetId_status_createdAt_idx" ON "FinalClipSelectionSet"("semanticRankingSetId", "status", "createdAt" DESC);
CREATE INDEX "FinalClipSelectionSet_workspaceId_createdAt_idx" ON "FinalClipSelectionSet"("workspaceId", "createdAt" DESC);
CREATE UNIQUE INDEX "FinalClipSelection_selectionSetId_clipCandidateId_key" ON "FinalClipSelection"("selectionSetId", "clipCandidateId");
CREATE UNIQUE INDEX "FinalClipSelection_selectionSetId_finalRank_key" ON "FinalClipSelection"("selectionSetId", "finalRank");
CREATE INDEX "FinalClipSelection_selectionSetId_finalRank_idx" ON "FinalClipSelection"("selectionSetId", "finalRank");
CREATE INDEX "FinalClipSelection_workspaceId_clipCandidateId_idx" ON "FinalClipSelection"("workspaceId", "clipCandidateId");

ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_finalSelectionSetId_fkey" FOREIGN KEY ("finalSelectionSetId") REFERENCES "FinalClipSelectionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelectionSet" ADD CONSTRAINT "FinalClipSelectionSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelectionSet" ADD CONSTRAINT "FinalClipSelectionSet_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelectionSet" ADD CONSTRAINT "FinalClipSelectionSet_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelectionSet" ADD CONSTRAINT "FinalClipSelectionSet_candidateSetId_fkey" FOREIGN KEY ("candidateSetId") REFERENCES "CandidateSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelectionSet" ADD CONSTRAINT "FinalClipSelectionSet_semanticRankingSetId_fkey" FOREIGN KEY ("semanticRankingSetId") REFERENCES "SemanticRankingSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelection" ADD CONSTRAINT "FinalClipSelection_selectionSetId_fkey" FOREIGN KEY ("selectionSetId") REFERENCES "FinalClipSelectionSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelection" ADD CONSTRAINT "FinalClipSelection_clipCandidateId_fkey" FOREIGN KEY ("clipCandidateId") REFERENCES "ClipCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelection" ADD CONSTRAINT "FinalClipSelection_semanticScoreId_fkey" FOREIGN KEY ("semanticScoreId") REFERENCES "SemanticCandidateScore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FinalClipSelection" ADD CONSTRAINT "FinalClipSelection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
