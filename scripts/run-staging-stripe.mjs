// One explicitly authorized sandbox subscription. No protected-resource mutations.
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
const parse = text => Object.fromEntries(text.split(/\r?\n/).filter(line => /^[A-Z_][A-Z_0-9]*=/.test(line)).map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1).replace(/^(["'])(.*)\1$/, '$2')]; }));
if (!process.argv.includes('--one-approved-test-subscription')) throw new Error('Explicit one-subscription opt-in required');
const local = parse(await readFile('.env', 'utf8')), stage = parse(await readFile('.deploy-test-3f1/billing.env', 'utf8'));
if (!local.STRIPE_SECRET_KEY?.startsWith('sk_test_') || stage.COMPOSE_PROJECT_NAME !== 'clip-local-staging-3f1' || new URL(stage.DATABASE_URL).pathname !== '/clip_staging_3f1') throw new Error('Unsafe configuration');
const cli = execFileSync('where.exe', ['stripe'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
const env = { ...process.env, STRIPE_API_KEY: local.STRIPE_SECRET_KEY };
const account = JSON.parse(execFileSync(cli, ['get', '/v1/account'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
if (account.id !== 'acct_1UPgBuB3qGhJjnlw') throw new Error('Unexpected Stripe sandbox account');
const listener = spawn(cli, ['listen', '--events', 'customer.subscription.created,customer.subscription.updated,invoice.paid', '--forward-to', 'https://localhost:8443/api/billing/webhooks/stripe', '--skip-verify'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let output = '', signingSecret, deliveries = [];
let phase = 'listener-readiness';
const capture = chunk => { output = (output + chunk.toString()).slice(-30000); signingSecret ??= output.match(/whsec_[A-Za-z0-9]+/)?.[0]; for (const match of output.matchAll(/\[(\d{3})\].*?(evt_[A-Za-z0-9]+)/g)) if (!deliveries.some(d => d.eventId === match[2])) deliveries.push({ status: Number(match[1]), eventId: match[2] }); };
listener.stdout.on('data', capture); listener.stderr.on('data', capture);
const args = ['--env-file', '.deploy-test-3f1/provider.env', '-f', 'infrastructure/compose.production.yml', '-f', 'infrastructure/compose.local-staging.yml'];
try {
  for (let i = 0; i < 100 && !signingSecret && listener.exitCode === null; i++) await new Promise(r => setTimeout(r, 200));
  if (!signingSecret) throw new Error('Listener did not become ready; output withheld');
  Object.assign(stage, { APP_ENV_FILE: resolve('.deploy-test-3f1/provider.env').replaceAll('\\', '/'), STRIPE_SECRET_KEY: local.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: signingSecret, STRIPE_STARTER_PRICE_ID: local.STRIPE_STARTER_PRICE_ID, STRIPE_CREATOR_PRICE_ID: local.STRIPE_CREATOR_PRICE_ID, STRIPE_PRO_PRICE_ID: local.STRIPE_PRO_PRICE_ID });
  await writeFile('.deploy-test-3f1/provider.env', Object.entries(stage).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  phase = 'stage-api-start';
  execFileSync('docker', ['compose', ...args, 'up', '-d', '--no-build', '--no-deps', '--wait', '--wait-timeout', '90', 'api'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  console.log('TEST sandbox account verified; stage API loaded listener signing secret (redacted).');
  phase = 'browser-run';
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  // Exact package-manager entry point avoids Windows shell quoting for child supervision.
  const pnpm = execFileSync('where.exe', [command], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  const pnpmEntry = resolve(dirname(pnpm), 'node_modules/pnpm/bin/pnpm.mjs');
  const child = spawn(process.execPath, [pnpmEntry, 'exec', 'playwright', 'test', '--config', 'playwright.staging-provider.config.ts'], { windowsHide: true, stdio: 'inherit', env: { ...process.env, ALLOW_ONE_APPROVED_STAGING_RENEWAL: process.argv.includes('--one-approved-renewal-invoice') ? 'true' : 'false', NEXT_PUBLIC_API_URL: 'https://localhost:8443/api', MAILPIT_API_URL: 'http://127.0.0.1:18025' } });
  const code = await new Promise(r => child.once('exit', r));
  await writeFile('.deploy-test-3f1/provider-deliveries.json', JSON.stringify({ accountId: account.id, deliveries }, null, 2));
  const safeLines = output.split(/\r?\n/).filter(line => !/whsec_|sk_test_/.test(line) && /evt_|ERROR|error|expired|Failed|failed/.test(line)).map(line => line.replace(/\u001b\[[0-9;]*m/g, '')).slice(-15);
  console.log(JSON.stringify({ evidence: 'Stripe CLI genuine event delivery', deliveries, diagnostic: safeLines }));
  process.exitCode = code ?? 1;
} catch (error) {
  let diagnostic = String(error.stderr ?? '').slice(-1500);
  for (const value of [...Object.values(local), ...Object.values(stage), signingSecret].filter(v => v && v.length > 5)) diagnostic = diagnostic.split(value).join('[redacted]');
  diagnostic = diagnostic.replace(/(?:sk_test_|whsec_)\S+/g, '[redacted]');
  console.error(JSON.stringify({ phase, error: error.code ?? error.name, diagnostic })); process.exitCode = 1;
}
finally { listener.kill(); }
