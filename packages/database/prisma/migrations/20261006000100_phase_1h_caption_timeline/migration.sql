CREATE TYPE "CaptionSetStatus" AS ENUM ('BUILDING','READY','FAILED','CANCELLED');
CREATE TYPE "CaptionOutputFormat" AS ENUM ('WEBVTT');
ALTER TYPE "ArtifactType" ADD VALUE 'CAPTION_WEBVTT';
ALTER TYPE "JobType" ADD VALUE 'CAPTION_GENERATION';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_CAPTION_SOURCE';
ALTER TYPE "StageKey" ADD VALUE 'BUILD_CAPTION_TIMELINE';
ALTER TYPE "StageKey" ADD VALUE 'VALIDATE_CAPTION_TIMELINE';
ALTER TYPE "StageKey" ADD VALUE 'SERIALIZE_CAPTIONS';
ALTER TYPE "StageKey" ADD VALUE 'PERSIST_CAPTION_ARTIFACT';
ALTER TYPE "StageKey" ADD VALUE 'FINALIZE_CAPTION_SET';

CREATE TABLE "CaptionSet"(
 "id" UUID NOT NULL,"workspaceId" UUID NOT NULL,"renderedClipId" UUID NOT NULL,"transcriptId" UUID NOT NULL,"artifactId" UUID,
 "status" "CaptionSetStatus" NOT NULL DEFAULT 'BUILDING',"configurationFingerprint" CHAR(64) NOT NULL,
 "generationVersion" TEXT NOT NULL,"groupingVersion" TEXT NOT NULL,"serializationVersion" TEXT NOT NULL,"timingPolicyVersion" TEXT NOT NULL,
 "outputFormat" "CaptionOutputFormat" NOT NULL DEFAULT 'WEBVTT',"language" TEXT NOT NULL DEFAULT 'und',"storageKey" TEXT NOT NULL,
 "sha256" CHAR(64),"sizeBytes" BIGINT,"cueCount" INTEGER NOT NULL DEFAULT 0,"timelineDurationMs" INTEGER NOT NULL,
 "completedAt" TIMESTAMP(3),"failureCode" TEXT,"failureMessage" VARCHAR(1000),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "CaptionSet_pkey" PRIMARY KEY("id"),CONSTRAINT "CaptionSet_workspaceId_fkey" FOREIGN KEY("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
 CONSTRAINT "CaptionSet_renderedClipId_fkey" FOREIGN KEY("renderedClipId") REFERENCES "RenderedClip"("id") ON DELETE CASCADE,
 CONSTRAINT "CaptionSet_transcriptId_fkey" FOREIGN KEY("transcriptId") REFERENCES "Transcript"("id") ON DELETE CASCADE,
 CONSTRAINT "CaptionSet_artifactId_fkey" FOREIGN KEY("artifactId") REFERENCES "Artifact"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "CaptionSet_artifactId_key" ON "CaptionSet"("artifactId");
CREATE UNIQUE INDEX "CaptionSet_configurationFingerprint_key" ON "CaptionSet"("configurationFingerprint");
CREATE INDEX "CaptionSet_renderedClipId_status_createdAt_idx" ON "CaptionSet"("renderedClipId","status","createdAt" DESC);
CREATE INDEX "CaptionSet_workspaceId_createdAt_idx" ON "CaptionSet"("workspaceId","createdAt" DESC);

CREATE TABLE "CaptionCue"(
 "id" UUID NOT NULL,"captionSetId" UUID NOT NULL,"workspaceId" UUID NOT NULL,"sequence" INTEGER NOT NULL,"startMs" INTEGER NOT NULL,"endMs" INTEGER NOT NULL,
 "text" VARCHAR(1000) NOT NULL,"sourceStartWordId" UUID NOT NULL,"sourceEndWordId" UUID NOT NULL,"sourceStartWordIndex" INTEGER NOT NULL,"sourceEndWordIndex" INTEGER NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "CaptionCue_pkey" PRIMARY KEY("id"),
 CONSTRAINT "CaptionCue_captionSetId_fkey" FOREIGN KEY("captionSetId") REFERENCES "CaptionSet"("id") ON DELETE CASCADE,
 CONSTRAINT "CaptionCue_workspaceId_fkey" FOREIGN KEY("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE,
 CONSTRAINT "CaptionCue_sourceStartWordId_fkey" FOREIGN KEY("sourceStartWordId") REFERENCES "TranscriptWord"("id") ON DELETE RESTRICT,
 CONSTRAINT "CaptionCue_sourceEndWordId_fkey" FOREIGN KEY("sourceEndWordId") REFERENCES "TranscriptWord"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "CaptionCue_captionSetId_sequence_key" ON "CaptionCue"("captionSetId","sequence");
CREATE INDEX "CaptionCue_captionSetId_startMs_idx" ON "CaptionCue"("captionSetId","startMs");
CREATE INDEX "CaptionCue_workspaceId_createdAt_idx" ON "CaptionCue"("workspaceId","createdAt" DESC);

ALTER TABLE "ProcessingJob" ADD COLUMN "captionSetId" UUID;
CREATE UNIQUE INDEX "ProcessingJob_captionSetId_key" ON "ProcessingJob"("captionSetId");
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_captionSetId_fkey" FOREIGN KEY("captionSetId") REFERENCES "CaptionSet"("id") ON DELETE CASCADE;
