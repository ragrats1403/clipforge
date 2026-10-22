import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolveJobQueueName, SYNTHETIC_QUEUE } from '@clip/queue';
import { assertDisposableDatabaseUrl } from '../../scripts/assert-disposable-database.mjs';

describe('job queue isolation', () => {
  it('uses a test-only queue by default under the test runner', () => {
    expect(SYNTHETIC_QUEUE).toBe('synthetic-jobs--test');
  });

  it('supports an explicit bounded environment namespace', () => {
    expect(resolveJobQueueName('stripe-acceptance')).toBe('synthetic-jobs--stripe-acceptance');
  });

  it('rejects unsafe or ambiguous namespaces', () => {
    expect(() => resolveJobQueueName('integration:shared')).toThrow(/QUEUE_NAMESPACE/);
    expect(() => resolveJobQueueName('../production')).toThrow(/QUEUE_NAMESPACE/);
  });

  it('keeps integration cleanup away from the normal development database', () => {
    const runner = readFileSync('scripts/run-integration.mjs', 'utf8');
    expect(runner).toContain('clip_integration');
    expect(runner).toContain('assert-disposable-database.mjs');
    const integrationFiles = readdirSync('tests/integration', { recursive: true })
      .filter((entry): entry is string => typeof entry === 'string' && entry.endsWith('.ts'));
    for (const entry of integrationFiles) {
      expect(readFileSync(join('tests/integration', entry), 'utf8')).not.toContain('/clip_platform?schema=public');
    }
  });

  it('allows only explicit disposable test database families', () => {
    expect(assertDisposableDatabaseUrl('postgresql://example/clip_integration_run_1?schema=public')).toBe('clip_integration_run_1');
    expect(assertDisposableDatabaseUrl('postgresql://example/clip_e2e?schema=public')).toBe('clip_e2e');
    expect(assertDisposableDatabaseUrl('postgresql://example/clip_disruption_1?schema=public')).toBe('clip_disruption_1');
    expect(assertDisposableDatabaseUrl('postgresql://example/clip_restore_verify_1?schema=public')).toBe('clip_restore_verify_1');
    expect(() => assertDisposableDatabaseUrl('postgresql://example/clip_platform?schema=public')).toThrow(/Refusing destructive/);
    expect(() => assertDisposableDatabaseUrl('postgresql://example/postgres')).toThrow(/Refusing destructive/);
    expect(() => assertDisposableDatabaseUrl(undefined)).toThrow(/required/);
  });

  it('guards every destructive test runner and removes the disruption fallback', () => {
    expect(readFileSync('scripts/run-integration.ps1', 'utf8')).toContain('pnpm test:integration');
    for (const runner of ['scripts/run-integration.mjs', 'scripts/run-e2e.ps1', 'scripts/run-disruption.ps1']) {
      expect(readFileSync(runner, 'utf8')).toContain('assert-disposable-database.mjs');
    }
    expect(readFileSync('scripts/backup-restore-verify.ps1', 'utf8')).toContain('assert-disposable-database.mjs');
    expect(readFileSync('tests/disruption/driver.mjs', 'utf8')).not.toContain('/clip_platform?schema=public');
  });
});
