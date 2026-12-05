// Actual native workers/broker/media only. Preselected transcript/selection fixture
// is synthetic domain setup, never real AI or full product acceptance evidence.
import { createHash, randomUUID } from 'node:crypto';
import { seedDerivedMedia } from '../integration/fixtures/derived-media.ts';
import { MEDIA_STAGES, URL_IMPORT_STAGES, CLIP_RENDER_STAGES, REFRAME_STAGES, FINAL_COMPOSITION_STAGES, ENHANCED_COMPOSITION_STAGES, CLIP_EDIT_RENDER_STAGES } from '@clip/shared';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '@clip/config';
import { CenterFallbackFocusProvider } from '@clip/reframe-engine';
import { MediaJobProcessor } from '../../workers/jobs/src/media-services.ts';
import { RenderJobProcessor } from '../../workers/jobs/src/render-services.ts';
import { ReframeJobProcessor } from '../../workers/jobs/src/reframe-services.ts';
import { CompositionJobProcessor } from '../../workers/jobs/src/composition-services.ts';
import { EnhancedCompositionJobProcessor } from '../../workers/jobs/src/enhanced-composition-services.ts';
import { ClipEditJobProcessor } from '../../workers/jobs/src/clip-edit-services.ts';
import { UrlImportJobProcessor } from '../../workers/jobs/src/url-import-services.ts';
import { derivedMediaPolicy } from '../../workers/jobs/src/derived-media-policy.ts';

