import { defineConfig } from '@playwright/test';
import base from './playwright.local-staging.config';
export default defineConfig({ ...base, testMatch: 'local-staging-billing.spec.ts', timeout: 180_000, globalTimeout: 900_000 });
