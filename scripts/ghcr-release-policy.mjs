/* global process, console */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RELEASE_REPOSITORY = 'ragrats1403/clipforge';
export const COMPONENTS = ['web', 'api', 'worker', 'migrate'];
const digest = value => /^sha256:[a-f0-9]{64}$/.test(value ?? '');
const source = value => /^[a-f0-9]{40}$/.test(value ?? '');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeName = value => typeof value === 'string' && /^[a-zA-Z0-9_./-]{1,150}$/.test(value) ? value : null;
const positive = value => Number.isSafeInteger(value) && value > 0;
const booleanEvidence = value => typeof value === 'boolean' ? value : null;

export function associationEvidence(pkg) {
  const propertyState = !Object.hasOwn(pkg, 'repository') ? 'absent' : pkg.repository === null ? 'null' : 'present';
  const r = pkg.repository;
  if (propertyState !== 'present') return { status: 'API_ASSOCIATION_INCONCLUSIVE', propertyState };
  if (!object(r) || r.full_name !== undefined && typeof r.full_name !== 'string' || r.private !== undefined && typeof r.private !== 'boolean') return { status: 'API_ASSOCIATION_INVALID', propertyState };
  const evidence = { propertyState, fullName: safeName(r.full_name), private: typeof r.private === 'boolean' ? r.private : null };
  if (typeof r.full_name === 'string' && r.full_name !== RELEASE_REPOSITORY || r.private === false ||
      r.owner?.login !== undefined && r.owner.login !== 'ragrats1403' || r.name !== undefined && r.name !== 'clipforge') return { ...evidence, status: 'API_ASSOCIATION_MISMATCH' };
  return { ...evidence, status: r.full_name === RELEASE_REPOSITORY && r.private === true ? 'API_ASSOCIATION_VERIFIED' : 'API_ASSOCIATION_INCONCLUSIVE' };
}

function validAutomatedEvidence(image) {
  const component = COMPONENTS.find(c => image.image === `ghcr.io/${RELEASE_REPOSITORY}/clip-${c}`);
  if (!component || image.repository !== RELEASE_REPOSITORY || !source(image.commit) || !digest(image.digest) || !digest(image.platformDigest) ||
      image.platform !== 'linux/amd64' || image.visibility !== 'private' || image.authenticatedDigestPull !== true ||
      image.manifestIntegrityVerified !== true || image.sourceIdentityVerified !== true || !positive(image.localUnpackedBytes) ||
      !positive(image.compressedLayerBytes) || !positive(image.registryReferencedBytes) || image.registryReferencedBytes < image.compressedLayerBytes ||
      !Array.isArray(image.compressedLayers) || image.compressedLayers.length === 0) return false;
  const unique = new Map();
  for (const layer of image.compressedLayers) {
    if (!digest(layer.digest) || !positive(layer.bytes) || unique.has(layer.digest)) return false;
    unique.set(layer.digest, layer.bytes);
  }
  return [...unique.values()].reduce((sum, n) => sum + n, 0) === image.compressedLayerBytes;
}

