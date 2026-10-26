import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { verifyPublishedImage, verifyRegistryImage } from '../../scripts/verify-ghcr-image.mjs';

const digestOf = (body: string) => `sha256:${createHash('sha256').update(body).digest('hex')}`;
const indexType = 'application/vnd.oci.image.index.v1+json';
const manifestType = 'application/vnd.oci.image.manifest.v1+json';
const descriptor = (name: string, size: number, mediaType = 'application/vnd.oci.image.layer.v1.tar+gzip') => ({ digest: digestOf(name), size, mediaType });

function fixture(component = 'web', direct = false) {
  const repository = 'ragrats1403/clipforge', sha = 'a'.repeat(40);
  const image = `ghcr.io/${repository}/clip-${component}`;
  const config = descriptor('config', 31, 'application/vnd.oci.image.config.v1+json');
  const layer = descriptor('layer', 100);
  const manifest = { schemaVersion: 2, mediaType: manifestType, config, layers: [layer, layer] };
  const raw = JSON.stringify(manifest), platformDigest = digestOf(raw);
  const attestation = JSON.stringify({ schemaVersion: 2, mediaType: manifestType, config: descriptor('attestation-config', 9), layers: [descriptor('attestation', 11, 'application/vnd.in-toto+json')] });
  const root = { schemaVersion: 2, mediaType: indexType, manifests: [
    { mediaType: manifestType, digest: platformDigest, size: Buffer.byteLength(raw), platform: { os: 'linux', architecture: 'amd64' } },
    { mediaType: manifestType, digest: digestOf(attestation), size: Buffer.byteLength(attestation), platform: { os: 'unknown', architecture: 'unknown' }, annotations: { 'vnd.docker.reference.type': 'attestation-manifest' } }
  ] };
  const rootRaw = direct ? raw : JSON.stringify(root), digest = digestOf(rootRaw);
  const input = { repository, sha, component, image, digest, token: 'disposable-test-token', actor: 'ragrats1403' };
  const pkg = { name: `clipforge/clip-${component}`, package_type: 'container', visibility: 'private', owner: { login: 'ragrats1403' }, repository: { full_name: repository, private: true } };
  const local = { Id: config.digest, RepoDigests: [`${image}@${digest}`], Os: 'linux', Architecture: 'amd64', Size: 5000, Config: { Labels: { 'org.opencontainers.image.revision': sha, 'org.opencontainers.image.source': `https://github.com/${repository}` } } };
  const responses = new Map<string, { body: string; status?: number; headers?: Record<string, string> }>([
    [`https://api.github.com/repos/${repository}`, { body: JSON.stringify({ full_name: repository, private: true }) }],
    [`https://api.github.com/users/ragrats1403/packages/container/${encodeURIComponent(pkg.name)}`, { body: JSON.stringify(pkg) }],
    [`https://ghcr.io/token?service=ghcr.io&scope=repository%3Aragrats1403%2Fclipforge%2Fclip-${component}%3Apull`, { body: JSON.stringify({ token: 'disposable-registry-bearer' }) }],
    [`https://ghcr.io/v2/${repository}/clip-${component}/manifests/${digest}`, { body: rootRaw, headers: { 'docker-content-digest': digest } }],
    [`https://ghcr.io/v2/${repository}/clip-${component}/manifests/${sha}`, { body: rootRaw }],
    [`https://ghcr.io/v2/${repository}/clip-${component}/manifests/${platformDigest}`, { body: raw }],
    [`https://ghcr.io/v2/${repository}/clip-${component}/manifests/${digestOf(attestation)}`, { body: attestation }]
  ]);
  const request = vi.fn(async (url: string, options: { headers: Record<string, string>; redirect: string; signal: AbortSignal }) => {
    expect(options.redirect).toBe('error'); expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.headers.Authorization).toBeTruthy();
    const response = responses.get(url); if (!response) throw new Error('Unexpected external request');
    return new Response(response.body, { status: response.status ?? 200, headers: response.headers });
  });
  const runDocker = vi.fn(async (args: string[]) => args[0] === 'pull' ? '' : JSON.stringify([local]));
  const setPackage = (override: object) => responses.set([...responses.keys()][1], { body: JSON.stringify({ ...pkg, ...override }) });
  return { input, request, runDocker, responses, local, setPackage, pkg, manifest, raw, root, rootRaw, platformDigest, attestation };
}

