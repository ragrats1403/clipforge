import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TARGET, assertReadOnlyContext, diagnoseExistingImage } from '../../scripts/verify-ghcr-readonly.mjs';
import { verifyRegistryImage, VerificationError } from '../../scripts/verify-ghcr-image.mjs';

vi.mock('../../scripts/verify-ghcr-image.mjs', async importOriginal => ({
  ...await importOriginal<object>(), verifyRegistryImage: vi.fn()
}));
const registry = vi.mocked(verifyRegistryImage);
const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: TARGET.repository,
  GITHUB_ACTOR: TARGET.actor, GITHUB_ACTOR_ID: TARGET.actorId, TARGET_IMAGE: TARGET.image, TARGET_DIGEST: TARGET.digest, GH_TOKEN: 'ephemeral-fixture-only' };
function fixture() {
  const pkg = { name: 'clipforge/clip-web', package_type: 'container', owner: { login: TARGET.actor }, visibility: 'private',
    repository: { full_name: TARGET.repository, private: true, name: 'clipforge', owner: { login: TARGET.actor } } };
  const bodies: Record<string, unknown> = {
    [`/repos/${TARGET.repository}`]: { full_name: TARGET.repository, private: true },
    '/users/ragrats1403/packages/container/clipforge%2Fclip-web': pkg,
    [`/users/ragrats1403/packages/container/clipforge%2Fclip-web/versions/${TARGET.versionId}`]: { id: TARGET.versionId, name: TARGET.digest, metadata: { container: { tags: [TARGET.sha] } } }
  };
  const statuses: Record<string, number> = {};
  const request = vi.fn(async (url: string, options: { headers: Record<string, string>; redirect: string; signal: AbortSignal }) => {
    expect(url.startsWith('https://api.github.com/')).toBe(true);
    expect(options.redirect).toBe('error'); expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.headers.Authorization).toBeTruthy(); expect(options).not.toHaveProperty('body'); expect(options).not.toHaveProperty('method');
    const path = new URL(url).pathname; expect(bodies).toHaveProperty(path);
    return new Response(JSON.stringify(bodies[path]), { status: statuses[path] ?? 200 });
  });
  const evidence = { digest: TARGET.digest, platformDigest: TARGET.digest, compressedLayers: [{ digest: TARGET.digest, bytes: 100 }], compressedLayerBytes: 100, registryReferencedBytes: 200 };
  registry.mockImplementation(async (_input: unknown, deps: { onRegistryEvidence: (e: unknown) => void }) => {
    deps.onRegistryEvidence(evidence);
    return { ...evidence, platform: 'linux/amd64', authenticatedDigestPull: true, localUnpackedBytes: 500 };
  });
  return { pkg, bodies, statuses, request, evidence };
}

