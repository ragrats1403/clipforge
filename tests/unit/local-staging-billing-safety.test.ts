import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('refuses a canonical or foreign container target before any fixture Prisma operation', () => {
  const source = readFileSync('tests/e2e/local-staging-operator.ts', 'utf8');
  expect(source).toContain("project !== 'clip-local-staging-3f1'");
  expect(source).toContain("u.pathname!=='/clip_staging_3f1'");
  expect(source).toContain("u.hostname!=='postgres'");
  expect(source.indexOf("throw new Error('Unsafe staging fixture target')")).toBeLessThan(source.indexOf('const db=createPrismaClient'));
});

it('requires explicit application-fixture opt-in and never reads real Stripe secrets', () => {
  const source = readFileSync('scripts/prepare-local-staging-billing.mjs', 'utf8');
  expect(source).toContain("process.argv.includes('--application-fixtures')");
  expect(source).toContain("flag: 'wx'");
  expect(source).toContain('sk_test_application_fixture_not_a_provider_credential');
  expect(source).not.toContain("readFile('.env'");
});

it('keeps stale-forward recovery opt-in and restricted to the two owned ingress services', () => {
  const source = readFileSync('scripts/repair-local-staging-ingress.ps1', 'utf8');
  expect(source).toContain("$project.Trim() -ne 'clip-local-staging-3f1'");
  expect(source).toContain('if(-not $RepairStaleForwards)');
  expect(source).toContain('--no-deps --force-recreate proxy local-smtp');
  expect(source).not.toMatch(/prune|down -v|wsl --shutdown/);
});

it('persists the dedicated test inbox across targeted Mailpit recreation', () => {
  const source = readFileSync('infrastructure/compose.local-staging.yml', 'utf8');
  expect(source).toContain('MP_DATABASE: /data/mailpit.db');
  expect(source).toContain('local-mailpit-data:/data');
});
