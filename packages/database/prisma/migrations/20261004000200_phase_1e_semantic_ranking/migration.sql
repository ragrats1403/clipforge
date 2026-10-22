CREATE TYPE "SemanticRankingStatus" AS ENUM ('BUILDING', 'READY', 'FAILED', 'CANCELLED');
ALTER TYPE "JobType" ADD VALUE 'SEMANTIC_RANKING';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_CANDIDATE_SET';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_SEMANTIC_BATCHES';
ALTER TYPE "StageKey" ADD VALUE 'SCORE_SEMANTIC_BATCHES';
ALTER TYPE "StageKey" ADD VALUE 'SELECT_SEMANTIC_SHORTLIST';
ALTER TYPE "StageKey" ADD VALUE 'GLOBAL_SEMANTIC_RERANK';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_SEMANTIC_RANKING';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_SEMANTIC_RANKING';
ALTER TABLE "ProcessingJob" ADD COLUMN "semanticRankingSetId" UUID;
CREATE TABLE "SemanticRankingSet" (
 "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"videoAssetId" UUID NOT NULL,"transcriptId" UUID NOT NULL,"candidateSetId" UUID NOT NULL,
 "status" "SemanticRankingStatus" NOT NULL DEFAULT 'BUILDING',"provider" TEXT NOT NULL,"model" TEXT NOT NULL,"rankingVersion" TEXT NOT NULL,
 "promptVersion" TEXT NOT NULL,"rubricVersion" TEXT NOT NULL,"configurationFingerprint" CHAR(64) NOT NULL,"candidateCount" INTEGER NOT NULL DEFAULT 0,
 "evaluatedCount" INTEGER NOT NULL DEFAULT 0,"finalRankedCount" INTEGER NOT NULL DEFAULT 0,"batchCount" INTEGER NOT NULL DEFAULT 0,
 "globalRerankCompleted" BOOLEAN NOT NULL DEFAULT false,"inputTokens" INTEGER,"outputTokens" INTEGER,"providerDurationMs" INTEGER NOT NULL DEFAULT 0,
 "providerRequestCount" INTEGER NOT NULL DEFAULT 0,"completedAt" TIMESTAMP(3),"failureCode" TEXT,"failureMessage" VARCHAR(1000),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,CONSTRAINT "SemanticRankingSet_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SemanticCandidateScore" (
 "id" UUID NOT NULL,"rankingSetId" UUID NOT NULL,"clipCandidateId" UUID NOT NULL,"workspaceId" UUID NOT NULL,"semanticRank" INTEGER NOT NULL,
 "semanticScore" DOUBLE PRECISION NOT NULL,"hookScore" DOUBLE PRECISION NOT NULL,"standaloneScore" DOUBLE PRECISION NOT NULL,"coherenceScore" DOUBLE PRECISION NOT NULL,
 "payoffScore" DOUBLE PRECISION NOT NULL,"interestScore" DOUBLE PRECISION NOT NULL,"emotionalIntensityScore" DOUBLE PRECISION NOT NULL,"reason" VARCHAR(500) NOT NULL,
 "modelConfidence" DOUBLE PRECISION,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "SemanticCandidateScore_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SemanticRankingSet_configurationFingerprint_key" ON "SemanticRankingSet"("configurationFingerprint");
CREATE INDEX "SemanticRankingSet_candidateSetId_status_createdAt_idx" ON "SemanticRankingSet"("candidateSetId","status","createdAt" DESC);
CREATE INDEX "SemanticRankingSet_workspaceId_createdAt_idx" ON "SemanticRankingSet"("workspaceId","createdAt" DESC);
CREATE UNIQUE INDEX "SemanticCandidateScore_rankingSetId_clipCandidateId_key" ON "SemanticCandidateScore"("rankingSetId","clipCandidateId");
CREATE UNIQUE INDEX "SemanticCandidateScore_rankingSetId_semanticRank_key" ON "SemanticCandidateScore"("rankingSetId","semanticRank");
CREATE INDEX "SemanticCandidateScore_rankingSetId_semanticRank_idx" ON "SemanticCandidateScore"("rankingSetId","semanticRank");
CREATE INDEX "SemanticCandidateScore_workspaceId_clipCandidateId_idx" ON "SemanticCandidateScore"("workspaceId","clipCandidateId");
CREATE UNIQUE INDEX "ProcessingJob_semanticRankingSetId_key" ON "ProcessingJob"("semanticRankingSetId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_semanticRankingSetId_fkey" FOREIGN KEY ("semanticRankingSetId") REFERENCES "SemanticRankingSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticRankingSet" ADD CONSTRAINT "SemanticRankingSet_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticRankingSet" ADD CONSTRAINT "SemanticRankingSet_videoAssetId_fkey" FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticRankingSet" ADD CONSTRAINT "SemanticRankingSet_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticRankingSet" ADD CONSTRAINT "SemanticRankingSet_candidateSetId_fkey" FOREIGN KEY ("candidateSetId") REFERENCES "CandidateSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticCandidateScore" ADD CONSTRAINT "SemanticCandidateScore_rankingSetId_fkey" FOREIGN KEY ("rankingSetId") REFERENCES "SemanticRankingSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticCandidateScore" ADD CONSTRAINT "SemanticCandidateScore_clipCandidateId_fkey" FOREIGN KEY ("clipCandidateId") REFERENCES "ClipCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SemanticCandidateScore" ADD CONSTRAINT "SemanticCandidateScore_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
