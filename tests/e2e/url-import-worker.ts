import "dotenv/config";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { loadConfig } from "@clip/config";
import { createPrismaClient } from "@clip/database";
import { createJobQueue, createRedis, SYNTHETIC_QUEUE } from "@clip/queue";
import type { QueueMessage } from "@clip/shared";
import { S3ObjectStorage } from "@clip/storage";
import { Worker } from "bullmq";
import { MediaJobProcessor } from "../../workers/jobs/src/media-services.js";
import { OutboxPublisher } from "../../workers/jobs/src/services.js";
import { EmailDeliveryProcessor,SecurityNotificationProcessor,SmtpEmailProvider } from "../../workers/jobs/src/email-services.js";
import { downloadUrlToFile } from "../../workers/jobs/src/url-download.js";
import { UrlImportJobProcessor } from "../../workers/jobs/src/url-import-services.js";

async function main() {
  const config = loadConfig();
  if (config.NODE_ENV !== "test")
    throw new Error("E2E URL worker is test-only");
  const db = createPrismaClient(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL);
  const publisherRedis = createRedis(config.REDIS_URL);
  const queue = createJobQueue(publisherRedis);
  const storage = new S3ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
  });
  await storage.ensureBucket();
  const fixture = await readFile("tests/e2e/.generated/creator-journey.mp4");
  const fixtureServer = createServer((request, response) => {
    if (!request.url?.startsWith("/video")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(fixture.length),
    });
    let offset = 0;
    const timer = setInterval(() => {
      if (response.destroyed) {
        clearInterval(timer);
        return;
      }
      const end = Math.min(offset + 16 * 1024, fixture.length);
      response.write(fixture.subarray(offset, end));
      offset = end;
      if (offset === fixture.length) {
        clearInterval(timer);
        response.end();
      }
    }, 40);
  });
  await new Promise<void>((resolve) =>
    fixtureServer.listen(3215, "127.0.0.1", resolve),
  );

  const downloader: typeof downloadUrlToFile = (url, path, options, signal) =>
    downloadUrlToFile(
      url,
      path,
      {
        ...options,
        resolver: async () => [{ address: "203.0.113.10", family: 4 }],
        testOnlyDialAddress: () => ({ address: "127.0.0.1", family: 4 }),
      },
      signal,
    );
  const urlProcessor = new UrlImportJobProcessor(
    db,
    storage,
    config,
    { info() {}, error() {} },
    downloader,
  );
  const mediaProcessor = new MediaJobProcessor(db, storage, {
    workerId: `${config.WORKER_ID}-url-e2e`,
    leaseDurationMs: config.WORKER_LEASE_DURATION_MS,
    heartbeatIntervalMs: config.WORKER_HEARTBEAT_INTERVAL_MS,
    maxUploadBytes: config.MAX_UPLOAD_BYTES,
    maxDurationSeconds: config.MAX_VIDEO_DURATION_SECONDS,
    ffmpegPath: config.FFMPEG_PATH,
    ffprobePath: config.FFPROBE_PATH,
    tempDir: config.MEDIA_TEMP_DIR,
    processTimeoutMs: config.MEDIA_PROCESS_TIMEOUT_MS,
  });
  const emailProvider=new SmtpEmailProvider(config);
  const emailProcessor=new EmailDeliveryProcessor(db,emailProvider,config);
  const securityNotificationProcessor=new SecurityNotificationProcessor(db,emailProvider,config);
  const worker = new Worker<QueueMessage>(
    SYNTHETIC_QUEUE,
    (job) =>
      job.data.jobType === "MEDIA_URL_IMPORT"
        ? urlProcessor.process(job.data)
        : job.data.jobType === "MEDIA_INGESTION"
          ? mediaProcessor.process(job.data)
          : job.data.jobType === "EMAIL_DELIVERY"
            ? emailProcessor.process(job.data)
            : job.data.jobType === "SECURITY_NOTIFICATION"
              ? securityNotificationProcessor.process(job.data)
              : Promise.resolve(),
    { connection: redis, concurrency: 1 },
  );
  const publisher = new OutboxPublisher(db, queue, 500);
  const publishTimer = setInterval(() => void publisher.publishBatch(), 100);
  const reconcileTimer = setInterval(() => {void publisher.reconcile();void emailProcessor.reconcile();void securityNotificationProcessor.reconcile();}, 500);
  await publisher.reconcile();

  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    clearInterval(publishTimer);
    clearInterval(reconcileTimer);
    await worker.close();
    await queue.close();
    redis.disconnect();
    publisherRedis.disconnect();
    await db.$disconnect();
    await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
    process.exit(0);
  }
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
