import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@clip/database';
import { parseMediaOperation, type MediaOperationRequest } from '@clip/video-engine/isolated-media';
import { authorizeDerivedMedia } from '../../workers/jobs/src/derived-media-authorization.js';
import type { DerivedMediaPolicy } from '../../workers/jobs/src/media-operation-plan.js';

const policy: DerivedMediaPolicy = { sampleIntervalMs: 500, maxFrames: 241, profile: { width:1080,height:1920,videoCodec:'libx264',
  crf:23,preset:'fast',pixelFormat:'yuv420p',audioCodec:'aac',audioBitrate:'128k',audioSampleRate:48000,durationToleranceMs:300,
  maxOutputBytes:1048576,fontName:'Arial',fontSize:72,maxLineCharacters:30 } };
const identity = { workspaceId:'workspace',assetId:'asset',attemptId:'attempt',sha256:'a'.repeat(64),timeoutMs:1000 };
function fixture() {
  const clip = { id:'clip',workspaceId:'workspace',width:640,height:360,actualDurationMs:2000,requestedStartMs:0,sha256:identity.sha256,
    audioCodec:'aac',fileSizeBytes:123n,clipRenderSet:{workspaceId:'workspace',videoAssetId:'asset',status:'READY'},
    artifact:{workspaceId:'workspace',videoAssetId:'asset',type:'FINAL_CLIP_VIDEO',sha256:identity.sha256,sizeBytes:123n,contentType:'video/mp4',storageKey:'sealed-clip'} };
  const caption = {workspaceId:'workspace',status:'READY',renderedClipId:'clip',timelineDurationMs:2000,transcriptId:'transcript',cues:[]};
  const reframe = {id:'reframe',workspaceId:'workspace',status:'READY',renderedClipId:'clip',sourceWidth:640,sourceHeight:360,sourceDurationMs:2000,
    sampleIntervalMs:500,configurationFingerprint:'plan',keyframes:[{workspaceId:'workspace',sequence:0,timestampMs:0,cropX:0,cropY:0,cropWidth:202,cropHeight:360}]};
  const set = {id:'set',workspaceId:'workspace',status:'BUILDING',renderedClip:clip,captionSet:caption,reframePlanSet:reframe,
    requestedDurationMs:2000,outputWidth:1080,outputHeight:1920,configurationFingerprint:'config'};
  const revision = {workspaceId:'workspace',projectWorkflowClip:{workspaceId:'workspace',renderedClipId:'clip'},baseRenderedClip:clip,baseCaptionSet:caption,
    baseReframePlanSet:reframe,trimStartMs:0,trimEndMs:2000,captionsEnabled:false,captionPresentationProfile:'BOLD_HIGHLIGHT',
    cropMode:'AUTO',captionOverrides:[],configurationFingerprint:'edit'};
  const attempt = {job:{reframePlanSetId:'reframe',finalCompositionSetId:'set',enhancedCompositionSetId:'enhanced',clipEditRenderId:'edit'}};
  const findFirst=vi.fn().mockResolvedValue(attempt);
  const db={jobAttempt:{findFirst},transcript:{count:vi.fn().mockResolvedValue(1)},transcriptWord:{findMany:vi.fn().mockResolvedValue([])},
    reframePlanSet:{findFirst:vi.fn().mockResolvedValue({...reframe,status:'BUILDING',renderedClip:clip})},
    finalCompositionSet:{findFirst:vi.fn().mockResolvedValue(set)},enhancedCompositionSet:{findFirst:vi.fn().mockResolvedValue({...set,presentationProfile:'BOLD_HIGHLIGHT'})},
    clipEditRender:{findFirst:vi.fn().mockResolvedValue({requestedDurationMs:2000,revision})}};
  return {db,clip,caption,reframe,set,revision,findFirst};
}
const request = (operation: 'composition'|'enhanced-composition'|'clip-edit'|'reframe-frame'): MediaOperationRequest =>
  operation==='reframe-frame'?{...identity,operation,frameIndex:0}:{...identity,operation};

describe('host-owned derived media decisions (mocked DB, no native proof)',()=>{
  it.each(['composition','enhanced-composition','clip-edit','reframe-frame'] as const)('derives %s only from the live authorized job',async operation=>{
    const f=fixture();const result=await authorizeDerivedMedia(f.db as unknown as PrismaClient,'pinned',request(operation),1048576,policy);
    expect(result.source.key).toBe('sealed-clip');expect(result.plan.operation).toBe(operation);
    expect(f.findFirst.mock.calls[0]![0].where).toMatchObject({id:'attempt',workerId:'pinned',status:'RUNNING',leaseExpiresAt:{gt:expect.any(Date)},
      job:{workspaceId:'workspace',videoAssetId:'asset',currentAttemptId:'attempt',status:'RUNNING',cancelRequestedAt:null}});
    expect(JSON.stringify(result.plan)).not.toContain('sealed-clip');
  });
  it.each(['workspace','asset','hash','size','artifact-type','render-status','caption-workspace','caption-clip','caption-duration','crop-injection','crop-escape','crop-timeline','transcript','lease'])(
    'denies %s before any executor access',async fault=>{
      const f=fixture();
      if(fault==='workspace')f.clip.workspaceId='foreign';if(fault==='asset')f.clip.clipRenderSet.videoAssetId='foreign';
      if(fault==='hash')f.clip.artifact.sha256='b'.repeat(64);if(fault==='size')f.clip.artifact.sizeBytes=0n;
      if(fault==='artifact-type')f.clip.artifact.type='TRANSCRIPTION_AUDIO';if(fault==='render-status')f.clip.clipRenderSet.status='BUILDING';
      if(fault==='caption-workspace')f.caption.workspaceId='foreign';if(fault==='caption-clip')f.caption.renderedClipId='other';
      if(fault==='caption-duration')f.caption.timelineDurationMs=3000;
      if(fault==='crop-injection')Object.assign(f.reframe.keyframes[0]!,{cropX:'movie=/etc/passwd'});
      if(fault==='crop-escape')f.reframe.keyframes[0]!.cropX=640;if(fault==='crop-timeline')f.reframe.keyframes[0]!.timestampMs=-1;
      if(fault==='transcript')f.db.transcript.count.mockResolvedValue(0);if(fault==='lease')f.findFirst.mockResolvedValue(null);
      await expect(authorizeDerivedMedia(f.db as unknown as PrismaClient,'pinned',request('composition'),1048576,policy)).rejects.toThrow();
    });
  it.each([{filters:'movie=/etc/passwd'},{argv:['-i','http://evil']},{output:'/etc/passwd'},{captions:'[Fonts]'},{startMs:0},
    {operation:'reframe-frame',frameIndex:2000},{operation:'clip-edit',revisionId:'foreign'}])('rejects caller plan injection %j',change=>{
    expect(()=>parseMediaOperation({...identity,operation:'composition',...change})).toThrow();
  });
  it('rejects unavailable derived policy and out-of-range sampling',async()=>{
    const f=fixture(),db=f.db as unknown as PrismaClient;
    await expect(authorizeDerivedMedia(db,'pinned',request('composition'),1048576,undefined)).rejects.toThrow();
    await expect(authorizeDerivedMedia(db,'pinned',{...identity,operation:'reframe-frame',frameIndex:4},1048576,policy)).rejects.toThrow();
  });
});
