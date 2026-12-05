// Pure offline preparation: no shell, network, deployment or cloud API calls.
import { createHash } from 'node:crypto';
import process from 'node:process';
import console from 'node:console';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, isAbsolute } from 'node:path';
import { URL, pathToFileURL } from 'node:url';
import { parseStagingEnv, validateStagingEnvironment, validateStagingRelease } from './validate-staging-release.mjs';
import { validateStagingModelProfile } from './staging-model-profile.mjs';

// Current application archive is independent from historical rollback registry locks.
export async function verifyApplicationRelease(lockFile, imageFile, expectedSha256) {
  const bytes = await readFile(lockFile);
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? '') || createHash('sha256').update(bytes).digest('hex') !== expectedSha256)
    throw Error('APPLICATION_RELEASE_CHECKSUM_MISMATCH');
  const release = JSON.parse(bytes);
  if (release.status !== 'OFFLINE_IMAGES_VERIFIED_NOT_DEPLOYED' || release.platform !== 'linux/amd64' ||
      release.deploymentAuthorized !== false || release.migrationSqlCount !== 24 || release.migrationSourceParity !== true ||
      release.sourceProjection?.different?.length !== 0 || release.sourceProjection?.missing?.length !== 0 ||
      !(release.sourceProjection?.checked > 0) || !(release.archive?.blobsVerified > 0) ||
      !['api','worker','web','migrate'].every(role => /^sha256:[a-f0-9]{64}$/.test(release.images?.[role]?.image ?? '') &&
        /^[a-f0-9]{40}$/.test(release.images[role].sourceRevision ?? '') &&
        /^sha256:[a-f0-9]{64}$/.test(release.images[role].manifestDigest ?? '')))
    throw Error('VERIFIED_APPLICATION_RELEASE_REQUIRED');
  const hash = createHash('sha256'); let count = 0;
  for await (const chunk of createReadStream(imageFile)) { hash.update(chunk); count += chunk.length; }
  if (hash.digest('hex') !== release.archive.sha256 || count !== release.archive.bytes)
    throw Error('APPLICATION_ARCHIVE_INTEGRITY_FAILURE');
  return release;
}

export async function verifyCurrentArtifact(manifestFile, sourceRoot = process.cwd()) {
  const artifact = JSON.parse(await readFile(manifestFile, 'utf8'));
  const hashFile = async file => { const hash = createHash('sha256'); let bytes = 0;
    for await (const chunk of createReadStream(file)) { hash.update(chunk); bytes += chunk.length; }
    return { sha256: hash.digest('hex'), bytes }; };
  for (const group of ['applicationSourceFiles', 'sourceFiles', 'executorSourceFiles']) {
    const entries = Object.entries(artifact[group] ?? {});
    if (!entries.length) throw Error('CURRENT_SOURCE_BOUND_ARTIFACT_REQUIRED');
    for (const [name, expected] of entries) {
      if (isAbsolute(name) || name.includes('\\') || name.split('/').some(part => !part || part === '.' || part === '..') ||
          !/^[a-f0-9]{64}$/.test(expected)) throw Error('ARTIFACT_SOURCE_INVALID');
      if ((await hashFile(resolve(sourceRoot, name))).sha256 !== expected) throw Error('ARTIFACT_SOURCE_CHANGED');
    }
  }
  const bundle = await hashFile(resolve(dirname(manifestFile), 'acceptance.tar.gz'));
  const images = await hashFile(resolve(dirname(manifestFile), 'images.tar'));
  if (bundle.sha256 !== artifact.bundleSha256 || bundle.bytes !== artifact.bundleBytes ||
      images.sha256 !== artifact.imageArchive?.sha256 || images.bytes !== artifact.imageArchive?.bytes)
    throw Error('ARTIFACT_INTEGRITY_FAILURE');
  return artifact;
}

export async function readNativeAcceptance(file, expectedSha256, artifact) {
  const bytes = await readFile(file);
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? '') ||
      createHash('sha256').update(bytes).digest('hex') !== expectedSha256)
    throw Error('NATIVE_EVIDENCE_CHECKSUM_MISMATCH');
  const evidence = JSON.parse(bytes);
  validateNativeAcceptance(evidence, artifact);
  return evidence;
}

