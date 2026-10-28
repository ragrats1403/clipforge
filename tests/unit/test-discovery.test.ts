import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { expect, it } from 'vitest';
import config from '../../vitest.config.js';

it('discovers maintained tests only beneath tests, including the offline security parser', () => {
  const include=(config as {test:{include:string[]}}).test.include;
  expect(include).toEqual(['tests/**/*.test.ts','tests/**/*.spec.ts']);
  for(const path of ['tests/unit/semantic-telemetry.test.ts','tests/composition-engine.test.ts','tests/unit/test-discovery.test.ts'])
    expect(include.some(pattern=>matchesGlob(path,pattern))).toBe(true);
  for(const path of ['.deploy-test-old/tests/unit/auth-security.test.ts','backups/tests/unit/copy.test.ts','node_modules/a/test.spec.ts'])
    expect(include.some(pattern=>matchesGlob(path,pattern))).toBe(false);
  expect(readFileSync('scripts/summarize-semantic-telemetry.mjs','utf8')).toContain('Offline only');
});
it('uses the same unfiltered maintained command locally and in CI', () => {
  const {scripts}=JSON.parse(readFileSync('package.json','utf8'));
  expect(scripts.test).toContain('vitest run');
  expect(scripts.test).not.toContain('tests/unit');
  expect(scripts.test).toContain('--exclude "tests/integration/**"');
  expect(scripts.test).toContain('--exclude "tests/e2e/**"');
  expect(readFileSync('.github/workflows/ci.yml','utf8')).toContain('- run: pnpm test');
});
