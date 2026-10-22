/* global process, fetch, AbortSignal, console */
import { Buffer } from 'node:buffer';
import { writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyRegistryImage, VerificationError } from './verify-ghcr-image.mjs';

export const TARGET = Object.freeze({
  repository: 'ragrats1403/clipforge', actor: 'ragrats1403', actorId: '91531302',
  image: 'ghcr.io/ragrats1403/clipforge/clip-web', component: 'web',
  sha: 'a286668836dbcdb0f7b658e76fcf2a4799749894',
  digest: 'sha256:8686c6f230a0b100b7a52b2176b269f423c568fbde2f7d2920121229889b410b',
  versionId: 1430569089
});
const outcome = (status, note) => ({ status, note });
const unknown = () => outcome('INCONCLUSIVE', 'Evidence not available');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const state = (value, key) => !Object.hasOwn(value, key) ? 'absent' : value[key] === null ? 'null' : 'present';
// Only constrained identity characters are emitted; never echo arbitrary API text.
const identity = value => typeof value === 'string' && /^[a-zA-Z0-9_./-]{1,150}$/.test(value) ? value : null;
const bool = value => typeof value === 'boolean' ? value : null;

export function assertReadOnlyContext(env) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_REPOSITORY !== TARGET.repository || env.GITHUB_ACTOR !== TARGET.actor ||
      env.GITHUB_ACTOR_ID !== TARGET.actorId || env.TARGET_IMAGE !== TARGET.image ||
      env.TARGET_DIGEST !== TARGET.digest || !env.GH_TOKEN) throw new Error('Approved manual main target and temporary token required');
}

