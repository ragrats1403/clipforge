import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '@clip/database';
import type { ObjectStorageProvider } from '@clip/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthorizedMediaBroker } from '../../workers/jobs/src/authorized-media-broker.js';
import type { SealedMediaExecutor } from '../../workers/jobs/src/native-media-executor.js';
import { isolatedMediaOperation, parseMediaOperation, type MediaOperationRequest } from '@clip/video-engine/isolated-media';

const source = Buffer.from('untrusted-source'), bytes = Buffer.from('synthetic-output');
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const executionVersion = 's2d-media-operations-v2@sha256:'+'e'.repeat(64);
const profile = { videoCodec: 'libx264', crf: 22, preset: 'fast', pixelFormat: 'yuv420p', audioCodec: 'aac',
  audioBitrate: '160k', audioSampleRate: 48000, maxDimension: 1920, durationToleranceMs: 500, maxOutputBytes: 4096 } as const;
const base = { workspaceId: 'workspace', assetId: 'asset', attemptId: 'attempt', sha256: sha(source), timeoutMs: 1000 };
const request: MediaOperationRequest = { ...base, operation: 'audio' };
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 's2d-media-unit-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function fixture(operation: MediaOperationRequest['operation'] = 'audio') {
  const metadata = { id: 'metadata', sourceSha256: base.sha256, durationMs: 1000n, audioStreamCount: 1 };
  const row = { jobId: 'job', job: { videoAsset: { id: 'asset', workspaceId: 'workspace', sha256: base.sha256,
    storageKey: 'canonical-source', sizeBytes: BigInt(source.length), contentType: 'video/mp4', metadata: [metadata] },
    input: { sourceIdentity: { version: 1, key: 'canonical-source', sizeBytes: source.length, contentType: 'video/mp4', etag: 'etag' } },
    transcript: { workspaceId: 'workspace', videoAssetId: 'asset', status: 'BUILDING', sourceSha256: base.sha256 },
    clipRenderSet: { workspaceId: 'workspace', videoAssetId: 'asset', status: 'BUILDING', finalSelectionSetId: 'selections',
      configurationFingerprint: 'fixed-profile', finalSelectionSet: { workspaceId: 'workspace', videoAssetId: 'asset', status: 'READY',
        selections: [{ id: 'selection', workspaceId: 'workspace', selectionSetId: 'selections', finalStartMs: 0, finalEndMs: 1000 }] } } } };
  const findFirst = vi.fn().mockResolvedValue(row), putFile = vi.fn(async (key: string, path: string) =>
    ({ key, sizeBytes: (await readFile(path)).length, contentType: 'audio/flac' })), deleteObject = vi.fn().mockResolvedValue(undefined);
  const downloadToFile = vi.fn(async (_key: string, path: string) => { await writeFile(path, source); });
  const raw = JSON.stringify(operation === 'audio' || operation === 'audio-window' ? { format: { format_name: 'flac', duration: '1', size: String(bytes.length) },
    streams: [{ codec_type: 'audio', codec_name: 'flac', sample_rate: '16000', channels: 1 }] } : operation === 'thumbnail' ?
    { format: { format_name: 'jpeg_pipe', size: String(bytes.length) }, streams: [{ codec_type: 'video', codec_name: 'mjpeg', width: 640, height: 360 }] } :
    { format: { format_name: 'mov,mp4,m4a', duration: '1', size: String(bytes.length) }, streams: [
      { codec_type: 'video', codec_name: 'h264', width: 64, height: 64, avg_frame_rate: '25/1', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 }] });
  const transform = vi.fn<SealedMediaExecutor['transform']>(async (input, output) => {
    const data = Buffer.alloc(source.length); await input.read(data, 0, data.length, 0); expect(data).toEqual(source);
    await output.write(bytes, 0, bytes.length, 0); return { bytes: bytes.length, sha256: sha(bytes), executionVersion };
  });
  const probeOutput = vi.fn<SealedMediaExecutor['probeOutput']>().mockResolvedValue(raw);
  const db = { jobAttempt: { findFirst }, artifact: {findFirst:vi.fn().mockResolvedValue({storageKey:'canonical-source',sizeBytes:BigInt(source.length),contentType:'audio/flac'})} } as unknown as PrismaClient;
  const objects = { downloadToFile, putFile, deleteObject } as unknown as ObjectStorageProvider;
  const broker = new AuthorizedMediaBroker(db, objects, 'pinned-worker', root, 1024, 2000, 4096, profile, { transform, probeOutput });
  return { broker, row, findFirst, transform, probeOutput, downloadToFile, putFile, deleteObject, db, objects };
}

