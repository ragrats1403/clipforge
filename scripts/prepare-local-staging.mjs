import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Never read or copy the development database URL, signing secret, or MFA key.
const dir = resolve('.deploy-test-3f1');
await mkdir(dir, { recursive: true });
const target = resolve(dir, 'staging.env');
try { await readFile(target); throw new Error('Configuration exists; preserve it rather than rotating secrets'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const secret = () => randomBytes(32).toString('hex');
const password = secret();
const values = {
  COMPOSE_PROJECT_NAME: 'clip-local-staging-3f1', APP_ENV_FILE: target.replaceAll('\\', '/'),
  BUILD_VERSION: 'local-staging-3f1', NODE_ENV: 'production',
  POSTGRES_USER: 'clip_staging', POSTGRES_PASSWORD: password, POSTGRES_DB: 'clip_staging_3f1',
  DATABASE_URL: `postgresql://clip_staging:${password}@postgres:5432/clip_staging_3f1?schema=public`,
  REDIS_URL: 'redis://redis:6379/0', QUEUE_NAMESPACE: 'local-staging-3f1',
  S3_ENDPOINT: 'http://minio:9000', S3_PUBLIC_ENDPOINT: 'https://localhost:8443', S3_REGION: 'us-east-1', S3_BUCKET: 'clip-local-staging-3f1',
  S3_ACCESS_KEY_ID: secret(), S3_SECRET_ACCESS_KEY: secret(), S3_FORCE_PATH_STYLE: 'true',
  APP_PUBLIC_URL: 'https://localhost:8443', WEB_ORIGIN: 'https://localhost:8443',
  NEXT_PUBLIC_API_URL: 'https://localhost:8443/api', NEXT_PUBLIC_AUTH_MODE: 'session',
  AUTH_MODE: 'session', DEV_AUTH_ENABLED: 'false', SESSION_COOKIE_SECURE: 'true',
  SESSION_COOKIE_NAME: 'clip_staging_session', ACTION_TOKEN_SIGNING_KEY: secret(),
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'), MFA_KEY_VERSION: 'staging-v1',
  METRICS_TOKEN: secret(), GRAFANA_ADMIN_PASSWORD: secret(), TRUST_PROXY: 'true',
  EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'security@staging.example.test', SMTP_HOST: 'local-smtp', SMTP_PORT: '1025',
  BILLING_ENABLED: 'false', URL_IMPORT_ENABLED: 'false',
  TRANSCRIPTION_PROVIDER: 'whisper-http', TRANSCRIPTION_ENDPOINT: 'http://inference-unavailable:8000',
  SEMANTIC_PROVIDER: 'openai-compatible', SEMANTIC_ENDPOINT: 'http://inference-unavailable:8000/v1',
  SEMANTIC_MODEL: 'not-configured', REFRAME_PROVIDER: 'local-center-fallback',
  WORKER_ID: 'local-staging-3f1-worker', WORKER_CONCURRENCY: '1', SCRATCH_ROOT: '/scratch',
};
await writeFile(target, Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
console.log('Created ignored isolated staging configuration. Billing disabled; real inference not configured.');
