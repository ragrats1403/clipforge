import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'deployment-readiness.spec.ts',
  timeout: 180_000, globalTimeout: 480_000, workers: 1, retries: 0, reporter: 'list',
  use: { baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true, channel: 'msedge', trace: 'off', screenshot: 'off', video: 'off' },
});
