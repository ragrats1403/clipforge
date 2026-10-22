import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/e2e', testMatch: 'staging-real-ai.spec.ts', workers: 1, retries: 0, timeout: 1200000, globalTimeout: 1260000, reporter: 'list', use: { channel: 'msedge', baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true, trace: 'off', screenshot: 'off', video: 'off' } });
