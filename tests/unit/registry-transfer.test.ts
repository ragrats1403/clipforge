import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertContext, targets, validateIndex, DESTINATION, main } from '../../scripts/transfer-staging-images.mjs';

const lock = JSON.parse(readFileSync('infrastructure/releases/staging-7d39f98.lock.json', 'utf8'));
const evidence = readFileSync('infrastructure/releases/staging-7d39f98.evidence.json');
const env = { GITHUB_REPOSITORY: 'ragrats1403/clipforge', GITHUB_REPOSITORY_ID: '1429269280',
  GITHUB_REPOSITORY_OWNER_ID: '91531302', GITHUB_ACTOR_ID: '91531302', GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'a'.repeat(40), APPROVED_REVISION: 'a'.repeat(40), TRANSFER_ENABLED: 'true' };
describe('private registry transfer safety (local deterministic evidence)', () => {
  it('accepts only the explicit enabled manual main context', () => expect(() => assertContext(env)).not.toThrow());
  it.each(['GITHUB_REPOSITORY', 'GITHUB_REPOSITORY_ID', 'GITHUB_REPOSITORY_OWNER_ID', 'GITHUB_ACTOR_ID',
    'GITHUB_EVENT_NAME', 'GITHUB_REF', 'GITHUB_SHA', 'APPROVED_REVISION', 'TRANSFER_ENABLED'])('fails closed on %s', key => {
    expect(() => assertContext({ ...env, [key]: 'wrong' })).toThrow();
  });
  it('uses exactly the four approved immutable sources and destination SHA tags', () => {
    const result = targets(lock, evidence);
    expect(result).toHaveLength(4);
    expect(result.map(x => x.component)).toEqual(['web', 'api', 'worker', 'migrate']);
    for (const row of result) {
      expect(row.source).toContain('@sha256:');
      expect(row.destination).toBe(`${DESTINATION}/clip-${row.component}:${lock.sourceCommit}`);
      expect(row.destination).not.toContain(':latest');
    }
  });
  it('rejects corrupt review evidence', () => expect(() => targets(lock, Buffer.from('corrupt'))).toThrow());
  it('does not upload anything when source access fails', () => {
    const calls: string[] = [];
    expect(() => main(env, { command: (_binary: string, args: string[]) => {
      calls.push(args[0]); throw Error('HTTP 403');
    } })).toThrow('HTTP 403');
    expect(calls).toEqual(['inspect']);
    expect(calls).not.toContain('copy');
  });
  it('rejects missing image', () => {
    const modified = structuredClone(lock); delete modified.images.worker;
    expect(() => targets(modified, evidence)).toThrow();
  });
  it('rejects unapproved source identity', () => {
    const modified = structuredClone(lock); modified.images.web = modified.images.web.replace('clip-web', 'other');
    expect(() => targets(modified, evidence)).toThrow();
  });
  it('rejects digest substitution even when evidence checksum is untouched', () => {
    const modified = structuredClone(lock); modified.images.web = modified.images.web.replace(/sha256:.+$/, `sha256:${'0'.repeat(64)}`);
    expect(() => targets(modified, evidence)).toThrow();
  });
  it('requires exact index bytes and Linux AMD64', () => {
    const raw = JSON.stringify({ manifests: [{ platform: { os: 'linux', architecture: 'amd64' }, digest: `sha256:${'a'.repeat(64)}` }] });
    const digest = `sha256:${createHash('sha256').update(raw).digest('hex')}`;
    expect(validateIndex(raw, digest)).toBe(`sha256:${'a'.repeat(64)}`);
    expect(() => validateIndex(`${raw}\n`, digest)).toThrow();
    const arm = raw.replace('amd64', 'arm64');
    expect(() => validateIndex(arm, `sha256:${createHash('sha256').update(arm).digest('hex')}`)).toThrow();
  });
  it('retains manual, least-privilege, no-build workflow gates', () => {
    const yaml = readFileSync('.github/workflows/transfer-staging-images.yml', 'utf8');
    expect(yaml).toContain('workflow_dispatch:');
    expect(yaml).toContain('packages: read');
    expect(yaml).toContain('id-token: write');
    expect(yaml).toContain("vars.GAR_TRANSFER_ENABLED == 'true'");
    expect(yaml).not.toMatch(/packages: write|pull_request:|push:|service_account:|build-push-action|compute /);
    const script = readFileSync('scripts/transfer-staging-images.mjs', 'utf8');
    expect(script).toContain("'--all', '--preserve-digests'");
    expect(script).toContain("existing.length) throw Error");
  });
});
