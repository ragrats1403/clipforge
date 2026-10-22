import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Queue, Worker } from 'bullmq';
import { loadConfig, type AppConfig } from '@clip/config';
import { createPrismaClient, JobStatus, OutboxStatus } from '@clip/database';
import { createRedis, resolveJobQueueName } from '@clip/queue';
import type { QueueMessage } from '@clip/shared';
import { S3ObjectStorage, type ObjectStorageProvider } from '@clip/storage';
import { JobsService } from '../../apps/api/src/jobs.service.js';
import { OutboxPublisher, SyntheticJobProcessor } from '../../workers/jobs/src/services.js';

const SYNTHETIC_QUEUE=resolveJobQueueName(`integration-synthetic-${process.pid}`);
const env = {
  ...process.env,
  NODE_ENV: 'test', DATABASE_URL: process.env.INTEGRATION_DATABASE_URL!, REDIS_URL: 'redis://localhost:6379/1',
  S3_ENDPOINT: 'http://localhost:9000', S3_REGION: 'us-east-1', S3_BUCKET: 'clip-integration-synthetic-artifacts', S3_ACCESS_KEY_ID: 'clip_dev_access', S3_SECRET_ACCESS_KEY: 'clip_dev_secret_key',
  S3_FORCE_PATH_STYLE: 'true', SIGNED_URL_TTL_SECONDS: '60', API_HOST: '127.0.0.1', API_PORT: '3001', WEB_ORIGIN: 'http://localhost:3000', WORKER_ID: 'integration-worker',
  WORKER_CONCURRENCY: '1', MAX_JOB_RETRIES: '3', OUTBOX_POLL_INTERVAL_MS: '100', RECONCILIATION_INTERVAL_MS: '500', DEV_AUTH_ENABLED: 'true'
  ,WORKER_LEASE_DURATION_MS: '1000', WORKER_HEARTBEAT_INTERVAL_MS: '200'
};
const config = loadConfig(env) as AppConfig;
const prisma = createPrismaClient(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
const queueRedis = createRedis(config.REDIS_URL);
const queue = new Queue<QueueMessage>(SYNTHETIC_QUEUE,{connection:queueRedis});
const storage = new S3ObjectStorage({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, bucket: config.S3_BUCKET, accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, forcePathStyle: true });
const processor = new SyntheticJobProcessor(prisma, storage, 'integration-worker', 1000, 200);
const publisher = new OutboxPublisher(prisma, queue, 500);
const jobs = new JobsService(prisma, storage, config);
let worker: Worker<QueueMessage> | undefined;
let workspaceA = '';
let workspaceB = '';
const principalA = () => ({ externalUserId: 'user-a', workspaceId: workspaceA });
const principalB = () => ({ externalUserId: 'user-b', workspaceId: workspaceB });

beforeAll(async () => {
  await storage.ensureBucket();
  worker = new Worker<QueueMessage>(SYNTHETIC_QUEUE, (job) => processor.process(job.data), { connection: redis, concurrency: 1 });
});

beforeEach(async () => {
  await worker!.pause();
  await queue.drain(true);
  await prisma.workspace.deleteMany();
  await prisma.user.deleteMany();
  const userA = await prisma.user.create({ data: { externalId: 'user-a', displayName: 'A' } });
  const userB = await prisma.user.create({ data: { externalId: 'user-b', displayName: 'B' } });
  const userC = await prisma.user.create({ data: { externalId: 'user-c', displayName: 'C' } });
  const a = await prisma.workspace.create({ data: { name: 'A', members: { create: [{ userId: userA.id, role: 'OWNER' }, { userId: userC.id, role: 'VIEWER' }] } } });
  const b = await prisma.workspace.create({ data: { name: 'B', members: { create: { userId: userB.id, role: 'OWNER' } } } });
  workspaceA = a.id; workspaceB = b.id;
});

afterAll(async () => { if (worker) await worker.close(); await queue.close(); redis.disconnect(); queueRedis.disconnect(); await prisma.$disconnect(); });

async function create(input = { message: 'Hello', repeat: 3, failOnce: false }) { return jobs.create(principalA(), input); }
async function waitForStatus(jobId: string, status: JobStatus, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const job = await prisma.processingJob.findUniqueOrThrow({ where: { id: jobId } }); if (job.status === status) return job; await new Promise((resolve) => setTimeout(resolve, 50)); }
  throw new Error(`Timed out waiting for ${status}`);
}

