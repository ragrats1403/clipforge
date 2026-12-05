import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage } from '@clip/storage';
import { MEDIA_STAGES, URL_IMPORT_STAGES, FINAL_COMPOSITION_STAGES, queueMessageSchema } from '@clip/shared';
import { CenterFallbackFocusProvider } from '@clip/reframe-engine';
import { runProcess } from '@clip/video-engine';
import { isolatedMediaOperation } from '@clip/video-engine/isolated-media';
import { AuthorizedMediaBroker } from '../../workers/jobs/src/authorized-media-broker.js';
import { AuthorizedProbeBroker } from '../../workers/jobs/src/authorized-probe-broker.js';
import { createProbeHostServer, HttpsProbeBroker } from '../../workers/jobs/src/probe-transport.js';
import { derivedMediaPolicy } from '../../workers/jobs/src/derived-media-policy.js';
import { MediaJobProcessor } from '../../workers/jobs/src/media-services.js';
import { RenderJobProcessor } from '../../workers/jobs/src/render-services.js';
import { ReframeJobProcessor } from '../../workers/jobs/src/reframe-services.js';
import { CaptionJobProcessor } from '../../workers/jobs/src/caption-services.js';
import { CompositionJobProcessor } from '../../workers/jobs/src/composition-services.js';
import { EnhancedCompositionJobProcessor } from '../../workers/jobs/src/enhanced-composition-services.js';
import { ClipEditJobProcessor } from '../../workers/jobs/src/clip-edit-services.js';
import { UrlImportJobProcessor } from '../../workers/jobs/src/url-import-services.js';
import { ClipRendersService } from '../../apps/api/src/clip-renders.service.js';
import { CaptionsService } from '../../apps/api/src/captions.service.js';
import { ReframesService } from '../../apps/api/src/reframes.service.js';
import { FinalCompositionsService } from '../../apps/api/src/final-compositions.service.js';
import { EnhancedCompositionsService } from '../../apps/api/src/enhanced-compositions.service.js';
import { ClipEditsService } from '../../apps/api/src/clip-edits.service.js';
import { UsageService } from '../../apps/api/src/usage.service.js';
import { dockerMediaExecutor, localCommand } from './fixtures/docker-media-executor.js';
import { seedDerivedMedia } from './fixtures/derived-media.js';
import { nativeMediaFlow } from '../native/acceptance-media.mjs';
import { verifyProductionStartup } from './fixtures/production-startup.js';

const config=loadConfig({...process.env,NODE_ENV:'test',DATABASE_URL:process.env.INTEGRATION_DATABASE_URL,
  REDIS_URL:'redis://localhost:6379',S3_REGION:'us-east-1',WEB_ORIGIN:'http://localhost:3000',DEV_AUTH_ENABLED:'true',
  REFRAME_SAMPLE_INTERVAL_MS:'1500',REFRAME_MAX_FRAMES:'2',RENDER_MAX_OUTPUT_BYTES:'100000000',FINAL_COMPOSITION_MAX_OUTPUT_BYTES:'100000000',
  S3_ENDPOINT:'http://localhost:9000',S3_BUCKET:'clip-artifacts',S3_ACCESS_KEY_ID:'clip_dev_access',S3_SECRET_ACCESS_KEY:'clip_dev_secret_key'});
const db=createPrismaClient(config.DATABASE_URL),objects=new S3ObjectStorage({endpoint:'http://localhost:9000',region:'us-east-1',bucket:'clip-artifacts',
  accessKeyId:'clip_dev_access',secretAccessKey:'clip_dev_secret_key',forcePathStyle:true});
const workerId='real-local-media',policy=derivedMediaPolicy(config),renderProfile={videoCodec:config.RENDER_VIDEO_CODEC,crf:config.RENDER_CRF,
  preset:config.RENDER_PRESET,pixelFormat:config.RENDER_PIXEL_FORMAT,audioCodec:config.RENDER_AUDIO_CODEC,audioBitrate:config.RENDER_AUDIO_BITRATE,
  audioSampleRate:config.RENDER_AUDIO_SAMPLE_RATE,maxDimension:config.RENDER_MAX_DIMENSION,maxOutputBytes:config.RENDER_MAX_OUTPUT_BYTES,durationToleranceMs:500};
