import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { TRANSCRIPTION_STAGES } from '@clip/shared';
import { DeterministicTranscriptionProvider } from '@clip/ai-engine';
import type { MediaOperationRequest } from '@clip/video-engine/isolated-media';
import { AuthorizedMediaBroker } from '../../workers/jobs/src/authorized-media-broker.js';
import type { SealedMediaExecutor } from '../../workers/jobs/src/native-media-executor.js';
import { TranscriptionJobProcessor } from '../../workers/jobs/src/transcription-services.js';

const db = createPrismaClient(process.env.INTEGRATION_DATABASE_URL!);
const objects = new S3ObjectStorage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'clip-artifacts',
  accessKeyId: 'clip_dev_access', secretAccessKey: 'clip_dev_secret_key', forcePathStyle: true });
const source = Buffer.from('synthetic source; actual executor is simulated in this DB integration');
const output = Buffer.from('synthetic FLAC; never submitted to a real decoder');
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const profile = { videoCodec: 'libx264', crf: 22, preset: 'fast', pixelFormat: 'yuv420p', audioCodec: 'aac',
  audioBitrate: '160k', audioSampleRate: 48000, maxDimension: 1920, durationToleranceMs: 500, maxOutputBytes: 4096 } as const;
let root: string, request: MediaOperationRequest, jobId: string, transcriptId: string;
const keys: string[] = [], workspaces: string[] = [];
const workerId = 'authenticated-media-integration';
beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 's2d-media-db-')); await chmod(root, 0o700); await objects.ensureBucket(); });
beforeEach(async () => {
  await db.workspace.deleteMany(); await db.user.deleteMany();
  const user = await db.user.create({ data: { externalId: randomUUID(), displayName: 'Isolated media fixture' } });
  const workspace = await db.workspace.create({ data: { name: 'Disposable isolated media' } }); workspaces.push(workspace.id);
  const assetId = randomUUID(), key = `s2d-media-integration/${workspace.id}/${assetId}`; keys.push(key);
  await objects.putObject(key, source, 'video/mp4');
  await db.videoAsset.create({ data: { id: assetId, workspaceId: workspace.id, createdByUserId: user.id,
    originalFileName: 'fixture.mp4', contentType: 'video/mp4', declaredSizeBytes: BigInt(source.length), sizeBytes: BigInt(source.length),
    storageKey: key, status: 'READY', sha256: sha(source), readyAt: new Date(), metadata: { create: {
      sourceSha256: sha(source), inspectionVersion: 'ffprobe-v1', containerFormat: 'mp4', durationMs: 2000n,
      sizeBytes: BigInt(source.length), videoStreamCount: 1, audioStreamCount: 1, videoCodec: 'h264', audioCodec: 'aac',
      width: 64, height: 64, frameRate: '25/1' } } } });
  const transcript = await db.transcript.create({ data: { workspaceId: workspace.id, videoAssetId: assetId,
    fingerprint: sha(Buffer.from(randomUUID())), sourceSha256: sha(source), provider: 'deterministic-test', model: 'fixture-v1',
    normalizationVersion: 'test-v1', durationMs: 2000n } }); transcriptId = transcript.id;
  const job = await db.processingJob.create({ data: { workspaceId: workspace.id, videoAssetId: assetId,
    transcriptId, type: 'TRANSCRIPTION', status: 'RUNNING', maxRetries: 3, input: {},
    stages: { create: TRANSCRIPTION_STAGES.map(stage => ({ key: stage.key, status: 'PENDING' })) } } }); jobId = job.id;
  const attempt = await db.jobAttempt.create({ data: { jobId, workerId, attemptNumber: 1,
    heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now()+60000) } });
  await db.processingJob.update({ where: { id: jobId }, data: { currentAttemptId: attempt.id } });
  request = { operation: 'audio', workspaceId: workspace.id, assetId, attemptId: attempt.id, sha256: sha(source), timeoutMs: 5000 };
});
afterAll(async () => {
  for (const workspace of workspaces) {
    for (const item of await objects.listObjects(`workspaces/${workspace}/`, 100)) await objects.deleteObject(item.key);
  }
  for (const key of keys) await objects.deleteObject(key);
  await db.$disconnect(); await rm(root, { recursive: true, force: true });
});

function broker(peer = workerId) {
  const transform = vi.fn<SealedMediaExecutor['transform']>(async (input, result) => {
    const bytes = Buffer.alloc(source.length); await input.read(bytes, 0, bytes.length, 0); expect(bytes).toEqual(source);
    await result.write(output, 0, output.length, 0);
    return { bytes: output.length, sha256: sha(output), executionVersion: 's2d-media-operations-v2@sha256:'+'e'.repeat(64) };
  });
  const probeOutput = vi.fn<SealedMediaExecutor['probeOutput']>().mockResolvedValue(JSON.stringify({
    format: { format_name: 'flac', duration: '2', size: String(output.length) },
    streams: [{ codec_type: 'audio', codec_name: 'flac', sample_rate: '16000', channels: 1 }] }));
  return { transform, service: new AuthorizedMediaBroker(db, objects, peer, root, 4096, 5000, 4096, profile, { transform, probeOutput }) };
}

