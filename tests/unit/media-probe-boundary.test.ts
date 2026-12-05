import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@clip/database';
import { MEDIA_STAGES } from '@clip/shared';
import type { ObjectStorageProvider } from '@clip/storage';
import type { ProbeBroker } from '@clip/video-engine/isolated-probe';
import { MediaJobProcessor, type MediaToolchain } from '../../workers/jobs/src/media-services.js';
import { runProcess } from '@clip/video-engine';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'clip-worker-probe-')); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
const claim = { workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', jobId: 'job', workerId: 'worker', attemptNumber: 1 };
const bytes = Buffer.from('fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const sourceIdentity = { version: 1, key: 'frozen-source', sizeBytes: bytes.length, etag: 'etag', contentType: 'video/mp4' };
const output = JSON.stringify({ format: { format_name: 'mov', duration: '1', size: String(bytes.length) },
  streams: [{ codec_type: 'video', codec_name: 'h264', width: 64, height: 64, avg_frame_rate: '25/1' }] });

function fixture(broker?: ProbeBroker, tools?: MediaToolchain) {
  const asset = { id: 'asset', workspaceId: 'workspace', storageKey: sourceIdentity.key, sizeBytes: BigInt(bytes.length),
    contentType: sourceIdentity.contentType, sha256 };
  const job = { workspaceId: 'workspace', videoAssetId: 'asset', type: 'MEDIA_INGESTION', input: { sourceIdentity },
    stages: MEDIA_STAGES.map(stage => ({ key: stage.key, status: stage.key === 'INSPECT_MEDIA' ? 'PENDING' : 'SUCCEEDED' })) };
  const updateMany = vi.fn().mockImplementation(async args => ({ count: args.where.status === 'CANCEL_REQUESTED' ? 0 : 1 }));
  const count = vi.fn().mockResolvedValue(1);
  const downloadToFile = vi.fn(async (_key: string, path: string) => { await writeFile(path, bytes); });
  const db = { videoAsset: { findUniqueOrThrow: vi.fn().mockResolvedValue(asset), updateMany: vi.fn() },
    processingJob: { findUniqueOrThrow: vi.fn().mockResolvedValue(job), updateMany },
    jobStage: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    jobAttempt: { count, updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async action => typeof action === 'function' ? action(db) : Promise.all(action));
  const processor = new MediaJobProcessor(db as unknown as PrismaClient, { downloadToFile } as unknown as ObjectStorageProvider,
    { workerId: 'worker', leaseDurationMs: 10000, heartbeatIntervalMs: 1000, maxUploadBytes: 1000,
      maxDurationSeconds: 100, ffmpegPath: 'must-not-run', ffprobePath: 'must-not-run', tempDir: root, processTimeoutMs: 1000 },
    undefined, tools, broker);
  return { processor, asset, job, db, downloadToFile, count };
}

describe('ingestion probe boundary (mock database/storage/broker)', () => {
  it('rejects direct subprocess decoding for every remaining production path', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    for (const args of [['-i', '/untrusted/media'], ['-version', '/untrusted/media'], []])
      await expect(runProcess('must-not-run', args, { timeoutMs: 1000 })).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
  });
  it('calls the isolated broker with identity only and never calls the local probe', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const probe = vi.fn(async () => output);
    const tools = { probe: vi.fn(), proxy: vi.fn(), thumbnail: vi.fn() };
    const { processor, db } = fixture({ probe }, tools);
    await processor.execute(claim);
    expect(probe).toHaveBeenCalledWith({ workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256,
      operation: 'probe', timeoutMs: 1000 }, expect.any(AbortSignal));
    expect(tools.probe).not.toHaveBeenCalled();
    expect(db.jobAttempt.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUCCEEDED' }) }));
    expect(await readdir(root)).toEqual([]);
  });

  it('fails closed in production without a broker', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { processor, db } = fixture();
    await processor.execute(claim);
    expect(db.processingJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lastErrorCode: 'MEDIA_ISOLATION_UNAVAILABLE', status: 'FAILED' }),
    }));
    expect(db.videoAsset.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED', rejectedAt: null }),
    }));
    expect(await readdir(root)).toEqual([]);
  });

  it.each(['GENERATE_PROXY', 'GENERATE_THUMBNAIL'])('fails closed for resumed production %s without an executor', async stageKey => {
    vi.stubEnv('NODE_ENV', 'production');
    const probe = vi.fn(async () => output);
    const { processor, job, db } = fixture({ probe });
    for (const stage of job.stages) stage.status = stage.key === stageKey ? 'PENDING' : 'SUCCEEDED';
    await processor.execute(claim);
    expect(db.processingJob.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lastErrorCode: 'MEDIA_ISOLATION_UNAVAILABLE', status: 'FAILED' }),
    }));
    expect(await readdir(root)).toEqual([]);
  });

  it.each(['asset-workspace', 'job-workspace', 'asset-lineage', 'job-type'])('rejects invalid %s before source access', async mismatch => {
    const probe = vi.fn(); const { processor, asset, job, downloadToFile } = fixture({ probe });
    if (mismatch === 'asset-workspace') asset.workspaceId = 'other';
    if (mismatch === 'job-workspace') job.workspaceId = 'other';
    if (mismatch === 'asset-lineage') job.videoAssetId = 'other';
    if (mismatch === 'job-type') job.type = 'OTHER';
    await processor.execute(claim);
    expect(downloadToFile).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([]);
  });

  it('does not complete a stale attempt after the broker returns', async () => {
    const { processor, count, db } = fixture({ probe: async () => { count.mockResolvedValue(0); return output; } });
    await processor.execute(claim);
    expect(db.jobAttempt.updateMany).not.toHaveBeenCalled();
    expect(db.jobStage.updateMany).toHaveBeenCalledTimes(1); // RUNNING only; no success.
    expect(await readdir(root)).toEqual([]);
  });
  it('does not fail the asset after a stale broker error', async () => {
    const { processor, count, db } = fixture({ probe: async () => {
      count.mockResolvedValue(0); throw new Error('broker failed after lease loss');
    } });
    await processor.execute(claim);
    expect(db.videoAsset.updateMany).not.toHaveBeenCalled();
    expect(db.jobAttempt.updateMany).not.toHaveBeenCalled();
  });
});
