import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { registerAndEnroll } from './mfa.js';
import { stagingOperation } from './local-staging-operator.js';
const workspaceId = '92f701cf-e6ed-4cf6-890f-5683aeda0c5f', api = 'https://localhost:8443/api';
const source = process.env.REAL_AI_USE_SHORT_SOURCE === 'true' ? 'tests/e2e/.generated/real-ai-short.mp4' : 'tests/e2e/.generated/real-ai-speech-small.mp4', manifest = '.deploy-test-3f1/real-ai-run.json', session = '.deploy-test-3f1/real-ai-session.json';
type State = { userId: string; projectId?: string; abandonedProjectId?: string; priorFailedRunId?: string; batchTwoFailedRunId?: string; sourceRevision?: string; runId?: string; before: string; failedOnce?: boolean; complete?: boolean };
type Evidence = {
  transcript: { status: string; model: string; durationMs: string; words: Array<{ startMs: number; endMs: number }> };
  ranking: { status: string; model: string; evaluatedCount: number };
  selection: { status: string; model: string; selections: Array<{ finalStartMs: number; finalEndMs: number }> };
  balance: { available: string; reserved: string }; ledger: Array<{ units: string; sourceId: string }>;
  reservations: Array<{ status: string }>; captions: Array<{ id: string; status: string; timelineDurationMs: number; cues: Array<{ startMs: number; endMs: number }> }>;
};
test('finite paid OWNER runs real Whisper and Qwen through failure, retry and final video', async ({ page, context }) => {
  const started = Date.now(), samples: object[] = [];
  const sample = () => { try { samples.push({ at: new Date().toISOString(), gpu: execFileSync('nvidia-smi', ['--query-gpu=memory.used,utilization.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 5000 }).trim(), containers: execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}} RAM={{.MemUsage}} CPU={{.CPUPerc}}', 'clip-local-staging-3f1-worker-1', 'clip-local-staging-3f1-staging-whisper-1'], { encoding: 'utf8', timeout: 8000 }).trim() }); } catch { samples.push({ at: new Date().toISOString(), probeFailed: true }); } };
  sample(); const monitor = setInterval(sample, 10000);
  let state: State;
  const headers = { Origin: 'https://localhost:8443', 'x-workspace-id': workspaceId };
  const save = () => writeFileSync(manifest, JSON.stringify(state, null, 2));
  try {
    if (existsSync(manifest)) {
      state = JSON.parse(readFileSync(manifest, 'utf8'));
      const saved = JSON.parse(readFileSync(session, 'utf8'));
      await context.addCookies(saved.cookies);
      await page.goto(`/projects?workspace=${workspaceId}`);
    } else {
      await registerAndEnroll(page, 'Real AI Staging Disposable');
      const me = await (await page.request.get(`${api}/auth/me`)).json();
      expect(me.session.assurance).toBe('MFA_VERIFIED');
      const before = stagingOperation<string>(`const target=${JSON.stringify(workspaceId)},userId=${JSON.stringify(me.user.id)};
const user=await db.user.findUniqueOrThrow({where:{id:userId}});
if(user.displayName!=='Real AI Staging Disposable'||!user.email.endsWith('@example.test')||user.isSystemAdmin||!user.emailVerifiedAt)throw new Error('Wrong disposable user');
const entitlement=await db.workspaceProductEntitlement.findUniqueOrThrow({where:{workspaceId_productCode:{workspaceId:target,productCode:'CLIPPING'}}});
const account=await db.workspaceBillingAccount.findUniqueOrThrow({where:{workspaceId:target}});
const policy=await db.workspaceQuotaPolicy.findUniqueOrThrow({where:{workspaceId:target}});
if(entitlement.stripeSubscriptionId!=='sub_1US7JUB3qGhJjnlwNYKZro5f'||entitlement.status!=='ACTIVE'||entitlement.currentPlan!=='STARTER'||account.stripeCustomerId!=='cus_VT3Qsh8W5LSt7g'||policy.policyVersion!=='plan-starter-v1')throw new Error('Wrong funded staging workspace');
const member=await db.workspaceMember.findUnique({where:{workspaceId_userId:{workspaceId:target,userId}}});
if(member)throw new Error('Not a fresh fixture membership');
await db.workspaceMember.create({data:{workspaceId:target,userId,role:'OWNER'}});
return(await credits.balance(target)).available;`);
      state = { userId: me.user.id, before }; save();
      await context.storageState({ path: session });
    }
    const identity = await (await page.request.get(`${api}/auth/me`)).json();
    expect(identity.user.id).toBe(state.userId); expect(identity.session.assurance).toBe('MFA_VERIFIED');
    expect(identity.workspaces.find((w: { workspace: { id: string } }) => w.workspace.id === workspaceId).role).toBe('OWNER');
    const revision = process.env.REAL_AI_SINGLE_BOUNDARY === 'true' ? 'short-single-boundary-v1' : 'short-v1';
    if (process.env.REAL_AI_USE_SHORT_SOURCE === 'true' && state.sourceRevision !== revision) {
      expect(state.runId).toBeTruthy();
      const prior = await (await page.request.get(`${api}/projects/${state.projectId}/workflow-runs/${state.runId}`, { headers })).json();
      expect(prior.status).toBe('FAILED');
      if (state.sourceRevision === 'short-v1') state.batchTwoFailedRunId = state.runId;
      else state.priorFailedRunId = state.runId;
      delete state.runId; delete state.projectId;
      state.sourceRevision = revision; state.failedOnce = false; state.complete = false;
      state.before = stagingOperation<string>(`return(await credits.balance(${JSON.stringify(workspaceId)})).available;`); save();
    }
    if (state.projectId && !state.runId && (await page.request.get(`${api}/projects/${state.projectId}`, { headers })).status() === 404) {
      state.abandonedProjectId = state.projectId; delete state.projectId; save();
    }
    if (!state.projectId) {
      await page.goto(`/projects?workspace=${workspaceId}`);
      await page.getByLabel('Current workspace').selectOption(workspaceId);
      await expect(page.getByLabel('Current workspace')).toHaveValue(workspaceId);
      await page.getByRole('button', { name: 'New project' }).first().click();
      await page.getByLabel('Project title').fill('Real AI original narrated lesson');
      await page.getByRole('button', { name: 'Create Project' }).click();
      await page.getByLabel('Upload source video').setInputFiles(source);
      await expect.poll(() => page.getByText(/Source status:/).textContent(), { timeout: 120000 }).toContain('READY');
      state.projectId = new URL(page.url()).pathname.split('/').at(-1)!; save();
    }
    await page.goto(`/projects/${state.projectId}?workspace=${workspaceId}`);
    if (!state.runId) {
      execFileSync('docker', ['stop', 'clip-local-staging-3f1-staging-whisper-1'], { stdio: 'pipe' });
      const response = page.waitForResponse(r => r.url().endsWith('/workflow-runs') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Process Video', exact: true }).click();
      const created = await response; expect(created.ok()).toBe(true); state.runId = (await created.json()).id; save();
      await expect.poll(() => page.getByText(/Workflow:/).textContent(), { timeout: 90000 }).toContain('FAILED');
      state.failedOnce = true; save();
    }
    execFileSync('docker', ['start', 'clip-local-staging-3f1-staging-whisper-1'], { stdio: 'pipe' });
    await expect.poll(() => {
      try { return execFileSync('docker', ['exec', 'clip-local-staging-3f1-worker-1', 'node', '-e', "fetch('http://staging-whisper:8000/v1/models').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"], { stdio: 'pipe', timeout: 8000 }).length === 0; } catch { return false; }
    }, { timeout: 60000 }).toBe(true);
    const current = await (await page.request.get(`${api}/projects/${state.projectId}/workflow-runs/${state.runId}`, { headers })).json();
    if (current.status === 'FAILED') {
      const retryResponse = page.waitForResponse(r => r.url().endsWith(`/${state.runId}/retry`) && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Retry failed work', exact: true }).click();
      expect((await retryResponse).ok()).toBe(true);
    }
    await expect.poll(async () => (await (await page.request.get(`${api}/projects/${state.projectId}/workflow-runs/${state.runId}`, { headers })).json()).status, { timeout: 900000, intervals: [1000, 3000, 5000] }).toMatch(/COMPLETED|FAILED/);
    await expect(page.getByText(/Workflow:/)).toContainText('COMPLETED');
    const evidence = stagingOperation(`const run=await db.projectWorkflowRun.findUniqueOrThrow({where:{id:${JSON.stringify(state.runId)}}});
const transcript=await db.transcript.findUniqueOrThrow({where:{id:run.transcriptId},include:{words:{orderBy:{index:'asc'}},segments:{orderBy:{index:'asc'}}}});
const ranking=await db.semanticRankingSet.findUniqueOrThrow({where:{id:run.semanticRankingSetId},include:{scores:{orderBy:{semanticRank:'asc'}}}});
const selection=await db.finalClipSelectionSet.findUniqueOrThrow({where:{id:run.finalSelectionSetId},include:{selections:{orderBy:{finalRank:'asc'}}}});
return{run,transcript,ranking,selection,balance:await credits.balance(run.workspaceId),ledger:await db.creditLedgerEntry.findMany({where:{workspaceId:run.workspaceId,sourceId:run.id}}),reservations:await db.creditReservation.findMany({where:{workspaceId:run.workspaceId,sourceId:run.id}}),jobs:await db.processingJob.findMany({where:{workspaceId:run.workspaceId,videoAssetId:run.sourceVideoAssetId},select:{id:true,type:true,status:true,startedAt:true,completedAt:true,failedAt:true,lastErrorCode:true,attempts:{select:{status:true,startedAt:true,finishedAt:true}}}}),captions:await db.captionSet.findMany({where:{workspaceId:run.workspaceId,transcriptId:transcript.id},include:{cues:{orderBy:{sequence:'asc'}}}}),reframes:await db.reframePlanSet.findMany({where:{workspaceId:run.workspaceId},select:{status:true,providerType:true,providerModel:true}})};`);
    writeFileSync('.deploy-test-3f1/real-ai-evidence.json', JSON.stringify(evidence, null, 2));
    const verified = evidence as Evidence, duration = Number(verified.transcript.durationMs);
    expect(verified.transcript).toMatchObject({ status: 'READY', model: 'Systran/faster-whisper-base.en' });
    expect(verified.transcript.words.length).toBeGreaterThan(100);
    for (let i = 0; i < verified.transcript.words.length; i++) {
      const word = verified.transcript.words[i]; expect(word.startMs).toBeGreaterThanOrEqual(i ? verified.transcript.words[i - 1].startMs : 0);
      expect(word.endMs).toBeGreaterThan(word.startMs); expect(word.endMs).toBeLessThanOrEqual(duration);
    }
    expect(verified.ranking).toMatchObject({ status: 'READY', model: 'qwen3:8b' });
    expect(verified.ranking.evaluatedCount).toBeGreaterThan(0);
    expect(verified.selection).toMatchObject({ status: 'READY', model: 'qwen3:8b' });
    expect(verified.selection.selections.length).toBeGreaterThan(0);
    for (const selected of verified.selection.selections) { expect(selected.finalStartMs).toBeGreaterThanOrEqual(0); expect(selected.finalEndMs).toBeLessThanOrEqual(duration); expect(selected.finalEndMs).toBeGreaterThan(selected.finalStartMs); }
    const charge = (BigInt(verified.transcript.durationMs) * 1000n + 59999n) / 60000n;
    expect(verified.ledger).toHaveLength(1); expect(verified.ledger[0]).toMatchObject({ units: String(-charge), sourceId: state.runId });
    expect(verified.balance).toMatchObject({ available: String(BigInt(state.before) - charge), reserved: '0' });
    expect(verified.reservations.every(r => r.status === 'SETTLED')).toBe(true);
    for (const captions of verified.captions) {
      expect(captions.status).toBe('READY'); expect(captions.cues.length).toBeGreaterThan(0);
      for (let i = 0; i < captions.cues.length; i++) { const cue = captions.cues[i]; expect(cue.startMs).toBeGreaterThanOrEqual(i ? captions.cues[i - 1].startMs : 0); expect(cue.endMs).toBeGreaterThan(cue.startMs); expect(cue.endMs).toBeLessThanOrEqual(captions.timelineDurationMs); }
      const link = await (await page.request.get(`${api}/caption-sets/${captions.id}/download`, { headers })).json();
      const captionFile = await page.request.get(link.url); expect(captionFile.ok()).toBe(true); expect((await captionFile.text()).startsWith('WEBVTT')).toBe(true);
    }
    const cards = page.locator('article').filter({ hasText: /Clip #\d+/ });
    expect(await cards.count()).toBeGreaterThan(0);
    const paths = [];
    for (let i = 0; i < await cards.count(); i++) {
      const card = cards.nth(i); await expect(card).toContainText('READY');
      await card.getByRole('button', { name: /Preview clip/ }).click();
      const preview = page.getByLabel('Final enhanced clip preview');
      await expect(preview).toHaveAttribute('src', /^https:\/\/localhost:8443\//);
      await preview.evaluate(async element => { const video = element as HTMLVideoElement; video.muted = true; await video.play(); });
      await expect.poll(() => preview.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(.25);
      await page.getByRole('button', { name: 'Close preview' }).click();
      const downloadPromise = page.waitForEvent('download'); await card.getByRole('button', { name: /Download clip/ }).click();
      const path = await (await downloadPromise).path(); expect(path).toBeTruthy();
      const target = `.deploy-test-3f1/real-ai-clip-${i + 1}.mp4`; copyFileSync(path!, target); paths.push(target);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', target], { encoding: 'utf8' }));
      expect(probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video')).toMatchObject({ codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p' });
      expect(probe.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
      writeFileSync(`${target}.json`, JSON.stringify({ ...probe, sha256: createHash('sha256').update(readFileSync(target)).digest('hex') }, null, 2));
    }
    state.complete = true; save();
    await page.goto(`/usage?workspace=${workspaceId}`);
    await expect(page.getByText('STARTER', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Unlimited — Internal Admin')).toHaveCount(0);
    expect((await page.request.get(`${api}/projects/${state.projectId}`, { headers: { ...headers, 'x-workspace-id': '00000000-0000-4000-8000-000000000001' } })).status()).toBe(404);
    writeFileSync('.deploy-test-3f1/real-ai-result.json', JSON.stringify({ elapsedMs: Date.now() - started, state, paths }, null, 2));
  } finally {
    clearInterval(monitor); sample();
    const captured = JSON.stringify(samples, null, 2);
    writeFileSync('.deploy-test-3f1/real-ai-resources.json', captured);
    writeFileSync(`.deploy-test-3f1/real-ai-resources-${started}.json`, captured);
    execFileSync('docker', ['start', 'clip-local-staging-3f1-staging-whisper-1'], { stdio: 'pipe' });
  }
});
