import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { associationEvidence, assessImageRelease, assembleReleaseManifest, COMPONENTS } from '../../scripts/ghcr-release-policy.mjs';

const repository = 'ragrats1403/clipforge', sha = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
const now = new Date('2026-10-23T00:00:00Z');
function image(component = 'web') {
  return { image: `ghcr.io/${repository}/clip-${component}`, commit: sha, repository, digest,
    platformDigest: `sha256:${'c'.repeat(64)}`, platform: 'linux/amd64', visibility: 'private', authenticatedDigestPull: true,
    manifestIntegrityVerified: true, sourceIdentityVerified: true, compressedLayerBytes: 100, registryReferencedBytes: 120,
    localUnpackedBytes: 300, compressedLayers: [{ digest: `sha256:${'d'.repeat(64)}`, bytes: 100 }],
    restAssociation: { status: 'API_ASSOCIATION_INCONCLUSIVE', propertyState: 'absent' } };
}
function review(component = 'web') {
  const packageName = `clipforge/clip-${component}`;
  return { packageName, digest, repository, reviewer: 'ragrats1403', reviewedAt: '2026-10-22T23:00:00Z', decision: 'APPROVED',
    repositoryLinked: true, privateVisibilityConfirmed: true, inheritedAccessInspected: true, inheritedAccessEnabled: true,
    actionsAccessInspected: true, actionsRepository: repository, actionsRole: 'admin',
    settingsEvidenceRef: `https://github.com/users/ragrats1403/packages/container/${encodeURIComponent(packageName)}/settings`,
    digestEvidenceRef: 'https://github.com/ragrats1403/clipforge/actions/runs/123/artifacts/456' };
}

