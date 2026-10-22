import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

function ignored(file: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '--no-index', '-q', '--', file], { stdio: 'pipe' });
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}

describe('initial Git source boundary', () => {
  it('excludes worker runtime caches at root and package depth', () => {
    for (const dir of ['media', 'render', 'reframe', 'composition', 'enhanced-composition', 'scratch']) {
      for (const prefix of ['', 'workers/jobs/']) {
        expect(ignored(`${prefix}.clip-platform-${dir}/private-artifact.json`)).toBe(true);
      }
    }
  });
  it('excludes credentials, recovery points, reports, models and generated media', () => {
    for (const file of ['.env', 'apps/api/.env.local', '.backups/current.dump', 'backups/current.dump', '.deploy-test-audit/session.json', 'test-results/trace.zip', '.models/model.onnx', 'private.pem', 'service-account-staging.json', 'source.mp4']) {
      expect(ignored(file)).toBe(true);
    }
  });
  it('retains source, migration SQL, environment examples and workflow definitions', () => {
    for (const file of ['.env.example', '.env.production.example', 'infrastructure/staging.env.example', 'infrastructure/oracle-staging.env.example', 'packages/database/prisma/migrations/example/migration.sql', 'apps/web/app/page.tsx', 'infrastructure/Dockerfile.worker', '.github/workflows/ci.yml', 'pnpm-lock.yaml']) {
      expect(ignored(file)).toBe(false);
    }
  });
});
