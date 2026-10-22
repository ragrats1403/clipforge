import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WhisperHttpTranscriptionProvider } from '@clip/ai-engine';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { runProcess } from '@clip/video-engine';
import { TranscriptionsService } from '../../apps/api/src/transcriptions.service.js';
import { TranscriptionJobProcessor } from '../../workers/jobs/src/transcription-services.js';

const fixture = process.env.REAL_ASR_FIXTURE_VIDEO;
const endpoint = process.env.REAL_ASR_ENDPOINT;
const model = process.env.REAL_ASR_MODEL;
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH ?? 'ffprobe';
const enabled = Boolean(fixture && endpoint && model);

describe.runIf(enabled)('Phase 1C real Whisper-compatible provider smoke test', () => {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: (process.env.INTEGRATION_DATABASE_URL ?? 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public'),
    REDIS_URL: 'redis://localhost:6379',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'clip-artifacts',
    S3_ACCESS_KEY_ID: 'clip_dev_access',
    S3_SECRET_ACCESS_KEY: 'clip_dev_secret_key',
    S3_FORCE_PATH_STYLE: 'true',
    SIGNED_URL_TTL_SECONDS: '60',
    SIGNED_UPLOAD_URL_TTL_SECONDS: '60',
    MAX_UPLOAD_BYTES: '10485760',
    MAX_VIDEO_DURATION_SECONDS: '60',
    FFMPEG_PATH: ffmpeg,
    FFPROBE_PATH: ffprobe,
    MEDIA_TEMP_DIR: join(tmpdir(), 'clip-real-asr-worker'),
    MEDIA_PROCESS_TIMEOUT_MS: '60000',
    TRANSCRIPTION_PROVIDER: 'whisper-http',
    TRANSCRIPTION_MODEL: model!,
    TRANSCRIPTION_ENDPOINT: endpoint!,
    TRANSCRIPTION_TIMEOUT_MS: '120000',
    TRANSCRIPT_PAGE_MAX: '100',
    API_HOST: '127.0.0.1',
    API_PORT: '3001',
    WEB_ORIGIN: 'http://localhost:3000',
    WORKER_ID: 'real-asr-smoke',
    WORKER_CONCURRENCY: '1',
    MAX_JOB_RETRIES: '3',
    WORKER_LEASE_DURATION_MS: '30000',
    WORKER_HEARTBEAT_INTERVAL_MS: '5000',
    OUTBOX_POLL_INTERVAL_MS: '100',
    RECONCILIATION_INTERVAL_MS: '500',
    DEV_AUTH_ENABLED: 'true'
  });
  const db = createPrismaClient(config.DATABASE_URL);
  const storage = new S3ObjectStorage({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, bucket: config.S3_BUCKET, accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, forcePathStyle: true });
  const provider = new WhisperHttpTranscriptionProvider(model!, endpoint!, undefined, config.TRANSCRIPTION_TIMEOUT_MS);
  const service = new TranscriptionsService(db, config);
  const processor = new TranscriptionJobProcessor(db, storage, provider, { workerId: 'real-asr-smoke', leaseDurationMs: 30000, heartbeatIntervalMs: 5000, ffmpegPath: ffmpeg, tempDir: config.MEDIA_TEMP_DIR, processTimeoutMs: 60000 });
  let workspaceId = '';
  let otherWorkspaceId = '';
  let assetId = '';

  beforeAll(async () => {
    await storage.ensureBucket();
    await db.workspace.deleteMany();
    await db.user.deleteMany();
    const owner = await db.user.create({ data: { externalId: 'real-asr-owner', displayName: 'Real ASR Owner' } });
    const outsider = await db.user.create({ data: { externalId: 'real-asr-outsider', displayName: 'Real ASR Outsider' } });
    workspaceId = (await db.workspace.create({ data: { name: 'Real ASR', members: { create: { userId: owner.id, role: 'OWNER' } } } })).id;
    otherWorkspaceId = (await db.workspace.create({ data: { name: 'Other', members: { create: { userId: outsider.id, role: 'OWNER' } } } })).id;
    const bytes = await readFile(fixture!);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assetId = crypto.randomUUID();
    const storageKey = `workspaces/${workspaceId}/media/${assetId}/source`;
    await storage.putFile(storageKey, fixture!, 'video/mp4');
    await db.videoAsset.create({ data: { id: assetId, workspaceId, createdByUserId: owner.id, status: 'READY', originalFileName: 'real-asr-smoke.mp4', contentType: 'video/mp4', declaredSizeBytes: BigInt(bytes.length), sizeBytes: BigInt(bytes.length), sha256, storageKey, readyAt: new Date(), metadata: { create: { sourceSha256: sha256, inspectionVersion: 'ffprobe-v1', containerFormat: 'mp4', durationMs: 13750n, sizeBytes: BigInt(bytes.length), videoStreamCount: 1, audioStreamCount: 1, videoCodec: 'h264', audioCodec: 'aac', width: 320, height: 180, frameRate: '24/1' } } } });
  });

  afterAll(async () => {
    await db.$disconnect();
    await rm(config.MEDIA_TEMP_DIR, { recursive: true, force: true });
  });

  it('persists a real word-timed transcript through the durable worker path', async () => {
    const principal = { externalUserId: 'real-asr-owner', workspaceId };
    const transcript = await service.create(principal, assetId);
    await processor.process({ jobId: transcript.job.id, workspaceId, assetId, transcriptId: transcript.id, jobType: 'TRANSCRIPTION' });
    const persisted = await db.transcript.findUniqueOrThrow({ where: { id: transcript.id }, include: { segments: { orderBy: { index: 'asc' } }, words: { orderBy: { index: 'asc' } }, job: true } });
    expect(persisted.status).toBe('READY');
    expect(persisted.job?.status).toBe('SUCCEEDED');
    expect(persisted.language).toBe('en');
    expect(persisted.timestampSource).toBe('PROVIDER_WORD_TIMESTAMPS');
    expect(persisted.canonicalText?.toLowerCase()).toContain('real speech recognition service');
    expect(persisted.canonicalText?.toLowerCase()).toContain('quick brown fox');
    expect(persisted.segments.length).toBeGreaterThan(1);
    expect(persisted.words.length).toBeGreaterThan(10);
    for (let index = 0; index < persisted.words.length; index += 1) {
      const word = persisted.words[index]!;
      expect(word.endMs).toBeGreaterThan(word.startMs);
      if (index > 0) expect(word.startMs).toBeGreaterThanOrEqual(persisted.words[index - 1]!.startMs);
    }
    const artifact = await db.artifact.findFirstOrThrow({ where: { videoAssetId: assetId, type: 'TRANSCRIPTION_AUDIO' } });
    expect(artifact.sha256).toHaveLength(64);
    const localAudio = join(tmpdir(), `real-asr-${assetId}.flac`);
    await storage.downloadToFile(artifact.storageKey, localAudio);
    const probe = JSON.parse((await runProcess(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', localAudio], { timeoutMs: 10000 })).stdout) as { streams: Array<{ codec_name: string; sample_rate: string; channels: number }> };
    expect(probe.streams[0]).toMatchObject({ codec_name: 'flac', sample_rate: '16000', channels: 1 });
    await rm(localAudio, { force: true });
    await expect(service.get({ externalUserId: 'real-asr-outsider', workspaceId: otherWorkspaceId }, transcript.id)).rejects.toMatchObject({ status: 404 });
  }, 180000);

  it('maps a real service unsupported-model response to a bounded domain error', async () => {
    const failing = new WhisperHttpTranscriptionProvider('definitely-not-a-real-whisper-model', endpoint!, undefined, 30000);
    await expect(failing.transcribe({ audioPath: fixture!, contentType: 'video/mp4', durationMs: 13750 })).rejects.toMatchObject({ code: 'TRANSCRIPTION_FAILED', message: 'Transcription provider returned HTTP 500' });
  }, 60000);
});
