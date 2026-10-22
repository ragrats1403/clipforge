import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { registerAndEnroll } from './mfa.js';
import { stagingOperation } from './local-staging-operator.js';

const api = 'https://localhost:8443/api', origin = { Origin: 'https://localhost:8443' };
const fixture = 'tests/e2e/.generated/staging-accounting.mp4';
function provider(failTranscription: boolean) {
  execFileSync('docker', ['exec', 'clip-local-staging-3f1-acceptance-media-provider-1', 'node', '-e', `fetch('http://localhost:8080/control',{method:'POST',body:JSON.stringify({failTranscription:${failTranscription}})}).then(r=>{if(!r.ok)process.exit(1)})`], { stdio: 'pipe' });
}
test.beforeAll(() => {
  if (!existsSync(fixture)) execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fixture], { stdio: 'pipe' });
});
for (const retry of [false, true]) test(`automatic media accounting ${retry ? 'controlled failure and user retry' : 'success'}`, async ({ page }) => {
  provider(retry);
  try {
    await registerAndEnroll(page, 'Staging Accounting Disposable');
    const me = await (await page.request.get(`${api}/auth/me`)).json(), workspaceId = me.workspaces[0].workspace.id;
    expect(me.session.assurance).toBe('MFA_VERIFIED');
    const headers = { ...origin, 'x-workspace-id': workspaceId };
    stagingOperation(`const workspaceId=${JSON.stringify(workspaceId)},userId=${JSON.stringify(me.user.id)};
const owner=await db.workspaceMember.findUniqueOrThrow({where:{workspaceId_userId:{workspaceId,userId}},include:{user:true}});
if(owner.role!=='OWNER'||owner.user.displayName!=='Staging Accounting Disposable'||!owner.user.email.endsWith('@example.test'))throw new Error('Wrong fixture identity');
await db.creditGrant.create({data:{workspaceId,kind:'PAID_PERIOD',units:100000n,periodStart:new Date(Date.now()-60000),periodEnd:new Date(Date.now()+86400000),sourceId:'application-staging-accounting',idempotencyKey:'application-staging-accounting:'+workspaceId}});return true;`);
    await page.goto(`/projects?workspace=${workspaceId}`);
    await page.getByRole('button', { name: 'New project' }).first().click();
    await page.getByLabel('Project title').fill(`Accounting ${retry ? 'retry' : 'success'}`);
    await page.getByRole('button', { name: 'Create Project' }).click();
    await page.getByLabel('Upload source video').setInputFiles(fixture);
    await expect.poll(() => page.getByText(/Source status:/).textContent(), { timeout: 60_000 }).toContain('READY');
    await page.getByRole('button', { name: 'Process Video', exact: true }).click();
    const projectId = new URL(page.url()).pathname.split('/').at(-1)!;
    const state = () => stagingOperation<{ available: string; consumed: string; reserved: string; entries: number; active: number; settled: number; runs: number }>(`const workspaceId=${JSON.stringify(workspaceId)},balance=await credits.balance(workspaceId);return{available:balance.available,consumed:balance.consumed,reserved:balance.reserved,entries:await db.creditLedgerEntry.count({where:{workspaceId}}),active:await db.creditReservation.count({where:{workspaceId,status:'ACTIVE'}}),settled:await db.creditReservation.count({where:{workspaceId,status:'SETTLED'}}),runs:await db.projectWorkflowRun.count({where:{workspaceId}})};`);
    if (retry) {
      await expect.poll(() => page.getByText(/Workflow:/).textContent(), { timeout: 90_000 }).toContain('FAILED');
      // Current documented policy charges verified source processing at dispatch,
      // rather than refunding the full source charge on a downstream failure.
      expect(state()).toMatchObject({ consumed: '1000', entries: 1, settled: 1, active: 0, available: '99000' });
      provider(false);
      await page.getByRole('button', { name: 'Retry failed work', exact: true }).click();
      const runId = stagingOperation<string>(`return(await db.projectWorkflowRun.findFirstOrThrow({where:{projectId:${JSON.stringify(projectId)}}})).id;`);
      const duplicate = await page.request.post(`${api}/projects/${projectId}/workflow-runs/${runId}/retry`, { headers });
      expect([201, 409]).toContain(duplicate.status());
    }
    await expect.poll(() => page.getByText(/Workflow:/).textContent(), { timeout: 300_000 }).toContain('COMPLETED');
    const card = page.locator('article').filter({ hasText: 'Clip #1' });
    await expect(card).toContainText('READY');
    const downloadPromise = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Download clip 1' }).click();
    const path = await (await downloadPromise).path(); expect(path).toBeTruthy();
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path!], { encoding: 'utf8' }));
    expect(probe.streams.some((s: { codec_type: string }) => s.codec_type === 'video')).toBe(true);
    expect(state()).toEqual({ available: '99000', consumed: '1000', reserved: '0', entries: 1, active: 0, settled: 1, runs: 1 });
    expect((await page.request.get(`${api}/projects/${projectId}`, { headers: { ...headers, 'x-workspace-id': '00000000-0000-4000-8000-000000000001' } })).status()).toBe(404);
    execFileSync('docker', ['restart', 'clip-local-staging-3f1-api-1', 'clip-local-staging-3f1-worker-1'], { stdio: 'pipe' });
    await expect.poll(async () => (await page.request.get(`${api}/health/ready`)).status(), { timeout: 60_000 }).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/Workflow:/)).toContainText('COMPLETED');
    expect(state().entries).toBe(1);
    await page.goto(`/usage?workspace=${workspaceId}`);
    const summary = await (await page.request.get(`${api}/billing/summary`, { headers })).json();
    expect(summary.credits).toMatchObject({ availableUnits: '99000', consumedUnits: '1000', reservedUnits: '0' });
    await expect(page.getByText('99 AI credits available', { exact: false })).toBeVisible();
    await expect(page.getByText('Unlimited — Internal Admin')).toHaveCount(0);
  } finally { provider(false); }
});
