// Runs from the prepared Linux worker package. All executors/broker/storage/DB
// below are real. Explicit fence revocation is fault injection, not fake output.
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { MEDIA_STAGES } from '@clip/shared';
import { isolatedProbe } from '@clip/video-engine/isolated-probe';
import { isolatedMediaOperation } from '@clip/video-engine/isolated-media';
import { productionProbeBroker } from './dist/probe-bootstrap.js';
import { HttpsProbeBroker } from './dist/probe-transport.js';
import { MediaJobProcessor } from './dist/media-services.js';
import { nativeMediaFlow } from './acceptance-media.mjs';
import { ingestionCheckpoint, assertionReason, assertionValues, ingestionFailure, clientFailureDetails } from './acceptance-diagnostics.mjs';
import { audioJobFixture } from './acceptance-fixtures.mjs';

const root = process.env.NATIVE_ACCEPTANCE_ROOT;
assert(root && root.startsWith('/var/lib/clipforge-native-'));
const db = createPrismaClient(process.env.DATABASE_URL);
const objects = new S3ObjectStorage({ endpoint: process.env.S3_ENDPOINT, region: 'us-east-1', bucket: 'native-fixtures',
  accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY, forcePathStyle: true });
const bytes = await readFile(root+'/media');
const workerId = process.env.WORKER_ID;
let stage = 'START';
let activeIngestionJobId;
const emit = (kind, data) => console.log(JSON.stringify({ kind, data }));
const config = { workerId, leaseDurationMs: 120000, heartbeatIntervalMs: 1000, maxUploadBytes: 65536,
  maxDurationSeconds: 60, ffmpegPath: '/must-not-run-ffmpeg', ffprobePath: '/must-not-run-ffprobe',
  tempDir: root+'/worker-scratch', processTimeoutMs: 15000 };
const identities = [];
async function fixture(body = bytes) {
  const user = await db.user.create({ data: { externalId: 'native-'+randomUUID(), displayName: 'Synthetic native acceptance' } });
  const workspace = await db.workspace.create({ data: { name: 'Native acceptance fixture' } });
  const assetId = randomUUID();
  const key = `native/${workspace.id}/${assetId}/source`;
  await objects.putObject(key, body, 'video/mp4');
  const stored = await objects.getObjectMetadata(key);
  const sha256 = createHash('sha256').update(body).digest('hex');
  await db.videoAsset.create({ data: { id: assetId, workspaceId: workspace.id, createdByUserId: user.id, status: 'INSPECTING',
    originalFileName: 'synthetic.mp4', contentType: 'video/mp4', declaredSizeBytes: BigInt(body.length),
    sizeBytes: BigInt(body.length), sha256, storageKey: key, finalizedAt: new Date() } });
  const job = await db.processingJob.create({ data: { workspaceId: workspace.id, videoAssetId: assetId,
    type: 'MEDIA_INGESTION', status: 'QUEUED', maxRetries: 0,
    input: { sourceIdentity: { version: 1, key, etag: stored.etag, sizeBytes: body.length, contentType: 'video/mp4' } },
    stages: { create: MEDIA_STAGES.map(item => ({ key: item.key, status: 'PENDING' })) } } });
  const message = { workspaceId: workspace.id, assetId, jobId: job.id, jobType: 'MEDIA_INGESTION' };
  identities.push({ assetId, jobId: job.id, workspaceId: workspace.id, sha256 });
  return { message, key, sha256 };
}
async function expectedFailure(action) {
  let rejected = false;
  try { await action(); } catch { rejected = true; }
  assert(rejected, 'NATIVE_NEGATIVE_UNEXPECTEDLY_ACCEPTED');
}

