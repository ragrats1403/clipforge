import{defineConfig}from'@playwright/test';
export default defineConfig({testDir:'./tests/e2e',testMatch:'production-https.spec.ts',timeout:60_000,workers:1,reporter:'list',use:{baseURL:'https://localhost',ignoreHTTPSErrors:true,trace:'retain-on-failure'}});
