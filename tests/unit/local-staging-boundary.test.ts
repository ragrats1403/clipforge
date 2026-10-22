import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('local production-stack rehearsal boundaries', () => {
  it('retains the config environment-loader subpath in packaged production applications', () => {
    const script = readFileSync('scripts/prepare-runtime-packages.mjs', 'utf8');
    expect(script).toContain("'./load-repository-env':'./dist/load-repository-env.js'");
  });
  it('excludes nested dependencies, local media, environment and acceptance artifacts from images', () => {
    const rules = readFileSync('.dockerignore', 'utf8').split(/\r?\n/);
    for (const rule of ['**/node_modules', '**/.env*', '**/.clip-platform-*', '.stripe-acceptance', '.backups', 'backups', '**/.terraform', '**/*.tfstate*', 'oracle-ai-staging*']) expect(rules).toContain(rule);
  });
  it('publishes only loopback HTTPS and the isolated test mail viewer', () => {
    const overlay = readFileSync('infrastructure/compose.local-staging.yml', 'utf8');
    expect(overlay).toContain('127.0.0.1:8443:443');
    expect(overlay).toContain('127.0.0.1:18025:8025');
    expect(overlay).not.toMatch(/5432:5432|6379:6379|9000:9000/);
  });
  it('generates independent keys and preserves secure session-mode production settings', () => {
    const script = readFileSync('scripts/prepare-local-staging.mjs', 'utf8');
    expect(script).toContain("NODE_ENV: 'production'");
    expect(script).toContain("SESSION_COOKIE_SECURE: 'true'");
    expect(script).toContain("DEV_AUTH_ENABLED: 'false'");
    expect(script).toContain("MFA_ENCRYPTION_KEY: randomBytes(32)");
    expect(script).toContain("flag: 'wx'");
    expect(script).not.toContain("readFile('.env'");
  });
});