// A trusted operator's explicit attestation, not an authentication mechanism or a
// cryptographic proof. Never generate approval records automatically from labels.
function manualEvidence(image, review, now) {
  if (review == null) return { status: 'MANUAL_REVIEW_MISSING' };
  const packageName = image.image.replace('ghcr.io/ragrats1403/', '');
  const expectedSettings = `https://github.com/users/ragrats1403/packages/container/${encodeURIComponent(packageName)}/settings`;
  const date = Date.parse(review.reviewedAt);
  if (review.packageName !== packageName || review.digest !== image.digest || review.repository !== RELEASE_REPOSITORY ||
      review.reviewer !== 'ragrats1403' || !Number.isFinite(date) || date > now.getTime() ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(review.reviewedAt ?? '') ||
      review.settingsEvidenceRef !== expectedSettings ||
      typeof review.digestEvidenceRef !== 'string' || !/^https:\/\/github\.com\/ragrats1403\/clipforge\/actions\/runs\/\d+(?:\/artifacts\/\d+)?$/.test(review.digestEvidenceRef)) return { status: 'MANUAL_REVIEW_INVALID' };
  const evidence = { packageName, digest: review.digest, repository: review.repository, reviewer: review.reviewer,
    reviewedAt: review.reviewedAt, settingsEvidenceRef: review.settingsEvidenceRef, digestEvidenceRef: review.digestEvidenceRef,
    decision: review.decision, repositoryLinked: booleanEvidence(review.repositoryLinked), privateVisibilityConfirmed: booleanEvidence(review.privateVisibilityConfirmed),
    inheritedAccessInspected: booleanEvidence(review.inheritedAccessInspected), inheritedAccessEnabled: booleanEvidence(review.inheritedAccessEnabled),
    actionsAccessInspected: booleanEvidence(review.actionsAccessInspected), actionsRepository: safeName(review.actionsRepository), actionsRole: ['read', 'write', 'admin'].includes(review.actionsRole) ? review.actionsRole : null };
  if (review.decision === 'REJECTED') return { status: 'MANUAL_REVIEW_REJECTED', evidence };
  if (review.decision !== 'APPROVED' || review.repositoryLinked !== true || review.privateVisibilityConfirmed !== true ||
      review.inheritedAccessInspected !== true || review.inheritedAccessEnabled !== true || review.actionsAccessInspected !== true ||
      review.actionsRepository !== RELEASE_REPOSITORY || !['read', 'write', 'admin'].includes(review.actionsRole)) return { status: 'MANUAL_REVIEW_INVALID' };
  return { status: 'MANUAL_ASSOCIATION_VERIFIED', evidence };
}

export function assessImageRelease(image, review = null, now = new Date()) {
  const automatedChecks = validAutomatedEvidence(image) ? 'AUTOMATED_CHECKS_PASSED' : 'AUTOMATED_CHECKS_FAILED';
  const rest = image.restAssociation ?? { status: 'API_ASSOCIATION_INCONCLUSIVE', propertyState: 'not_recorded' };
  const manual = manualEvidence(image, review, now);
  const rejected = ['API_ASSOCIATION_MISMATCH', 'API_ASSOCIATION_INVALID'].includes(rest.status) ||
    !['API_ASSOCIATION_VERIFIED', 'API_ASSOCIATION_INCONCLUSIVE'].includes(rest.status) ||
    ['MANUAL_REVIEW_REJECTED', 'MANUAL_REVIEW_INVALID'].includes(manual.status);
  const associationComplete = rest.status === 'API_ASSOCIATION_VERIFIED' || manual.status === 'MANUAL_ASSOCIATION_VERIFIED';
  const acceptanceStatus = automatedChecks !== 'AUTOMATED_CHECKS_PASSED' || rejected ? 'RELEASE_BLOCKED' :
    associationComplete ? 'RELEASE_VERIFIED' : 'ASSOCIATION_REVIEW_PENDING';
  return { publicationStatus: digest(image.digest) ? 'PUBLISHED' : 'PUBLICATION_UNCONFIRMED', automatedChecks,
    restAssociation: rest, manualAssociation: manual, acceptanceStatus };
}

export function assembleReleaseManifest(sourceCommit, images, reviews = [], now = new Date()) {
  if (!source(sourceCommit) || !Array.isArray(images) || !Array.isArray(reviews)) throw new Error('Invalid release inputs');
  const allowed = COMPONENTS.map(c => `ghcr.io/${RELEASE_REPOSITORY}/clip-${c}`);
  if (images.some(i => !allowed.includes(i.image) || i.commit !== sourceCommit) || new Set(images.map(i => i.image)).size !== images.length) throw new Error('Wrong/duplicate release image or source');
  const reviewKeys = reviews.map(r => `${r.packageName}@${r.digest}`);
  if (new Set(reviewKeys).size !== reviewKeys.length || reviews.some(r => !images.some(i => `${r.packageName}@${r.digest}` === `${i.image.replace('ghcr.io/ragrats1403/', '')}@${i.digest}`))) throw new Error('Wrong/duplicate manual review target');
  const records = allowed.map(image => {
    const value = images.find(i => i.image === image);
    if (!value) return { image, acceptanceStatus: 'MISSING_EVIDENCE', publicationStatus: 'PUBLICATION_UNCONFIRMED' };
    const review = reviews.find(r => r.packageName === image.replace('ghcr.io/ragrats1403/', '') && r.digest === value.digest);
    return { ...value, release: assessImageRelease(value, review, now) };
  });
  return { releaseSchemaVersion: 1, sourceCommit, repository: RELEASE_REPOSITORY, images: records,
    acceptanceStatus: records.every(r => r.release?.acceptanceStatus === 'RELEASE_VERIFIED') ? 'RELEASE_VERIFIED' : 'RELEASE_INCOMPLETE' };
}