describe('read-only GHCR diagnostic — mocked, not provider acceptance', () => {
  afterEach(() => vi.resetAllMocks());
  it('reports six independently verified requirements and distinct size metrics', async () => {
    const f = fixture(), result = await diagnoseExistingImage(env, f);
    expect(result.overall).toBe('PASS'); expect(Object.values(result.checks).every(c => c.status === 'PASS')).toBe(true);
    expect(result.metadata.package.httpStatus).toBe(200); expect(result.metadata.package.repositoryState).toBe('present');
    expect(result.metadata.version.expectedTagPresent).toBe(true);
    expect(result.registry).toMatchObject({ compressedLayerBytes: 100, localUnpackedBytes: 500 });
    expect(registry.mock.calls[0][0]).toMatchObject({ image: TARGET.image, digest: TARGET.digest, sha: TARGET.sha });
    expect(JSON.stringify(result)).not.toContain(env.GH_TOKEN);
  });
  it.each(['absent', 'null', 'malformed', 'partial'])('does not turn %s association into PASS while collecting registry evidence', async kind => {
    const f = fixture();
    if (kind === 'absent') delete (f.pkg as { repository?: unknown }).repository;
    if (kind === 'null') Object.assign(f.pkg, { repository: null });
    if (kind === 'malformed') Object.assign(f.pkg, { repository: [] });
    if (kind === 'partial') Object.assign(f.pkg, { repository: { full_name: TARGET.repository } });
    const result = await diagnoseExistingImage(env, f);
    expect(result.checks['Repository association'].status).toBe('INCONCLUSIVE'); expect(result.overall).toBe('INCONCLUSIVE');
    expect(result.checks['Authenticated digest pull'].status).toBe('PASS'); expect(registry).toHaveBeenCalledOnce();
    if (['absent', 'null'].includes(kind)) expect(result.metadata.package.repositoryState).toBe(kind);
  });
  it.each([
    { visibility: 'public' }, { name: 'other' }, { package_type: 'npm' }, { owner: { login: 'other' } },
    { repository: { full_name: 'other/repo', private: true } }, { repository: { full_name: TARGET.repository, private: false } }
  ])('fails explicit wrong package metadata: %j', async override => {
    const f = fixture(); Object.assign(f.pkg, override);
    expect((await diagnoseExistingImage(env, f)).overall).toBe('FAIL');
  });
  it.each([[401, 'unauthorized'], [403, 'forbidden'], [404, 'not_found'], [500, 'http_error']])('records HTTP %s without interpreting a successful pull as private', async (status, access) => {
    const f = fixture(); f.statuses['/users/ragrats1403/packages/container/clipforge%2Fclip-web'] = Number(status);
    const result = await diagnoseExistingImage(env, f);
    expect(result.metadata.package).toEqual({ httpStatus: status, access });
    expect(result.checks['Private visibility'].status).toBe('INCONCLUSIVE'); expect(result.overall).toBe('INCONCLUSIVE');
    expect(result.checks['Authenticated digest pull'].status).toBe('PASS');
  });
  it('does not pull when canonical repository privacy is unverified', async () => {
    const f = fixture(); f.statuses[`/repos/${TARGET.repository}`] = 403;
    const result = await diagnoseExistingImage(env, f);
    expect(result.overall).toBe('INCONCLUSIVE'); expect(registry).not.toHaveBeenCalled();
  });
  it('fails a public canonical repository even if package claims association', async () => {
    const f = fixture(); f.bodies[`/repos/${TARGET.repository}`] = { full_name: TARGET.repository, private: false };
    expect((await diagnoseExistingImage(env, f)).overall).toBe('FAIL'); expect(registry).not.toHaveBeenCalled();
  });
  it('keeps version metadata optional and sanitized', async () => {
    const f = fixture(); f.statuses[`/users/ragrats1403/packages/container/clipforge%2Fclip-web/versions/${TARGET.versionId}`] = 403;
    const result = await diagnoseExistingImage(env, f);
    expect(result.metadata.version).toEqual({ httpStatus: 403, access: 'forbidden' });
    expect(result.overall).toBe('PASS'); // Version is supporting evidence, not one of the six mandatory checks.
  });
  it('does not echo arbitrary provider fields or hostile identity strings', async () => {
    const f = fixture(); Object.assign(f.pkg, { description: env.GH_TOKEN, owner: { login: '<script>secret</script>' } });
    const result = await diagnoseExistingImage(env, f), text = JSON.stringify(result);
    expect(text).not.toContain(env.GH_TOKEN); expect(text).not.toContain('<script>'); expect(result.overall).toBe('FAIL');
  });
  it('retains size evidence when the later digest pull fails', async () => {
    const f = fixture(); registry.mockImplementationOnce(async (_input: unknown, deps: { onRegistryEvidence: (e: unknown) => void }) => {
      deps.onRegistryEvidence(f.evidence); throw new VerificationError('Authenticated digest pull failed');
    });
    const result = await diagnoseExistingImage(env, f);
    expect(result.checks['Compressed-size measurement'].status).toBe('PASS');
    expect(result.checks['Authenticated digest pull'].status).toBe('FAIL'); expect(result.checks['Linux AMD64'].status).toBe('INCONCLUSIVE');
    expect(result.overall).toBe('FAIL');
  });
  it('redacts unrecognized registry exceptions and never fabricates sizes', async () => {
    const f = fixture(); registry.mockRejectedValueOnce(new Error(env.GH_TOKEN));
    const result = await diagnoseExistingImage(env, f);
    expect(JSON.stringify(result)).not.toContain(env.GH_TOKEN); expect(result.registry).toBeUndefined();
    expect(result.checks['Compressed-size measurement'].status).toBe('INCONCLUSIVE'); expect(result.overall).toBe('FAIL');
  });
  it('records malformed JSON/transport failure as unavailable, without retries', async () => {
    const f = fixture(); f.request.mockRejectedValue(new Error(env.GH_TOKEN));
    const result = await diagnoseExistingImage(env, f);
    expect(result.overall).toBe('INCONCLUSIVE'); expect(f.request).toHaveBeenCalledTimes(3); expect(registry).not.toHaveBeenCalled();
  });
  it.each([
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_REF: 'refs/heads/other' }, { GITHUB_REPOSITORY: 'outsider/repo' },
    { GITHUB_ACTOR: 'other' }, { GITHUB_ACTOR_ID: '123' }, { GH_TOKEN: '' }, { TARGET_IMAGE: 'ghcr.io/other/image' }, { TARGET_DIGEST: 'sha256:wrong' }
  ])('refuses unsafe dispatch context before any API/pull: %j', async override => {
    const f = fixture(); expect(() => assertReadOnlyContext({ ...env, ...override })).toThrow();
    await expect(diagnoseExistingImage({ ...env, ...override }, f)).rejects.toThrow(); expect(f.request).not.toHaveBeenCalled(); expect(registry).not.toHaveBeenCalled();
  });
  it('has only audited manual main read-only execution and bounded sanitized artifacts', () => {
    const workflow = readFileSync('.github/workflows/verify-ghcr-readonly.yml', 'utf8');
    expect(workflow).toContain('workflow_dispatch:'); expect(workflow).toContain('contents: read'); expect(workflow).toContain('packages: read');
    expect(workflow).toContain("github.repository == 'ragrats1403/clipforge'"); expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain("github.actor_id == '91531302'"); expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('timeout-minutes: 20'); expect(workflow).toContain('retention-days: 7'); expect(workflow).toContain('steps.inspect.outcome');
    expect(workflow).not.toMatch(/packages: write|id-token:|pull_request|^ {2}push:|docker-publish|build-push-action|workflow_run|continue-on-error|PAT/);
    for (const [, action] of workflow.matchAll(/uses:\s*(\S+)/g)) expect(action).toMatch(/@[a-f0-9]{40}$/);
    const helper = readFileSync('scripts/verify-ghcr-readonly.mjs', 'utf8');
    expect(helper).not.toMatch(/docker.*(?:push|build|tag|run)|https:\/\/.*(?:delete|dispatch)/);
  });
});
