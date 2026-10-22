import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertDisposableDatabaseUrl } from '../../scripts/assert-disposable-database.mjs';

const read = (path: string) => readFileSync(path, 'utf8');
describe('CI deployment and database safety boundaries', () => {
  it('quotes exclusion globs so POSIX shells cannot expand them into test filters', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts.test).toContain('--exclude "tests/integration/**"');
    expect(scripts.test).toContain('--exclude "tests/e2e/**"');
  });
  it('refuses canonical, staging and production database targets', () => {
    for (const name of ['clip_platform', 'clip_staging_3f1', 'production', 'postgres']) {
      expect(() => assertDisposableDatabaseUrl(`postgresql://localhost/${name}`)).toThrow('non-disposable');
    }
    expect(assertDisposableDatabaseUrl('postgresql://localhost/clip_integration_ci')).toBe('clip_integration_ci');
  });
  it('keeps cloud jobs unconditionally disabled without credential or execution steps', () => {
    for (const file of ['deploy-staging', 'benchmark-ai']) {
      const workflow = read(`.github/workflows/${file}.yml`);
      expect(workflow).toContain('if: ${{ false }}');
      expect(workflow).toContain('permissions: {}');
      expect(workflow).not.toMatch(/id-token:\s*write|uses:|gcloud\s|ssh\s/);
    }
  });
  it('pins all executable actions and limits publishing to approved manual main dispatches', () => {
    for (const file of ['ci', 'docker-publish']) {
      const workflow = read(`.github/workflows/${file}.yml`);
      for (const [, action] of workflow.matchAll(/uses:\s*(\S+)/g)) expect(action).toMatch(/@[a-f0-9]{40}$/);
      expect(workflow).not.toContain('pull_request_target');
    }
    const publish = read('.github/workflows/docker-publish.yml');
    expect(publish).not.toMatch(/^ {2}(push|pull_request|workflow_run):/m);
    expect(publish).toContain("github.ref == 'refs/heads/main'");
    expect(publish).toContain('GHCR_PRIVATE_CONFIRMED');
    expect(publish).toContain("r.head_sha===e.GITHUB_SHA&&r.conclusion==='success'");
  });
  it('uses no persistent CI volumes or canonical database and cleans only fresh runner-owned databases', () => {
    const compose = read('infrastructure/compose.ci.yml');
    expect(compose).not.toContain('clip_platform');
    expect(compose).not.toMatch(/^volumes:|external:\s*true/m);
    const runner = read('scripts/run-integration.mjs');
    expect(runner).toContain('if (created)');
    expect(runner).toContain('CREATE DATABASE');
    expect(runner).not.toContain('IF NOT EXISTS');
    expect(runner).not.toContain('dotenv');
  });
  it('owns and terminates Unix E2E process groups rather than only the pnpm parent', () => {
    const supervisor = read('scripts/e2e-stack.mjs');
    expect(supervisor).toContain('detached: process.platform !== "win32"');
    expect(supervisor).toContain('process.kill(-child.pid, signal)');
    expect(supervisor).toContain('signalGroup("SIGTERM")');
    expect(supervisor).toContain('signalGroup("SIGKILL")');
  });
});