export async function diagnoseExistingImage(env, dependencies = {}) {
  assertReadOnlyContext(env);
  const request = dependencies.request ?? fetch;
  const headers = { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  async function metadata(path) {
    try {
      const response = await request(`https://api.github.com${path}`, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) });
      const access = ({ 401: 'unauthorized', 403: 'forbidden', 404: 'not_found' })[response.status];
      if (!response.ok) return { evidence: { httpStatus: response.status, access: access ?? 'http_error' } };
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 4 * 1024 * 1024) return { evidence: { httpStatus: response.status, access: 'oversized_json' } };
      const value = JSON.parse(bytes.toString('utf8'));
      return { value: object(value) ? value : undefined, evidence: { httpStatus: response.status, access: object(value) ? 'available' : 'invalid_json_shape' } };
    } catch { return { evidence: { access: 'request_or_json_unavailable' } }; }
  }
  const checks = Object.fromEntries(['Package identity', 'Private visibility', 'Repository association', 'Authenticated digest pull', 'Linux AMD64', 'Compressed-size measurement'].map(key => [key, unknown()]));
  const report = { schemaVersion: 1, evidenceType: 'read-only diagnostic', diagnosticRevision: /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA : null, target: TARGET, checks, metadata: {}, overall: 'INCONCLUSIVE' };
  const repo = await metadata(`/repos/${TARGET.repository}`);
  report.metadata.repository = { ...repo.evidence, fullName: identity(repo.value?.full_name), private: bool(repo.value?.private) };
  const trustedRepo = repo.value?.full_name === TARGET.repository && repo.value?.private === true;
  const pkg = await metadata('/users/ragrats1403/packages/container/clipforge%2Fclip-web');
  report.metadata.package = { ...pkg.evidence };
  if (pkg.value) {
    const p = pkg.value;
    report.metadata.package = { ...pkg.evidence, name: identity(p.name), type: identity(p.package_type), owner: identity(p.owner?.login), visibility: identity(p.visibility), repositoryState: state(p, 'repository') };
    checks['Package identity'] = [p.name, p.package_type, p.owner?.login].some(v => v == null) ? unknown() :
      outcome(p.name === 'clipforge/clip-web' && p.package_type === 'container' && p.owner?.login === TARGET.actor ? 'PASS' : 'FAIL', 'Package REST identity comparison');
    checks['Private visibility'] = p.visibility == null ? unknown() : outcome(p.visibility === 'private' ? 'PASS' : 'FAIL', 'Explicit package REST visibility, independent of pull authorization');
    if (object(p.repository)) {
      const r = p.repository;
      report.metadata.package.repository = { fullNameState: state(r, 'full_name'), fullName: identity(r.full_name), owner: identity(r.owner?.login), name: identity(r.name), privateState: state(r, 'private'), private: bool(r.private) };
      const wrong = typeof r.full_name === 'string' && r.full_name !== TARGET.repository || r.private === false;
      checks['Repository association'] = wrong ? outcome('FAIL', 'Explicit incorrect association/privacy') :
        trustedRepo && checks['Package identity'].status === 'PASS' && r.full_name === TARGET.repository && r.private === true ? outcome('PASS', 'Package REST association and canonical private repository agree') : unknown();
    } else {
      checks['Repository association'] = outcome('INCONCLUSIVE', `Package repository property ${p.repository === null ? 'null' : Object.hasOwn(p, 'repository') ? 'malformed' : 'absent'}; no fallback to OCI labels`);
    }
  }
  const version = await metadata(`/users/ragrats1403/packages/container/clipforge%2Fclip-web/versions/${TARGET.versionId}`);
  report.metadata.version = { ...version.evidence };
  if (version.value) {
    report.metadata.version = { ...version.evidence, id: Number.isSafeInteger(version.value.id) ? version.value.id : null,
      digest: /^sha256:[a-f0-9]{64}$/.test(version.value.name ?? '') ? version.value.name : null, expectedIdMatches: version.value.id === TARGET.versionId,
      expectedDigestMatches: version.value.name === TARGET.digest, expectedTagPresent: Array.isArray(version.value.metadata?.container?.tags) && version.value.metadata.container.tags.includes(TARGET.sha) };
  }
  // Never claim private-repository execution solely from dispatch flags or labels.
  if (trustedRepo) {
    try {
      const registry = await verifyRegistryImage({ ...TARGET, token: env.GH_TOKEN }, {
        request, ...(dependencies.runDocker ? { runDocker: dependencies.runDocker } : {}),
        onRegistryEvidence: evidence => {
          report.registry = { ...evidence, sizeAccounting: 'Unique selected-platform compressed layers; excludes attestation layers. Registry referenced bytes separately include manifests/config/attestation metadata, not billed storage.' };
          checks['Compressed-size measurement'] = outcome('PASS', 'Validated selected-platform registry layer descriptors');
        }
      });
      report.registry = registry;
      checks['Authenticated digest pull'] = outcome('PASS', 'Authenticated pull and local inspection match exact expected digest');
      checks['Linux AMD64'] = outcome('PASS', 'Registry manifest and pulled image agree; source SHA/source label verified, not used as package authorization');
    } catch (error) {
      report.registryFailure = error instanceof VerificationError ? error.message : 'Registry verification unavailable; raw provider details suppressed';
      checks['Authenticated digest pull'] = outcome('FAIL', 'Registry verification did not complete; see curated registryFailure');
    }
  } else {
    report.registryFailure = 'Canonical repository identity/privacy unavailable or incorrect; registry step not attempted';
    if (repo.value?.private === false || typeof repo.value?.full_name === 'string' && repo.value.full_name !== TARGET.repository) checks['Repository association'] = outcome('FAIL', 'Canonical repository identity/privacy incorrect');
  }
  // Snapshot privacy/association evidence is not inferred from registry success.
  const statuses = Object.values(checks).map(check => check.status);
  report.overall = statuses.includes('FAIL') ? 'FAIL' : statuses.includes('INCONCLUSIVE') ? 'INCONCLUSIVE' : 'PASS';
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const report = await diagnoseExistingImage(process.env);
    await writeFile('ghcr-readonly-report.json', `${JSON.stringify(report, null, 2)}\n`);
    const summary = ['## Existing Web image — read-only evidence', '', '| Requirement | Result |', '|---|---|',
      ...Object.entries(report.checks).map(([name, check]) => `| ${name} | ${check.status} |`), '', `Overall: ${report.overall}. Sanitized HTTP/field and registry details are in the diagnostic JSON artifact. No publication or deployment performed.`, ''].join('\n');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
    console.log(summary);
    if (report.overall !== 'PASS') process.exitCode = 1;
  } catch {
    console.error('Read-only diagnostic did not complete; no raw credentials or provider output logged'); process.exitCode = 1;
  }
}