// Version 2 separates assembled release identity from independently verified image revisions.
// Every mixed-release image needs an explicit digest-bound operator review.
export function assembleMixedReleaseManifest(releaseVersion, images, reviews = [], now = new Date()) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(releaseVersion ?? '') || !Array.isArray(images) || !Array.isArray(reviews)) throw Error('Invalid mixed release inputs');
  const allowed = COMPONENTS.map(c => `ghcr.io/${RELEASE_REPOSITORY}/clip-${c}`);
  if (images.some(i => !allowed.includes(i.image) || !source(i.commit)) || new Set(images.map(i => i.image)).size !== images.length) throw Error('Wrong/duplicate mixed image or revision');
  const keys = reviews.map(r => `${r.packageName}@${r.digest}`);
  if (new Set(keys).size !== keys.length || reviews.some(r => !images.some(i => `${r.packageName}@${r.digest}` === `${i.image.replace('ghcr.io/ragrats1403/', '')}@${i.digest}`))) throw Error('Wrong/duplicate manual review target');
  const records = allowed.map(image => {
    const value = images.find(i => i.image === image);
    if (!value) return {image, acceptanceStatus:'MISSING_EVIDENCE'};
    const review = reviews.find(r => r.packageName === image.replace('ghcr.io/ragrats1403/', '') && r.digest === value.digest);
    const release = assessImageRelease(value, review, now);
    if (release.manualAssociation.status !== 'MANUAL_ASSOCIATION_VERIFIED' && release.acceptanceStatus === 'RELEASE_VERIFIED') release.acceptanceStatus = 'ASSOCIATION_REVIEW_PENDING';
    return {...value, release};
  });
  return {releaseSchemaVersion:2, releaseVersion, repository:RELEASE_REPOSITORY, images:records,
    acceptanceStatus:records.every(r => r.release?.acceptanceStatus === 'RELEASE_VERIFIED')?'RELEASE_VERIFIED':'RELEASE_INCOMPLETE'};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command, value, directory = '.', reviewPath] = process.argv.slice(2);
    if (command === 'check-image') {
      const image = JSON.parse(await readFile(value, 'utf8'));
      const result = assessImageRelease(image);
      console.log(`Image release acceptance: ${result.acceptanceStatus}`);
      if (result.acceptanceStatus !== 'RELEASE_VERIFIED') process.exitCode = 1;
    } else if (command === 'assemble' || command === 'assemble-mixed') {
      const images = [];
      for (const component of COMPONENTS) {
        try { images.push(JSON.parse(await readFile(resolve(directory, `release-${component}.json`), 'utf8'))); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      const reviews = reviewPath ? JSON.parse(await readFile(reviewPath, 'utf8')) : [];
      const result = command==='assemble-mixed'?assembleMixedReleaseManifest(value,images,reviews):assembleReleaseManifest(value, images, reviews);
      await writeFile(resolve(directory, 'release-manifest.json'), `${JSON.stringify(result, null, 2)}\n`);
      console.log(`Four-image release acceptance: ${result.acceptanceStatus}`);
      if (result.acceptanceStatus !== 'RELEASE_VERIFIED') process.exitCode = 1;
    } else throw new Error('Unsupported command');
  } catch { console.error('Release policy could not validate supplied evidence'); process.exitCode = 1; }
}