describe('real PostgreSQL/S3 v2 authorization and worker fencing; simulated confined executor', () => {
  it('publishes an authorized attempt-scoped, hash-verified output', async () => {
    const { service, transform } = broker(); const result = await service.transform(request); keys.push(result.storageKey);
    expect(transform).toHaveBeenCalledOnce(); expect(result.sha256).toBe(sha(output));
    expect((await objects.getObjectMetadata(result.storageKey)).sizeBytes).toBe(output.length);
  });
  it.each(['workspace','worker','expired','stale','cancelled','source','transcript-lineage'])(
    'denies actual relational mismatch before decoding: %s', async mismatch => {
      const { service, transform } = broker(mismatch === 'worker' ? 'foreign-worker' : workerId);
      if (mismatch === 'workspace') request.workspaceId = randomUUID();
      if (mismatch === 'expired') await db.jobAttempt.update({ where: { id: request.attemptId }, data: { leaseExpiresAt: new Date(0) } });
      if (mismatch === 'stale') await db.processingJob.update({ where: { id: jobId }, data: { currentAttemptId: null } });
      if (mismatch === 'cancelled') await db.processingJob.update({ where: { id: jobId }, data: { cancelRequestedAt: new Date(), status: 'CANCEL_REQUESTED' } });
      if (mismatch === 'source') request.sha256 = '0'.repeat(64);
      if (mismatch === 'transcript-lineage') {
        const other = await db.workspace.create({ data: { name: 'Other workspace' } });
        await db.transcript.update({ where: { id: transcriptId }, data: { workspaceId: other.id } });
      }
      await expect(service.transform(request)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
      expect(transform).not.toHaveBeenCalled();
    });
  it('runs the real durable transcription processor through the broker without invoking worker FFmpeg', async () => {
    const { service, transform } = broker();
    const processor = new TranscriptionJobProcessor(db, objects, new DeterministicTranscriptionProvider(), {
      workerId, leaseDurationMs: 60000, heartbeatIntervalMs: 5000, ffmpegPath: 'must-not-run-directly',
      tempDir: root, processTimeoutMs: 5000 }, undefined, service);
    await processor.execute({ jobId, workspaceId: request.workspaceId, assetId: request.assetId, transcriptId,
      attemptId: request.attemptId, workerId, attemptNumber: 1 });
    expect((await db.processingJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('SUCCEEDED');
    const artifact = await db.artifact.findFirstOrThrow({ where: { videoAssetId: request.assetId, type: 'TRANSCRIPTION_AUDIO' } });
    expect(artifact.sha256).toBe(sha(output)); expect(artifact.sourceSha256).toBe(request.sha256);
    expect(artifact.processingVersion).toContain('s2d-media-operations-v2@sha256:'); expect(transform).toHaveBeenCalledOnce();
    expect((await db.transcript.findUniqueOrThrow({ where: { id: transcriptId } })).status).toBe('READY');
  });
  it('rejects stale results after the real DB lease is revoked during execution', async () => {
    const { service, transform } = broker(); const original = transform.getMockImplementation()!;
    transform.mockImplementation(async (...args) => {
      const result = await original(...args);
      await db.jobAttempt.update({ where: { id: request.attemptId }, data: { leaseExpiresAt: new Date(0) } }); return result;
    });
    await expect(service.transform(request)).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' });
    expect(await objects.listObjects(`workspaces/${request.workspaceId}/media-executions/`, 10)).toEqual([]);
  });
  it.each([false, true])('authorizes alignment windows only from canonical audio lineage (foreign=%s)', async foreign => {
    const artifact = await db.artifact.create({ data: { workspaceId: request.workspaceId, videoAssetId: request.assetId, jobId,
      type: 'TRANSCRIPTION_AUDIO', storageProvider: 's3', storageKey: `workspaces/${request.workspaceId}/audio-window-source-${randomUUID()}`,
      contentType: 'audio/flac', sizeBytes: BigInt(source.length), sha256: sha(source),
      sourceSha256: foreign ? '0'.repeat(64) : request.sha256, processingVersion: 'flac-mono-16k-v1:test' } });
    await objects.putObject(artifact.storageKey, source, 'audio/flac'); keys.push(artifact.storageKey);
    const { service, transform } = broker();
    const call = service.transform({ ...request, operation: 'audio-window', artifactId: artifact.id, startMs: 0, endMs: 2000 });
    if (foreign) {
      await expect(call).rejects.toMatchObject({ code: 'MEDIA_ISOLATION_UNAVAILABLE' }); expect(transform).not.toHaveBeenCalled();
    } else {
      const result = await call; keys.push(result.storageKey); expect(result.operation).toBe('audio-window');
      expect(transform.mock.calls[0]![3]).toMatchObject({ operation: 'audio-window', startMs: 0, endMs: 2000 });
    }
  });
});
