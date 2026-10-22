import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

if (!process.argv.includes('--application-fixtures')) throw new Error('Explicit --application-fixtures opt-in required; no provider purchases are performed');
const target = resolve('.deploy-test-3f1/billing.env');
const original = await readFile(resolve('.deploy-test-3f1/staging.env'), 'utf8');
const entries = Object.fromEntries(original.trim().split(/\r?\n/).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
if (entries.COMPOSE_PROJECT_NAME !== 'clip-local-staging-3f1' || new URL(entries.DATABASE_URL).pathname !== '/clip_staging_3f1' || new URL(entries.DATABASE_URL).hostname !== 'postgres') throw new Error('Refusing non-isolated staging configuration');
Object.assign(entries, {
  APP_ENV_FILE: target.replaceAll('\\', '/'), BILLING_ENABLED: 'true',
  // Deliberately nonfunctional credentials: no calls to Stripe are authorized here.
  STRIPE_SECRET_KEY: 'sk_test_application_fixture_not_a_provider_credential',
  STRIPE_WEBHOOK_SECRET: `whsec_${randomBytes(32).toString('hex')}`,
  STRIPE_STARTER_PRICE_ID: 'price_application_fixture_starter',
  STRIPE_CREATOR_PRICE_ID: 'price_application_fixture_creator',
  STRIPE_PRO_PRICE_ID: 'price_application_fixture_pro',
});
await writeFile(target, Object.entries(entries).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
console.log('Prepared isolated BILLING_ENABLED=true APPLICATION INTEGRATION configuration; real Stripe acceptance remains pending.');
