import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/e2e',testMatch:'staging-output-modes.spec.ts',workers:1,retries:0,timeout:240000,globalTimeout:300000,reporter:'list',use:{channel:'msedge',baseURL:'https://localhost:8443',ignoreHTTPSErrors:true,trace:'off',screenshot:'off',video:'off'}});
