import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { S3ObjectStorage } from "@clip/storage";
import { ProjectsService } from "../../apps/api/src/projects.service.js";
import { JobsService } from "../../apps/api/src/jobs.service.js";
import { ProjectWorkflowOrchestrator } from "../../apps/api/src/project-workflow-orchestrator.service.js";
import { TranscriptionsService } from "../../apps/api/src/transcriptions.service.js";
import { CandidateSetsService } from "../../apps/api/src/candidate-sets.service.js";
const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL:
      (process.env.INTEGRATION_DATABASE_URL ?? 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public'),
    REDIS_URL: "redis://localhost:6379",
    S3_ENDPOINT: "http://localhost:9000",
    S3_REGION: "us-east-1",
    S3_BUCKET: "clip-artifacts",
    S3_ACCESS_KEY_ID: "clip_dev_access",
    S3_SECRET_ACCESS_KEY: "clip_dev_secret_key",
    S3_FORCE_PATH_STYLE: "true",
    WEB_ORIGIN: "http://localhost:3000",
    DEV_AUTH_ENABLED: "true",
  }),
  db = createPrismaClient(config.DATABASE_URL),
  storage = new S3ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: true,
  }),
  orchestrator = { reconcile: vi.fn(async () => undefined) },
  jobs = new JobsService(db, storage, config),
  service = new ProjectsService(
    db,
    config,
    storage,
    jobs,
    orchestrator as never,
  );
let workspaceA = "",
  workspaceB = "",
  assetA = "";
const pa = () => ({ externalUserId: "project-a", workspaceId: workspaceA }),
  pb = () => ({ externalUserId: "project-b", workspaceId: workspaceB });
