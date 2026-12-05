import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { assertDisposableDatabaseUrl } from './assert-disposable-database.mjs';
import { cleanupIntegrationDatabases } from './disposable-database-cleanup.mjs';

// No .env loading: tests cannot inherit canonical database credentials by accident.
const name = `clip_integration_${Date.now()}_${randomBytes(4).toString('hex')}`;
const templateUrl = process.env.INTEGRATION_DATABASE_URL ?? `postgresql://clip_dev:clip_dev_password@localhost:5432/${name}?schema=public`;
const template = assertDisposableDatabaseUrl(templateUrl);
if (!/^clip_integration_[a-z0-9_]+$/.test(template) || template.length > 45) throw new Error('A fresh, short clip_integration_* database is required');
if (!process.env.npm_execpath) throw new Error('Use pnpm test:integration');
const adminUrl = new URL(templateUrl); adminUrl.pathname = '/postgres';
const admin = new pg.Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 10_000 });
let created = false;
const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: templateUrl, INTEGRATION_DATABASE_URL: templateUrl, INTEGRATION_TEMPLATE_DATABASE_URL: templateUrl, QUEUE_NAMESPACE: `integration-${randomBytes(6).toString('hex')}` };
function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [process.env.npm_execpath, ...args], { env, stdio: 'inherit', windowsHide: true });
    child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Integration command exited ${code}`)));
  });
}
try {
  await admin.connect();
  // Refuse an existing database, even if allowlisted. Only this run owns cleanup.
  await admin.query(`CREATE DATABASE "${template}"`); created = true;
  await run(['--filter', '@clip/database', 'exec', 'prisma', 'migrate', 'deploy']);
  await run(['exec', 'vitest', 'run', ...(process.argv.length > 2 ? process.argv.slice(2) : ['tests/integration'])]);
} catch (error) {
  console.error(`Integration run failed (${error.code ?? error.message}); no canonical database is a permitted target.`);
  process.exitCode = 1;
} finally {
  try {
    if (created) await cleanupIntegrationDatabases(admin,template,value=>console.log(JSON.stringify(value)));
  } catch (error) {
    console.error(JSON.stringify({event:'integrationCleanupFailed',code:error.code??error.message,failures:error.failures??[]}));
    process.exitCode=1;
  } finally { await admin.end(); }
}