describe('v2 broker: mocked DB/storage/executor, real descriptor and output filesystem', () => {
  it.each(['audio','audio-window','clip','proxy','thumbnail'] as const)('authorizes and fences %s, derives the plan and publishes an immutable attempt key', async operation => {
    const f = fixture(operation); const value: MediaOperationRequest = operation === 'clip' ? { ...base, operation, selectionId: 'selection' } : operation==='audio-window'?{...base,operation,artifactId:'audio-artifact',startMs:0,endMs:1000}:{ ...base, operation };
    const result = await f.broker.transform(value);
    expect(result.storageKey).toMatch(new RegExp(`^workspaces/workspace/media-executions/asset/attempt/[a-f0-9-]{36}/${sha(bytes)}\\.`));
    expect(result.executionVersion).toBe(executionVersion); expect(f.findFirst).toHaveBeenCalledTimes(5);
    expect(f.findFirst.mock.calls[0]![0].where).toMatchObject({ id: 'attempt', workerId: 'pinned-worker', status: 'RUNNING',
      leaseExpiresAt: { gt: expect.any(Date) }, job: { workspaceId: 'workspace', videoAssetId: 'asset', currentAttemptId: 'attempt', cancelRequestedAt: null } });
    expect(Object.keys(f.transform.mock.calls[0]![2]).sort()).toEqual(['assetId','attemptId','sha256','workspaceId']);
    const plan = f.transform.mock.calls[0]![3]; expect(plan.operation).toBe(operation);
    if (operation === 'clip') expect(plan).toMatchObject({ startMs: 0, endMs: 1000, hasAudio: true, crf: 22 });
    if (operation === 'thumbnail') expect(plan.timestampMs).toBe(100);
    await expect(f.broker.transform(value)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
  });
  it('denies unavailable isolation before source access', async () => {
    const f = fixture(), broker = new AuthorizedMediaBroker(f.db, f.objects, 'worker', root, 1024, 2000, 4096, profile);
    await expect(broker.transform(request)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
    expect(f.findFirst).not.toHaveBeenCalled(); expect(f.downloadToFile).not.toHaveBeenCalled();
  });
  it.each([{ ...request, path: '/etc/passwd' }, { ...request, operation: 'exec' },
    { ...request, sha256: '../escape' }, { ...request, timeoutMs: 2001 }, { ...base, operation: 'clip', selectionId: 'missing' }])(
    'denies arbitrary operations/paths/ranges and unknown selections', async invalid => {
      const f = fixture(); await expect(f.broker.transform(invalid as MediaOperationRequest)).rejects.toBeDefined();
      expect(f.transform).not.toHaveBeenCalled(); expect(f.putFile).not.toHaveBeenCalled();
    });
  it('denies foreign, expired, cancelled or stale attempts at the service boundary', async () => {
    const f = fixture(); f.findFirst.mockResolvedValue(null);
    await expect(f.broker.transform(request)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
    expect(f.downloadToFile).not.toHaveBeenCalled(); expect(f.transform).not.toHaveBeenCalled();
  });
  it('rejects a changed source hash before parsing', async () => {
    const f = fixture(); f.downloadToFile.mockImplementation(async (_key, path) => { await writeFile(path, Buffer.alloc(source.length)); });
    await expect(f.broker.transform(request)).rejects.toBeDefined(); expect(f.transform).not.toHaveBeenCalled();
  });
  it('rejects output hash corruption before probing/publication', async () => {
    const f = fixture(); f.transform.mockImplementation(async (_input, output) => {
      await output.write(bytes); return { bytes: bytes.length, sha256: '0'.repeat(64), executionVersion };
    });
    await expect(f.broker.transform(request)).rejects.toBeDefined(); expect(f.probeOutput).not.toHaveBeenCalled(); expect(f.putFile).not.toHaveBeenCalled();
  });
  it('denies substituted output paths even while the original descriptor stays open', async () => {
    const f = fixture(); f.transform.mockImplementation(async (_input, output) => {
      await output.write(bytes); const dirs = await readdir(root);
      const result = join(root, dirs[0]!, 'result.media'); await rm(result); await writeFile(result, bytes);
      return { bytes: bytes.length, sha256: sha(bytes), executionVersion };
    });
    await expect(f.broker.transform(request)).rejects.toBeDefined(); expect(f.putFile).not.toHaveBeenCalled();
  });
  it('rejects same-size descriptor mutation during output probing', async () => {
    const f = fixture(); const original = f.probeOutput.getMockImplementation()!;
    f.probeOutput.mockImplementation(async (...args) => {
      await args[0].write(Buffer.alloc(bytes.length), 0, bytes.length, 0); return original(...args);
    });
    await expect(f.broker.transform(request)).rejects.toBeDefined(); expect(f.putFile).not.toHaveBeenCalled();
  });
  it('deletes only its attempt publication if the lease is lost during storage upload', async () => {
    const f = fixture(); f.putFile.mockImplementation(async (key, path) => {
      f.findFirst.mockResolvedValue(null); return { key, sizeBytes: (await readFile(path)).length, contentType: 'audio/flac' };
    });
    await expect(f.broker.transform(request)).rejects.toBeDefined(); expect(f.deleteObject).toHaveBeenCalledTimes(1);
    expect(f.deleteObject.mock.calls[0]![0]).toBe(f.putFile.mock.calls[0]![0]);
  });
  it('fences a changed selection before executing', async () => {
    const f = fixture('clip'), changed = structuredClone(f.row); changed.job.clipRenderSet.finalSelectionSet.selections[0]!.finalEndMs = 900;
    f.findFirst.mockResolvedValueOnce(f.row).mockResolvedValue(changed);
    await expect(f.broker.transform({ ...base, operation: 'clip', selectionId: 'selection' })).rejects.toBeDefined();
    expect(f.transform).not.toHaveBeenCalled();
  });
  it('bounds the client even if an adapter ignores cancellation', async () => {
    await expect(isolatedMediaOperation({ ...request, timeoutMs: 10 }, { transform: () => new Promise(() => {}) }))
      .rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
  });
  it('keeps the operation contract closed', () => {
    expect(() => parseMediaOperation({ ...request, filters: 'movie=/etc/passwd' })).toThrow();
  });
});