describe('Phase 1A durable pipeline', () => {
  it('creates transactionally, delivers through BullMQ, persists stages and one S3 artifact', async () => {
    const job = await create();
    expect(await prisma.outboxEvent.count({ where: { jobId: job.id } })).toBe(1);
    await publisher.publishBatch(); await worker!.resume(); await waitForStatus(job.id, JobStatus.SUCCEEDED);
    const persisted = await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id }, include: { stages: true, artifacts: true, attempts: true } });
    expect(persisted.stages.every((stage) => stage.status === 'SUCCEEDED')).toBe(true);
    expect(persisted.artifacts).toHaveLength(1); expect(persisted.attempts).toHaveLength(1);
    expect(await storage.getObjectMetadata(persisted.artifacts[0]!.storageKey)).toMatchObject({ contentType: 'application/json' });
  });

  it('is safe under duplicate logical delivery', async () => {
    const job = await create();
    const message = { jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' as const };
    await Promise.all([processor.process(message), processor.process(message)]);
    expect(await prisma.processingJob.count({ where: { id: job.id } })).toBe(1);
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(1);
    expect(await prisma.jobStage.count({ where: { jobId: job.id, status: 'SUCCEEDED' } })).toBe(4);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('SUCCEEDED');
  });

  it('records failure history and succeeds on a bounded retry', async () => {
    const job = await create({ message: 'retry', repeat: 2, failOnce: true });
    await processor.process({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('FAILED');
    await jobs.retry(principalA(), job.id);
    await processor.process({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    const attempts = await prisma.jobAttempt.findMany({ where: { jobId: job.id }, orderBy: { attemptNumber: 'asc' } });
    expect(attempts.map((attempt) => attempt.status)).toEqual(['FAILED','SUCCEEDED']);
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(1);
  });

  it('cancels queued work durably and does not later succeed', async () => {
    const job = await create(); await jobs.cancel(principalA(), job.id);
    await processor.process({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('CANCELLED');
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(0);
  });

  it('honors running cancellation at the next safe stage boundary', async () => {
    let enteredStore!: () => void; let releaseStore!: () => void;
    const entered = new Promise<void>((resolve) => { enteredStore = resolve; });
    const release = new Promise<void>((resolve) => { releaseStore = resolve; });
    const blockingStorage: ObjectStorageProvider = {
      ensureBucket: () => storage.ensureBucket(), getObjectMetadata: (key) => storage.getObjectMetadata(key), deleteObject: (key) => storage.deleteObject(key),
      putFile: (key, path, contentType) => storage.putFile(key, path, contentType), downloadToFile: (key, path) => storage.downloadToFile(key, path),
      createSignedDownloadUrl: (key, filename, ttl) => storage.createSignedDownloadUrl(key, filename, ttl), healthCheck: () => storage.healthCheck(), listObjects: (prefix, maximum) => storage.listObjects(prefix, maximum),
      createSignedUploadUrl: (key, contentType, ttl) => storage.createSignedUploadUrl(key, contentType, ttl),
      async putObject(key, body, contentType) { enteredStore(); await release; return storage.putObject(key, body, contentType); }
    };
    const blockingProcessor = new SyntheticJobProcessor(prisma, blockingStorage, 'blocking-worker', 1000, 200);
    const job = await create();
    const processing = blockingProcessor.process({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    await entered; await jobs.cancel(principalA(), job.id); releaseStore(); await processing;
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('CANCELLED');
  });

  it('rejects invalid retry transitions and cross-workspace access with not-found behavior', async () => {
    const job = await create();
    await expect(jobs.retry(principalA(), job.id)).rejects.toMatchObject({ code: 'INVALID_JOB_TRANSITION' });
    await expect(jobs.get(principalB(), job.id)).rejects.toMatchObject({ status: 404 });
    await expect(jobs.cancel(principalB(), job.id)).rejects.toMatchObject({ status: 404 });
    await expect(jobs.retry(principalB(), job.id)).rejects.toMatchObject({ status: 404 });
    await expect(jobs.artifacts(principalB(), job.id)).rejects.toMatchObject({ status: 404 });
  });

  it('replays outbox safely and recovers a Redis-lost queued message', async () => {
    const job = await create(); await publisher.publishBatch();
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { jobId: job.id } });
    const queued = await queue.getJob(event.id); expect(queued).not.toBeUndefined(); await queued!.remove();
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('QUEUED');
    await publisher.reconcile();
    expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(OutboxStatus.PUBLISHED);
    await worker!.resume(); await waitForStatus(job.id, JobStatus.SUCCEEDED);
    await prisma.outboxEvent.update({ where: { id: event.id }, data: { status: OutboxStatus.PENDING } });
    await publisher.publishBatch();
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(1);
  });

  it('refreshes only the owning running attempt heartbeat and completes normally', async () => {
    const job = await create();
    const claim = await processor.claim({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    expect(claim).not.toBeNull();
    const before = await prisma.jobAttempt.findUniqueOrThrow({ where: { id: claim!.attemptId } });
    const heartbeatAt = new Date(before.heartbeatAt.getTime() + 100);
    expect(await processor.heartbeat(claim!, heartbeatAt)).toBe(true);
    expect((await prisma.jobAttempt.findUniqueOrThrow({ where: { id: claim!.attemptId } })).heartbeatAt).toEqual(heartbeatAt);
    expect(await processor.heartbeat({ ...claim!, workerId: 'wrong-worker' }, new Date())).toBe(false);
    expect(await processor.heartbeat({ ...claim!, attemptId: '00000000-0000-0000-0000-000000000001' }, new Date())).toBe(false);
    await processor.execute(claim!);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('SUCCEEDED');
  });

  it('recovers an expired worker through the outbox and preserves one artifact', async () => {
    const job = await create();
    const workerA = new SyntheticJobProcessor(prisma, storage, 'worker-a', 1000, 200);
    const claimA = await workerA.claim({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    await prisma.jobAttempt.update({ where: { id: claimA!.attemptId }, data: { leaseExpiresAt: new Date(Date.now() - 1) } });
    expect(await publisher.recoverStaleRunning()).toBe(1);
    expect((await prisma.jobAttempt.findUniqueOrThrow({ where: { id: claimA!.attemptId } })).errorCode).toBe('WORKER_LEASE_EXPIRED');
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('QUEUED');
    await publisher.publishBatch(); await worker!.resume(); await waitForStatus(job.id, JobStatus.SUCCEEDED);
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(1);
    expect(await prisma.jobAttempt.count({ where: { jobId: job.id } })).toBe(2);
  });

  it('fences a stale worker after a recovered attempt is claimed', async () => {
    const job = await create();
    const workerA = new SyntheticJobProcessor(prisma, storage, 'worker-a', 1000, 200);
    const workerB = new SyntheticJobProcessor(prisma, storage, 'worker-b', 1000, 200);
    const message = { jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' as const };
    const claimA = await workerA.claim(message);
    await prisma.jobAttempt.update({ where: { id: claimA!.attemptId }, data: { leaseExpiresAt: new Date(Date.now() - 1) } });
    await publisher.recoverStaleRunning();
    const claimB = await workerB.claim(message); expect(claimB).not.toBeNull();
    await workerA.execute(claimA!);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).currentAttemptId).toBe(claimB!.attemptId);
    await workerB.execute(claimB!);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('SUCCEEDED');
    expect(await prisma.artifact.count({ where: { jobId: job.id } })).toBe(1);
  });

  it('converges expired cancellation to CANCELLED without requeue', async () => {
    const job = await create();
    const claim = await processor.claim({ jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' });
    await jobs.cancel(principalA(), job.id);
    await prisma.jobAttempt.update({ where: { id: claim!.attemptId }, data: { leaseExpiresAt: new Date(Date.now() - 1) } });
    await publisher.recoverStaleRunning();
    const persisted = await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(persisted.status).toBe('CANCELLED'); expect(persisted.currentAttemptId).toBeNull();
    expect(await prisma.outboxEvent.count({ where: { jobId: job.id } })).toBe(1);
  });

  it('bounds repeated lease recovery and reaches terminal failure', async () => {
    const job = await create();
    const message = { jobId: job.id, workspaceId: workspaceA, jobType: 'SYNTHETIC_PIPELINE' as const };
    for (let index = 0; index <= config.MAX_JOB_RETRIES; index++) {
      const claim = await processor.claim(message); expect(claim).not.toBeNull();
      await prisma.jobAttempt.update({ where: { id: claim!.attemptId }, data: { leaseExpiresAt: new Date(Date.now() - 1) } });
      await publisher.recoverStaleRunning();
    }
    const persisted = await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(persisted.status).toBe('FAILED'); expect(persisted.lastErrorCode).toBe('WORKER_LEASE_EXPIRED');
    expect(await prisma.jobAttempt.count({ where: { jobId: job.id } })).toBe(config.MAX_JOB_RETRIES + 1);
    expect(await publisher.recoverStaleRunning()).toBe(0);
  });
});