export function validateNativeAcceptance(evidence, artifact) {
  const resources = evidence?.nativeResources, final = evidence?.controllerFinal, cleanup = evidence?.nativeCleanup;
  const operations = ['FFprobe','audio','audio-window','url-import-probe','proxy','thumbnail','clip','reframe-frame',
    'composition','enhanced-composition','clip-edit'];
  if (!artifact || evidence?.classification !== 'S2D_NATIVE_ACCEPTANCE_PASS' ||
      evidence.executorImage !== artifact.executorImage || evidence.localPayloadBundleSha256 !== artifact.bundleSha256 ||
      final?.state !== 'TERMINATED' || final.runtimeAccepted !== true || final.lifecycleAccepted !== true ||
      final.verifier?.verificationPassed !== true || final.startCount !== 1 ||
      !Array.isArray(evidence.mediaOperationsPassed) || !operations.every(value => evidence.mediaOperationsPassed.includes(value)) ||
      !Number.isSafeInteger(resources?.executorsSampled) || resources.executorsSampled < 1 ||
      resources.memoryLimits?.length !== 1 || resources.memoryLimits[0] !== 268435456 ||
      resources.pidLimits?.length !== 1 || resources.pidLimits[0] !== 16 ||
      !Number.isSafeInteger(resources.maxMemoryPeakBytes) || !(resources.maxMemoryPeakBytes > 0 && resources.maxMemoryPeakBytes < 268435456) ||
      resources.oomKills !== 0 || resources.samplerStopped !== true || resources.samplerErrors?.length !== 0 ||
      cleanup?.cleaned !== true || cleanup.errors?.length !== 0 || cleanup.allVerifiedQuotaCountersZero !== true ||
      cleanup.normalUnmount !== true || cleanup.loopDetached !== true || cleanup.daemonMountsRemaining !== 0 ||
      cleanup.mappingHashesUnchanged !== true ||
      !['invalidCertificateRejected','workspaceRejected','assetRejected','arbitraryPathRejected','sourceSubstitutionRejected',
        'corruptMediaNoArtifact','realResultStaleMetadataDiscarded','staleResultNoReadyArtifact','pthreadCreation',
        'pidExhaustionVerified','networkDenied','outsideFilesystemDenied','sealedInputWriteDenied']
        .every(key => evidence.nativeNegatives?.[key] === true) ||
      evidence.nativeNegatives.namespaceAndProcessClonesDenied !== 11 || evidence.nativeNegatives.clone3Errno !== 1 ||
      !Array.isArray(evidence.nativeRecoveryPassed) || !['timeout','owner-interruption','cancellation','cgroup-fallback','open-descriptor-retry-idempotency']
        .every(value => evidence.nativeRecoveryPassed?.includes(value)) ||
      !/^[a-f0-9]{64}$/.test(evidence.nativeEvidence?.rawArchiveSha256 ?? ''))
    throw Error('NATIVE_ACCEPTANCE_BINDING_REQUIRED');
  return true;
}

export function assessCloudE2e({ environment, fixture, release, evidenceText, artifact, nativeEvidence }) {
  if (environment.CLOUD_MODEL_PROFILE !== 'qwen3-8b-baseline' || environment.SEMANTIC_MODEL !== 'qwen3:8b')
    throw Error('SELECTED_QWEN8_REQUIRED');
  const model = validateStagingModelProfile(environment);
  if (environment.TRANSCRIPTION_MODEL !== 'Systran/faster-whisper-base.en' ||
      environment.TRANSCRIPTION_PROVIDER !== 'whisper-http' || environment.SEMANTIC_TIMEOUT_MS !== '180000' ||
      environment.SEMANTIC_BATCH_SIZE !== '8' || environment.WORKER_CONCURRENCY !== '1')
    throw Error('REVIEWED_INFERENCE_CONFIGURATION_REQUIRED');
  if (!fixture || !/^[a-f0-9]{64}$/.test(fixture.sha256 ?? '') || !Number.isSafeInteger(fixture.bytes) ||
      fixture.bytes <= 0 || fixture.bytes > 128*1024*1024 ||
      !(Number(fixture.probe?.format?.duration) > 0) || Number(fixture.probe.format.duration) > 180 ||
      !fixture.probe.streams?.some(stream => stream.codec_type === 'audio') ||
      !fixture.probe.streams?.some(stream => stream.codec_type === 'video')) throw Error('VERIFIED_REAL_MEDIA_FIXTURE_REQUIRED');
  const priorRelease = validateStagingRelease(release, evidenceText);
  let runtimeConfigurationValidated = false;
  try { validateStagingEnvironment(environment); runtimeConfigurationValidated = true; } catch { /* Report prerequisites, never secret values. */ }
  const missingTls = ['MEDIA_BROKER_URL','MEDIA_BROKER_CA_FILE','MEDIA_BROKER_CERT_FILE','MEDIA_BROKER_KEY_FILE']
    .filter(key => !environment[key]);
  if (!missingTls.length) {
    const endpoint = new URL(environment.MEDIA_BROKER_URL);
    if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'media-broker.internal' || endpoint.port !== '19443' ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/')
      throw Error('PRIVATE_MEDIA_BROKER_CONFIGURATION_REQUIRED');
  }
  if (artifact && (!/^[a-f0-9]{64}$/.test(artifact.bundleSha256 ?? '') || !artifact.executorSourceFiles ||
      artifact.fixtureSha256 === undefined || !Number.isSafeInteger(artifact.bundleBytes)))
    throw Error('CURRENT_SOURCE_BOUND_ARTIFACT_REQUIRED');
  const nativeSecurityAccepted = nativeEvidence === undefined ? false : validateNativeAcceptance(nativeEvidence, artifact);
  return {
    status: 'PREPARED_NOT_DEPLOYABLE', deploymentAuthorized: false, cloudOperations: 0,
    nativeSecurityAccepted, fullCloudE2eAccepted: false, runtimeConfigurationValidated,
    cloudTargetDriverValidated: false,
    model: { name: model.model, digest: model.digest, quantization: model.quantization,
      memoryBytes: model.memoryBytes, cloudPerformance: 'UNVERIFIED' },
    transcription: { model: environment.TRANSCRIPTION_MODEL, cloudPerformance: 'UNVERIFIED' },
    fixture: { sha256: fixture.sha256, bytes: fixture.bytes, durationSeconds: Number(fixture.probe.format.duration) },
    historicalRelease: priorRelease, historicalImagesCompatibleWithCurrentSecuritySource: false,
    currentArtifactManifestSupplied: Boolean(artifact), missingTlsConfigurationKeys: missingTls,
    prerequisites: [
      ...(nativeSecurityAccepted ? [] : [
      'Native lifecycle, quota-zero/reuse, watchdog/cgroup and authenticated media acceptance',
      'Native acceptance of all audited media operations, including composition/reframe/edits; local implementation is not target security evidence',
      ]),
      'Current Web/API/Worker security release review plus executor and host artifacts; preserve old rollback locks',
      'Operator-owned TLS files, exact leaf pins/SAN, inspected worker UID access and private host reachability',
      'Source-bound images/manifests and all database migrations verified before any deployment',
      'Target-bound cloud E2E driver/configuration; existing local-staging identity/container guards must not be bypassed',
      'Separate deployment/full-cloud-E2E authorization, runtime/cost bound and independent STOP',
      'Real inference telemetry and bounded failure capture without model substitution or hidden timeout increases',
    ],
  };
}

