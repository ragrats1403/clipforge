import { createHash, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadConfig } from '@clip/config';
import { createPrismaClient } from '@clip/database';
import { S3ObjectStorage, type ObjectStorageProvider } from '@clip/storage';
import { MediaService } from '../../apps/api/src/media.service.js';
import { JobsService } from '../../apps/api/src/jobs.service.js';
import { MediaJobProcessor, type MediaToolchain } from '../../workers/jobs/src/media-services.js';

const config=loadConfig({...process.env,NODE_ENV:'test',DATABASE_URL:process.env.INTEGRATION_DATABASE_URL!,REDIS_URL:'redis://localhost:6379',S3_ENDPOINT:'http://localhost:9000',S3_REGION:'us-east-1',S3_BUCKET:`clip-integrity-${randomUUID()}`,S3_ACCESS_KEY_ID:'clip_dev_access',S3_SECRET_ACCESS_KEY:'clip_dev_secret_key',WEB_ORIGIN:'http://localhost:3000',DEV_AUTH_ENABLED:'true'});
const db=createPrismaClient(config.DATABASE_URL),storage=new S3ObjectStorage({endpoint:config.S3_ENDPOINT,region:config.S3_REGION,bucket:config.S3_BUCKET,accessKeyId:config.S3_ACCESS_KEY_ID,secretAccessKey:config.S3_SECRET_ACCESS_KEY,forcePathStyle:true});
const media=new MediaService(db,storage,config),jobs=new JobsService(db,storage,config);
const first=Buffer.from('first-media-bytes'),later=Buffer.from('other-media-bytes'),hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
let root='';
const probe=vi.fn(async(path:string)=>({containerFormat:'mov,mp4',durationMs:1000,sizeBytes:(await readFile(path)).length,videoStreamCount:1,audioStreamCount:0,videoCodec:'h264',width:320,height:180,frameRate:'24/1',rotationDegrees:0}));
const tools:MediaToolchain={probe,proxy:async(_in,out)=>{await writeFile(out,'proxy');},thumbnail:async(_in,out)=>{await writeFile(out,'thumbnail');}};
function processor(objects:ObjectStorageProvider=storage,tooling=tools){return new MediaJobProcessor(db,objects,{workerId:'s2a-fixture',leaseDurationMs:60000,heartbeatIntervalMs:500,maxUploadBytes:1048576,maxDurationSeconds:30,ffmpegPath:'unused-mocked-media',ffprobePath:'unused-mocked-media',tempDir:root,processTimeoutMs:5000},undefined,tooling);}
beforeAll(async()=>{await storage.ensureBucket();root=await mkdtemp(join(tmpdir(),'clip-upload-integrity-'));});
afterAll(async()=>{for(const object of await storage.listObjects('workspaces/',1000))await storage.deleteObject(object.key);await db.$disconnect();await rm(root,{recursive:true,force:true});});
async function fixture(sha256?:string){const user=await db.user.create({data:{externalId:randomUUID(),displayName:'Integrity fixture'}}),workspace=await db.workspace.create({data:{name:'Disposable integrity',members:{create:{userId:user.id,role:'OWNER'}}}}),p={externalUserId:user.externalId,workspaceId:workspace.id},upload=await media.createUpload(p,{fileName:'fixture.mp4',contentType:'video/mp4',sizeBytes:first.length,...(sha256?{sha256}:{})});return{p,upload};}
async function put(upload:Awaited<ReturnType<MediaService['createUpload']>>,body=first){expect((await fetch(upload.uploadUrl,{method:'PUT',headers:upload.requiredHeaders,body})).ok).toBe(true);}
async function accepted(sha256?:string){const f=await fixture(sha256);await put(f.upload);const asset=await media.finalize(f.p,f.upload.assetId);return{...f,asset,message:{jobId:asset.inspectionJob!.id,workspaceId:f.p.workspaceId,assetId:asset.id,jobType:'MEDIA_INGESTION' as const}};}

