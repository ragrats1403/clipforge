import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Queue, Worker } from "bullmq";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { createRedis } from "@clip/queue";
import type { QueueMessage } from "@clip/shared";
import { S3ObjectStorage } from "@clip/storage";
import { runProcess } from "@clip/video-engine";
import { MediaImportsService } from "../../apps/api/src/media-imports.service.js";
import { JobsService } from "../../apps/api/src/jobs.service.js";
import { UsageService } from "../../apps/api/src/usage.service.js";
import { MediaJobProcessor } from "../../workers/jobs/src/media-services.js";
import { OutboxPublisher } from "../../workers/jobs/src/services.js";
import { downloadUrlToFile } from "../../workers/jobs/src/url-download.js";
import { UrlImportJobProcessor } from "../../workers/jobs/src/url-import-services.js";
const root = await mkdtemp(join(tmpdir(), "clip-url-integration-")),
  fixture = join(root, "fixture.mp4");
let port = 0;
const slowBytes = new Map<string, number>();
// Hold EOF until the scenario releases it: encoder-dependent fixture sizes must
// not let a download finish between heartbeat verification and cancellation.
const releasedSlowPaths = new Set<string>();
const server = createServer(async (req, res) => {
  if (req.url === "/video") {
    const body = await readFile(fixture);
    res
      .writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(body.length),
      })
      .end(body);
    return;
  }
  if (req.url?.startsWith("/slow")) {
    const body = await readFile(fixture), requestUrl = req.url;
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(body.length),
    });
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) return clearInterval(timer);
      if (body.length - sent <= 256 && !releasedSlowPaths.has(requestUrl)) return;
      const size = Math.min(256, body.length - sent);
      if (size <= 0) { clearInterval(timer); res.end(); return; }
      const chunk = body.subarray(sent, sent + size);
      sent += size;
      slowBytes.set(requestUrl, sent);
      res.write(chunk);
    }, 50);
    res.on("close", () => clearInterval(timer));
    return;
  }
  res.writeHead(404).end();
});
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
    URL_IMPORT_ENABLED: "true",
    URL_IMPORT_MAX_BYTES: "10485760",
    MAX_UPLOAD_BYTES: "10485760",
    MAX_VIDEO_DURATION_SECONDS: "60",
    MEDIA_TEMP_DIR: join(root, "scratch"),
    WORKER_ID: "url-integration",
    WORKER_CONCURRENCY: "1",
    WORKER_LEASE_DURATION_MS: "3000",
    WORKER_HEARTBEAT_INTERVAL_MS: "500",
  }),
  db = createPrismaClient(config.DATABASE_URL),
  redis = createRedis(config.REDIS_URL),
  queueRedis = createRedis(config.REDIS_URL),
  queueName = `url-import-${randomUUID()}`,
  queue = new Queue<QueueMessage>(queueName, { connection: queueRedis }),
  storage = new S3ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: true,
  }),
  usage = new UsageService(db, config),
  service = new MediaImportsService(db, config, usage),
  jobs = new JobsService(db, storage, config),
  publisher = new OutboxPublisher(db, queue, 500);
let worker: Worker<QueueMessage>,
  urlProcessor: UrlImportJobProcessor,
  workspaceId = "",
  projectId = "",
  externalUserId = "";
beforeAll(async () => {
  await storage.ensureBucket();
  await runProcess(
    config.FFMPEG_PATH,
    [
      "-nostdin",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=160x90:rate=12",
      "-t",
      "1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      fixture,
    ],
    { timeoutMs: 60000 },
  );
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as { port: number }).port;
      resolve();
    }),
  );
  const user = await db.user.create({
    data: { externalId: `url-user-${randomUUID()}`, displayName: "URL User" },
  });
  externalUserId = user.externalId;
  workspaceId = (
    await db.workspace.create({
      data: {
        name: "URL",
        members: { create: { userId: user.id, role: "OWNER" } },
      },
    })
  ).id;
  projectId = (
    await db.project.create({
      data: { workspaceId, createdByUserId: user.id, title: "URL Import" },
    })
  ).id;
  const downloader: typeof downloadUrlToFile = (url, path, options, signal) =>
      downloadUrlToFile(
        url,
        path,
        {
          ...options,
          resolver: async () => [{ address: "8.8.8.8", family: 4 }],
          testOnlyDialAddress: () => ({ address: "127.0.0.1", family: 4 }),
        },
        signal,
      ),
    processor = new UrlImportJobProcessor(
      db,
      storage,
      config,
      { info() {}, error() {} },
      downloader,
    ),
    mediaProcessor = new MediaJobProcessor(db, storage, {
      workerId: "url-media",
      leaseDurationMs: 3000,
      heartbeatIntervalMs: 500,
      maxUploadBytes: config.MAX_UPLOAD_BYTES,
      maxDurationSeconds: config.MAX_VIDEO_DURATION_SECONDS,
      ffmpegPath: config.FFMPEG_PATH,
      ffprobePath: config.FFPROBE_PATH,
      tempDir: config.MEDIA_TEMP_DIR,
      processTimeoutMs: 60000,
    });
  urlProcessor = processor;
  worker = new Worker<QueueMessage>(
    queueName,
    (job) =>
      job.data.jobType === "MEDIA_URL_IMPORT"
        ? processor.process(job.data)
        : job.data.jobType === "MEDIA_INGESTION"
          ? mediaProcessor.process(job.data)
          : Promise.resolve(),
    { connection: redis, concurrency: 1 },
  );
});
afterAll(async () => {
  await worker.close();
  await queue.close();
  redis.disconnect();
  queueRedis.disconnect();
  await db.workspace.delete({ where: { id: workspaceId } });
  await db.$disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});
