import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { createRedis } from '@clip/queue';
import { AuthService } from '../../apps/api/src/auth.service.js';
import { OWNER_QUOTAS, OWNER_QUOTA_POLICY_VERSION, provisionOwnerAccount } from '../../apps/api/src/owner-provisioning.js';
import { verifyPassword } from '../../apps/api/src/password.js';
import { UsageService } from '../../apps/api/src/usage.service.js';

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: (process.env.INTEGRATION_DATABASE_URL ?? 'postgresql://clip_dev:clip_dev_password@localhost:5432/clip_integration?schema=public'),
  REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000', S3_REGION: 'us-east-1', S3_BUCKET: 'clip-artifacts',
  S3_ACCESS_KEY_ID: 'clip_dev_access', S3_SECRET_ACCESS_KEY: 'clip_dev_secret_key', S3_FORCE_PATH_STYLE: 'true',
  WEB_ORIGIN: 'http://localhost:3000', AUTH_MODE: 'session', DEV_AUTH_ENABLED: 'false', SESSION_COOKIE_SECURE: 'false'
});
const db = createPrismaClient(config.DATABASE_URL), redis = createRedis(config.REDIS_URL);
const auth = new AuthService(db, redis, config), usage = new UsageService(db, config);
const workspaceIds: string[] = [], userIds: string[] = [];

describe('owner account administrative provisioning', () => {
  afterAll(async () => {
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await redis.quit(); await db.$disconnect();
  });

  it('creates a verified owner through the production password path and logs in normally', async () => {
    const email = `owner-${randomUUID()}@example.test`, password = 'owner integration password 123';
    const result = await provisionOwnerAccount(db, { email, password, displayName: 'Development Owner' });
    workspaceIds.push(result.workspaceId); userIds.push(result.userId);
    const user = await db.user.findUniqueOrThrow({ where: { id: result.userId } });
    const membership = await db.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: result.workspaceId, userId: result.userId } } });
    const policy = await db.workspaceQuotaPolicy.findUniqueOrThrow({ where: { workspaceId: result.workspaceId } });
    expect(result).toMatchObject({ createdUser: true, createdWorkspace: true, passwordChanged: true });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/); expect(user.passwordHash).not.toContain(password);
    await expect(verifyPassword(user.passwordHash!, password)).resolves.toBe(true);
    expect(membership.role).toBe('OWNER');
    expect(policy).toMatchObject({ policyVersion: OWNER_QUOTA_POLICY_VERSION, ...OWNER_QUOTAS });
    const login = await auth.login({ email: email.toUpperCase(), password }, `owner-login-${randomUUID()}`, 'vitest');
    await expect(auth.authenticate(login.token)).rejects.toMatchObject({ code: 'MFA_REQUIRED' });
    await expect(auth.authenticate(login.token, true)).resolves.toMatchObject({ userId: result.userId, assurance: 'MFA_REQUIRED' });
  });

  it('reconciles the same account, workspace, membership, and policy without duplicates', async () => {
    const email = `repeat-owner-${randomUUID()}@example.test`, password = 'repeat owner integration password';
    const first = await provisionOwnerAccount(db, { email, password, displayName: 'Repeat Owner' });
    workspaceIds.push(first.workspaceId); userIds.push(first.userId);
    const second = await provisionOwnerAccount(db, { email: email.toUpperCase(), password, displayName: 'Repeat Owner Updated' });
    expect(second).toMatchObject({ userId: first.userId, workspaceId: first.workspaceId, quotaPolicyId: first.quotaPolicyId, createdUser: false, createdWorkspace: false, passwordChanged: false });
    expect(await db.user.count({ where: { normalizedEmail: email } })).toBe(1);
    expect(await db.workspaceMember.count({ where: { userId: first.userId, role: 'OWNER' } })).toBe(1);
    expect(await db.workspaceQuotaPolicy.count({ where: { workspaceId: first.workspaceId } })).toBe(1);
  });

  it('leaves ordinary registration verification and quota enforcement unchanged', async () => {
    const email = `ordinary-${randomUUID()}@example.test`;
    const registered = await auth.register({ email, password: 'ordinary integration password', displayName: 'Ordinary User' }, `ordinary-${randomUUID()}`, 'vitest');
    workspaceIds.push(registered.workspaceId); userIds.push(registered.user.id);
    const user = await db.user.findUniqueOrThrow({ where: { id: registered.user.id } });
    expect(user.emailVerifiedAt).toBeNull();
    await expect(auth.requireVerified(user.id)).rejects.toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    await db.workspaceQuotaPolicy.upsert({
      where: { workspaceId: registered.workspaceId },
      create: { workspaceId: registered.workspaceId, policyVersion: 'ordinary-test-policy', videoSecondsPerPeriod: 0n, workflowRunsPerPeriod: 0n, finalClipsPerPeriod: 0n, finalOutputSecondsPerPeriod: 0n, editRenderSecondsPerPeriod: 0n, storageBytes: 0n, maxConcurrentWorkflows: 1, maxSourceUploadBytes: 1n },
      update: { workflowRunsPerPeriod: 0n }
    });
    await expect(db.$transaction((tx) => usage.reserve(tx, registered.workspaceId, [{ metric: 'WORKFLOW_RUNS', quantity: 1n, sourceType: 'PROJECT_WORKFLOW_RUN', sourceId: randomUUID(), idempotencyKey: `ordinary:${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000) }]))).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
  });
});
