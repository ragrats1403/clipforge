CREATE TYPE "TranscriptStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
CREATE TYPE "TimestampSource" AS ENUM ('PROVIDER_WORD_TIMESTAMPS');
ALTER TYPE "ArtifactType" ADD VALUE 'TRANSCRIPTION_AUDIO';
ALTER TYPE "JobType" ADD VALUE 'TRANSCRIPTION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'EXTRACT_AUDIO';
ALTER TYPE "StageKey" ADD VALUE 'TRANSCRIBE';
ALTER TYPE "StageKey" ADD VALUE 'NORMALIZE_TRANSCRIPT';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_TRANSCRIPT';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_TRANSCRIPT';
DROP INDEX "ProcessingJob_videoAssetId_key";
ALTER TABLE "ProcessingJob" ADD COLUMN "transcriptId" UUID;
CREATE TABLE "Transcript" (
 "id" UUID PRIMARY KEY, "workspaceId" UUID NOT NULL, "videoAssetId" UUID NOT NULL,
 "fingerprint" CHAR(64) NOT NULL UNIQUE, "status" "TranscriptStatus" NOT NULL DEFAULT 'BUILDING',
 "sourceSha256" CHAR(64) NOT NULL, "audioArtifactId" UUID, "audioSha256" CHAR(64),
 "provider" TEXT NOT NULL, "model" TEXT NOT NULL, "providerVersion" TEXT,
 "normalizationVersion" TEXT NOT NULL, "language" TEXT NOT NULL DEFAULT 'und',
 "timestampSource" "TimestampSource", "durationMs" BIGINT NOT NULL, "canonicalText" TEXT,
 "wordCount" INTEGER NOT NULL DEFAULT 0, "segmentCount" INTEGER NOT NULL DEFAULT 0,
 "providerDurationMs" INTEGER, "finalizedAt" TIMESTAMP(3), "failureCode" TEXT,
 "failureMessage" VARCHAR(1000), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
 FOREIGN KEY ("videoAssetId") REFERENCES "VideoAsset"("id") ON DELETE CASCADE
);
CREATE TABLE "TranscriptSegment" (
 "id" UUID PRIMARY KEY, "transcriptId" UUID NOT NULL, "index" INTEGER NOT NULL,
 "startMs" INTEGER NOT NULL, "endMs" INTEGER NOT NULL, "text" TEXT NOT NULL,
 "providerId" TEXT, "confidence" DOUBLE PRECISION, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE,
 UNIQUE ("transcriptId","index")
);
CREATE TABLE "TranscriptWord" (
 "id" UUID PRIMARY KEY, "transcriptId" UUID NOT NULL, "segmentId" UUID,
 "index" INTEGER NOT NULL, "text" TEXT NOT NULL, "startMs" INTEGER NOT NULL,
 "endMs" INTEGER NOT NULL, "confidence" DOUBLE PRECISION, "speakerId" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE,
 FOREIGN KEY ("segmentId") REFERENCES "TranscriptSegment"("id") ON DELETE SET NULL,
 UNIQUE ("transcriptId","index")
);
CREATE UNIQUE INDEX "ProcessingJob_transcriptId_key" ON "ProcessingJob"("transcriptId");
CREATE INDEX "ProcessingJob_videoAssetId_type_idx" ON "ProcessingJob"("videoAssetId","type");
CREATE INDEX "Transcript_workspaceId_videoAssetId_createdAt_idx" ON "Transcript"("workspaceId","videoAssetId","createdAt" DESC);
CREATE INDEX "TranscriptSegment_transcriptId_startMs_idx" ON "TranscriptSegment"("transcriptId","startMs");
CREATE INDEX "TranscriptWord_transcriptId_startMs_idx" ON "TranscriptWord"("transcriptId","startMs");
CREATE INDEX "TranscriptWord_segmentId_idx" ON "TranscriptWord"("segmentId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE;