describe('GHCR verification — mocked provider, never a real registry test', () => {
  it('registry-only evidence reuses digest/pull checks without asserting package privacy', async () => {
    const f = fixture(), observed = vi.fn(); f.setPackage({ repository: null });
    const result = await verifyRegistryImage(f.input, { ...f, onRegistryEvidence: observed });
    expect(result.authenticatedDigestPull).toBe(true); expect(result).not.toHaveProperty('visibility');
    expect(result.compressedLayers).toEqual([{ digest: f.manifest.layers[0].digest, bytes: 100 }]);
    expect(observed).toHaveBeenCalledWith(expect.objectContaining({ compressedLayerBytes: 100 }));
    expect(f.request.mock.calls.some(([url]) => url.startsWith('https://api.github.com/'))).toBe(false);
  });
  it('registry-only evidence cannot accept digest mismatch', async () => {
    const f = fixture(), observed = vi.fn();
    f.responses.set([...f.responses.keys()][3], { body: `${f.rootRaw} ` });
    await expect(verifyRegistryImage(f.input, { ...f, onRegistryEvidence: observed })).rejects.toThrow('digest mismatch');
    expect(observed).not.toHaveBeenCalled(); expect(f.runDocker).not.toHaveBeenCalled();
  });
  it('publishing cannot promote inconclusive association through dependency flags', async () => {
    const f = fixture(); f.setPackage({ repository: null });
    const result = await verifyPublishedImage(f.input, { ...f, enforcePrivacy: false });
    expect(result.release.acceptanceStatus).toBe('ASSOCIATION_REVIEW_PENDING');
    expect(result.restAssociation.status).toBe('API_ASSOCIATION_INCONCLUSIVE');
  });
  it.each(['web', 'api', 'worker', 'migrate'])('authenticates and verifies the immutable %s image', async component => {
    const f = fixture(component); const result = await verifyPublishedImage(f.input, f);
    expect(f.runDocker.mock.calls[0][0]).toEqual(['pull', '--platform', 'linux/amd64', `${f.input.image}@${f.input.digest}`]);
    expect(f.runDocker.mock.calls[1][0]).toEqual(['image', 'inspect', `${f.input.image}@${f.input.digest}`]);
    expect(result.authenticatedDigestPull).toBe(true); expect(result.visibility).toBe('private');
    expect(result.platformDigest).toBe(f.platformDigest);
    expect(result.compressedLayerBytes).toBe(100); // Shared compressed layer counted once, not unpacked Size.
    expect(result.localUnpackedBytes).toBe(5000);
    expect(result.registryReferencedBytes).toBe(Buffer.byteLength(f.rootRaw) + Buffer.byteLength(f.raw) + Buffer.byteLength(f.attestation) + 31 + 100 + 9 + 11);
    expect(JSON.stringify(result)).not.toMatch(/disposable-test-token|disposable-registry-bearer/);
    expect(f.request.mock.calls.filter(([url]) => url.startsWith('https://api.github.com/repos/'))).toHaveLength(2);
  });
  it('supports a direct platform manifest', async () => {
    const f = fixture('api', true); const result = await verifyPublishedImage(f.input, f);
    expect(result.platformDigest).toBe(f.input.digest); expect(result.compressedLayerBytes).toBe(100);
  });
  it.each(['index', 'platform'])('supports a containerd %s image ID only within the verified content graph', async kind => {
    const f = fixture(); f.local.Id = kind === 'index' ? f.input.digest : f.platformDigest;
    await expect(verifyPublishedImage(f.input, f)).resolves.toMatchObject({ authenticatedDigestPull: true });
  });
  it.each([
    { repository: 'outsider/clipforge' }, { component: 'unexpected' }, { sha: 'main' },
    { digest: '' }, { digest: 'sha256:invalid' }, { image: 'ghcr.io/other/image' }, { token: '' }, { actor: 'outsider' }
  ])('refuses invalid configuration before network access: %j', async override => {
    const f = fixture(); await expect(verifyPublishedImage({ ...f.input, ...override }, f)).rejects.toThrow(); expect(f.request).not.toHaveBeenCalled();
  });
  it.each([
    { visibility: 'public' }, { visibility: 'internal' }, { name: 'other' },
    { owner: { login: 'outsider' } }, { package_type: 'npm' },
    { repository: { full_name: 'outsider/clipforge', private: true } },
    { repository: { full_name: 'ragrats1403/clipforge', private: false } }
  ])('rejects wrong/public package metadata: %j', async override => {
    const f = fixture(); f.setPackage(override);
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow(); expect(f.runDocker).not.toHaveBeenCalled();
  });
  it('rejects a public source repository', async () => {
    const f = fixture(); f.responses.set([...f.responses.keys()][0], { body: JSON.stringify({ full_name: f.input.repository, private: false }) });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('private');
  });
  it.each([
    { repository: undefined }, { repository: null }, { repository: {} },
    { repository: { private: true } },
    { repository: { full_name: 'ragrats1403/clipforge' } }
  ])('keeps missing association pending while enforcing automated pull checks: %j', async override => {
    const f = fixture(); f.setPackage(override);
    const result = await verifyPublishedImage(f.input, f);
    expect(result.restAssociation.status).toBe('API_ASSOCIATION_INCONCLUSIVE');
    expect(result.release.acceptanceStatus).toBe('ASSOCIATION_REVIEW_PENDING');
    expect(result.authenticatedDigestPull).toBe(true);
  });
  it('distinguishes an explicitly wrong repository from missing evidence', async () => {
    const f = fixture(); f.setPackage({ repository: { full_name: 'outsider/clipforge', private: true } });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('identity mismatch');
    expect(f.runDocker).not.toHaveBeenCalled();
  });
  it('does not retry missing association metadata or silently approve a release', async () => {
    const f = fixture(); f.setPackage({ repository: null });
    const result = await verifyPublishedImage(f.input, f);
    expect(result.release.acceptanceStatus).toBe('ASSOCIATION_REVIEW_PENDING');
    expect(f.request.mock.calls.filter(([url]) => url.startsWith('https://api.github.com/'))).toHaveLength(4); // Normal pre/post checks, no retries.
    f.setPackage({ repository: f.pkg.repository });
    await expect(verifyPublishedImage(f.input, f)).resolves.toMatchObject({ authenticatedDigestPull: true });
  });
  it('fails closed on missing registry-size evidence', async () => {
    const f = fixture('web', true);
    const malformed = { ...f.manifest, config: { digest: f.manifest.config.digest } };
    const raw = JSON.stringify(malformed), digest = digestOf(raw); f.input.digest = digest;
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${digest}`, { body: raw });
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${f.input.sha}`, { body: raw });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('Invalid blob descriptor');
    expect(f.runDocker).not.toHaveBeenCalled();
  });
  it.each([401, 403, 404, 429, 500])('fails closed when metadata returns HTTP %i', async status => {
    const f = fixture(); f.responses.set([...f.responses.keys()][1], { body: '{}', status });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow(`HTTP ${status}`); expect(f.runDocker).not.toHaveBeenCalled();
  });
  it('rejects missing manifests', async () => {
    const f = fixture(); f.responses.set([...f.responses.keys()][3], { body: '{}', status: 404 });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('HTTP 404');
  });
  it('cryptographically rejects modified manifest bytes', async () => {
    const f = fixture(); f.responses.set([...f.responses.keys()][3], { body: `${f.rootRaw} ` });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('digest mismatch');
  });
  it('rejects mismatched registry digest headers', async () => {
    const f = fixture(); f.responses.set([...f.responses.keys()][3], { body: f.rootRaw, headers: { 'docker-content-digest': digestOf('other') } });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('header mismatch');
  });
  it('rejects a SHA tag pointing to different content', async () => {
    const f = fixture(); f.responses.set([...f.responses.keys()][4], { body: '{}' });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('Source tag');
  });
  it('does not leak Docker failure output or produce success', async () => {
    const f = fixture(); f.runDocker.mockRejectedValue(new Error('private-provider-output'));
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('Authenticated digest pull failed');
  });
  it.each(['Id', 'RepoDigests', 'Os', 'Architecture', 'Size', 'Config'])('rejects a pulled image with invalid %s', async field => {
    const f = fixture(); Object.assign(f.local, { [field]: null });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow();
  });
  it('rechecks privacy after the pull', async () => {
    const f = fixture(); f.runDocker.mockImplementation(async args => {
      if (args[0] === 'pull') { f.setPackage({ visibility: 'public' }); return ''; }
      return JSON.stringify([f.local]);
    });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('private');
  });
  it.each(['no-platform', 'duplicate-platform', 'other-platform', 'wrong-size', 'bad-digest', 'wrong-schema', 'nested-index'])('refuses malformed index metadata: %s', async scenario => {
    const f = fixture();
    if (scenario === 'no-platform') f.root.manifests[0].platform.architecture = 'arm64';
    if (scenario === 'duplicate-platform') f.root.manifests.push(f.root.manifests[0]);
    if (scenario === 'other-platform') f.root.manifests[1].platform = { os: 'linux', architecture: 'arm64' };
    if (scenario === 'wrong-size') f.root.manifests[0].size++;
    if (scenario === 'bad-digest') f.root.manifests[0].digest = 'sha256:invalid';
    if (scenario === 'wrong-schema') f.root.schemaVersion = 1;
    if (scenario === 'nested-index') f.root.manifests[0].mediaType = indexType;
    const raw = JSON.stringify(f.root), digest = digestOf(raw);
    f.input.digest = digest;
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${digest}`, { body: raw });
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${f.input.sha}`, { body: raw });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow(); expect(f.runDocker).not.toHaveBeenCalled();
  });
  it.each(['uncompressed', 'negative-size', 'fractional-size', 'conflicting-size'])('rejects unreliable compressed-size metadata: %s', async scenario => {
    const f = fixture('web', true);
    if (scenario === 'uncompressed') f.manifest.layers[0].mediaType = 'application/vnd.oci.image.layer.v1.tar';
    if (scenario === 'negative-size') f.manifest.layers[0].size = -1;
    if (scenario === 'fractional-size') f.manifest.layers[0].size = 1.5;
    if (scenario === 'conflicting-size') f.manifest.layers = [f.manifest.layers[0], { ...f.manifest.layers[0], size: 99 }];
    const raw = JSON.stringify(f.manifest), digest = digestOf(raw);
    f.input.digest = digest;
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${digest}`, { body: raw });
    f.responses.set(`https://ghcr.io/v2/ragrats1403/clipforge/clip-web/manifests/${f.input.sha}`, { body: raw });
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow(); expect(f.runDocker).not.toHaveBeenCalled();
  });
  it('fails closed on transport/redirect errors without exposing provider messages', async () => {
    const f = fixture(); f.request.mockRejectedValue(new Error('private-provider-output'));
    await expect(verifyPublishedImage(f.input, f)).rejects.toThrow('Registry or GitHub request failed');
  });
  it('preserves manual/least-privilege gates and uploads only after verification succeeds', () => {
    const workflow = readFileSync('.github/workflows/docker-publish.yml', 'utf8');
    expect(workflow).toContain('GH_TOKEN: ${{ github.token }}');
    expect(workflow).toContain('run: node scripts/verify-ghcr-image.mjs');
    expect(workflow.indexOf('run: node scripts/verify-ghcr-image.mjs')).toBeLessThan(workflow.indexOf('uses: actions/upload-artifact@'));
    expect(workflow).not.toMatch(/continue-on-error|id-token:|PAT|^ {2}(push|pull_request|workflow_run):/m);
    expect(workflow).toContain('packages: write'); expect(workflow).toContain('max-parallel: 1');
    expect(workflow).toContain('fail-fast: false');
    expect(workflow.indexOf('uses: actions/upload-artifact@')).toBeLessThan(workflow.indexOf('name: Require final per-image release acceptance'));
    expect(workflow).toContain('images=publishingSelection(e)');
    const selection=readFileSync('scripts/release-selection.mjs','utf8');
    expect(selection).toContain("all:['web','api','worker','migrate']");
    expect(selection).toContain("'api-worker':['api','worker']");
  });
});
