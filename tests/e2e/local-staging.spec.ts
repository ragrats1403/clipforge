import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { registerAndEnroll, totp, waitForFreshTotp } from './mfa.js';

test('production ingress: secure mandatory MFA, notification delivery, refresh, logout and returning login', async ({ page, context }) => {
  test.setTimeout(180_000);
  const account = await registerAndEnroll(page, 'Container Acceptance');
  const api = 'https://localhost:8443/api';
  const cookies = await context.cookies();
  expect(cookies.some(cookie => cookie.name === 'clip_staging_session' && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Lax')).toBe(true);
  let me = await page.request.get(`${api}/auth/me`);
  expect(me.status()).toBe(200);
  const initialIdentity = await me.json();
  expect(initialIdentity.session.assurance).toBe('MFA_VERIFIED');
  const workspaceId = initialIdentity.workspaces[0].workspace.id;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  const badOrigin = await page.request.post(`${api}/auth/logout`, { headers: { Origin: 'https://untrusted.example.test' } });
  expect(badOrigin.status()).toBe(403);
  expect((await page.request.post(`${api}/auth/logout`, { headers: { Origin: 'https://localhost:8443' } })).ok()).toBe(true);
  expect((await page.request.get(`${api}/auth/me`)).status()).toBe(401);
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
  me = await page.request.get(`${api}/auth/me`);
  const identity = await me.json();
  expect(identity.session.assurance).toBe('MFA_REQUIRED');
  const protectedResponse = await page.request.get(`${api}/projects`, { headers: { 'x-workspace-id': workspaceId } });
  expect([401, 403]).toContain(protectedResponse.status());
  await page.getByLabel('Six-digit code').fill(await waitForFreshTotp(account.secret));
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  expect((await (await page.request.get(`${api}/auth/me`)).json()).session.assurance).toBe('MFA_VERIFIED');
  // The unique recipient, not an unrelated pre-existing email, proves delivery.
  await expect.poll(async () => {
    const response = await fetch('http://127.0.0.1:18025/api/v1/messages');
    const value = await response.json() as { messages?: Array<{ Subject: string; To: Array<{ Address: string }> }> };
    return value.messages?.some(message => /authenticator|two.factor|security/i.test(message.Subject) && message.To.some(recipient => recipient.Address === account.email)) ?? false;
  }, { timeout: 60_000 }).toBe(true);
  const origin = { Origin: 'https://localhost:8443' };
  expect((await page.request.post(`${api}/auth/security/step-up`, { headers: origin, data: { password: account.password, code: await waitForFreshTotp(account.secret) } })).ok()).toBe(true);
  // Stop only the isolated mail sink. The committed operation must survive SMTP failure.
  execFileSync('docker', ['stop', 'clip-local-staging-3f1-local-smtp-1'], { stdio: 'pipe' });
  try {
    expect((await page.request.post(`${api}/auth/security/recovery-codes/regenerate`, { headers: origin })).ok()).toBe(true);
    await expect.poll(() => notificationState(account.email, 'RECOVERY_CODES_REGENERATED').attemptCount, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(notificationState(account.email, 'RECOVERY_CODES_REGENERATED').status).not.toBe('SENT');
    execFileSync('docker', ['restart', 'clip-local-staging-3f1-worker-1'], { stdio: 'pipe' });
  } finally {
    execFileSync('docker', ['start', 'clip-local-staging-3f1-local-smtp-1'], { stdio: 'pipe' });
  }
  await expect.poll(() => notificationState(account.email, 'RECOVERY_CODES_REGENERATED').status, { timeout: 60_000 }).toBe('SENT');
  expect(notificationState(account.email, 'MFA_ENROLLED').status).toBe('SENT');
  await expect.poll(async () => {
    const value = await (await fetch('http://127.0.0.1:18025/api/v1/messages')).json() as { messages?: Array<{ Subject: string; To: Array<{ Address: string }> }> };
    return value.messages?.filter(message => message.Subject === 'ClipForge: Recovery codes regenerated' && message.To.some(recipient => recipient.Address === account.email)).length ?? 0;
  }, { timeout: 30_000 }).toBe(1);
  expect((await page.request.get(`${api}/admin`)).status()).toBe(403);
});

function notificationState(email: string, type: string): { status?: string; attemptCount: number } {
  const source = `import {createPrismaClient} from '@clip/database'; const db=createPrismaClient(process.env.DATABASE_URL); try {const rows=await db.securityNotification.findMany({where:{recipientEmail:${JSON.stringify(email)},type:${JSON.stringify(type)}},select:{status:true,attemptCount:true}}); if(rows.length>1)throw new Error('Duplicate notification intent');console.log(JSON.stringify(rows[0]??{attemptCount:0}));}finally{await db.$disconnect()}`;
  return JSON.parse(execFileSync('docker', ['exec', '-i', 'clip-local-staging-3f1-api-1', 'node', '--input-type=module'], { input: source, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }));
}

test('ordinary MFA customer uploads through HTTPS, worker persists ingestion artifacts and private URLs reject unsigned access', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await registerAndEnroll(page, 'Container Creator');
  const api = 'https://localhost:8443/api';
  const identity = await (await page.request.get(`${api}/auth/me`)).json();
  const workspaceId = identity.workspaces[0].workspace.id;
  const title = `Container Creator ${Date.now()}`;
  mkdirSync('tests/e2e/.generated', { recursive: true });
  const fixture = 'tests/e2e/.generated/local-staging-source.mp4';
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fixture], { stdio: 'pipe' });
  await page.goto(`/projects?workspace=${workspaceId}`);
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project title').fill(title);
  await page.getByRole('button', { name: 'Create Project' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByLabel('Upload source video').setInputFiles(fixture);
  await expect.poll(async () => page.getByText(/Source status:/).textContent(), { timeout: 90_000 }).toContain('READY');
  const projectId = new URL(page.url()).pathname.split('/').at(-1);
  const headers = { 'x-workspace-id': workspaceId };
  const project = await (await page.request.get(`${api}/projects/${projectId}`, { headers })).json();
  const assetId = project.sourceVideoAssetId;
  expect(typeof assetId).toBe('string');
  const media = await (await page.request.get(`${api}/media/${assetId}`, { headers })).json();
  expect(media.status).toBe('READY');
  expect(media.inspectionJob.status).toBe('SUCCEEDED');
  const source = await (await page.request.get(`${api}/media/${assetId}/source-url`, { headers })).json();
  expect(new URL(source.url).origin).toBe('https://localhost:8443');
  expect((await page.request.get(source.url)).status()).toBe(200);
  const unsigned = new URL(source.url); unsigned.search = '';
  expect((await page.request.get(unsigned.toString())).status()).toBe(403);
  const artifacts = await (await page.request.get(`${api}/media/${assetId}/artifacts`, { headers })).json();
  expect(artifacts.length).toBeGreaterThan(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText(/Source status:/)).toContainText('READY');
  const stranger = await browser.newContext({ ignoreHTTPSErrors: true });
  try { expect((await stranger.request.get(`${api}/media/${assetId}`, { headers })).status()).toBe(401); }
  finally { await stranger.close(); }
});

test('production ingress: trusted disposable administrator, MFA assurance, operational metrics and logout', async ({ page }) => {
  const email = `staging-admin-${Date.now()}@example.test`, password = randomBytes(24).toString('base64url');
  // Same existing trusted provisioning service; stdin avoids secret-bearing argv.
  const source = `import {createPrismaClient} from '@clip/database';
import {provisionOwnerAccount} from './dist/owner-provisioning.js';
if(new URL(process.env.DATABASE_URL).pathname!=='/clip_staging_3f1'||process.env.QUEUE_NAMESPACE!=='local-staging-3f1'||process.env.S3_BUCKET!=='clip-local-staging-3f1')throw new Error('Refusing administrator fixture outside isolated local staging');
const db=createPrismaClient(process.env.DATABASE_URL);
try { const account=await provisionOwnerAccount(db,${JSON.stringify({ email, password, displayName: 'Container Administrator' })});
await db.$transaction(async tx=>{await tx.user.update({where:{id:account.userId},data:{isSystemAdmin:true}});await tx.securityAuditEvent.create({data:{userId:account.userId,type:'SESSION_REVOKED',metadata:{reason:'trusted disposable staging administrator provisioning'}}});await tx.session.updateMany({where:{userId:account.userId,revokedAt:null},data:{revokedAt:new Date()}})});
} finally {await db.$disconnect()}`;
  execFileSync('docker', ['exec', '-i', 'clip-local-staging-3f1-api-1', 'node', '--input-type=module'], { input: source, stdio: ['pipe', 'pipe', 'pipe'] });
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Secure your account' })).toBeVisible();
  const api = 'https://localhost:8443/api';
  expect([401, 403]).toContain((await page.request.get(`${api}/admin`)).status());
  const secret = (await page.locator('code').textContent())!.trim();
  await page.getByLabel('Six-digit code').fill(totp(secret));
  await page.getByRole('button', { name: 'Verify authenticator' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await page.getByLabel('I saved these recovery codes').check();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect.poll(async () => (await page.request.get(`${api}/admin`)).status()).toBe(200);
  const dashboard = await (await page.request.get(`${api}/admin`)).json();
  expect(dashboard.mfa).toBe('ADMIN_MFA_VERIFIED');
  expect(dashboard.entitlement).toBe('Unlimited — Internal Admin');
  expect(dashboard.database).toBe('healthy');
  expect(dashboard.redis).toBe('healthy');
  expect(dashboard.worker.status).toBe('unavailable');
  await page.goto('/admin');
  await expect(page.getByText('Unlimited — Internal Admin').first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect((await page.request.get(`${api}/admin`)).status()).toBe(200);
  expect((await page.request.post(`${api}/auth/logout`, { headers: { Origin: 'https://localhost:8443' } })).ok()).toBe(true);
  expect((await page.request.get(`${api}/admin`)).status()).toBe(401);
});
