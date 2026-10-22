import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {recoverTranscriptAlignment,normalizeTranscript,decodeWhisperTranscript,type AlignmentEvidence} from '../packages/ai-engine/src/index.js';
async function main(){
const root='.deploy-test-3f1',raw=JSON.parse(readFileSync(`${root}/phase3f1d-long-asr.json`,'utf8'));
const source='tests/e2e/.generated/real-ai-long.flac';
if(createHash('sha256').update(readFileSync(source)).digest('hex')!==raw.report.sourceSha256)throw new Error('Diagnostic source hash mismatch');
const original=decodeWhisperTranscript(raw.providerResponse);
const evidence:AlignmentEvidence[]=[],started=Date.now();let calls=0;
const result=await recoverTranscriptAlignment(original,raw.report.durationMs,async(startMs,endMs)=>{
 const path=`tests/e2e/.generated/real-ai-target-${calls++}.flac`;
 execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',source,'-af',`atrim=start_sample=${startMs*16}:end_sample=${endMs*16},asetpts=PTS-STARTPTS`,'-c:a','flac','-y',path],{stdio:'pipe'});
 execFileSync('docker',['cp',path,'clip-local-staging-3f1-worker-1:/tmp/real-ai-target.flac'],{stdio:'pipe'});
 const program=`import{WhisperHttpTranscriptionProvider}from'@clip/ai-engine';if(new URL(process.env.DATABASE_URL).pathname!=='/clip_staging_3f1'||process.env.QUEUE_NAMESPACE!=='local-staging-3f1')throw Error('Unsafe target');const p=new WhisperHttpTranscriptionProvider(process.env.TRANSCRIPTION_MODEL,process.env.TRANSCRIPTION_ENDPOINT,undefined,180000);console.log(JSON.stringify(await p.transcribe({audioPath:'/tmp/real-ai-target.flac',contentType:'audio/flac',durationMs:${endMs-startMs}})));`;
 return JSON.parse(execFileSync('docker',['exec','-i','clip-local-staging-3f1-worker-1','node','--input-type=module'],{input:program,encoding:'utf8',timeout:190000,stdio:['pipe','pipe','pipe']}));
},async value=>{evidence.push(value);writeFileSync(`${root}/phase3f1e-targeted-evidence.json`,JSON.stringify(evidence));});
const normalized=normalizeTranscript(result,raw.report.durationMs),summary={calls,elapsedMs:Date.now()-started,wordCount:normalized.words.length,segmentCount:normalized.segments.length,recovered:raw.report.invalidWords.map((w:{index:number})=>normalized.words[w.index]),textUnchanged:original.words.every((w,i)=>w.text===result.words[i]?.text),invalidAfter:normalized.words.filter(w=>w.endMs<=w.startMs||w.startMs<0||w.endMs>raw.report.durationMs).length};
writeFileSync(`${root}/phase3f1e-targeted-result.json`,JSON.stringify({summary,normalized},null,2));console.log(JSON.stringify(summary));
}
void main();
