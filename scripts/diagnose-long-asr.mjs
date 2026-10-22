// Run inside the isolated staging worker; provider-only diagnostic, no jobs/credits.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { normalizeTranscript } from '@clip/ai-engine';
if (new URL(process.env.DATABASE_URL).pathname !== '/clip_staging_3f1' || process.env.QUEUE_NAMESPACE !== 'local-staging-3f1') throw new Error('Isolated staging only');
const path=process.argv[2], durationMs=Number(process.argv[3]);
if (!path?.startsWith('/tmp/real-ai-') || !Number.isFinite(durationMs)) throw new Error('Explicit diagnostic input required');
const bytes=await readFile(path), form=new FormData();
form.set('file',new Blob([bytes],{type:'audio/flac'}),'audio.flac');
form.set('model',process.env.TRANSCRIPTION_MODEL);
form.set('response_format','verbose_json');form.set('timestamp_granularities[]','word');
const started=Date.now(),response=await fetch(process.env.TRANSCRIPTION_ENDPOINT,{method:'POST',body:form,signal:AbortSignal.timeout(180000)});
if(!response.ok)throw new Error(`ASR HTTP ${response.status}`);
const raw=await response.json(), value={language:raw.language,segments:raw.segments.map(s=>({text:s.text,startSeconds:s.start,endSeconds:s.end})),words:raw.words.map(w=>({text:w.word,startSeconds:w.start,endSeconds:w.end}))};
let canonical='PASS',failure;
try{normalizeTranscript(value,durationMs);}catch(error){canonical='FAIL';failure=error.message;}
const invalidWords=value.words.flatMap((w,index)=>{const startMs=Math.round(w.startSeconds*1000),endMs=Math.round(w.endSeconds*1000);return startMs<0||endMs<=startMs||endMs>durationMs+500||index>0&&startMs<Math.round(value.words[index-1].startSeconds*1000)?[{index,startSeconds:w.startSeconds,endSeconds:w.endSeconds,startMs,endMs,text:w.text}]:[];});
const report={provider:process.env.TRANSCRIPTION_MODEL,sourceSha256:createHash('sha256').update(bytes).digest('hex'),durationMs,elapsedMs:Date.now()-started,segments:value.segments.length,words:value.words.length,canonical,failure,invalidWords};
await writeFile('/tmp/real-ai-asr-evidence.json',JSON.stringify({report,providerResponse:raw}));
console.log(JSON.stringify(report));