beforeEach(async () => {
  orchestrator.reconcile.mockClear();
  await db.workspace.deleteMany();
  await db.user.deleteMany();
  const a = await db.user.create({
      data: { externalId: "project-a", displayName: "A" },
    }),
    b = await db.user.create({
      data: { externalId: "project-b", displayName: "B" },
    });
  workspaceA = (
    await db.workspace.create({
      data: { name: "A", members: { create: { userId: a.id, role: "OWNER" } } },
    })
  ).id;
  workspaceB = (
    await db.workspace.create({
      data: { name: "B", members: { create: { userId: b.id, role: "OWNER" } } },
    })
  ).id;
  assetA = (
    await db.videoAsset.create({
      data: {
        workspaceId: workspaceA,
        createdByUserId: a.id,
        status: "INSPECTING",
        originalFileName: "source.mp4",
        contentType: "video/mp4",
        declaredSizeBytes: 100n,
        sizeBytes: 100n,
        storageKey: `workspaces/${workspaceA}/media/${randomUUID()}/source`,
        finalizedAt: new Date(),
      },
    })
  ).id;
});
afterAll(() => db.$disconnect());
describe("Phase 2A project workflow product boundary", () => {
  it("creates a project, attaches an owned source, and idempotently handles concurrent duplicate starts", async () => {
    const project = await service.create(pa(), { title: "  Launch review  " });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const [first, second] = await Promise.all([
      service.start(pa(), project.id, {}),
      service.start(pa(), project.id, {
        targetOutputProfile: "ENHANCED",
        presentationProfile: "BOLD_HIGHLIGHT",
      }),
    ]);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      status: "QUEUED",
      workflowVersion: "project-workflow-v1",
      targetOutputProfile: "ENHANCED",
      presentationProfile: "BOLD_HIGHLIGHT",
      currentStage: "MEDIA_INGESTION",
    });
    expect(
      await db.projectWorkflowRun.count({ where: { projectId: project.id } }),
    ).toBe(1);
    expect(orchestrator.reconcile).toHaveBeenCalled();
  });
  it("enforces workspace isolation and locks source lineage after a run exists", async () => {
    const project = await service.create(pa(), { title: "Private" });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    await expect(service.get(pb(), project.id)).rejects.toMatchObject({
      status: 404,
    });
    await service.start(pa(), project.id, {});
    const second = await db.videoAsset.create({
      data: {
        workspaceId: workspaceA,
        createdByUserId: (
          await db.user.findUniqueOrThrow({
            where: { externalId: "project-a" },
          })
        ).id,
        status: "READY",
        originalFileName: "other.mp4",
        contentType: "video/mp4",
        declaredSizeBytes: 10n,
        sizeBytes: 10n,
        sha256: "a".repeat(64),
        storageKey: `workspaces/${workspaceA}/media/${randomUUID()}/source`,
        readyAt: new Date(),
      },
    });
    await expect(
      service.attachSource(pa(), project.id, { videoAssetId: second.id }),
    ).rejects.toMatchObject({ code: "PROJECT_SOURCE_LOCKED" });
  });
  it("cancels workflow product state without inventing a second job system", async () => {
    const project = await service.create(pa(), { title: "Cancel" });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const run = await service.start(pa(), project.id, {}),
      cancelled = await service.cancel(pa(), project.id, run.id);
    expect(cancelled.status).toBe("CANCELLED");
    expect((await service.get(pa(), project.id))?.status).toBe("CANCELLED");
    expect(
      await db.processingJob.count({ where: { videoAssetId: assetA } }),
    ).toBe(0);
  });
  it("retries the failed authoritative media job and restores its asset to processable state", async () => {
    const project = await service.create(pa(), { title: "Retry" });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const run = await service.start(pa(), project.id, {}),
      job = await db.processingJob.create({
        data: {
          workspaceId: workspaceA,
          videoAssetId: assetA,
          type: "MEDIA_INGESTION",
          status: "FAILED",
          input: { assetId: assetA },
          maxRetries: 2,
          lastErrorCode: "TEMPORARY_IO",
          stages: { create: { key: "VALIDATE_OBJECT", status: "FAILED" } },
        },
      });
    await db.videoAsset.update({
      where: { id: assetA },
      data: { status: "FAILED", failureCode: "TEMPORARY_IO" },
    });
    await db.projectWorkflowRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        failureStage: "MEDIA_INGESTION",
        failureCode: "TEMPORARY_IO",
      },
    });
    const retried = await service.retry(pa(), project.id, run.id);
    expect(retried.status).toBe("RUNNING");
    expect(
      (await db.processingJob.findUniqueOrThrow({ where: { id: job.id } }))
        .status,
    ).toBe("QUEUED");
    expect(
      (await db.videoAsset.findUniqueOrThrow({ where: { id: assetA } })).status,
    ).toBe("INSPECTING");
    expect(
      await db.outboxEvent.count({
        where: { jobId: job.id, status: "PENDING" },
      }),
    ).toBe(1);
  });
  it("advances from READY media through the existing transcription job/outbox and surfaces authoritative failure", async () => {
    await db.videoAsset.update({
      where: { id: assetA },
      data: { status: "READY", sha256: "b".repeat(64), readyAt: new Date() },
    });
    await db.mediaMetadata.create({
      data: {
        videoAssetId: assetA,
        sourceSha256: "b".repeat(64),
        inspectionVersion: "ffprobe-v1",
        containerFormat: "mov,mp4",
        durationMs: 5000n,
        sizeBytes: 100n,
        videoStreamCount: 1,
        audioStreamCount: 1,
        videoCodec: "h264",
        audioCodec: "aac",
        width: 640,
        height: 360,
        frameRate: "24/1",
      },
    });
    const project = await service.create(pa(), { title: "Advance" });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const run = await service.start(pa(), project.id, {}),
      coordinator = new ProjectWorkflowOrchestrator(
        db,
        config,
        new TranscriptionsService(db, config),
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
    await coordinator.reconcile(run.id);
    const advanced = await db.projectWorkflowRun.findUniqueOrThrow({
        where: { id: run.id },
      }),
      job = await db.processingJob.findUniqueOrThrow({
        where: { transcriptId: advanced.transcriptId! },
      });
    expect(advanced).toMatchObject({
      status: "WAITING",
      currentStage: "TRANSCRIPTION",
      progress: 15,
    });
    expect(job.type).toBe("TRANSCRIPTION");
    expect(
      await db.outboxEvent.count({
        where: { jobId: job.id, status: "PENDING" },
      }),
    ).toBe(1);
    await db.transcript.update({
      where: { id: advanced.transcriptId! },
      data: {
        status: "FAILED",
        failureCode: "PROVIDER_DOWN",
        failureMessage: "bounded",
      },
    });
    await db.processingJob.update({
      where: { id: job.id },
      data: { status: "FAILED", lastErrorCode: "PROVIDER_DOWN" },
    });
    await coordinator.reconcile(run.id);
    expect(
      await db.projectWorkflowRun.findUniqueOrThrow({ where: { id: run.id } }),
    ).toMatchObject({
      status: "FAILED",
      failureStage: "TRANSCRIPTION",
      failureCode: "PROVIDER_DOWN",
    });
    expect(
      (await db.project.findUniqueOrThrow({ where: { id: project.id } }))
        .status,
    ).toBe("NEEDS_ATTENTION");
  });
  it("keeps one canonical next resource under concurrent reconciliation", async () => {
    await db.videoAsset.update({
      where: { id: assetA },
      data: { status: "READY", sha256: "c".repeat(64), readyAt: new Date() },
    });
    await db.mediaMetadata.create({
      data: {
        videoAssetId: assetA,
        sourceSha256: "c".repeat(64),
        inspectionVersion: "ffprobe-v1",
        containerFormat: "mov,mp4",
        durationMs: 5000n,
        sizeBytes: 100n,
        videoStreamCount: 1,
        audioStreamCount: 1,
        videoCodec: "h264",
        audioCodec: "aac",
        width: 640,
        height: 360,
        frameRate: "24/1",
      },
    });
    const project = await service.create(pa(), {
      title: "Concurrent reconcile",
    });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const run = await service.start(pa(), project.id, {}),
      make = () =>
        new ProjectWorkflowOrchestrator(
          db,
          config,
          new TranscriptionsService(db, config),
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
        );
    await Promise.all(Array.from({ length: 6 }, () => make().reconcile(run.id)));
    expect(await db.transcript.count({ where: { videoAssetId: assetA } })).toBe(
      1,
    );
    expect(
      await db.processingJob.count({
        where: { videoAssetId: assetA, type: "TRANSCRIPTION" },
      }),
    ).toBe(1);
    const reconciled = await db.projectWorkflowRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(reconciled.status, `${reconciled.failureCode}: ${reconciled.failureMessage}`).not.toBe("FAILED");
    expect(await db.outboxEvent.count({ where: { aggregateId: reconciled.transcriptId!, eventType: 'transcription.queued.v1' } })).toBe(1);
  });
  it("reconstructs an intermediate workflow after coordinator replacement", async () => {
    await db.videoAsset.update({
      where: { id: assetA },
      data: { status: "READY", sha256: "d".repeat(64), readyAt: new Date() },
    });
    await db.mediaMetadata.create({
      data: {
        videoAssetId: assetA,
        sourceSha256: "d".repeat(64),
        inspectionVersion: "ffprobe-v1",
        containerFormat: "mov,mp4",
        durationMs: 5000n,
        sizeBytes: 100n,
        videoStreamCount: 1,
        audioStreamCount: 1,
        videoCodec: "h264",
        audioCodec: "aac",
        width: 640,
        height: 360,
        frameRate: "24/1",
      },
    });
    const project = await service.create(pa(), {
      title: "Restart reconstruction",
    });
    await service.attachSource(pa(), project.id, { videoAssetId: assetA });
    const run = await service.start(pa(), project.id, {}),
      first = new ProjectWorkflowOrchestrator(
        db,
        config,
        new TranscriptionsService(db, config),
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
    await first.reconcile(run.id);
    const intermediate = await db.projectWorkflowRun.findUniqueOrThrow({
        where: { id: run.id },
      }),
      transcriptJob = await db.processingJob.findUniqueOrThrow({
        where: { transcriptId: intermediate.transcriptId! },
      });
    await db.transcript.update({
      where: { id: intermediate.transcriptId! },
      data: {
        status: "READY",
        language: "en",
        canonicalText: "restart safe transcript",
        wordCount: 3,
        segmentCount: 1,
        finalizedAt: new Date(),
        segments: {
          create: { index: 0, startMs: 0, endMs: 3000, text: "restart safe transcript" },
        },
        words: {
          create: [
            { index: 0, text: "restart", startMs: 0, endMs: 800 },
            { index: 1, text: "safe", startMs: 900, endMs: 1600 },
            { index: 2, text: "transcript", startMs: 1700, endMs: 2800 },
          ],
        },
      },
    });
    await db.processingJob.update({
      where: { id: transcriptJob.id },
      data: { status: "SUCCEEDED", progress: 100, completedAt: new Date() },
    });
    const restarted = new ProjectWorkflowOrchestrator(
      db,
      config,
      new TranscriptionsService(db, config),
      new CandidateSetsService(db, config),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await restarted.reconcileActive();
    const recovered = await db.projectWorkflowRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    expect(recovered.candidateSetId).toBeTruthy();
    expect(
      await db.processingJob.count({
        where: { candidateSetId: recovered.candidateSetId! },
      }),
    ).toBe(1);
    expect(recovered).toMatchObject({
      status: "WAITING",
      currentStage: "CANDIDATE_GENERATION",
    });
  });
});
