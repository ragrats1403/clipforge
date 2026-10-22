import { defineConfig } from '@playwright/test';

// Requires the independently started, production-mode Compose stack.
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'local-staging.spec.ts',
  timeout: 120_000, globalTimeout: 600_000, workers: 1, retries: 0,
  reporter: 'list',
  use: { baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true, trace: 'off', screenshot: 'off', video: 'off' },
});
