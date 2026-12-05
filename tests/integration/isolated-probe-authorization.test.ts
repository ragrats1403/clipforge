import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { AuthorizedProbeBroker, type SealedProbeExecutor } from '../../workers/jobs/src/authorized-probe-broker.js';
import type { ProbeRequest } from '../../workers/jobs/src/probe-transport.js';

const db = createPrismaClient(process.env.INTEGRATION_DATABASE_URL!);
const objects = new S3ObjectStorage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'clip-artifacts',
  accessKeyId: 'clip_dev_access', secretAccessKey: 'clip_dev_secret_key', forcePathStyle: true });
const source = Buffer.from('synthetic opaque source; executor is mocked in this DB integration');
const sha256 = createHash('sha256').update(source).digest('hex');
let root: string, request: ProbeRequest, workerId: string, key: string;
const createdKeys: string[] = [];
beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 'clip-probe-db-')); await chmod(root, 0o700); await objects.ensureBucket(); });
beforeEach(async () => {
  await db.workspace.deleteMany(); await db.user.deleteMany();
  const user = await db.user.create({ data: { externalId: 'probe-test-'+randomUUID(), displayName: 'Probe fixture' } });
  const workspace = await db.workspace.create({ data: { name: 'Probe integration' } });
  const assetId = randomUUID(); key = `s2d-integration/${workspace.id}/${assetId}/source`; createdKeys.push(key);
  await objects.putObject(key, source, 'video/mp4');
  const metadata = await objects.getObjectMetadata(key);
  await db.videoAsset.create({ data: { id: assetId, workspaceId: workspace.id, createdByUserId: user.id,
    originalFileName: 'fixture.mp4', contentType: 'video/mp4', declaredSizeBytes: BigInt(source.length), sizeBytes: BigInt(source.length),
    storageKey: key, status: 'INSPECTING', sha256, finalizedAt: new Date() } });
  const job = await db.processingJob.create({ data: { workspaceId: workspace.id, videoAssetId: assetId, type: 'MEDIA_INGESTION',
    status: 'RUNNING', maxRetries: 3, input: { sourceIdentity: { version: 1, key, etag: metadata.etag!, sizeBytes: source.length, contentType: 'video/mp4' } } } });
  workerId = 'authenticated-probe-worker';
  const attempt = await db.jobAttempt.create({ data: { jobId: job.id, workerId, attemptNumber: 1, heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now()+60000) } });
  await db.processingJob.update({ where: { id: job.id }, data: { currentAttemptId: attempt.id } });
  request = { workspaceId: workspace.id, assetId, attemptId: attempt.id, sha256, operation: 'probe', timeoutMs: 5000 };
});
afterAll(async () => {
  for (const ownedKey of createdKeys) await objects.deleteObject(ownedKey);
  await db.$disconnect(); await rm(root, { recursive: true, force: true });
});

function broker(peer = workerId) {
  const probe = vi.fn<SealedProbeExecutor['probe']>(async input => {
    const bytes = Buffer.alloc(source.length); await input.read(bytes, 0, bytes.length, 0); expect(bytes).toEqual(source); return '{}';
  });
  return { probe, service: new AuthorizedProbeBroker(db, objects, peer, root, 4096, 5000, { probe }) };
}

describe('real PostgreSQL/S3 probe authorization; executor simulated', () => {
  it('authorizes and stages only the live workspace/asset/worker/attempt lineage', async () => {
    const { service, probe } = broker(); expect(await service.probe(request)).toBe('{}'); expect(probe).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual([]);
  });
  it.each(['workspace', 'worker', 'expired', 'stale', 'cancelled'])('rejects actual relational authorization mismatch: %s', async mismatch => {
    const { service, probe } = broker(mismatch === 'worker' ? 'different-worker' : workerId);
    if (mismatch === 'workspace') request.workspaceId = randomUUID();
    if (mismatch === 'expired') await db.jobAttempt.update({ where: { id: request.attemptId }, data: { leaseExpiresAt: new Date(0) } });
    if (mismatch === 'stale') await db.processingJob.updateMany({ where: { currentAttemptId: request.attemptId }, data: { currentAttemptId: null } });
    if (mismatch === 'cancelled') await db.processingJob.updateMany({ where: { currentAttemptId: request.attemptId }, data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: new Date() } });
    await expect(service.probe(request)).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
    expect(probe).not.toHaveBeenCalled(); expect(await readdir(root)).toEqual([]);
  });
  it('rejects an object replaced after finalization', async () => {
    const { service, probe } = broker(); await objects.putObject(key, Buffer.alloc(source.length), 'video/mp4');
    await expect(service.probe(request)).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
    expect(probe).not.toHaveBeenCalled(); expect(await readdir(root)).toEqual([]);
  });
  it('discards an executor result after the live attempt fence is removed', async () => {
    const probe = vi.fn(async () => {
      await db.processingJob.updateMany({ where: { currentAttemptId: request.attemptId }, data: { currentAttemptId: null } }); return '{}';
    });
    const service = new AuthorizedProbeBroker(db, objects, workerId, root, 4096, 5000, { probe });
    await expect(service.probe(request)).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
    expect(probe).toHaveBeenCalledOnce(); expect(await db.artifact.count()).toBe(0);
  });
});
