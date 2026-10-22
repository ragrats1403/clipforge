import { describe, expect, it } from 'vitest';
import { loadConfig } from '@clip/config';
import { isLeaseExpired } from '../../workers/jobs/src/services.js';

const validEnvironment = {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:pass@localhost:5432/db', REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000', S3_REGION: 'us-east-1', S3_BUCKET: 'test-artifacts', S3_ACCESS_KEY_ID: 'fake', S3_SECRET_ACCESS_KEY: 'fake-secret',
  S3_FORCE_PATH_STYLE: 'true', SIGNED_URL_TTL_SECONDS: '60', API_HOST: '127.0.0.1', API_PORT: '3001', WEB_ORIGIN: 'http://localhost:3000',
  WORKER_ID: 'test-worker', WORKER_CONCURRENCY: '1', MAX_JOB_RETRIES: '3', OUTBOX_POLL_INTERVAL_MS: '100', RECONCILIATION_INTERVAL_MS: '500', DEV_AUTH_ENABLED: 'true',
  WORKER_LEASE_DURATION_MS: '30000', WORKER_HEARTBEAT_INTERVAL_MS: '10000'
};

describe('worker lease configuration', () => {
  it('accepts a heartbeat with sufficient lease margin', () => {
    const config = loadConfig(validEnvironment);
    expect(config.WORKER_HEARTBEAT_INTERVAL_MS).toBeLessThan(config.WORKER_LEASE_DURATION_MS);
  });
  it('rejects a heartbeat interval without sufficient margin', () => {
    expect(() => loadConfig({ ...validEnvironment, WORKER_LEASE_DURATION_MS: '10000', WORKER_HEARTBEAT_INTERVAL_MS: '6000' })).toThrow('Heartbeat interval must be at most half');
  });
});

describe('lease expiration', () => {
  it('detects only leases strictly before the reconciliation time', () => {
    const now = new Date('2026-09-29T00:00:00.000Z');
    expect(isLeaseExpired(new Date(now.getTime() - 1), now)).toBe(true);
    expect(isLeaseExpired(now, now)).toBe(false);
    expect(isLeaseExpired(new Date(now.getTime() + 1), now)).toBe(false);
  });
});

describe('candidate generation configuration',()=>{
  it('validates duration and inferred-gap ordering',()=>{
    expect(()=>loadConfig({...validEnvironment,MIN_CLIP_DURATION_SECONDS:'30',TARGET_CLIP_DURATION_SECONDS:'20',MAX_CLIP_DURATION_SECONDS:'60'})).toThrow('minimum <= target <= maximum');
    expect(()=>loadConfig({...validEnvironment,INFERRED_SPEECH_GAP_MS:'1000',STRONG_SPEECH_GAP_MS:'500'})).toThrow('Strong speech gap');
  });
});