const common={workerId,leaseDurationMs:120000,heartbeatIntervalMs:1000,ffmpegPath:'DIRECT_PRODUCTION_EXECUTION_MUST_NOT_RUN',
  ffprobePath:'DIRECT_PRODUCTION_EXECUTION_MUST_NOT_RUN',processTimeoutMs:60000};
let root:string,media:string,broker:HttpsProbeBroker,server:ReturnType<typeof createProbeHostServer>,brokerEndpoint:string;
let executorFault='none',faultAborted=false;
const workspaces:string[]=[];
const log={info(){},error(){}} as never;
beforeAll(async()=>{
  root=await mkdtemp(join(tmpdir(),'cf-integrated-derived-'));media=join(root,'source.mp4');
  await runProcess('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=3',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=3','-c:v','libx264','-threads','1','-c:a','aac','-shortest',media],{timeoutMs:60000});
  await runProcess('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:size=640x360:rate=24:duration=3',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=3','-c:v','libx264','-threads','1','-c:a','aac','-b:a','32k','-shortest','-f','mp4',join(root,'media-derived')],{timeoutMs:60000});
  const openssl=process.platform==='win32'?'C:/Program Files/Git/usr/bin/openssl.exe':'openssl';
  const ssl=(...args:string[])=>localCommand(openssl,args,15000);
  await ssl('req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(root,'ca.key'),'-out',join(root,'ca.crt'),'-days','1','-subj','/CN=local-media-test');
  for(const name of ['server','client']){
    await ssl('req','-newkey','rsa:2048','-nodes','-keyout',join(root,name+'.key'),'-out',join(root,name+'.csr'),'-subj','/CN='+name);
    await writeFile(join(root,'extensions'),name==='server'?'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n':'extendedKeyUsage=clientAuth\n');
    await ssl('x509','-req','-in',join(root,name+'.csr'),'-CA',join(root,'ca.crt'),'-CAkey',join(root,'ca.key'),'-CAcreateserial',
      '-out',join(root,name+'.crt'),'-days','1','-extfile',join(root,'extensions'));
  }
  const [ca,cert,key,serverCert,serverKey]=await Promise.all(['ca.crt','client.crt','client.key','server.crt','server.key'].map(x=>readFile(join(root,x))));
  const realExecutor=await dockerMediaExecutor();
  const executor={...realExecutor,async transform(...args:Parameters<typeof realExecutor.transform>){
    if(executorFault==='crash'||executorFault==='quota')throw Error('SIMULATED_EXECUTOR_'+executorFault.toUpperCase());
    if(executorFault==='timeout'||executorFault==='cancellation')return new Promise<Awaited<ReturnType<typeof realExecutor.transform>>>((_resolve,reject)=>{
      const signal=args[5],abort=()=>{faultAborted=true;reject(Error('SIMULATED_EXECUTOR_ABORTED'));};
      if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    });
    const result=await realExecutor.transform(...args);
    if(executorFault==='stale-result')await db.jobAttempt.update({where:{id:args[2].attemptId},data:{leaseExpiresAt:new Date(0)}});
    return result;
  }};
  const staging=join(root,'sealed');await import('node:fs/promises').then(fs=>fs.mkdir(staging,{mode:0o700}));
  server=createProbeHostServer({ca,cert:serverCert,key:serverKey},new Map([[new X509Certificate(cert).fingerprint256,workerId]]),async()=>{},
    async(peer,_id,request,signal)=>new AuthorizedProbeBroker(db,objects,peer,staging,100000000,60000,{probe:executor.probeOutput}).probe(request,signal),
    async(peer,id,request,signal)=>new AuthorizedMediaBroker(db,objects,peer,staging,100000000,60000,100000000,renderProfile,executor,id,policy).transform(request,signal));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw Error('TEST_LISTENER');
  brokerEndpoint=`https://127.0.0.1:${address.port}`;
  broker=new HttpsProbeBroker({endpoint:brokerEndpoint,ca,cert,key,timeoutMs:60000});await broker.ready();await broker.readyMedia();
  await objects.ensureBucket();
},60000);
afterAll(async()=>{
  vi.unstubAllEnvs();server?.closeAllConnections();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const workspace of workspaces){for(const object of await objects.listObjects(`workspaces/${workspace}/`,1000))await objects.deleteObject(object.key);
    await db.workspace.deleteMany({where:{id:workspace}});}
  await db.$disconnect();if(root)await rm(root,{recursive:true,force:true});
});
async function message(id:string){const job=await db.processingJob.findUniqueOrThrow({where:{id}});
  const event=await db.outboxEvent.findFirst({where:{jobId:id},orderBy:{createdAt:'desc'}});
  return queueMessageSchema.parse(event?.payload??{jobId:id,workspaceId:job.workspaceId,assetId:job.videoAssetId,jobType:job.type});}
async function succeeded(id:string){const job=await db.processingJob.findUniqueOrThrow({where:{id}});
  if(job.status!=='SUCCEEDED')throw new Error(`JOB_FAILED:${job.type}:${job.lastErrorCode}:${job.lastErrorMessage}`);
  expect(job.currentAttemptId).toBe(null);}
async function compositionClaim(){
  const externalId='negative-'+randomUUID(),user=await db.user.create({data:{externalId,displayName:'Negative media fixture'}});
  const workspace=await db.workspace.create({data:{name:'Negative media'}});workspaces.push(workspace.id);
  const seeded=await seedDerivedMedia(db,objects,workspace.id,media,externalId);
  const set=await db.finalCompositionSet.create({data:{workspaceId:workspace.id,renderedClipId:seeded.clip,captionSetId:seeded.caption,reframePlanSetId:seeded.reframe,
    configurationFingerprint:createHash('sha256').update(randomUUID()).digest('hex'),compositionVersion:'test',renderProfileVersion:'test',cropInterpolationVersion:'test',
    captionStyleVersion:'test',requestedDurationMs:3000}});
  const job=await db.processingJob.create({data:{workspaceId:workspace.id,videoAssetId:seeded.asset,finalCompositionSetId:set.id,type:'FINAL_VIDEO_COMPOSITION',status:'RUNNING',maxRetries:0,input:{},
    stages:{create:FINAL_COMPOSITION_STAGES.map(stage=>({key:stage.key,status:'PENDING'}))}}});
  const attempt=await db.jobAttempt.create({data:{jobId:job.id,workerId,attemptNumber:1,heartbeatAt:new Date(),leaseExpiresAt:new Date(Date.now()+120000)}});
  await db.processingJob.update({where:{id:job.id},data:{currentAttemptId:attempt.id}});
  const clip=await db.renderedClip.findUniqueOrThrow({where:{id:seeded.clip},include:{artifact:true}});void user;
  return{seeded,job,clip,request:{operation:'composition' as const,workspaceId:workspace.id,assetId:seeded.asset,attemptId:attempt.id,sha256:clip.sha256,timeoutMs:60000}};
}

describe('real DB/S3, pinned mTLS and Docker FFmpeg flow; NOT native XFS/Landlock or real AI selection evidence',()=>{
  it('starts the current production API/worker with private test credentials and rejects unavailable broker admission',async()=>{
    const result=await verifyProductionStartup(db,root,brokerEndpoint);
    expect(result).toMatchObject({apiReady:true,workerReady:true,productionMode:true,brokerUnavailableRejected:true,model:'qwen3:8b',inference:'NOT_RUN'});
    if(process.env.STARTUP_RECEIPT_PATH)await writeFile(process.env.STARTUP_RECEIPT_PATH,JSON.stringify(result,null,2));
  },180000);
  it('ingests, renders clean clips, reframes, composes, edits, publishes and accounts once with production direct execution closed',async()=>{
    const externalId='media-sprint-'+randomUUID();const user=await db.user.create({data:{externalId,displayName:'Disposable media test'}});
    const workspace=await db.workspace.create({data:{name:'Disposable media',members:{create:{userId:user.id,role:'OWNER'}}}});workspaces.push(workspace.id);
    const p={externalUserId:externalId,workspaceId:workspace.id};const seeded=await seedDerivedMedia(db,objects,workspace.id,media,externalId);
    const oldClip=await db.renderedClip.findUniqueOrThrow({where:{id:seeded.clip},include:{artifact:true,clipRenderSet:true}});
    const source=await objects.getObjectMetadata(oldClip.artifact.storageKey);
    await db.videoAsset.update({where:{id:seeded.asset},data:{status:'INSPECTING',storageKey:source.key,finalizedAt:new Date()}});
    const ingestion=await db.processingJob.create({data:{workspaceId:workspace.id,videoAssetId:seeded.asset,type:'MEDIA_INGESTION',maxRetries:0,status:'QUEUED',
      input:{sourceIdentity:{version:1,key:source.key,etag:source.etag,sizeBytes:source.sizeBytes,contentType:'video/mp4'}},
      stages:{create:MEDIA_STAGES.map(s=>({key:s.key,status:'PENDING'}))}}});
    vi.stubEnv('NODE_ENV','production');
    await new MediaJobProcessor(db,objects,{...common,tempDir:root,maxUploadBytes:100000000,maxDurationSeconds:180},log,undefined,broker,broker)
      .process(await message(ingestion.id));await succeeded(ingestion.id);
    const rendering=await new ClipRendersService(db,config,objects).create(p,oldClip.clipRenderSet.finalSelectionSetId);
    await new RenderJobProcessor(db,objects,{...common,tempDir:root,profile:renderProfile},log,undefined,broker).process(await message(rendering.job!.id));await succeeded(rendering.job!.id);
    const clip=await db.renderedClip.findFirstOrThrow({where:{clipRenderSetId:rendering.id}});
    const captions=await new CaptionsService(db,config,objects).create(p,rendering.id,clip.id);
    await new CaptionJobProcessor(db,objects,{...common,grouping:{maxCueDurationMs:config.CAPTION_MAX_CUE_DURATION_MS,
      maxCueCharacters:config.CAPTION_MAX_CUE_CHARACTERS,pauseBoundaryMs:config.CAPTION_PAUSE_BOUNDARY_MS,timelineToleranceMs:config.CAPTION_TIMELINE_TOLERANCE_MS},
      maxArtifactBytes:config.CAPTION_MAX_ARTIFACT_BYTES},log).process(await message(captions.job!.id));await succeeded(captions.job!.id);
    const reframes=await new ReframesService(db,config).create(p,clip.id);
    const planner={targetAspectNumerator:9,targetAspectDenominator:16,sampleIntervalMs:1500,confidenceThreshold:.6,smoothingFactor:.5,
      deadZoneFraction:.1,maxNormalizedSpeedPerSecond:.3,holdDurationMs:1500,centerReturnFactor:.1,compressionThresholdPixels:2,maxKeyframeGapMs:2000,
      maxKeyframesPerMinute:120,analysisMaxDimension:320,maxFrames:2};
    await new ReframeJobProcessor(db,objects,new CenterFallbackFocusProvider(),{...common,tempDir:root,planner},log,undefined,broker)
      .process(await message(reframes.job!.id));await succeeded(reframes.job!.id);
    for(const enhanced of [false,true]){
      const input={captionSetId:captions.id,reframePlanSetId:reframes.id,...(enhanced?{presentationProfile:'BOLD_HIGHLIGHT'}:{})};
      const set=enhanced?await new EnhancedCompositionsService(db,config,objects).create(p,clip.id,input):await new FinalCompositionsService(db,config,objects).create(p,clip.id,input);
      const processor=enhanced?new EnhancedCompositionJobProcessor(db,objects,{...common,tempDir:root,profile:policy.profile,encoderThreads:1},log,undefined,broker):
        new CompositionJobProcessor(db,objects,{...common,tempDir:root,profile:policy.profile},log,undefined,broker);
      await processor.process(await message(set.job!.id));await succeeded(set.job!.id);
      const output=await db.artifact.findFirstOrThrow({where:{jobId:set.job!.id}});expect(output.processingVersion).toContain('s2d-media-operations-v2@sha256:');
      expect((await objects.getObjectMetadata(output.storageKey)).sizeBytes).toBe(Number(output.sizeBytes));
    }
    await db.projectWorkflowClip.update({where:{id:seeded.workflowClip},data:{renderedClipId:clip.id,captionSetId:captions.id,reframePlanSetId:reframes.id}});
    const edits=new ClipEditsService(db,config,objects,new UsageService(db,config));
    const revision=await edits.createRevision(p,seeded.workflowClip,{trimStartMs:0,trimEndMs:2000,captionsEnabled:true,
      captionPresentationProfile:'BOLD_HIGHLIGHT',cropMode:'MANUAL_STATIC',manualCenterX:.5,manualCenterY:.5,captionOverrides:[]});
    const queued=await edits.render(p,revision.id),editMessage=await message(queued.render!.job!.id);
    const processor=new ClipEditJobProcessor(db,objects,{...common,tempDir:root,profile:policy.profile,encoderThreads:1},log,undefined,broker);
    await processor.process(editMessage);await succeeded(queued.render!.job!.id);await processor.process(editMessage);
    expect(await db.usageEvent.count({where:{workspaceId:workspace.id,sourceType:'CLIP_EDIT_RENDER'}})).toBe(1);
    const artifact=await db.artifact.findFirstOrThrow({where:{jobId:queued.render!.job!.id}});const download=join(root,'download.mp4');
    await objects.downloadToFile(artifact.storageKey,download,{sizeBytes:Number(artifact.sizeBytes),sha256:artifact.sha256});
    expect(createHash('sha256').update(await readFile(download)).digest('hex')).toBe(artifact.sha256);
  },300000);
  it('dry-runs the exact prepared native worker driver using real mTLS/Docker media and DB fixtures',async()=>{
    vi.stubEnv('NODE_ENV','production');const operations:string[]=[];
    await nativeMediaFlow({db,objects,broker,root,workerId,configuration:config,
      emit(kind:string,data:{workspaceId?:string;operation?:string}){
        if(kind==='nativeMediaFixture')workspaces.push(data.workspaceId!);
        if(kind==='nativeMediaOperation')operations.push(data.operation!);
      }});
    expect(operations.sort()).toEqual(['clip','clip-edit','composition','enhanced-composition','proxy','reframe-frame','thumbnail','url-import-probe'].sort());
  },180000);
  it.each(['foreign-workspace','expired','cancelled','stale','substitution','invalid-crop','crash','quota','timeout','cancellation','stale-result','publication'])(
    'fails closed and leaves no publication for %s (quota/crash/abort are injected executor faults)',async fault=>{
      const f=await compositionClaim();executorFault=fault;faultAborted=false;
      if(fault==='foreign-workspace')f.request.workspaceId=randomUUID();
      if(fault==='expired')await db.jobAttempt.update({where:{id:f.request.attemptId},data:{leaseExpiresAt:new Date(0)}});
      if(fault==='cancelled')await db.processingJob.update({where:{id:f.job.id},data:{status:'CANCEL_REQUESTED',cancelRequestedAt:new Date()}});
      if(fault==='stale')await db.processingJob.update({where:{id:f.job.id},data:{currentAttemptId:null}});
      if(fault==='substitution')await objects.putObject(f.clip.artifact.storageKey,Buffer.alloc(Number(f.clip.fileSizeBytes)),'video/mp4');
      if(fault==='invalid-crop')await db.reframeKeyframe.updateMany({where:{reframePlanSetId:f.seeded.reframe},data:{cropX:640}});
      if(fault==='publication')vi.spyOn(objects,'putFile').mockRejectedValueOnce(Error('INJECTED_PUBLICATION_FAILURE'));
      const abort=new AbortController();if(fault==='timeout')f.request.timeoutMs=1000;
      if(fault==='cancellation')setTimeout(()=>abort.abort(),500);
      try{
        await expect(isolatedMediaOperation(f.request,broker,abort.signal)).rejects.toBeDefined();
        if(fault==='timeout'||fault==='cancellation')await vi.waitFor(()=>expect(faultAborted).toBe(true),{timeout:2000});
        expect(await objects.listObjects(`workspaces/${f.job.workspaceId}/media-executions/`,100)).toEqual([]);
        expect(await db.artifact.count({where:{jobId:f.job.id}})).toBe(0);
      }finally{executorFault='none';vi.restoreAllMocks();}
    },90000);
  it('probes URL quarantine through real mTLS, removes it and queues canonical ingestion (HTTP download injected)',async()=>{
    const externalId='import-'+randomUUID(),user=await db.user.create({data:{externalId,displayName:'Import fixture'}});
    const workspace=await db.workspace.create({data:{name:'Import fixture'}});workspaces.push(workspace.id);
    const project=await db.project.create({data:{workspaceId:workspace.id,createdByUserId:user.id,title:'Import fixture'}});
    const item=await db.mediaImport.create({data:{workspaceId:workspace.id,projectId:project.id,requestedByUserId:user.id,provider:'DIRECT_FILE',
      sourceUrl:'https://fixture.invalid/media.mp4',normalizedUrl:'https://fixture.invalid/media.mp4',displayUrl:'https://fixture.invalid/media.mp4',
      fingerprint:createHash('sha256').update(randomUUID()).digest('hex')}});
    const job=await db.processingJob.create({data:{workspaceId:workspace.id,mediaImportId:item.id,type:'MEDIA_URL_IMPORT',status:'QUEUED',maxRetries:0,input:{},
      stages:{create:URL_IMPORT_STAGES.map(s=>({key:s.key,status:'PENDING'}))}}});
    await db.usageReservation.create({data:{workspaceId:workspace.id,metric:'STORAGE_BYTES',quantity:100000000n,sourceType:'MEDIA_IMPORT',sourceId:item.id,
      idempotencyKey:'import-'+item.id,expiresAt:new Date(Date.now()+120000)}});
    const bytes=await readFile(media),downloader=async(_url:string,path:string)=>{
      await writeFile(path,bytes);return{sha256:createHash('sha256').update(bytes).digest('hex'),downloadedBytes:bytes.length,
        expectedBytes:undefined,contentType:'video/mp4',finalUrl:item.normalizedUrl};};
    await new UrlImportJobProcessor(db,objects,{...config,WORKER_ID:workerId,MEDIA_TEMP_DIR:root,MEDIA_PROCESS_TIMEOUT_MS:60000},log,downloader,broker)
      .process({jobId:job.id,workspaceId:workspace.id,importId:item.id,jobType:'MEDIA_URL_IMPORT'});
    await succeeded(job.id);
    expect(await objects.listObjects(`workspaces/${workspace.id}/imports/`,100)).toEqual([]);
    expect(await db.mediaImport.findUniqueOrThrow({where:{id:item.id}})).toMatchObject({status:'READY'});
    expect(await db.processingJob.count({where:{workspaceId:workspace.id,type:'MEDIA_INGESTION',status:'QUEUED'}})).toBe(1);
  },90000);
  it('removes a stale worker publication and resumes with one fenced canonical artifact',async()=>{
    const f=await compositionClaim();let staleKey='';const put=objects.putFile.bind(objects);
    vi.spyOn(objects,'putFile').mockImplementation(async(...args)=>{
      const stored=await put(...args);
      if(args[0].includes('.attempt-')){staleKey=args[0];await db.processingJob.update({where:{id:f.job.id},data:{currentAttemptId:null}});}
      return stored;
    });
    const processor=new CompositionJobProcessor(db,objects,{...common,tempDir:root,profile:policy.profile},log,undefined,broker);
    const claim={jobId:f.job.id,workspaceId:f.job.workspaceId,assetId:f.seeded.asset,renderedClipId:f.seeded.clip,captionSetId:f.seeded.caption,
      reframePlanSetId:f.seeded.reframe,finalCompositionSetId:f.job.finalCompositionSetId!,attemptId:f.request.attemptId,workerId};
    try{await processor.execute(claim,new AbortController().signal);}finally{vi.restoreAllMocks();}
    expect(staleKey).toContain('.attempt-');await expect(objects.getObjectMetadata(staleKey)).rejects.toBeDefined();
    expect(await db.artifact.count({where:{jobId:f.job.id}})).toBe(0);
    await db.processingJob.update({where:{id:f.job.id},data:{status:'QUEUED'}});
    await db.jobStage.updateMany({where:{jobId:f.job.id},data:{status:'PENDING'}});
    await processor.process({jobId:claim.jobId,workspaceId:claim.workspaceId,assetId:claim.assetId,renderedClipId:claim.renderedClipId,
      captionSetId:claim.captionSetId,reframePlanSetId:claim.reframePlanSetId,finalCompositionSetId:claim.finalCompositionSetId,jobType:'FINAL_VIDEO_COMPOSITION'});
    await succeeded(f.job.id);expect(await db.artifact.count({where:{jobId:f.job.id}})).toBe(1);
  },120000);
});
