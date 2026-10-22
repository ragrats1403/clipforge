import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'staging-accounting.spec.ts',
  timeout: 420_000, globalTimeout: 900_000, workers: 1, retries: 0, reporter: 'list',
  use: { baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true, trace: 'off', screenshot: 'off', video: 'off' },
});