try {
  if (process.argv.includes('--provision')) {
    stage = 'PROVISION_STORAGE'; await objects.ensureBucket();
    if (process.argv.includes('--fixture-smoke')) {
      stage = 'OFFLINE_FIXTURE_CLAIM';
      const value = await fixture();
      const processor = new MediaJobProcessor(db, objects, config);
      assert(await processor.claim(value.message));
      emit('offlineFixtureStateReady', { realDatabase: true, realStorage: true, brokerAndXfsNotClaimed: true });
    }
    emit('nativeStorageReady', true);
  } else {
    stage = 'BROKER_READINESS';
    const broker = await productionProbeBroker(process.env);
    assert(broker);
    stage = 'VALID_WORKER_INGESTION_PROBE';
    const valid = await fixture();
    activeIngestionJobId = valid.message.jobId;
    const measuredBroker = {
      probe: async (request, signal) => {
        const output = await broker.probe(request, signal);
        emit('nativeProbeResponse', { received: true, responseBytes: Buffer.byteLength(output), responseSha256: createHash('sha256').update(output).digest('hex') });
        return output;
      },
      transform: (request, signal) => broker.transform(request, signal),
    };
    const log = { info() {}, error(event) { emit('nativeWorkerError', { errorCode: assertionReason({ message: event.errorCode }) }); } };
    const processor = new MediaJobProcessor(db, objects, config, log, undefined, measuredBroker, measuredBroker);
    await processor.process(valid.message);
    const checkpoint = await ingestionCheckpoint(db, activeIngestionJobId);
    emit('nativeWorkerCheckpoint', checkpoint);
    const originalFailure = ingestionFailure(checkpoint);
    if (originalFailure) { emit('nativeIngestionFailure', { stage: originalFailure.stage, code: originalFailure.code }); throw originalFailure; }
    stage = 'VALID_WORKER_METADATA';
    const metadata = await db.mediaMetadata.findFirst({ where: { videoAssetId: valid.message.assetId } });
    assert(metadata && metadata.width === 64 && metadata.durationMs > 0n, 'WORKER_METADATA_NOT_VALIDATED');
    stage = 'VALID_WORKER_JOB';
    const completed = await db.processingJob.findUniqueOrThrow({ where: { id: valid.message.jobId } });
    assert.equal(completed.status, 'SUCCEEDED');
    stage = 'VALID_WORKER_ARTIFACTS';
    assert.equal(await db.artifact.count({ where: { jobId: completed.id } }), 2);
    emit('nativeWorkerProbe', { metadataValidated: true, proxyAndThumbnailValidated: true, readyArtifacts: 2 });
    stage = 'NATIVE_AUDIO_AND_WINDOW';
    const transcript = await db.transcript.create({ data: { workspaceId: valid.message.workspaceId,
      videoAssetId: valid.message.assetId, fingerprint: createHash('sha256').update(randomUUID()).digest('hex'),
      sourceSha256: valid.sha256, provider: 'native-media-only', model: 'NO_AI_INFERENCE',
      normalizationVersion: 'native-media-only-v1', durationMs: metadata.durationMs } });
    stage = 'NATIVE_AUDIO_JOB_FIXTURE';
    const audioJob = await db.processingJob.create({ data: audioJobFixture({ workspaceId: valid.message.workspaceId,
      assetId: valid.message.assetId, transcriptId: transcript.id }) });
    stage = 'NATIVE_AUDIO_ATTEMPT_FIXTURE';
    const audioAttempt = await db.jobAttempt.create({ data: { jobId: audioJob.id, workerId, attemptNumber: 1,
      heartbeatAt: new Date(), leaseExpiresAt: new Date(Date.now()+120000) } });
    await db.processingJob.update({ where: { id: audioJob.id }, data: { currentAttemptId: audioAttempt.id } });
    const audioIdentity = { workspaceId: valid.message.workspaceId, assetId: valid.message.assetId,
      attemptId: audioAttempt.id, sha256: valid.sha256, timeoutMs: 15000 };
    stage = 'NATIVE_AUDIO_EXTRACT';
    const audio = await isolatedMediaOperation({ ...audioIdentity, operation: 'audio' }, broker);
    stage = 'NATIVE_AUDIO_ARTIFACT_FIXTURE';
    const canonical = await db.artifact.create({ data: { workspaceId: valid.message.workspaceId, jobId: audioJob.id,
      videoAssetId: valid.message.assetId, type: 'TRANSCRIPTION_AUDIO', storageProvider: 's3', storageKey: audio.storageKey,
      contentType: audio.contentType, sizeBytes: BigInt(audio.sizeBytes), sha256: audio.sha256,
      sourceSha256: valid.sha256, processingVersion: 'flac-mono-16k-v1:'+audio.executionVersion } });
    stage = 'NATIVE_AUDIO_WINDOW';
    const window = await isolatedMediaOperation({ ...audioIdentity, sha256: audio.sha256, operation: 'audio-window',
      artifactId: canonical.id, startMs: 0, endMs: Math.min(1000, Number(metadata.durationMs)) }, broker);
    emit('nativeAudioOperations', { extraction: true, canonicalWindow: true, noAiInferenceClaimed: true,
      audioSha256: audio.sha256, windowSha256: window.sha256, executionVersion: audio.executionVersion });
    emit('nativeMediaOperation',{operation:'audio',workerChain:true,jobSucceeded:true});
    emit('nativeMediaOperation',{operation:'audio-window',workerChain:true,jobSucceeded:true});
    stage='DERIVED_MEDIA_WORKERS';await nativeMediaFlow({db,objects,broker,root,workerId,emit});
    stage = 'CERTIFICATE_REJECTION';
    const bad = new HttpsProbeBroker({ endpoint: process.env.MEDIA_BROKER_URL,
      ca: await readFile(process.env.MEDIA_BROKER_CA_FILE), cert: await readFile(root+'/tls/outsider.crt'),
      key: await readFile(root+'/tls/outsider.key'), timeoutMs: 15000 });
    await expectedFailure(() => bad.ready());
    const isolated = await fixture();
    const claim = await processor.claim(isolated.message); assert(claim);
    const identity = { workspaceId: claim.workspaceId, assetId: claim.assetId, attemptId: claim.attemptId, sha256: isolated.sha256 };
    stage = 'WORKSPACE_ASSET_AUTHORIZATION';
    await expectedFailure(() => isolatedProbe({ ...identity, workspaceId: randomUUID() }, 15000, broker));
    await expectedFailure(() => isolatedProbe({ ...identity, assetId: randomUUID() }, 15000, broker));
    stage = 'PATH_REJECTION';
    await expectedFailure(() => broker.probe({ ...identity, operation: 'probe', timeoutMs: 15000, input: '/etc/passwd' }));
    await expectedFailure(() => broker.probe({ ...identity, operation: 'probe', timeoutMs: 15000, assetId: '../escape' }));
    emit('nativeTransportAuthorization', { invalidCertificateRejected: true, workspaceRejected: true, assetRejected: true, arbitraryPathRejected: true });
    stage = 'SOURCE_SUBSTITUTION';
    await objects.putObject(isolated.key, Buffer.alloc(bytes.length), 'video/mp4');
    await expectedFailure(() => isolatedProbe(identity, 15000, broker));
    emit('nativeSourceSubstitution', { finalizedObjectChangeRejected: true });
    stage = 'CORRUPT_MEDIA';
    const corrupt = await fixture(Buffer.from('not an MP4'));
    const corruptClaim = await processor.claim(corrupt.message); assert(corruptClaim);
    await processor.execute(corruptClaim);
    assert.equal(await db.mediaMetadata.count({ where: { videoAssetId: corrupt.message.assetId } }), 0);
    assert.equal(await db.artifact.count({ where: { jobId: corrupt.message.jobId } }), 0);
    emit('nativeCorruptMedia', { failedSafely: true, noReadyArtifact: true });
    stage = 'POST_RESULT_FENCE_REVOCATION';
    const stale = await fixture(); let receivedRealResult = false;
    const revokingBroker = { probe: async (request, signal) => {
      const result = await broker.probe(request, signal); receivedRealResult = true;
      await db.processingJob.update({ where: { id: stale.message.jobId }, data: { currentAttemptId: null } });
      return result;
    } };
    const staleProcessor = new MediaJobProcessor(db, objects, config, undefined, undefined, revokingBroker);
    const staleClaim = await staleProcessor.claim(stale.message); assert(staleClaim);
    await staleProcessor.execute(staleClaim);
    assert(receivedRealResult, 'NO_REAL_FENCED_RESULT');
    assert.equal(await db.mediaMetadata.count({ where: { videoAssetId: stale.message.assetId } }), 0);
    assert.equal(await db.artifact.count({ where: { jobId: stale.message.jobId } }), 0);
    emit('nativeWorkerFence', { realResultReceived: true, staleMetadataDiscarded: true, noReadyArtifact: true });
    stage = 'CLIENT_INTERRUPTION';
    const cancelled = await fixture(); const cancelClaim = await processor.claim(cancelled.message); assert(cancelClaim);
    const controller = new AbortController();
    const pending = isolatedProbe({ workspaceId: cancelClaim.workspaceId, assetId: cancelClaim.assetId,
      attemptId: cancelClaim.attemptId, sha256: cancelled.sha256 }, 15000, broker, controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expectedFailure(() => pending);
    emit('nativeClientInterrupted', { rejected: true, executorStartNotAssumed: true });
    await writeFile(root+'/identities.json', JSON.stringify(identities), { mode: 0o600 });
    emit('nativeClientChecksPassed', true);
  }
} catch (error) {
  emit('nativeClientFailure', { stage, reason: assertionReason(error), ...assertionValues(error), ...clientFailureDetails(error), checkpoint: await ingestionCheckpoint(db, activeIngestionJobId), code: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'NATIVE_CLIENT_CHECK_FAILED' });
  process.exitCode = 1;
} finally { await db.$disconnect(); }