it('freezes the completed bytes, records authoritative SHA-256, and ignores reuse of the original signed PUT',async()=>{
 const f=await accepted(),key=new URL(f.upload.uploadUrl).pathname;
 expect(f.asset.storageKey).not.toBe(key);expect(f.asset.storageKey).toContain('/finalized/');
 await put(f.upload,later);
 await processor().process(f.message);
 expect(await db.videoAsset.findUniqueOrThrow({where:{id:f.asset.id}})).toMatchObject({status:'READY',sha256:hash(first)});
 const url=(await media.sourceUrl(f.p,f.asset.id)).url;
 expect(await (await fetch(url)).text()).toBe(first.toString());
 expect((await fetch(`http://localhost:9000/${config.S3_BUCKET}/${f.asset.storageKey}`)).status).toBe(403);
 const forged=new URL(f.upload.uploadUrl);forged.pathname=`/${config.S3_BUCKET}/${f.asset.storageKey}`;
 expect((await fetch(forged,{method:'PUT',headers:f.upload.requiredHeaders,body:later})).status).toBe(403);
});
it('rejects incorrect declared cryptographic checksum at signed upload',async()=>{
 const f=await fixture('0'.repeat(64));
 const result=await fetch(f.upload.uploadUrl,{method:'PUT',headers:f.upload.requiredHeaders,body:first});
 expect(result.ok).toBe(false);
 await expect(media.finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_NOT_FOUND'});
});
it('rejects a mismatched checksum even if a storage writer bypassed signed PUT checks',async()=>{
 const f=await fixture('0'.repeat(64));const before=await db.videoAsset.findUniqueOrThrow({where:{id:f.upload.assetId}});
 await storage.putObject(before.storageKey,first,'video/mp4');const asset=await media.finalize(f.p,before.id);
 const calls=probe.mock.calls.length;await processor().process({jobId:asset.inspectionJob!.id,assetId:asset.id,workspaceId:f.p.workspaceId,jobType:'MEDIA_INGESTION'});
 expect((await db.videoAsset.findUniqueOrThrow({where:{id:asset.id}})).status).toBe('REJECTED');expect(probe.mock.calls).toHaveLength(calls);
});
it('rejects missing and short/incomplete objects without accepting a job',async()=>{
 const f=await fixture();await expect(media.finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_NOT_FOUND'});
 await put(f.upload,Buffer.from('short'));
 await expect(media.finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_SIZE_MISMATCH'});
 expect(await db.processingJob.count({where:{videoAssetId:f.upload.assetId}})).toBe(0);
 expect((await db.videoAsset.findUniqueOrThrow({where:{id:f.upload.assetId}})).status).toBe('PENDING_UPLOAD');
});
it('does not accept an interrupted HTTP upload as a complete object',async()=>{
 const f=await fixture();await new Promise<void>(resolve=>{const req=request(f.upload.uploadUrl,{method:'PUT',headers:{...f.upload.requiredHeaders,'content-length':String(first.length)}});req.on('error',()=>resolve());req.write(first.subarray(0,1),()=>req.destroy(new Error('disposable interrupted upload')));});
 await expect(media.finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_NOT_FOUND'});
});
it('serializes concurrent finalization and retains one job, outbox and snapshot',async()=>{
 const f=await fixture();await put(f.upload);
 const results=await Promise.all(Array.from({length:5},()=>media.finalize(f.p,f.upload.assetId)));
 expect(new Set(results.map(v=>v.storageKey)).size).toBe(1);
 expect(new Set(results.map(v=>v.inspectionJob!.id)).size).toBe(1);
 expect(await db.processingJob.count({where:{videoAssetId:f.upload.assetId}})).toBe(1);
 expect(await db.outboxEvent.count({where:{aggregateId:f.upload.assetId}})).toBe(1);
 expect((await storage.listObjects(`${results[0]!.storageKey.split('/finalized/')[0]}/finalized/`,20))).toHaveLength(1);
});
it('denies foreign workspace finalization and signed download capabilities',async()=>{
 const f=await accepted(),other=await fixture();
 await expect(media.finalize(other.p,f.asset.id)).rejects.toMatchObject({status:404});
 await expect(media.sourceUrl(other.p,f.asset.id)).rejects.toMatchObject({status:404});
});
it('rejects replacement of the finalized object between acceptance and processing',async()=>{
 const f=await accepted(),calls=probe.mock.calls.length;
 await storage.putObject(f.asset.storageKey,later,'video/mp4');await processor().process(f.message);
 expect(await db.processingJob.findUniqueOrThrow({where:{id:f.message.jobId}})).toMatchObject({status:'FAILED',lastErrorCode:'SOURCE_OBJECT_CHANGED'});
 expect(probe.mock.calls).toHaveLength(calls);
});
it('rejects a replacement after worker HEAD validation but before the conditional GET',async()=>{
 const f=await accepted(),calls=probe.mock.calls.length;
 const racing=new Proxy(storage,{get(target,key){if(key==='downloadToFile')return async(...args:Parameters<S3ObjectStorage['downloadToFile']>)=>{await target.putObject(args[0],later,'video/mp4');return target.downloadToFile(...args);};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
 await processor(racing).process(f.message);
 expect(await db.processingJob.findUniqueOrThrow({where:{id:f.message.jobId}})).toMatchObject({status:'FAILED',lastErrorCode:'SOURCE_OBJECT_CHANGED'});
 expect(probe.mock.calls).toHaveLength(calls);
});
it('retries a transient storage read failure without changing source identity',async()=>{
 const f=await accepted();let failed=false;
 const flaky=new Proxy(storage,{get(target,key){if(key==='downloadToFile')return async(...args:Parameters<S3ObjectStorage['downloadToFile']>)=>{if(!failed){failed=true;throw new Error('disposable storage interruption');}return target.downloadToFile(...args);};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
 await processor(flaky).process(f.message);await jobs.retry(f.p,f.message.jobId);await processor().process(f.message);
 expect(await db.videoAsset.findUniqueOrThrow({where:{id:f.asset.id}})).toMatchObject({status:'READY',storageKey:f.asset.storageKey,sha256:hash(first)});
 expect(await db.jobAttempt.count({where:{jobId:f.message.jobId}})).toBe(2);
});
it('does not rewrite an accepted SHA-256 on a restarted attempt after hashing succeeded',async()=>{
 const f=await accepted();await processor(storage,{...tools,proxy:async()=>{throw new Error('disposable restart');}}).process(f.message);
 expect((await db.videoAsset.findUniqueOrThrow({where:{id:f.asset.id}})).sha256).toBe(hash(first));
 await storage.putObject(f.asset.storageKey,later,'video/mp4');await jobs.retry(f.p,f.message.jobId);await processor().process(f.message);
 expect(await db.videoAsset.findUniqueOrThrow({where:{id:f.asset.id}})).toMatchObject({status:'REJECTED',sha256:hash(first)});
 expect((await db.processingJob.findUniqueOrThrow({where:{id:f.message.jobId}})).status).toBe('FAILED');
});
it('refuses a never-finalized invalid state rather than returning idempotent success',async()=>{
 const f=await fixture();await db.videoAsset.update({where:{id:f.upload.assetId},data:{status:'FAILED'}});
 await expect(media.finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'INVALID_MEDIA_TRANSITION'});
});

it('accepts a correct declared SHA-256 through the signed checksum header',async()=>{
 const f=await accepted(hash(first));expect(f.upload.requiredHeaders).toHaveProperty('x-amz-checksum-sha256',Buffer.from(hash(first),'hex').toString('base64'));
 await processor().process(f.message);
 expect(await db.videoAsset.findUniqueOrThrow({where:{id:f.asset.id}})).toMatchObject({status:'READY',sha256:hash(first)});
});
it('fails closed if source replacement races the conditional snapshot copy',async()=>{
 const f=await fixture();await put(f.upload);
 const racing=new Proxy(storage,{get(target,key){if(key==='freezeUpload')return async(...args:Parameters<S3ObjectStorage['freezeUpload']>)=>{await target.putObject(args[0],later,'video/mp4');return target.freezeUpload(...args);};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
 await expect(new MediaService(db,racing,config).finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_OBJECT_CHANGED',status:409});
 expect(await db.processingJob.count({where:{videoAssetId:f.upload.assetId}})).toBe(0);
 expect((await db.videoAsset.findUniqueOrThrow({where:{id:f.upload.assetId}})).status).toBe('PENDING_UPLOAD');
});
it('does not fall back to mutable keys when storage lacks snapshot support',async()=>{
 const f=await fixture();await put(f.upload);
 const unsupported=new Proxy(storage,{get(target,key){if(key==='freezeUpload')return undefined;const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
 await expect(new MediaService(db,unsupported,config).finalize(f.p,f.upload.assetId)).rejects.toMatchObject({code:'UPLOAD_IDENTITY_UNAVAILABLE',status:503});
 expect(await db.processingJob.count({where:{videoAssetId:f.upload.assetId}})).toBe(0);
});
