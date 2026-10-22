import {test,expect} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {stagingOperation} from './local-staging-operator.js';
const workspace='92f701cf-e6ed-4cf6-890f-5683aeda0c5f',api='https://localhost:8443/api',headers={Origin:'https://localhost:8443','x-workspace-id':workspace};
test('MFA paid customer renders supported edit modes from immutable real-AI intermediates',async({page,context})=>{
 await context.addCookies(JSON.parse(readFileSync('.deploy-test-3f1/real-ai-session.json','utf8')).cookies);
 const me=await page.request.get(`${api}/auth/me`);expect(me.status()).toBe(200);expect((await me.json()).session.assurance).toBe('MFA_VERIFIED');
 const clips=stagingOperation<Array<{id:string;captionSetId:string;reframePlanSetId:string;renderedClipId:string}>>(`return db.projectWorkflowClip.findMany({where:{workflowRunId:'91332bd2-0efa-47ba-b706-977d4b26f9c1',workspaceId:'${workspace}'},select:{id:true,captionSetId:true,reframePlanSetId:true,renderedClipId:true},orderBy:{finalRank:'asc'}});`);
 expect(clips.length).toBeGreaterThan(0);const clip=clips[0]!;
 const before=stagingOperation<{available:string}>(`return credits.balance('${workspace}');`);
 // Legacy direct entry stays disabled: do not bypass it for staging acceptance.
 expect((await page.request.post(`${api}/rendered-clips/${clip.renderedClipId}/final-compositions`,{headers,data:{captionSetId:clip.captionSetId,reframePlanSetId:clip.reframePlanSetId}})).status()).toBe(404);
 const outputs=[];
 for(const mode of ['CLEAN','BOLD_HIGHLIGHT','CAPTIONS_OFF']as const){
  const request={trimStartMs:0,trimEndMs:5000,captionsEnabled:mode!=='CAPTIONS_OFF',captionPresentationProfile:mode==='BOLD_HIGHLIGHT'?'BOLD_HIGHLIGHT':'CLEAN',cropMode:mode==='CAPTIONS_OFF'?'MANUAL_STATIC':'AUTO',manualCenterX:mode==='CAPTIONS_OFF'?.7:null,manualCenterY:mode==='CAPTIONS_OFF'?.5:null,captionOverrides:[]};
  const response=await page.request.post(`${api}/project-workflow-clips/${clip.id}/edit-revisions`,{headers,data:request});expect(response.ok()).toBe(true);const revision=await response.json();
  const initialResponse=await page.request.get(`${api}/clip-edit-revisions/${revision.id}`,{headers});expect(initialResponse.ok()).toBe(true);
  const needsRender=(await initialResponse.json()).render?.status!=='READY',restartWorker=mode==='CLEAN'&&needsRender;
  if(restartWorker)execFileSync('docker',['stop','--time','15','clip-local-staging-3f1-worker-1'],{stdio:'pipe',timeout:30000});
  try{
   const render=await page.request.post(`${api}/clip-edit-revisions/${revision.id}/render`,{headers});expect(render.ok()).toBe(true);
   if(restartWorker){const pending=await page.request.get(`${api}/clip-edit-revisions/${revision.id}`,{headers});const durable=await pending.json();expect(durable.render.status).toBe('BUILDING');expect(durable.render.job.status).toBe('QUEUED');}
  }finally{if(restartWorker)execFileSync('docker',['start','clip-local-staging-3f1-worker-1'],{stdio:'pipe',timeout:30000});}
  await expect.poll(async()=>{const r=await page.request.get(`${api}/clip-edit-revisions/${revision.id}`,{headers});return(await r.json()).render?.status;},{timeout:120000,intervals:[500,1000,2000]}).toBe('READY');
  const download=await page.request.get(`${api}/clip-edit-revisions/${revision.id}/download`,{headers});expect(download.ok()).toBe(true);const {url}=await download.json();expect(url).toMatch(/^https:\/\/localhost:8443\//);
  const bytes=await page.request.get(url);expect(bytes.ok()).toBe(true);const body=await bytes.body(),path=`.deploy-test-3f1/phase3f1d-${mode}.mp4`;writeFileSync(path,body);
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path],{encoding:'utf8'}));expect(probe.streams.find((s:{codec_type:string})=>s.codec_type==='video')).toMatchObject({codec_name:'h264',width:1080,height:1920,pix_fmt:'yuv420p'});expect(probe.streams.find((s:{codec_type:string})=>s.codec_type==='audio').codec_name).toBe('aac');expect(Math.abs(Number(probe.format.duration)-5)).toBeLessThan(.25);
  await page.goto('/usage');await page.evaluate(async signed=>{const v=document.createElement('video');v.muted=true;v.src=signed;document.body.append(v);await v.play();},url);await expect.poll(()=>page.locator('video').last().evaluate(e=>(e as HTMLVideoElement).currentTime)).toBeGreaterThan(.25);
  expect((await page.request.get(`${api}/clip-edit-revisions/${revision.id}`,{headers:{...headers,'x-workspace-id':'00000000-0000-4000-8000-000000000001'}})).status()).toBe(404);
  expect((await page.request.post(`${api}/clip-edit-revisions/${revision.id}/render`,{headers})).ok()).toBe(true);
  outputs.push({mode,revisionId:revision.id,path,sha256:createHash('sha256').update(body).digest('hex'),probe});
 }
 const accounting=stagingOperation<{available:string;reserved:string;entries:Array<{units:string;sourceId:string}>;artifacts:Array<{storageKey:string;artifactKey:string;sha256:string}>}>(`const ids=${JSON.stringify(outputs.map(o=>o.revisionId))};const renders=await db.clipEditRender.findMany({where:{revisionId:{in:ids}},select:{id:true,artifact:{select:{storageKey:true,artifactKey:true,sha256:true}}}});return{...await credits.balance('${workspace}'),entries:await db.creditLedgerEntry.findMany({where:{workspaceId:'${workspace}',sourceType:'CLIP_EDIT_RENDER',sourceId:{in:renders.map(r=>r.id)}},select:{units:true,sourceId:true}}),artifacts:renders.map(r=>r.artifact)};`);
 expect(accounting.entries).toHaveLength(3);expect(accounting.entries.every(e=>e.units==='-21')).toBe(true);expect(accounting.reserved).toBe('0');expect(new Set(accounting.artifacts.map(a=>a.storageKey)).size).toBe(3);expect(new Set(accounting.artifacts.map(a=>a.artifactKey)).size).toBe(3);
 writeFileSync('.deploy-test-3f1/phase3f1d-output-modes.json',JSON.stringify({before,accounting,outputs},null,2));
});
