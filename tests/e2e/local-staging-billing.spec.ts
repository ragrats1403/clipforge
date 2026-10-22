import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { registerAndEnroll } from './mfa.js';
import { stagingOperation } from './local-staging-operator.js';

const api = 'https://localhost:8443/api', origin = { Origin: 'https://localhost:8443' };

test.beforeAll(() => {
  const fixture = 'tests/e2e/.generated/local-staging-source.mp4';
  if (!existsSync(fixture)) {
    mkdirSync('tests/e2e/.generated', { recursive: true });
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fixture], { stdio: 'pipe' });
  }
});

test('billing-enabled HTTPS enforces MFA, ownership, commercial entitlements and CSRF', async ({ page, context }) => {
  const account = await registerAndEnroll(page, '3F1B Disposable Customer');
  const me = await (await page.request.get(`${api}/auth/me`)).json();
  const workspaceId = me.workspaces[0].workspace.id, headers = { ...origin, 'x-workspace-id': workspaceId };
  const fixture = stagingOperation<{ units: string }>(`
const workspaceId=${JSON.stringify(workspaceId)},userId=${JSON.stringify(me.user.id)};
const member=await db.workspaceMember.findUniqueOrThrow({where:{workspaceId_userId:{workspaceId,userId}},include:{user:true}});
if(member.role!=='OWNER'||!member.user.email.endsWith('@example.test')||member.user.displayName!=='3F1B Disposable Customer')throw new Error('Not the disposable fixture owner');
const start=new Date(Date.now()-60000),end=new Date(Date.now()+86400000*30),plan=PLAN_CATALOG.STARTER;
await db.$transaction(async tx=>{
await tx.workspaceQuotaPolicy.update({where:{workspaceId},data:{policyVersion:'plan-starter-v1',storageBytes:plan.storageBytes,maxConcurrentWorkflows:plan.workflowConcurrency,maxSourceUploadBytes:plan.maxUploadBytes}});
await tx.workspaceBillingAccount.upsert({where:{workspaceId},update:{stripeCustomerId:'application_fixture_customer_'+workspaceId},create:{workspaceId,stripeCustomerId:'application_fixture_customer_'+workspaceId}});
const data={currentPlan:'STARTER',status:'ACTIVE',stripeSubscriptionId:'application_fixture_subscription_'+workspaceId,stripePriceId:config.STRIPE_STARTER_PRICE_ID,currentPeriodStart:start,currentPeriodEnd:end};
await tx.workspaceProductEntitlement.upsert({where:{workspaceId_productCode:{workspaceId,productCode:'CLIPPING'}},update:data,create:{workspaceId,productCode:'CLIPPING',...data}});
await tx.creditGrant.create({data:{workspaceId,kind:'PAID_PERIOD',units:plan.monthlyCreditUnits,periodStart:start,periodEnd:end,sourceId:'application_fixture_subscription_'+workspaceId,idempotencyKey:'application-fixture:'+workspaceId}});
});return{units:plan.monthlyCreditUnits};`);
  expect(fixture.units).toBe('100000');
  const summary = await (await page.request.get(`${api}/billing/summary`, { headers })).json();
  expect(summary.account).toMatchObject({ currentPlan: 'STARTER', status: 'ACTIVE' });
  expect(summary.credits.availableUnits).toBe('100000');
  const isolation = stagingOperation<{ metered: boolean; internalExempt: boolean; grants: number }>(`
const userId=${JSON.stringify(me.user.id)},workspaceId=${JSON.stringify(workspaceId)};await db.user.update({where:{id:userId},data:{isSystemAdmin:true}});
try{const outcome=await Promise.allSettled([db.$transaction(tx=>credits.reserve(tx,workspaceId,'ADMIN_COMMERCIAL_FIXTURE',randomUUID(),100001n,randomUUID()))]);
const internal=await db.workspace.create({data:{name:'3F1B Internal Fixture',members:{create:{userId,role:'OWNER'}},quotaPolicy:{create:{policyVersion:'internal-owner-quota-v1'}}}});
const exempt=await db.$transaction(tx=>credits.reserve(tx,internal.id,'INTERNAL_FIXTURE',randomUUID(),999999n,randomUUID()));return{metered:outcome[0].status==='rejected',internalExempt:exempt===null,grants:await db.creditGrant.count({where:{workspaceId:internal.id}})};
}finally{await db.user.update({where:{id:userId},data:{isSystemAdmin:false}});}`);
  expect(isolation).toEqual({ metered: true, internalExempt: true, grants: 0 });
  expect((await context.cookies()).some(cookie => cookie.name === 'clip_staging_session' && cookie.secure && cookie.httpOnly)).toBe(true);
  expect((await page.request.get(`${api}/admin`)).status()).toBe(403);
  expect((await page.request.post(`${api}/billing/checkout`, { headers: { ...headers, Origin: 'https://untrusted.example.test' }, data: { planCode: 'PRO' } })).status()).toBe(403);
  expect((await page.request.post(`${api}/billing/checkout`, { headers, data: { planCode: 'PRO' } })).status()).toBe(409); // Existing subscription: portal required, no Stripe request.
  stagingOperation(`await db.workspaceMember.update({where:{workspaceId_userId:{workspaceId:${JSON.stringify(workspaceId)},userId:${JSON.stringify(me.user.id)}}},data:{role:'VIEWER'}});return true;`);
  try { expect((await page.request.post(`${api}/billing/checkout`, { headers, data: { planCode: 'PRO' } })).status()).toBe(404); }
  finally { stagingOperation(`await db.workspaceMember.update({where:{workspaceId_userId:{workspaceId:${JSON.stringify(workspaceId)},userId:${JSON.stringify(me.user.id)}}},data:{role:'OWNER'}});return true;`); }
  await page.goto(`/usage?workspace=${workspaceId}`);
  await expect(page.getByText('STARTER', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Unlimited — Internal Admin')).toHaveCount(0);
  await page.request.post(`${api}/auth/logout`, { headers: origin });
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email); await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Two-factor verification' })).toBeVisible();
  expect((await page.request.get(`${api}/billing/summary`, { headers })).status()).toBe(403);
});

test('ordinary customer receives HTTP credit preflight rejection before transcription or workflow creation', async ({ page }) => {
  await registerAndEnroll(page, '3F1B Preflight Customer');
  const me = await (await page.request.get(`${api}/auth/me`)).json(), workspaceId = me.workspaces[0].workspace.id;
  const headers = { ...origin, 'x-workspace-id': workspaceId }, body = readFileSync('tests/e2e/.generated/local-staging-source.mp4');
  const project = await (await page.request.post(`${api}/projects`, { headers, data: { title: '3F1B Insufficient Credits' } })).json();
  const uploadResponse = await page.request.post(`${api}/media/uploads`, { headers, data: { fileName: 'credit-preflight.mp4', contentType: 'video/mp4', sizeBytes: body.length } });
  expect(uploadResponse.status()).toBe(201);
  const upload = await uploadResponse.json();
  expect((await page.request.put(upload.uploadUrl, { headers: upload.requiredHeaders, data: body })).ok()).toBe(true);
  expect((await page.request.post(`${api}/media/${upload.assetId}/finalize`, { headers })).ok()).toBe(true);
  await expect.poll(async () => (await (await page.request.get(`${api}/media/${upload.assetId}`, { headers })).json()).status, { timeout: 45_000 }).toBe('READY');
  expect((await page.request.post(`${api}/projects/${project.id}/source`, { headers, data: { videoAssetId: upload.assetId } })).ok()).toBe(true);
  stagingOperation(`const workspaceId=${JSON.stringify(workspaceId)},grant=await db.creditGrant.create({data:{workspaceId,kind:'PAID_PERIOD',units:100000n,periodStart:new Date(Date.now()-60000),periodEnd:new Date(Date.now()+86400000),sourceId:'application-fixture-preflight',idempotencyKey:'application-fixture-preflight:'+workspaceId}});await db.creditLedgerEntry.create({data:{workspaceId,grantId:grant.id,units:-99950n,entryType:'CONSUMPTION',sourceType:'APPLICATION_PRIOR_USAGE_FIXTURE',sourceId:workspaceId,idempotencyKey:'prior-usage-fixture:'+workspaceId,accountingVersion:CREDIT_ACCOUNTING_VERSION}});return true;`);
  await page.goto(`/projects/${project.id}?workspace=${workspaceId}`);
  await expect(page.getByRole('button', { name: 'Process Video', exact: true })).toBeEnabled();
  const response = page.waitForResponse(value => value.url().endsWith(`/projects/${project.id}/workflow-runs`) && value.request().method() === 'POST');
  await page.getByRole('button', { name: 'Process Video', exact: true }).click();
  expect((await response).status()).toBe(402);
  await expect(page.getByText('This video requires more AI credits than are available')).toBeVisible();
  const state = stagingOperation<{ workflows: number; transcriptionJobs: number; reservations: number; available: string }>(`const workspaceId=${JSON.stringify(workspaceId)};return{workflows:await db.projectWorkflowRun.count({where:{workspaceId}}),transcriptionJobs:await db.processingJob.count({where:{workspaceId,type:'TRANSCRIPTION'}}),reservations:await db.creditReservation.count({where:{workspaceId}}),available:(await credits.balance(workspaceId)).available};`);
  expect(state).toEqual({ workflows: 0, transcriptionJobs: 0, reservations: 0, available: '50' });
});

test('container credit ledger reserves, rejects overspend, releases failure, settles once, and survives restart', async ({ page }) => {
  await registerAndEnroll(page, '3F1B Ledger Customer');
  const me = await (await page.request.get(`${api}/auth/me`)).json(), workspaceId = me.workspaces[0].workspace.id;
  const result = stagingOperation<{ rejected: number; available: string; consumed: string; entries: number; released: number }>(`
const workspaceId=${JSON.stringify(workspaceId)},start=new Date(Date.now()-60000),end=new Date(Date.now()+86400000);
await db.creditGrant.create({data:{workspaceId,kind:'PAID_PERIOD',units:100000n,periodStart:start,periodEnd:end,sourceId:'application-fixture-ledger',idempotencyKey:'application-fixture-ledger:'+workspaceId}});
const sourceId=randomUUID();await db.$transaction(tx=>credits.reserve(tx,workspaceId,'ACCEPTANCE_FIXTURE',sourceId,60000n,'fixture:'+sourceId));
const overspend=await Promise.allSettled([db.$transaction(tx=>credits.reserve(tx,workspaceId,'ACCEPTANCE_FIXTURE',randomUUID(),60000n,randomUUID()))]);
await credits.release('ACCEPTANCE_FIXTURE',sourceId);
const retryId=randomUUID();await db.$transaction(tx=>credits.reserve(tx,workspaceId,'ACCEPTANCE_FIXTURE',retryId,1000n,'fixture:'+retryId));
await Promise.all([credits.settle('ACCEPTANCE_FIXTURE',retryId),credits.settle('ACCEPTANCE_FIXTURE',retryId)]);
const balance=await credits.balance(workspaceId);return{rejected:overspend.filter(x=>x.status==='rejected').length,available:balance.available,consumed:balance.consumed,entries:await db.creditLedgerEntry.count({where:{workspaceId}}),released:await db.creditReservation.count({where:{workspaceId,status:'RELEASED'}})};`);
  expect(result).toEqual({ rejected: 1, available: '99000', consumed: '1000', entries: 1, released: 1 });
  const headers = { ...origin, 'x-workspace-id': workspaceId };
  execFileSync('docker', ['restart', 'clip-local-staging-3f1-api-1', 'clip-local-staging-3f1-worker-1'], { stdio: 'pipe' });
  await expect.poll(async () => (await page.request.get(`${api}/health/ready`)).status(), { timeout: 45_000 }).toBe(200);
  const summary = await (await page.request.get(`${api}/billing/summary`, { headers })).json();
  expect(summary.credits).toMatchObject({ availableUnits: '99000', consumedUnits: '1000', reservedUnits: '0' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
});

test('billing-enabled signature validation rejects invalid signatures without state mutation', async ({ request }) => {
  const before = stagingOperation<number>('return db.billingWebhookEvent.count();');
  const response = await request.post(`${api}/billing/webhooks/stripe`, { headers: { 'stripe-signature': 'invalid-test-signature' }, data: { id: 'application-fixture-invalid', type: 'invoice.paid', livemode: false } });
  expect(response.status()).toBe(400);
  expect(stagingOperation<number>('return db.billingWebhookEvent.count();')).toBe(before);
});

test('funded application fixture executes the real queue worker and releases/re-reserves a failed synthetic job', async ({ page }) => {
  await registerAndEnroll(page, '3F1B Worker Billing Fixture');
  const me = await (await page.request.get(`${api}/auth/me`)).json(), workspaceId = me.workspaces[0].workspace.id;
  // Controlled application integration, NOT a billable AI workflow or Stripe purchase.
  const job = stagingOperation<{ id: string }>(`
const workspaceId=${JSON.stringify(workspaceId)};await db.creditGrant.create({data:{workspaceId,kind:'PAID_PERIOD',units:100000n,periodStart:new Date(Date.now()-60000),periodEnd:new Date(Date.now()+86400000),sourceId:'application-fixture-worker',idempotencyKey:'application-fixture-worker:'+workspaceId}});
const user=await db.user.findUniqueOrThrow({where:{id:${JSON.stringify(me.user.id)}}});
const jobs=new JobsService(db,storage,config);const job=await jobs.create({externalUserId:user.externalId,workspaceId},{message:'Billing acceptance fixture',repeat:2,failOnce:true});
await db.$transaction(tx=>credits.reserve(tx,workspaceId,'ACCEPTANCE_WORKER_FIXTURE',job.id,1000n,'fixture-worker:'+job.id));return{id:job.id};`);
  await expect.poll(() => stagingOperation<string>(`return(await db.processingJob.findUniqueOrThrow({where:{id:${JSON.stringify(job.id)}}})).status;`), { timeout: 30_000 }).toBe('FAILED');
  const released = stagingOperation<{ available: string }>(`await credits.release('ACCEPTANCE_WORKER_FIXTURE',${JSON.stringify(job.id)});return credits.balance(${JSON.stringify(workspaceId)});`);
  expect(released.available).toBe('100000');
  stagingOperation(`const user=await db.user.findUniqueOrThrow({where:{id:${JSON.stringify(me.user.id)}}});const jobs=new JobsService(db,storage,config);await db.$transaction(tx=>credits.reserve(tx,${JSON.stringify(workspaceId)},'ACCEPTANCE_WORKER_FIXTURE',${JSON.stringify(job.id)},1000n,'fixture-worker-retry:'+${JSON.stringify(job.id)}));await jobs.retry({externalUserId:user.externalId,workspaceId:${JSON.stringify(workspaceId)}},${JSON.stringify(job.id)});return true;`);
  await expect.poll(() => stagingOperation<string>(`return(await db.processingJob.findUniqueOrThrow({where:{id:${JSON.stringify(job.id)}}})).status;`), { timeout: 30_000 }).toBe('SUCCEEDED');
  const settled = stagingOperation<{ available: string; entries: number; attempts: string[]; artifacts: number }>(`await credits.settle('ACCEPTANCE_WORKER_FIXTURE',${JSON.stringify(job.id)});await credits.settle('ACCEPTANCE_WORKER_FIXTURE',${JSON.stringify(job.id)});const balance=await credits.balance(${JSON.stringify(workspaceId)});return{available:balance.available,entries:await db.creditLedgerEntry.count({where:{workspaceId:${JSON.stringify(workspaceId)}}}),attempts:(await db.jobAttempt.findMany({where:{jobId:${JSON.stringify(job.id)}},orderBy:{attemptNumber:'asc'},select:{status:true}})).map(x=>x.status),artifacts:await db.artifact.count({where:{jobId:${JSON.stringify(job.id)}}})};`);
  expect(settled).toEqual({ available: '99000', entries: 1, attempts: ['FAILED', 'SUCCEEDED'], artifacts: 1 });
});