export async function nativeMediaFlow({db,objects,broker,root,workerId,emit,configuration}) {
  const config=configuration??loadConfig(),policy=derivedMediaPolicy(config),hash=value=>createHash('sha256').update(value).digest('hex');
  const externalId='native-derived-'+randomUUID(),user=await db.user.create({data:{externalId,displayName:'Native media fixture'}});
  const workspace=await db.workspace.create({data:{name:'Native synthetic media chain'}});
  emit('nativeMediaFixture',{workspaceId:workspace.id});
  const seeded=await seedDerivedMedia(db,objects,workspace.id,root+'/media-derived',externalId);
  const oldClip=await db.renderedClip.findUniqueOrThrow({where:{id:seeded.clip},include:{artifact:true,clipRenderSet:true}});
  const common={workerId,leaseDurationMs:120000,heartbeatIntervalMs:1000,ffmpegPath:'/must-not-run-ffmpeg',ffprobePath:'/must-not-run-ffprobe',
    tempDir:root+'/worker-scratch',processTimeoutMs:15000};
  const log={info(){},error(){}};
  const project=await db.project.findFirstOrThrow({where:{workspaceId:workspace.id}});
  const imported=await db.mediaImport.create({data:{workspaceId:workspace.id,projectId:project.id,requestedByUserId:user.id,
    sourceUrl:'https://fixture.invalid/media.mp4',normalizedUrl:'https://fixture.invalid/media.mp4',displayUrl:'https://fixture.invalid/media.mp4',
    provider:'DIRECT_FILE',fingerprint:hash(randomUUID())}});
  const importJob=await db.processingJob.create({data:{workspaceId:workspace.id,mediaImportId:imported.id,type:'MEDIA_URL_IMPORT',status:'QUEUED',
    maxRetries:0,input:{},stages:{create:URL_IMPORT_STAGES.map(s=>({key:s.key,status:'PENDING'}))}}});
  await db.usageReservation.create({data:{workspaceId:workspace.id,metric:'STORAGE_BYTES',quantity:65536n,sourceType:'MEDIA_IMPORT',sourceId:imported.id,
    idempotencyKey:'native-import-'+imported.id,expiresAt:new Date(Date.now()+120000)}});
  await new UrlImportJobProcessor(db,objects,{...config,WORKER_ID:workerId,MEDIA_TEMP_DIR:common.tempDir,MEDIA_PROCESS_TIMEOUT_MS:common.processTimeoutMs},log,async(_url,path)=>{
    const bytes=await readFile(root+'/media-derived');await writeFile(path,bytes);return{sha256:hash(bytes),downloadedBytes:bytes.length,expectedBytes:undefined,
      contentType:'video/mp4',finalUrl:'https://fixture.invalid/media.mp4'};
  },broker).process({jobId:importJob.id,workspaceId:workspace.id,importId:imported.id,jobType:'MEDIA_URL_IMPORT'});
  if((await db.processingJob.findUniqueOrThrow({where:{id:importJob.id}})).status!=='SUCCEEDED')throw Error('NATIVE_IMPORT_PROBE_FAILED');
  if((await objects.listObjects(`workspaces/${workspace.id}/imports/`,10)).length)throw Error('NATIVE_IMPORT_QUARANTINE_REMAINS');
  emit('nativeMediaOperation',{operation:'url-import-probe',workerChain:true,jobSucceeded:true,httpDownloadInjected:true});
  const job=async(type,input,stages,relations)=>db.processingJob.create({data:{workspaceId:workspace.id,videoAssetId:seeded.asset,type,
    status:'QUEUED',maxRetries:0,input,...relations,stages:{create:stages.map(s=>({key:s.key,status:'PENDING'}))}}});
  const message=(created,input)=>({jobId:created.id,workspaceId:workspace.id,assetId:seeded.asset,jobType:created.type,...input});
  const passed=async(id,operations)=>{
    const state=await db.processingJob.findUniqueOrThrow({where:{id}});
    if(state.status!=='SUCCEEDED')throw Error(state.lastErrorCode??'NATIVE_MEDIA_JOB_FAILED');
    for(const operation of operations)emit('nativeMediaOperation',{operation,workerChain:true,jobSucceeded:true});
  };
  const source=await objects.getObjectMetadata(oldClip.artifact.storageKey);
  await db.videoAsset.update({where:{id:seeded.asset},data:{status:'INSPECTING',storageKey:source.key,finalizedAt:new Date()}});
  const ingest=await job('MEDIA_INGESTION',{sourceIdentity:{version:1,key:source.key,etag:source.etag,sizeBytes:source.sizeBytes,contentType:'video/mp4'}},MEDIA_STAGES,{});
  await new MediaJobProcessor(db,objects,{...common,maxUploadBytes:65536,maxDurationSeconds:60},log,undefined,broker,broker).process(message(ingest,{}));
  await passed(ingest.id,['proxy','thumbnail']);
  const {id:oldId,createdAt,updatedAt,...oldSet}=oldClip.clipRenderSet;
  void oldId;void createdAt;void updatedAt;
  const set=await db.clipRenderSet.create({data:{...oldSet,status:'BUILDING',configurationFingerprint:hash(randomUUID()),renderedClipCount:0,completedAt:null}});
  const renderInput={selectionSetId:set.finalSelectionSetId,renderSetId:set.id};
  const render=await job('FINAL_CLIP_RENDERING',renderInput,CLIP_RENDER_STAGES,{clipRenderSetId:set.id});
  const profile={videoCodec:config.RENDER_VIDEO_CODEC,crf:config.RENDER_CRF,preset:config.RENDER_PRESET,pixelFormat:config.RENDER_PIXEL_FORMAT,
    audioCodec:config.RENDER_AUDIO_CODEC,audioBitrate:config.RENDER_AUDIO_BITRATE,audioSampleRate:config.RENDER_AUDIO_SAMPLE_RATE,
    maxDimension:config.RENDER_MAX_DIMENSION,maxOutputBytes:config.RENDER_MAX_OUTPUT_BYTES,durationToleranceMs:config.RENDER_DURATION_TOLERANCE_MS};
  await new RenderJobProcessor(db,objects,{...common,profile},log,undefined,broker).process(message(render,renderInput));await passed(render.id,['clip']);
  const clip=await db.renderedClip.findFirstOrThrow({where:{clipRenderSetId:set.id}});
  // Reuse the known caption/reframe domain fixture for the newly produced clip.
  await db.captionSet.update({where:{id:seeded.caption},data:{renderedClipId:clip.id,timelineDurationMs:clip.actualDurationMs}});
  await db.reframePlanSet.update({where:{id:seeded.reframe},data:{renderedClipId:clip.id,status:'BUILDING',sourceWidth:clip.width,sourceHeight:clip.height,
    sourceDurationMs:clip.actualDurationMs,sampleIntervalMs:policy.sampleIntervalMs}});
  const reframeInput={renderedClipId:clip.id,reframePlanSetId:seeded.reframe};
  const reframe=await job('VIDEO_REFRAME_PLANNING',reframeInput,REFRAME_STAGES,{reframePlanSetId:seeded.reframe});
  const planner={targetAspectNumerator:9,targetAspectDenominator:16,sampleIntervalMs:policy.sampleIntervalMs,confidenceThreshold:.6,smoothingFactor:.5,
    deadZoneFraction:.1,maxNormalizedSpeedPerSecond:.3,holdDurationMs:1500,centerReturnFactor:.1,compressionThresholdPixels:2,
    maxKeyframeGapMs:2000,maxKeyframesPerMinute:120,analysisMaxDimension:320,maxFrames:policy.maxFrames};
  await new ReframeJobProcessor(db,objects,new CenterFallbackFocusProvider(),{...common,planner},log,undefined,broker).process(message(reframe,reframeInput));
  await passed(reframe.id,['reframe-frame']);
  for(const enhanced of [false,true]){
    const data={workspaceId:workspace.id,renderedClipId:clip.id,captionSetId:seeded.caption,reframePlanSetId:seeded.reframe,
      configurationFingerprint:hash(randomUUID()),compositionVersion:'native-test-v1',renderProfileVersion:'native-test-v1',cropInterpolationVersion:'native-test-v1',
      requestedDurationMs:clip.actualDurationMs};
    const composition=enhanced?await db.enhancedCompositionSet.create({data:{...data,presentationProfile:'BOLD_HIGHLIGHT',presentationVersion:'native-test-v1',
      layoutVersion:'native-test-v1',wordHighlightVersion:'native-test-v1'}}):await db.finalCompositionSet.create({data:{...data,captionStyleVersion:'native-test-v1'}});
    const input={renderedClipId:clip.id,captionSetId:seeded.caption,reframePlanSetId:seeded.reframe,
      ...(enhanced?{enhancedCompositionSetId:composition.id}:{finalCompositionSetId:composition.id})};
    const created=await job(enhanced?'ENHANCED_VIDEO_COMPOSITION':'FINAL_VIDEO_COMPOSITION',input,enhanced?ENHANCED_COMPOSITION_STAGES:FINAL_COMPOSITION_STAGES,
      enhanced?{enhancedCompositionSetId:composition.id}:{finalCompositionSetId:composition.id});
    const processor=enhanced?new EnhancedCompositionJobProcessor(db,objects,{...common,profile:policy.profile,encoderThreads:1},log,undefined,broker):
      new CompositionJobProcessor(db,objects,{...common,profile:policy.profile},log,undefined,broker);
    await processor.process(message(created,input));await passed(created.id,[enhanced?'enhanced-composition':'composition']);
  }
  await db.projectWorkflowClip.update({where:{id:seeded.workflowClip},data:{renderedClipId:clip.id}});
  const revision=await db.clipEditRevision.create({data:{workspaceId:workspace.id,projectWorkflowClipId:seeded.workflowClip,revisionNumber:1,
    baseRenderedClipId:clip.id,baseCaptionSetId:seeded.caption,baseReframePlanSetId:seeded.reframe,editSpecVersion:'native-test-v1',trimStartMs:0,trimEndMs:2000,
    captionsEnabled:true,captionPresentationProfile:'BOLD_HIGHLIGHT',cropMode:'MANUAL_STATIC',manualCenterX:.5,manualCenterY:.5,
    configurationFingerprint:hash(randomUUID()),createdByUserId:user.id}});
  const edited=await db.clipEditRender.create({data:{workspaceId:workspace.id,revisionId:revision.id,renderVersion:'native-test-v1',requestedDurationMs:2000}});
  const editInput={revisionId:revision.id,clipEditRenderId:edited.id};
  const edit=await job('CLIP_EDIT_RENDERING',editInput,CLIP_EDIT_RENDER_STAGES,{clipEditRenderId:edited.id});
  await new ClipEditJobProcessor(db,objects,{...common,profile:policy.profile,encoderThreads:1},log,undefined,broker).process(message(edit,editInput));
  await passed(edit.id,['clip-edit']);
}
