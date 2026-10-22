CREATE TYPE "CandidateSetStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
ALTER TYPE "JobType" ADD VALUE 'CLIP_CANDIDATE_GENERATION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_TRANSCRIPT';
ALTER TYPE "StageKey" ADD VALUE 'EXTRACT_BOUNDARIES';
ALTER TYPE "StageKey" ADD VALUE 'GENERATE_WINDOWS';
ALTER TYPE "StageKey" ADD VALUE 'SCORE_WINDOWS';
ALTER TYPE "StageKey" ADD VALUE 'REDUCE_OVERLAP';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_CANDIDATES';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_CANDIDATES';
ALTER TABLE "ProcessingJob" ADD COLUMN "candidateSetId" UUID;
CREATE TABLE "CandidateSet" (
  "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "videoAssetId" UUID NOT NULL, "transcriptId" UUID NOT NULL,
  "status" "CandidateSetStatus" NOT NULL DEFAULT 'BUILDING', "generationVersion" TEXT NOT NULL,
  "configurationFingerprint" CHAR(64) NOT NULL, "algorithmFingerprint" CHAR(64) NOT NULL,
  "rawBoundaryCount" INTEGER NOT NULL DEFAULT 0, "rawWindowCount" INTEGER NOT NULL DEFAULT 0,
  "candidateCount" INTEGER NOT NULL DEFAULT 0, "completedAt" TIMESTAMP(3), "failureCode" TEXT,
  "failureMessage" VARCHAR(1000), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CandidateSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
  CONSTRAINT "CandidateSet_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE,
  CONSTRAINT "CandidateSet_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE
);
CREATE TABLE "ClipCandidate" (
  "id" UUID PRIMARY KEY, "candidateSetId" UUID NOT NULL, "workspaceId" UUID NOT NULL, "videoAssetId" UUID NOT NULL, "transcriptId" UUID NOT NULL,
  "rank" INTEGER NOT NULL, "startMs" INTEGER NOT NULL, "endMs" INTEGER NOT NULL, "durationMs" INTEGER NOT NULL,
  "startWordIndex" INTEGER NOT NULL, "endWordIndex" INTEGER NOT NULL, "startSegmentIndex" INTEGER, "endSegmentIndex" INTEGER,
  "text" VARCHAR(10000) NOT NULL, "candidateScore" DOUBLE PRECISION NOT NULL, "boundaryScore" DOUBLE PRECISION NOT NULL,
  "contextScore" DOUBLE PRECISION NOT NULL, "speechDensityScore" DOUBLE PRECISION NOT NULL, "gapScore" DOUBLE PRECISION NOT NULL,
  "hookHeuristicScore" DOUBLE PRECISION NOT NULL, "wordCount" INTEGER NOT NULL, "wordsPerSecond" DOUBLE PRECISION NOT NULL,
  "largestGapMs" INTEGER NOT NULL, "gapRatio" DOUBLE PRECISION NOT NULL, "sentenceCount" INTEGER NOT NULL, "segmentCount" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClipCandidate_candidateSetId_fkey" FOREIGN KEY ("candidateSetId") REFERENCES "CandidateSet"("id") ON DELETE CASCADE,
  CONSTRAINT "ClipCandidate_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
  CONSTRAINT "ClipCandidate_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE,
  CONSTRAINT "ClipCandidate_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "CandidateSet_configurationFingerprint_key" ON "CandidateSet"("configurationFingerprint");
CREATE INDEX "CandidateSet_transcriptId_status_createdAt_idx" ON "CandidateSet"("transcriptId","status","createdAt" DESC);
CREATE INDEX "CandidateSet_workspaceId_createdAt_idx" ON "CandidateSet"("workspaceId","createdAt" DESC);
CREATE UNIQUE INDEX "ProcessingJob_candidateSetId_key" ON "ProcessingJob"("candidateSetId");
CREATE UNIQUE INDEX "ClipCandidate_candidateSetId_rank_key" ON "ClipCandidate"("candidateSetId","rank");
CREATE INDEX "ClipCandidate_candidateSetId_startMs_idx" ON "ClipCandidate"("candidateSetId","startMs");
CREATE INDEX "ClipCandidate_workspaceId_transcriptId_idx" ON "ClipCandidate"("workspaceId","transcriptId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_candidateSetId_fkey" FOREIGN KEY ("candidateSetId") REFERENCES "CandidateSet"("id") ON DELETE CASCADE;