async function waitFor(test: () => Promise<boolean>, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 75));
  }
  throw new Error("Timed out");
}
async function newProject(title: string) {
  const user = await db.user.findUniqueOrThrow({ where: { externalId: externalUserId } });
  return db.project.create({
    data: { workspaceId, createdByUserId: user.id, title },
  });
}
const principal = () => ({ externalUserId, workspaceId });
describe("Phase 3C durable URL import", () => {
  it("streams a real MP4 into canonical private storage and normal ingestion", async () => {
    const principal = {
        externalUserId: (
          await db.workspaceMember.findFirstOrThrow({
            where: { workspaceId },
            include: { user: true },
          })
        ).user.externalId,
        workspaceId,
      },
      url = `http://public.test:${port}/video`,
      [created, duplicate] = await Promise.all([
        service.create(principal, projectId, { url }),
        service.create(principal, projectId, { url }),
      ]);
    expect(duplicate.importId).toBe(created.importId);
    expect(
      await db.mediaImport.count({ where: { projectId, normalizedUrl: url } }),
    ).toBe(1);
    await publisher.publishBatch();
    await waitFor(async () =>
      ["SUCCEEDED", "FAILED"].includes(
        (
          await db.processingJob.findUniqueOrThrow({
            where: { id: created.jobId },
          })
        ).status,
      ),
    );
    const imported = await db.mediaImport.findUniqueOrThrow({
      where: { id: created.importId },
    });
    expect({
      status: imported.status,
      failureCode: imported.failureCode,
      failureMessage: imported.failureMessage,
    }).toEqual({ status: "READY", failureCode: null, failureMessage: null });
    expect(imported.videoAssetId).toBeTruthy();
    await publisher.publishBatch();
    await waitFor(
      async () =>
        (
          await db.videoAsset.findUniqueOrThrow({
            where: { id: imported.videoAssetId! },
          })
        ).status === "READY",
      60000,
    );
    const asset = await db.videoAsset.findUniqueOrThrow({
        where: { id: imported.videoAssetId! },
      }),
      body = await readFile(fixture);
    expect(asset).toMatchObject({
      sourceType: "URL_IMPORT",
      sha256: createHash("sha256").update(body).digest("hex"),
    });
    expect(await storage.getObjectMetadata(asset.storageKey)).toMatchObject({
      sizeBytes: body.length,
    });
    const ingestion=await db.processingJob.findFirstOrThrow({where:{videoAssetId:asset.id,type:'MEDIA_INGESTION'}});
    expect(ingestion.input).toMatchObject({assetId:asset.id,sourceIdentity:{version:1,key:asset.storageKey,sizeBytes:body.length,contentType:asset.contentType,etag:expect.any(String)}});
    expect(asset.status).toBe('READY');
    expect(
      await db.usageReservation.count({
        where: {
          sourceType: "MEDIA_IMPORT",
          sourceId: imported.id,
          status: "SETTLED",
        },
      }),
    ).toBe(1);
    expect(
      await db.project.findUniqueOrThrow({ where: { id: projectId } }),
    ).toMatchObject({
      sourceVideoAssetId: asset.id,
      status: "READY_TO_PROCESS",
    });
  });

  it("cancels during active transfer and fences canonical finalization", async () => {
    const path = `/slow?cancel=${randomUUID()}`,
      project = await newProject("Cancel active URL import"),
      created = await service.create(principal(), project.id, {
        url: `http://public.test:${port}${path}`,
      });
    await publisher.publishBatch();
    await waitFor(async () => {
      const item = await db.mediaImport.findUniqueOrThrow({ where: { id: created.importId } });
      return item.status === "DOWNLOADING" && (slowBytes.get(path) ?? 0) > 0;
    });
    const before = await db.jobAttempt.findFirstOrThrow({ where: { jobId: created.jobId, status: "RUNNING" } });
    await new Promise((resolve) => setTimeout(resolve, 650));
    const renewed = await db.jobAttempt.findUniqueOrThrow({ where: { id: before.id } });
    expect(renewed.heartbeatAt.getTime()).toBeGreaterThan(before.heartbeatAt.getTime());
    expect(renewed.leaseExpiresAt.getTime()).toBeGreaterThan(before.leaseExpiresAt.getTime());
    await jobs.cancel(principal(), created.jobId);
    await waitFor(async () =>
      (await db.processingJob.findUniqueOrThrow({ where: { id: created.jobId } })).status === "CANCELLED",
    );
    expect(await db.mediaImport.findUniqueOrThrow({ where: { id: created.importId } })).toMatchObject({
      status: "CANCELLED", videoAssetId: null, failureCode: "IMPORT_CANCELLED",
    });
    expect(await db.usageReservation.findFirstOrThrow({ where: { sourceType: "MEDIA_IMPORT", sourceId: created.importId } })).toMatchObject({ status: "RELEASED" });
    expect((await readdir(config.MEDIA_TEMP_DIR)).filter((name) => name.includes(created.importId))).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await db.processingJob.findUniqueOrThrow({ where: { id: created.jobId } })).status).toBe("CANCELLED");
    expect(await db.videoAsset.count({ where: { sourceType: "URL_IMPORT", sourceUrl: { contains: "cancel=" } } })).toBe(0);
  });

  it("recovers an expired lease and rejects stale-attempt finalization", async () => {
    const path = `/slow?recover=${randomUUID()}`,
      project = await newProject("Recover URL import"),
      created = await service.create(principal(), project.id, {
        url: `http://public.test:${port}${path}`,
      }),
      message: QueueMessage = { jobId: created.jobId, workspaceId, importId: created.importId, jobType: "MEDIA_URL_IMPORT" };
    await db.outboxEvent.updateMany({ where: { jobId: created.jobId }, data: { status: "PUBLISHED", publishedAt: new Date() } });
    const staleClaim = await urlProcessor.claim(message);
    expect(staleClaim).not.toBeNull();
    const staleRun = urlProcessor.execute(staleClaim!, new AbortController().signal);
    await waitFor(async () =>
      (await db.mediaImport.findUniqueOrThrow({ where: { id: created.importId } })).status === "DOWNLOADING" &&
      (slowBytes.get(path) ?? 0) > 0,
    );
    const heartbeat = (await db.jobAttempt.findUniqueOrThrow({ where: { id: staleClaim!.attemptId } })).heartbeatAt;
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect((await db.jobAttempt.findUniqueOrThrow({ where: { id: staleClaim!.attemptId } })).heartbeatAt).toEqual(heartbeat);
    expect(await publisher.recoverStaleRunning(new Date(Date.now() + 5000))).toBe(1);
    await publisher.publishBatch();
    releasedSlowPaths.add(path);
    await staleRun;
    await waitFor(async () =>
      (await db.mediaImport.findUniqueOrThrow({ where: { id: created.importId } })).status === "READY",
      60000,
    );
    const imported = await db.mediaImport.findUniqueOrThrow({ where: { id: created.importId } }),
      attempts = await db.jobAttempt.findMany({ where: { jobId: created.jobId }, orderBy: { attemptNumber: "asc" } });
    expect(attempts.map((item) => item.status)).toEqual(["FAILED", "SUCCEEDED"]);
    expect(attempts[0]?.errorCode).toBe("WORKER_LEASE_EXPIRED");
    expect(imported.videoAssetId).toBeTruthy();
    const asset = await db.videoAsset.findUniqueOrThrow({ where: { id: imported.videoAssetId! } });
    expect(await db.videoAsset.count({ where: { workspaceId, sourceType: "URL_IMPORT", mediaImport: { is: { id: created.importId } } } })).toBe(1);
    expect((await storage.getObjectMetadata(asset.storageKey)).sizeBytes).toBeGreaterThan(0);
    expect(await db.mediaImport.count({ where: { id: created.importId, status: "READY" } })).toBe(1);
    expect(await db.usageReservation.count({ where: { sourceType: "MEDIA_IMPORT", sourceId: created.importId } })).toBe(1);
    expect(await db.usageReservation.count({ where: { sourceType: "MEDIA_IMPORT", sourceId: created.importId, status: "SETTLED" } })).toBe(1);
    expect(await db.processingJob.findUniqueOrThrow({ where: { id: created.jobId } })).toMatchObject({ status: "SUCCEEDED", retryCount: 1 });
    expect((await readdir(config.MEDIA_TEMP_DIR)).filter((name) => name.includes(created.importId))).toHaveLength(0);
  }, 90000);
});
