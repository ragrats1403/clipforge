import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {PrismaClient} from '@clip/database';
import {ALIGNMENT_RECOVERY_VERSION,recoverTranscriptAlignment,TranscriptionError,type AlignmentEvidence,type ProviderTranscript,type TranscriptionProvider} from '@clip/ai-engine';
import {runProcess,localMediaInputArgs} from '@clip/video-engine';
import type {ObjectStorageProvider} from '@clip/storage';
import {StaleClaimError} from './services.js';
import type {MediaOperationBroker} from '@clip/video-engine/isolated-media';
import {materializeIsolatedMedia} from './media-output.js';

export async function recoverWhisperAlignment(input:{db:PrismaClient;objects:ObjectStorageProvider;provider:TranscriptionProvider;claim:{jobId:string;workspaceId:string;assetId:string;transcriptId:string;attemptId:string};scratch:string;audioPath:string;audioSha256:string;sourceSha256:string;original:ProviderTranscript;durationMs:number;ffmpegPath:string;processTimeoutMs:number;assertOwnership:()=>Promise<void>;mediaBroker?:MediaOperationBroker;audioArtifactId?:string;signal?:AbortSignal}):Promise<{result:ProviderTranscript;evidenceArtifactIds:string[]}>{
 const {claim}=input,ids:string[]=[],cropHashes=new Map<string,string>();let sequence=0,regionSequence=0;
 const signal=AbortSignal.any([...(input.signal?[input.signal]:[]),AbortSignal.timeout(120000)]);
 const evidence=async(value:AlignmentEvidence)=>{
  await input.assertOwnership();signal.throwIfAborted();
  const key=`workspaces/${claim.workspaceId}/transcripts/${claim.transcriptId}/alignment/${claim.attemptId}/${sequence}.json`;
  const body=Buffer.from(JSON.stringify({version:ALIGNMENT_RECOVERY_VERSION,sourceSha256:input.sourceSha256,audioSha256:input.audioSha256,provider:input.provider.id,model:input.provider.model,...value,...(value.kind==='region'?{cropSha256:cropHashes.get(`${value.startMs}:${value.endMs}`)}:{})}));
  const sha=createHash('sha256').update(body).digest('hex');
  await input.objects.putObject(key,body,'application/json');await input.assertOwnership();
  const artifact=await input.db.$transaction(async tx=>{
   if((await tx.processingJob.updateMany({where:{id:claim.jobId,currentAttemptId:claim.attemptId,status:'RUNNING',cancelRequestedAt:null},data:{version:{increment:1}}})).count!==1)throw new StaleClaimError();
   return tx.artifact.create({data:{workspaceId:claim.workspaceId,jobId:claim.jobId,videoAssetId:claim.assetId,type:'TRANSCRIPTION_ALIGNMENT_EVIDENCE',artifactKey:`alignment:${claim.attemptId}:${sequence}`,storageProvider:'s3-compatible',storageKey:key,contentType:'application/json',sizeBytes:BigInt(body.length),sha256:sha,sourceSha256:input.sourceSha256,processingVersion:ALIGNMENT_RECOVERY_VERSION}});
  });ids.push(artifact.id);sequence++;
 };
 try{
  const result=await recoverTranscriptAlignment(input.original,input.durationMs,async(startMs,endMs)=>{
   await input.assertOwnership();signal.throwIfAborted();
   const path=join(input.scratch,`alignment-${regionSequence++}.flac`);
   // The canonical audio is 16 kHz. Integer sample offsets avoid seek/rounding drift.
   if(input.mediaBroker){if(!input.audioArtifactId)throw new Error('ISOLATED_AUDIO_ARTIFACT_REQUIRED');await materializeIsolatedMedia(input.objects,input.mediaBroker,{operation:'audio-window',workspaceId:claim.workspaceId,assetId:claim.assetId,attemptId:claim.attemptId,sha256:input.audioSha256,artifactId:input.audioArtifactId,startMs,endMs,timeoutMs:input.processTimeoutMs},path,signal);}else await runProcess(input.ffmpegPath,['-nostdin','-y','-v','error',...localMediaInputArgs(input.audioPath),'-af',`atrim=start_sample=${startMs*16}:end_sample=${endMs*16},asetpts=PTS-STARTPTS`,'-ac','1','-ar','16000','-c:a','flac',path],{timeoutMs:input.processTimeoutMs,signal,maxOutputBytes:262144});
   cropHashes.set(`${startMs}:${endMs}`,createHash('sha256').update(await readFile(path)).digest('hex'));
   return input.provider.transcribe({audioPath:path,contentType:'audio/flac',durationMs:endMs-startMs},signal);
  },evidence,signal);
  return{result,evidenceArtifactIds:ids};
 }catch(error){if(signal.aborted&&!input.signal?.aborted)throw new TranscriptionError('PROVIDER_TIMEOUT','Targeted alignment recovery exceeded its 120-second budget');throw error;}
}