describe('GHCR release policy — synthetic evidence, no real approval', () => {
  it('verifies a complete correct private REST association', () => {
    const i = image(); i.restAssociation = associationEvidence({ repository: { full_name: repository, private: true } });
    expect(assessImageRelease(i, null, now).acceptanceStatus).toBe('RELEASE_VERIFIED');
  });
  it.each([{ }, { repository: null }, { repository: { full_name: repository } }])('preserves API association inconclusive: %j', pkg => {
    const i = image(); i.restAssociation = associationEvidence(pkg);
    const result = assessImageRelease(i, null, now);
    expect(result.restAssociation.status).toBe('API_ASSOCIATION_INCONCLUSIVE');
    expect(result.automatedChecks).toBe('AUTOMATED_CHECKS_PASSED');
    expect(result.publicationStatus).toBe('PUBLISHED'); expect(result.acceptanceStatus).toBe('ASSOCIATION_REVIEW_PENDING');
  });
  it.each([
    { repository: { full_name: 'other/repo', private: true } }, { repository: { full_name: repository, private: false } },
    { repository: 'invalid' }, { repository: { full_name: repository, private: 'true' } }
  ])('manual approval cannot override wrong/malformed association: %j', pkg => {
    const i = image(); i.restAssociation = associationEvidence(pkg);
    expect(assessImageRelease(i, review(), now).acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it('accepts exact-digest trusted manual evidence, retaining REST inconclusive', () => {
    const result = assessImageRelease(image(), review(), now);
    expect(result.acceptanceStatus).toBe('RELEASE_VERIFIED'); expect(result.restAssociation.status).toBe('API_ASSOCIATION_INCONCLUSIVE');
    expect(result.manualAssociation.status).toBe('MANUAL_ASSOCIATION_VERIFIED');
    expect(result.manualAssociation.evidence).toMatchObject({ reviewer: 'ragrats1403', reviewedAt: review().reviewedAt, digest });
  });
  it('rejected review blocks even a correct REST association', () => {
    const i = image(); i.restAssociation = associationEvidence({ repository: { full_name: repository, private: true } });
    expect(assessImageRelease(i, { ...review(), decision: 'REJECTED' }, now).acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it.each([
    { packageName: 'clipforge/clip-api' }, { digest: `sha256:${'e'.repeat(64)}` }, { repository: 'other/repo' }, { reviewer: 'someone' },
    { reviewedAt: '2026-10-24T00:00:00Z' }, { reviewedAt: 'invalid' }, { settingsEvidenceRef: 'https://example.com' },
    { digestEvidenceRef: 'https://github.com/other/repo/actions/runs/1' }, { repositoryLinked: false }, { privateVisibilityConfirmed: false },
    { inheritedAccessInspected: false }, { inheritedAccessEnabled: false }, { actionsAccessInspected: false },
    { actionsRepository: 'other/repo' }, { actionsRole: 'none' }
  ])('rejects unbound or incomplete manual review: %j', override => {
    expect(assessImageRelease(image(), { ...review(), ...override }, now).acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it.each([
    { visibility: 'public' }, { digest: 'invalid' }, { authenticatedDigestPull: false }, { platform: undefined }, { platform: 'linux/arm64' },
    { sourceIdentityVerified: false }, { manifestIntegrityVerified: false }, { compressedLayers: [] }, { compressedLayerBytes: 99 },
    { registryReferencedBytes: 99 }, { localUnpackedBytes: undefined }, { platformDigest: 'invalid' }, { commit: 'main' }
  ])('manual review cannot override failed/incomplete automated evidence: %j', override => {
    const result = assessImageRelease({ ...image(), ...override }, review(), now);
    expect(result.automatedChecks).toBe('AUTOMATED_CHECKS_FAILED'); expect(result.acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it('cannot silently approve duplicate or invalid compressed layer accounting', () => {
    const i = image(); i.compressedLayers.push(i.compressedLayers[0]);
    expect(assessImageRelease(i, review(), now).acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it('requires all four independent images and reviews', () => {
    const images = COMPONENTS.map(image), reviews = COMPONENTS.map(review);
    expect(assembleReleaseManifest(sha, images, reviews, now).acceptanceStatus).toBe('RELEASE_VERIFIED');
    expect(assembleReleaseManifest(sha, images, [], now).acceptanceStatus).toBe('RELEASE_INCOMPLETE');
    expect(assembleReleaseManifest(sha, [images[0]], [reviews[0]], now).images.filter(i => i.acceptanceStatus === 'MISSING_EVIDENCE')).toHaveLength(3);
    expect(assembleReleaseManifest(sha, images.slice(1), reviews.slice(1), now).acceptanceStatus).toBe('RELEASE_INCOMPLETE');
  });
  it('refuses cross-source, extra image and duplicate evidence', () => {
    expect(() => assembleReleaseManifest('main', [], [], now)).toThrow();
    expect(() => assembleReleaseManifest(sha, [image(), image()], [], now)).toThrow();
    expect(() => assembleReleaseManifest(sha, [{ ...image(), commit: 'f'.repeat(40) }], [], now)).toThrow();
    expect(() => assembleReleaseManifest(sha, [image('unknown')], [], now)).toThrow();
    expect(() => assembleReleaseManifest(sha, [image()], [review(), review()], now)).toThrow();
    expect(() => assembleReleaseManifest(sha, [image()], [review('api')], now)).toThrow();
  });
  it('rejected-review evidence never echoes arbitrary metadata fields', () => {
    const result = assessImageRelease(image(), { ...review(), decision: 'REJECTED', repositoryLinked: 'sensitive-fixture-value', actionsRole: 'sensitive-fixture-value' }, now);
    expect(JSON.stringify(result)).not.toContain('sensitive-fixture-value');
    expect(result.acceptanceStatus).toBe('RELEASE_BLOCKED');
  });
  it('CLI blocks a pending per-image release but accepts complete REST evidence', async () => {
    const root = await mkdtemp(join(tmpdir(), 'clip-release-policy-'));
    try {
      const path = join(root, 'release-web.json'), i = image();
      await writeFile(path, JSON.stringify(i));
      const run = () => spawnSync(process.execPath, [resolve('scripts/ghcr-release-policy.mjs'), 'check-image', path], { encoding: 'utf8' });
      expect(run()).toMatchObject({ status: 1, stdout: expect.stringContaining('ASSOCIATION_REVIEW_PENDING') });
      i.restAssociation = associationEvidence({ repository: { full_name: repository, private: true } });
      await writeFile(path, JSON.stringify(i));
      expect(run()).toMatchObject({ status: 0, stdout: expect.stringContaining('RELEASE_VERIFIED') });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('CLI writes a four-image incomplete manifest without inventing missing images', async () => {
    const root = await mkdtemp(join(tmpdir(), 'clip-release-manifest-'));
    try {
      await writeFile(join(root, 'release-web.json'), JSON.stringify(image()));
      const result = spawnSync(process.execPath, [resolve('scripts/ghcr-release-policy.mjs'), 'assemble', sha, root], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      const manifest = JSON.parse(await readFile(join(root, 'release-manifest.json'), 'utf8'));
      expect(manifest.acceptanceStatus).toBe('RELEASE_INCOMPLETE'); expect(manifest.images).toHaveLength(4);
      expect(manifest.images[0].release.acceptanceStatus).toBe('ASSOCIATION_REVIEW_PENDING');
      expect(manifest.images.slice(1).every(i => i.acceptanceStatus === 'MISSING_EVIDENCE')).toBe(true);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
