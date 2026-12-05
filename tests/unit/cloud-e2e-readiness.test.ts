import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assessCloudE2e, verifyCurrentArtifact, readNativeAcceptance, validateNativeAcceptance } from '../../scripts/prepare-cloud-e2e.mjs';
import { parseStagingEnv } from '../../scripts/validate-staging-release.mjs';

const environment = parseStagingEnv(readFileSync('infrastructure/google-staging.env.example', 'utf8'));
const release = JSON.parse(readFileSync('infrastructure/releases/private-mail-api-worker.lock.json', 'utf8'));
const evidenceText = readFileSync(release.evidenceFile, 'utf8');
const fixture = { sha256: 'a'.repeat(64), bytes: 100, probe: { format: { duration: '108.5' },
  streams: [{ codec_type: 'audio' }, { codec_type: 'video' }] } };
const options = { environment, release, evidenceText, fixture };

describe('offline cloud E2E preparation, never deployment authorization', () => {
  const accepted = () => ({ classification: 'S2D_NATIVE_ACCEPTANCE_PASS', executorImage: 'sha256:'+'b'.repeat(64),
    localPayloadBundleSha256: 'c'.repeat(64), controllerFinal: { state: 'TERMINATED', runtimeAccepted: true,
      lifecycleAccepted: true, verifier: { verificationPassed: true }, startCount: 1 },
    mediaOperationsPassed: ['FFprobe','audio','audio-window','url-import-probe','proxy','thumbnail','clip','reframe-frame',
      'composition','enhanced-composition','clip-edit'],
    nativeResources: { executorsSampled: 33, memoryLimits: [268435456], pidLimits: [16], maxMemoryPeakBytes: 182030336,
      oomKills: 0, samplerStopped: true, samplerErrors: [] },
    nativeCleanup: { cleaned: true, errors: [], allVerifiedQuotaCountersZero: true, normalUnmount: true,
      loopDetached: true, daemonMountsRemaining: 0, mappingHashesUnchanged: true },
    nativeNegatives: { ...Object.fromEntries(['invalidCertificateRejected','workspaceRejected','assetRejected','arbitraryPathRejected',
      'sourceSubstitutionRejected','corruptMediaNoArtifact','realResultStaleMetadataDiscarded','staleResultNoReadyArtifact',
      'pthreadCreation','pidExhaustionVerified','networkDenied','outsideFilesystemDenied','sealedInputWriteDenied']
      .map(key => [key, true])), namespaceAndProcessClonesDenied: 11, clone3Errno: 1 },
    nativeRecoveryPassed: ['timeout','owner-interruption','cancellation','cgroup-fallback','open-descriptor-retry-idempotency'],
    nativeEvidence: { rawArchiveSha256: 'd'.repeat(64) } });
  const boundArtifact = { executorImage: 'sha256:'+'b'.repeat(64), bundleSha256: 'c'.repeat(64),
    executorSourceFiles: {}, fixtureSha256: 'e'.repeat(64), bundleBytes: 100 };
  it('records source-bound accepted native evidence without authorizing deployment or repeating native prerequisites', () => {
    const result = assessCloudE2e({ ...options, artifact: boundArtifact, nativeEvidence: accepted() });
    expect(result).toMatchObject({ nativeSecurityAccepted: true, deploymentAuthorized: false,
      status: 'PREPARED_NOT_DEPLOYABLE', fullCloudE2eAccepted: false });
    expect(result.prerequisites.some(value => value.includes('Native acceptance of all audited'))).toBe(false);
  });
  it('rejects stale artifacts, missing media/negative/recovery proof and failed cleanup or resource evidence', () => {
    for (const change of [ { executorImage: 'sha256:'+'f'.repeat(64) }, { localPayloadBundleSha256: 'f'.repeat(64) },
      { mediaOperationsPassed: ['FFprobe'] }, { nativeNegatives: {} }, { nativeRecoveryPassed: [] },
      { mediaOperationsPassed: accepted().mediaOperationsPassed.join(',') },
      { nativeCleanup: { ...accepted().nativeCleanup, cleaned: false } },
      { nativeResources: { ...accepted().nativeResources, oomKills: 1 } },
      { nativeResources: { ...accepted().nativeResources, memoryLimits: [536870912] } },
      { nativeResources: { ...accepted().nativeResources, maxMemoryPeakBytes: '182030336' } },
      { controllerFinal: { ...accepted().controllerFinal, state: 'RUNNING' } } ]) {
      expect(() => validateNativeAcceptance({ ...accepted(), ...change }, boundArtifact)).toThrow('NATIVE_ACCEPTANCE_BINDING_REQUIRED');
    }
  });
  it('requires the independently selected receipt checksum before recording native acceptance', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cf-native-receipt-')), file = join(root, 'receipt.json');
    try {
      const bytes = JSON.stringify(accepted()); await writeFile(file, bytes);
      const digest = createHash('sha256').update(bytes).digest('hex');
      expect(await readNativeAcceptance(file, digest, boundArtifact)).toMatchObject({ classification: 'S2D_NATIVE_ACCEPTANCE_PASS' });
      await writeFile(file, bytes+' ');
      await expect(readNativeAcceptance(file, digest, boundArtifact)).rejects.toThrow('CHECKSUM_MISMATCH');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('preserves Qwen3:8B and reports exact outstanding gates without printing secrets', () => {
    const result = assessCloudE2e(options);
    expect(result).toMatchObject({ status: 'PREPARED_NOT_DEPLOYABLE', deploymentAuthorized: false,
      cloudOperations: 0, nativeSecurityAccepted: false, fullCloudE2eAccepted: false,
      historicalImagesCompatibleWithCurrentSecuritySource: false, model: { name: 'qwen3:8b', cloudPerformance: 'UNVERIFIED' } });
    expect(result.missingTlsConfigurationKeys).toContain('MEDIA_BROKER_KEY_FILE');
    expect(JSON.stringify(result)).not.toContain(environment.DATABASE_URL);
    expect(result.prerequisites.some(value => value.includes('all audited media operations'))).toBe(true);
  });
  it('never promotes the historical 4B experiment', () => {
    const experimental = parseStagingEnv(readFileSync('infrastructure/google-staging.qwen3-4b.env.example', 'utf8'));
    expect(() => assessCloudE2e({ ...options, environment: experimental })).toThrow('SELECTED_QWEN8_REQUIRED');
  });
  it.each([{ SEMANTIC_TIMEOUT_MS: '600000' }, { SEMANTIC_BATCH_SIZE: '2' }, { WORKER_CONCURRENCY: '4' },
    { TRANSCRIPTION_MODEL: 'fixture-v1' }])('rejects silent inference/performance changes %j', change => {
    expect(() => assessCloudE2e({ ...options, environment: { ...environment, ...change } })).toThrow();
  });
  it('verifies the existing immutable release evidence', () => {
    expect(() => assessCloudE2e({ ...options, evidenceText: evidenceText+' ' })).toThrow();
  });
  it('requires bounded, speech-bearing real-media fixture metadata', () => {
    expect(() => assessCloudE2e({ ...options, fixture: { ...fixture, probe: { format: { duration: '1' }, streams: [] } } })).toThrow();
    expect(() => assessCloudE2e({ ...options, fixture: { ...fixture, bytes: 1024**3 } })).toThrow();
  });
  it('rejects insecure broker transport instead of using direct execution', () => {
    expect(() => assessCloudE2e({ ...options, environment: { ...environment, MEDIA_BROKER_URL: 'http://public.test',
      MEDIA_BROKER_CA_FILE: 'ca', MEDIA_BROKER_CERT_FILE: 'cert', MEDIA_BROKER_KEY_FILE: 'key' } })).toThrow();
  });
  it('verifies actual artifact bytes and current sources and rejects stale or unsafe manifests', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cf-artifact-readiness-'));
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const sources = { 'source.ts': hash('reviewed') }, manifest = {
      applicationSourceFiles: sources, sourceFiles: sources, executorSourceFiles: sources,
      bundleSha256: hash('bundle'), bundleBytes: 6, imageArchive: { sha256: hash('images'), bytes: 6 } };
    const file = join(root, 'manifest.json');
    try {
      await writeFile(join(root, 'source.ts'), 'reviewed'); await writeFile(join(root, 'acceptance.tar.gz'), 'bundle');
      await writeFile(join(root, 'images.tar'), 'images'); await writeFile(file, JSON.stringify(manifest));
      expect(await verifyCurrentArtifact(file, root)).toEqual(manifest);
      await writeFile(join(root, 'source.ts'), 'stale'); await expect(verifyCurrentArtifact(file, root)).rejects.toThrow('SOURCE_CHANGED');
      await writeFile(join(root, 'source.ts'), 'reviewed'); await writeFile(join(root, 'images.tar'), 'broken');
      await expect(verifyCurrentArtifact(file, root)).rejects.toThrow('INTEGRITY_FAILURE');
      await writeFile(file, JSON.stringify({ ...manifest, sourceFiles: { '../outside': hash('secret') } }));
      await expect(verifyCurrentArtifact(file, root)).rejects.toThrow('SOURCE_INVALID');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