async function main() {
  const args = process.argv.slice(2), option = (key, fallback) => { const index = args.indexOf(key); return index < 0 ? fallback : args[index+1]; };
  const envFile = option('--env-file', 'infrastructure/google-staging.env.example');
  const fixtureFile = option('--fixture-manifest'), fixtureMedia = option('--fixture-file'), receiptFile = option('--receipt');
  if (!fixtureFile || !fixtureMedia || !receiptFile) throw Error('EXPLICIT_FIXTURE_MANIFEST_AND_RECEIPT_REQUIRED');
  const fixture = JSON.parse(await readFile(fixtureFile, 'utf8')), bytes = await readFile(fixtureMedia);
  if (bytes.length !== fixture.bytes || createHash('sha256').update(bytes).digest('hex') !== fixture.sha256)
    throw Error('FIXTURE_INTEGRITY_FAILURE');
  const lockFile = 'infrastructure/releases/private-mail-api-worker.lock.json';
  const lockText = await readFile(lockFile, 'utf8'), release = JSON.parse(lockText);
  const evidenceFile = release.evidenceFile ?? 'infrastructure/releases/private-mail-api-worker.evidence.json';
  const artifactFile = option('--artifact-manifest');
  const artifact = artifactFile ? await verifyCurrentArtifact(artifactFile) : undefined;
  const nativeFile = option('--native-evidence'), nativeHash = option('--native-evidence-sha256');
  if (Boolean(nativeFile) !== Boolean(nativeHash)) throw Error('EXPLICIT_NATIVE_EVIDENCE_HASH_REQUIRED');
  const nativeEvidence = nativeFile ? await readNativeAcceptance(nativeFile, nativeHash, artifact) : undefined;
  const result = assessCloudE2e({ environment: parseStagingEnv(await readFile(envFile, 'utf8')),
    fixture, release,
    evidenceText: await readFile(evidenceFile, 'utf8'),
    ...(artifact ? { artifact } : {}), ...(nativeEvidence ? { nativeEvidence } : {}) });
  if (nativeEvidence) result.nativeEvidenceSha256 = nativeHash;
  const appFile = option('--application-release'), appImages = option('--application-images'), appHash = option('--application-release-sha256');
  if ([appFile,appImages,appHash].some(Boolean) && ![appFile,appImages,appHash].every(Boolean))
    throw Error('EXPLICIT_APPLICATION_RELEASE_BINDING_REQUIRED');
  if (appFile) {
    const application = await verifyApplicationRelease(appFile,appImages,appHash);
    result.currentApplicationRelease = { verified: true, lockSha256: appHash, images: application.images,
      archiveSha256: application.archive.sha256, deployed: false };
  }
  result.releaseLockSha256 = createHash('sha256').update(lockText).digest('hex');
  result.fixtureBytesVerified = true;
  result.currentArtifactBytesAndSourcesVerified = Boolean(artifactFile);
  await writeFile(receiptFile, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, deploymentAuthorized: false, cloudOperations: 0 }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(() => { console.error('CLOUD_E2E_PREPARATION_FAILED'); process.exitCode = 1; });
