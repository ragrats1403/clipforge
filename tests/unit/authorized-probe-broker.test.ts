import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';
import { AuthorizedProbeBroker, type SealedProbeExecutor } from '../../workers/jobs/src/authorized-probe-broker.js';

const bytes = Buffer.from('synthetic source bytes');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const request = { workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256,
  operation: 'probe' as const, timeoutMs: 1000 };
const source = { version: 1, key: 'workspaces/workspace/media/asset/finalized/source', sizeBytes: bytes.length,
  contentType: 'video/mp4', etag: 'frozen-etag' };
const row = { job: { input: { sourceIdentity: source }, videoAsset: {
  storageKey: source.key, sizeBytes: BigInt(bytes.length), contentType: source.contentType,
} } };
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'clip-probe-test-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function fixture(executor?: SealedProbeExecutor) {
  const findFirst = vi.fn().mockResolvedValue(row);
  const downloadToFile = vi.fn(async (_key: string, path: string) => { await writeFile(path, bytes); });
  const db = { jobAttempt: { findFirst } } as unknown as PrismaClient;
  const objects = { downloadToFile } as unknown as ObjectStorageProvider;
  const broker = new AuthorizedProbeBroker(db, objects, 'peer-worker', root, 1000, 2000, executor);
  return { broker, findFirst, downloadToFile };
}

describe('authorized probe broker service core (mock DB/storage/executor, real filesystem)', () => {
  it('resolves storage from durable lineage and passes a verified descriptor to the executor', async () => {
    const probe = vi.fn<SealedProbeExecutor['probe']>(async input => {
      // Explicit offset: broker hashing has consumed the descriptor stream.
      const result = Buffer.alloc(bytes.length);
      await input.read(result, 0, result.length, 0);
      expect(result).toEqual(bytes);
      return '{}';
    });
    const { broker, findFirst, downloadToFile } = fixture({ probe });
    expect(await broker.probe(request)).toBe('{}');
    expect(findFirst).toHaveBeenCalledTimes(3);
    expect(findFirst.mock.calls[0]![0]).toMatchObject({ where: {
      id: 'attempt', workerId: 'peer-worker', status: 'RUNNING', leaseExpiresAt: { gt: expect.any(Date) },
      job: { workspaceId: 'workspace', videoAssetId: 'asset', currentAttemptId: 'attempt',
        status: 'RUNNING', cancelRequestedAt: null,
        videoAsset: { workspaceId: 'workspace', sha256 } },
    } });
    expect(downloadToFile.mock.calls[0]![0]).toBe(source.key);
    expect(probe.mock.calls[0]![1]).toEqual({ workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256 });
    expect(await readdir(root)).toEqual([]);
  });

  it('fails closed before reading media without a confined executor', async () => {
    const { broker, findFirst, downloadToFile } = fixture();
    await expect(broker.probe(request)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
    expect(findFirst).not.toHaveBeenCalled(); expect(downloadToFile).not.toHaveBeenCalled();
  });

  it.each([{ ...request, path: '/etc/passwd' }, { ...request, assetId: '../escape' },
    { ...request, timeoutMs: 2001 }, { ...request, operation: 'exec' }])('rejects invalid operation/identity/policy before access', async value => {
    const probe = vi.fn(); const { broker, findFirst } = fixture({ probe });
    await expect(broker.probe(value as typeof request)).rejects.toMatchObject({ code: 'MEDIA_PATH_NOT_ALLOWED' });
    expect(findFirst).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled();
  });

  it('rejects unauthorized workspace, stale attempt, expired lease, or peer mismatch before storage access', async () => {
    const probe = vi.fn(); const { broker, findFirst, downloadToFile } = fixture({ probe });
    findFirst.mockResolvedValue(null);
    await expect(broker.probe(request)).rejects.toMatchObject({ code: 'UNREADABLE_MEDIA' });
    expect(downloadToFile).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled();
  });

  it('rejects unbound finalized object identity', async () => {
    const probe = vi.fn(); const { broker, findFirst, downloadToFile } = fixture({ probe });
    findFirst.mockResolvedValue({ job: { ...row.job, input: { sourceIdentity: { ...source, key: 'another-workspace' } } } });
    await expect(broker.probe(request)).rejects.toThrow('Authorized isolated probe failed');
    expect(downloadToFile).not.toHaveBeenCalled();
  });

  it('checks bytes independently of the storage adapter and cleans up on corruption', async () => {
    const probe = vi.fn(); const { broker, downloadToFile } = fixture({ probe });
    downloadToFile.mockImplementation(async (_key, path) => { await writeFile(path, Buffer.alloc(bytes.length)); });
    await expect(broker.probe(request)).rejects.toThrow('Authorized isolated probe failed');
    expect(probe).not.toHaveBeenCalled(); expect(await readdir(root)).toEqual([]);
  });

  it('discards executor success after fencing/authorization is lost', async () => {
    const probe = vi.fn(async () => '{}'); const { broker, findFirst } = fixture({ probe });
    findFirst.mockResolvedValueOnce(row).mockResolvedValueOnce(row).mockResolvedValueOnce(null);
    await expect(broker.probe(request)).rejects.toThrow('Authorized isolated probe failed');
    expect(probe).toHaveBeenCalledOnce(); expect(await readdir(root)).toEqual([]);
  });

  it('propagates cancellation to the executor and discards its late success', async () => {
    const controller = new AbortController();
    const probe = vi.fn<SealedProbeExecutor['probe']>(async (_input, _identity, _timeout, signal) => {
      controller.abort(); expect(signal.aborted).toBe(true); return '{}';
    });
    const { broker } = fixture({ probe });
    await expect(broker.probe(request, controller.signal)).rejects.toThrow('Authorized isolated probe failed');
    expect(probe).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual([]);
  });

  it.each(['crash', 'quota', 'output'])('sanitizes executor %s and cleans up', async failure => {
    const probe = vi.fn(async () => { if (failure === 'output') return 'x'.repeat(262145); throw new Error('/private/host/path'); });
    const { broker } = fixture({ probe });
    await expect(broker.probe(request)).rejects.toMatchObject(failure === 'output'
      ? { message: 'Authorized isolated probe failed' }
      : { code: 'MEDIA_ISOLATION_UNAVAILABLE', message: 'Trusted media executor failed' });
    expect(probe).toHaveBeenCalledOnce();
    expect(await readdir(root)).toEqual([]);
  });

  it('rejects a symlink staging root', async () => {
    // Windows symlink creation can require elevation; use a directory junction
    // to test the staging-root boundary without that privilege.
    const target = join(root, 'real');
    await mkdir(target);
    const link = join(root, 'link'); await symlink(target, link, 'junction');
    const probe = vi.fn(); const { findFirst, downloadToFile } = fixture({ probe });
    const broker = new AuthorizedProbeBroker({ jobAttempt: { findFirst } } as unknown as PrismaClient,
      { downloadToFile } as unknown as ObjectStorageProvider, 'peer-worker', link, 1000, 2000, { probe });
    await expect(broker.probe(request)).rejects.toThrow('Authorized isolated probe failed');
    expect(downloadToFile).not.toHaveBeenCalled();
  });
});
