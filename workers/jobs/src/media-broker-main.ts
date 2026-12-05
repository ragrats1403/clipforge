import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { AuthorizedProbeBroker } from './authorized-probe-broker.js';
import { createProbeHostServer, PROBE_RUNTIME_VERSION } from './probe-transport.js';
import { invokeNativeRuntime, NativeProbeExecutor } from './native-probe-executor.js';
import { NativeMediaExecutor } from './native-media-executor.js';
import { AuthorizedMediaBroker } from './authorized-media-broker.js';
import { MEDIA_OPERATIONS_VERSION } from '@clip/video-engine/isolated-media';
import { assertIsolatedRenderProfile, MAX_MEDIA_AUXILIARY_BYTES } from './media-operation-plan.js';
import { derivedMediaPolicy } from './derived-media-policy.js';
import { privateBrokerBind } from './broker-bind.js';

async function protectedPath(path: string) {
  if (typeof path !== 'string') throw new Error('BROKER_UNSAFE_CONFIGURATION');
  let current = resolve(path);
  if (current !== path || await realpath(path) !== path) throw new Error('BROKER_UNSAFE_CONFIGURATION');
  while (true) {
    const info = await lstat(current);
    if (info.isSymbolicLink() || info.uid !== 0 || (info.mode & 0o022)) throw new Error('BROKER_UNSAFE_CONFIGURATION');
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return lstat(path);
}
async function protectedFile(path: string): Promise<Buffer> {
  if (!(await protectedPath(path)).isFile()) throw new Error('BROKER_UNSAFE_CONFIGURATION');
  return readFile(path);
}

async function main() {
  if (process.platform !== 'linux' || process.getuid?.() !== 0) throw new Error('BROKER_NATIVE_LINUX_ROOT_REQUIRED');
  if (!process.env.MEDIA_BROKER_CONFIG) throw new Error('BROKER_CONFIGURATION_REQUIRED');
  const value = JSON.parse((await protectedFile(process.env.MEDIA_BROKER_CONFIG)).toString('utf8'));
  if (!value || typeof value !== 'object' || !Array.isArray(value.peers) || !value.peers.length ||
      !privateBrokerBind(value.host) || !Number.isInteger(value.port) || value.port <= 0 || value.port > 65535)
    throw new Error('BROKER_CONFIGURATION_INVALID');
  const peers = new Map<string, string>();
  for (const peer of value.peers) {
    if (!peer || typeof peer.fingerprint !== 'string' || !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(peer.fingerprint) ||
        typeof peer.workerId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(peer.workerId) || peers.has(peer.fingerprint))
      throw new Error('BROKER_PEER_CONFIGURATION_INVALID');
    peers.set(peer.fingerprint, peer.workerId);
  }
  const runtimePolicy = JSON.parse((await protectedFile(value.policy)).toString('utf8'));
  const staging = await protectedPath(value.stagingRoot);
  if (!staging.isDirectory() || (staging.mode & 0o077)) throw new Error('BROKER_PRIVATE_STAGING_REQUIRED');
  if (!Number.isSafeInteger(runtimePolicy.timeoutMs) || !Number.isSafeInteger(runtimePolicy.cleanupTimeoutMs))
    throw new Error('BROKER_POLICY_REQUIRED');
  await protectedFile(value.runtimeScript);
  const native = { python: '/usr/bin/python3', script: value.runtimeScript as string, policy: value.policy as string,
    timeoutMs: runtimePolicy.timeoutMs as number, cleanupTimeoutMs: runtimePolicy.cleanupTimeoutMs as number };
  // Actual image, XFS enforcement and independent watchdog must pass before listen.
  const proof = await invokeNativeRuntime(native, 'check');
  if (!proof.ready || proof.version !== PROBE_RUNTIME_VERSION) throw new Error('BROKER_RUNTIME_NOT_READY');
  const mediaProof = await invokeNativeRuntime(native, 'check-media');
  if (!mediaProof.ready || mediaProof.operationsVersion !== MEDIA_OPERATIONS_VERSION) throw new Error('BROKER_MEDIA_RUNTIME_NOT_READY');
  const config = loadConfig();
  if (runtimePolicy.maxInputBytes < Math.max(config.MAX_UPLOAD_BYTES, config.RENDER_MAX_OUTPUT_BYTES, config.FINAL_COMPOSITION_MAX_OUTPUT_BYTES)+MAX_MEDIA_AUXILIARY_BYTES ||
      runtimePolicy.timeoutMs < Math.max(config.MEDIA_PROCESS_TIMEOUT_MS, config.RENDER_PROCESS_TIMEOUT_MS, config.REFRAME_PROCESS_TIMEOUT_MS, config.FINAL_COMPOSITION_PROCESS_TIMEOUT_MS) ||
      runtimePolicy.scratchBytes < Math.max(config.RENDER_MAX_OUTPUT_BYTES, config.FINAL_COMPOSITION_MAX_OUTPUT_BYTES, 230500))
    throw new Error('BROKER_POLICY_BELOW_APPLICATION_REQUIREMENTS');
  const renderProfile = { videoCodec: config.RENDER_VIDEO_CODEC, crf: config.RENDER_CRF, preset: config.RENDER_PRESET,
    pixelFormat: config.RENDER_PIXEL_FORMAT, audioCodec: config.RENDER_AUDIO_CODEC, audioBitrate: config.RENDER_AUDIO_BITRATE,
    audioSampleRate: config.RENDER_AUDIO_SAMPLE_RATE, maxDimension: config.RENDER_MAX_DIMENSION,
    maxOutputBytes: config.RENDER_MAX_OUTPUT_BYTES, durationToleranceMs: config.RENDER_DURATION_TOLERANCE_MS };
  assertIsolatedRenderProfile(renderProfile);
  const db = createPrismaClient(config.DATABASE_URL);
  const objects = new S3ObjectStorage({ endpoint: config.S3_ENDPOINT, region: config.S3_REGION, bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, forcePathStyle: config.S3_FORCE_PATH_STYLE });
  await Promise.all([db.$queryRaw`SELECT 1`, objects.healthCheck()]);
  const server = createProbeHostServer({ ca: await protectedFile(value.ca), cert: await protectedFile(value.cert),
    key: await protectedFile(value.key) }, peers,
  async () => {
    const status = await invokeNativeRuntime(native, 'ready');
    if (!status.ready || status.version !== PROBE_RUNTIME_VERSION) throw new Error('BROKER_RUNTIME_NOT_READY');
  }, async (workerId, id, request, signal) => new AuthorizedProbeBroker(db, objects, workerId,
    value.stagingRoot, config.MAX_UPLOAD_BYTES, config.MEDIA_PROCESS_TIMEOUT_MS,
    new NativeProbeExecutor(native, id, workerId)).probe(request, signal),
  async (workerId, id, request, signal) => new AuthorizedMediaBroker(db, objects, workerId,
    value.stagingRoot, runtimePolicy.maxInputBytes, runtimePolicy.timeoutMs, runtimePolicy.scratchBytes, renderProfile,
    new NativeMediaExecutor(native, id, workerId), id, derivedMediaPolicy(config)).transform(request, signal));
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(value.port, value.host, accept); });
  const shutdown = () => { server.close(); server.closeAllConnections(); void db.$disconnect(); };
  process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
  console.info('MEDIA_BROKER_READY');
}
void main().catch(error => {
  const candidate = error?.code ?? error?.message;
  const reason = typeof candidate === 'string' && /^[A-Z0-9_]{1,64}$/.test(candidate) ? candidate : 'BROKER_CONFIGURATION_OR_DEPENDENCY_FAILED';
  console.error('MEDIA_BROKER_STARTUP_FAILED:'+reason); process.exit(1);
});
