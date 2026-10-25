// Explicit local experiment only. No application config, database, billing or GPU calls.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {OpenAICompatibleLanguageModelProvider,batchCandidates,validateBatchResults,semanticScore,selectShortlist,validateGlobalOrder,validateBoundaryChoices,suppressFinalOverlap,SEMANTIC_PROMPT_VERSION,FINAL_SELECTION_PROMPT_VERSION,type SemanticCandidateInput} from '@clip/ai-engine';
import {buildCpuFixture,nativeCpuRequest,type CpuFixture,cpuSelectionConfig} from './cpu-qwen-fixtures.js';
import {semanticRankingGoldenV1} from './semantic-ranking-v1.js';
import {boundaryFixtures,expectedOptionChoices} from './final-selection-v1.js';

const endpoint='http://127.0.0.1:11435',bridge='http://127.0.0.1:11436/v1/chat/completions',rootPid=Number(process.env.CPU_BENCH_SERVER_PID);
const model=process.env.CPU_BENCH_MODEL,runs=Number(process.env.CPU_BENCH_RUNS??3),minutes=Number(process.env.CPU_BENCH_MINUTES??45),fixtureFilter=process.env.CPU_BENCH_FIXTURE;
const batchSize=Number(process.env.CPU_BENCH_BATCH_SIZE??4);
if(process.env.RUN_CPU_QWEN_BENCHMARK!=='1'||!['qwen3:8b','qwen3:4b-q4_K_M'].includes(model??'')||!Number.isInteger(rootPid)||rootPid<1||!Number.isInteger(runs)||runs<1||runs>3||!Number.isFinite(minutes)||minutes<1||minutes>90||![2,4].includes(batchSize)||fixtureFilter&&!['short-108s','medium-240s','nine-minute','golden-competing-highlights','repeat-contract'].includes(fixtureFilter))throw Error('Explicit bounded CPU experiment configuration required');
const runCommand=promisify(execFile),originalFetch=globalThis.fetch,deadline=Date.now()+minutes*60000;
type Memory={freeBytes:number;totalBytes:number;rssBytes:number;peakRssBytes:number;privateBytes:number;modelRssBytes:number;modelPeakBytes:number;pids:number[]};
async function memory():Promise<Memory>{const command=`$ids=@(${rootPid})+@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${rootPid}" | Select-Object -ExpandProperty ProcessId);$p=@(Get-Process -Id $ids -ErrorAction SilentlyContinue);$models=@($p|Where-Object {$_.Id -ne ${rootPid} -and $_.ProcessName -ne 'conhost'});$os=Get-CimInstance Win32_OperatingSystem;[pscustomobject]@{freeBytes=[double]$os.FreePhysicalMemory*1024;totalBytes=[double]$os.TotalVisibleMemorySize*1024;rssBytes=($p|Measure-Object WorkingSet64 -Sum).Sum;peakRssBytes=($p|Measure-Object PeakWorkingSet64 -Sum).Sum;privateBytes=($p|Measure-Object PrivateMemorySize64 -Sum).Sum;modelRssBytes=($models|Measure-Object WorkingSet64 -Sum).Sum;modelPeakBytes=($models|Measure-Object PeakWorkingSet64 -Sum).Sum;pids=@($p|Select-Object -ExpandProperty Id)}|ConvertTo-Json -Compress`;const r=await runCommand('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:10000});return JSON.parse(r.stdout);}
type NativePs={models:Array<{name:string;digest:string;size:number;size_vram:number}>};
type NativeChat={model:string;message:{content:string};load_duration:number;prompt_eval_duration:number;eval_duration:number;prompt_eval_count:number;eval_count:number;done_reason:string};
type NativeShow={details:{quantization_level:string};parameters:string;template:string};
type NativeTags={models:Array<{name:string;digest:string;size:number}>};
async function api<T=unknown>(path:string,body?:unknown):Promise<T>{const r=await originalFetch(endpoint+path,{...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(`Isolated Ollama HTTP ${r.status}`);return r.json() as Promise<T>;}
type RequestMetric={stage:string;promptSha256:string;schemaSha256:string;elapsedMs:number;loadMs:number;promptMs:number;generationMs:number;promptTokens:number;generatedTokens:number;tokensPerSecond:number|null;doneReason:string;peakSampledRssBytes:number;peakProcessHighWaterBytes:number;peakModelRssBytes?:number;peakModelHighWaterBytes?:number;minimumHostFreeBytes:number;cpuVerified:boolean;modelDigest:string;loadedSizeBytes:number};
const metrics:RequestMetric[]=[];let stage='',busy=false,requestAttempts=0;
const failedRequests:unknown[]=[];
let checkpoint:()=>Promise<void>=async()=>{};
const outputStamp=new Date().toISOString().replace(/[:.]/g,'-');
globalThis.fetch=async(input,init)=>{
 if(String(input)!==bridge)return originalFetch(input,init);
 if(busy)throw Error('Concurrent inference forbidden');busy=true;requestAttempts++;
 const body=JSON.parse(String(init?.body)),started=Date.now(),samples:Memory[]=[];let ps:{models:Array<{name:string;digest:string;size:number;size_vram:number}>}={models:[]};
 if(body.model!==model||body.temperature!==0||body.seed!==42||body.reasoning_effort!=='none')throw Error('Unexpected production inference contract');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.min(180000,Math.max(1,deadline-Date.now())));
 let sampling=false;const sample=async()=>{if(sampling)return;sampling=true;try{const m=await memory();samples.push(m);ps=await api<NativePs>('/api/ps');if(m.freeBytes<1024**3||m.rssBytes>8*1024**3||ps.models.some(x=>x.size_vram!==0))controller.abort();}finally{sampling=false;}};
 await sample();const interval=setInterval(()=>void sample().catch(()=>controller.abort()),3000);
 try{
  const response=await originalFetch(endpoint+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(nativeCpuRequest(body)),signal:controller.signal});
  if(!response.ok)return new Response('{}',{status:response.status});
  const native=await response.json() as NativeChat;await sample();const loaded=ps.models.find(x=>x.name===model||x.name===native.model);
  const metric:RequestMetric={stage,promptSha256:createHash('sha256').update(JSON.stringify(body.messages)).digest('hex'),schemaSha256:createHash('sha256').update(JSON.stringify(body.response_format.json_schema.schema)).digest('hex'),elapsedMs:Date.now()-started,loadMs:native.load_duration/1e6,promptMs:native.prompt_eval_duration/1e6,generationMs:native.eval_duration/1e6,promptTokens:native.prompt_eval_count,generatedTokens:native.eval_count,tokensPerSecond:native.eval_duration>0?native.eval_count/(native.eval_duration/1e9):null,doneReason:native.done_reason,peakSampledRssBytes:Math.max(...samples.map(m=>m.rssBytes)),peakProcessHighWaterBytes:Math.max(...samples.map(m=>m.peakRssBytes)),minimumHostFreeBytes:Math.min(...samples.map(m=>m.freeBytes)),cpuVerified:!!loaded&&loaded.size_vram===0&&ps.models.every(x=>x.size_vram===0),modelDigest:loaded?.digest??'',loadedSizeBytes:loaded?.size??0};
  metric.peakModelRssBytes=Math.max(...samples.map(m=>m.modelRssBytes));metric.peakModelHighWaterBytes=Math.max(...samples.map(m=>m.modelPeakBytes));
  metrics.push(metric);await checkpoint();if(!metric.cpuVerified)throw Error('CPU-only residency not proven');
  return new Response(JSON.stringify({choices:[{message:{content:native.message.content}}],usage:{prompt_tokens:native.prompt_eval_count,completion_tokens:native.eval_count}}),{status:200,headers:{'content-type':'application/json'}});
 }catch(error){failedRequests.push({stage,elapsedMs:Date.now()-started,error:error instanceof Error?error.name:'Unknown failure',peakSampledRssBytes:samples.length?Math.max(...samples.map(m=>m.rssBytes)):null,peakModelHighWaterBytes:samples.length?Math.max(...samples.map(m=>m.modelPeakBytes)):null,minimumHostFreeBytes:samples.length?Math.min(...samples.map(m=>m.freeBytes)):null,cpuResidencyObserved:ps.models.length>0&&ps.models.every(x=>x.size_vram===0),nativeTokenDurations:null});await checkpoint();throw error;}finally{clearTimeout(timer);clearInterval(interval);busy=false;}
};
const completed:unknown[]=[],failures:unknown[]=[];
async function main(){
 const initialMemory=await memory(),minimum=model==='qwen3:8b'?8*1024**3:4.5*1024**3;
 if(initialMemory.freeBytes<minimum)throw Error(`Insufficient host RAM for isolated ${model} benchmark; no inference started`);
 if((await api<NativePs>('/api/ps')).models.length)throw Error('Isolated server must have no loaded models at start');
 const version=await api<{version:string}>('/api/version'),identity=await api<NativeShow>('/api/show',{model}),tags=await api<NativeTags>('/api/tags'),tag=tags.models.find(x=>x.name===model);
 if(identity.details.quantization_level!=='Q4_K_M'||!tag)throw Error('Expected independent Q4_K_M model identity required');
 const short=JSON.parse(await readFile('.deploy-test-3f1/real-ai-evidence.json','utf8')),long=JSON.parse(await readFile('.deploy-test-3f1/phase3f1e-workflow-evidence.json','utf8'));
 const fixtures=[buildCpuFixture('short-108s',short),buildCpuFixture('medium-240s',long,240000),buildCpuFixture('nine-minute',long)];
 const provider=new OpenAICompatibleLanguageModelProvider(model!,bridge,undefined,180000,0,'strict-json-schema',{seed:42,maxOutputTokens:1024,reasoningEffort:'none'});
 const meta={model,identity:{digest:tag.digest,size:tag.size,details:identity.details,parameters:identity.parameters,templateSha256:createHash('sha256').update(identity.template).digest('hex')},ollama:version,settings:{threads:4,numGpu:0,context:4096,seed:42,temperature:0,maxOutputTokens:1024,retries:0,batchSize,transport:'production provider via test-only native /api/chat metrics bridge; reasoning_effort none maps to think false'},promptVersions:[SEMANTIC_PROMPT_VERSION,FINAL_SELECTION_PROMPT_VERSION],initialMemory,fixtures:fixtures.map(f=>({name:f.name,durationMs:f.durationMs,words:f.wordCount,candidates:f.semantic.length,fingerprint:f.fingerprint})),requestedRuns:runs};
 const persist=async()=>{await mkdir('.deploy-test-qwen-cpu',{recursive:true});await writeFile(`.deploy-test-qwen-cpu/${model!.includes('4b')?'4b':'8b'}-${fixtureFilter??'all'}-${outputStamp}.json`,JSON.stringify({...meta,requestAttempts,completed,failures,failedRequests,metrics},null,2)+'\n');};
 checkpoint=persist;await persist();
 try{
  for(const fixture of fixtures.filter(f=>!fixtureFilter||f.name===fixtureFilter))for(let repetition=1;repetition<=runs;repetition++){
   if(Date.now()>deadline){failures.push({fixture:fixture.name,repetition,error:'GLOBAL_DEADLINE'});await persist();return;}
   const started=Date.now(),offset=metrics.length;
   try{const result=await runFixture(provider,fixture);completed.push({fixture:fixture.name,repetition,cold:offset===0,elapsedMs:Date.now()-started,...result,requestStart:offset,requestEnd:metrics.length});}
   catch(e){failures.push({fixture:fixture.name,repetition,error:e instanceof Error?e.message:'Unknown failure',requestStart:offset,requestEnd:metrics.length});}
   await persist();console.log(JSON.stringify({model,fixture:fixture.name,repetition,completed:completed.length,failures:failures.length,requests:metrics.length}));
  }
  if((!fixtureFilter||fixtureFilter==='golden-competing-highlights'||fixtureFilter==='repeat-contract')&&Date.now()<deadline){const repeat=fixtureFilter==='repeat-contract',cases=repeat?semanticRankingGoldenV1.candidates.slice(0,2):semanticRankingGoldenV1.candidates;const semantic:SemanticCandidateInput[]=cases.map((c,i)=>({id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,text:c.text,preContext:'',postContext:'',durationMs:12000,candidateScore:.5,boundaryScore:.75,contextScore:.7}));for(let repetition=1;repetition<=runs&&Date.now()<deadline;repetition++){try{const ranked=[];stage='golden-ranking';for(const batch of batchCandidates(semantic,batchSize)){const response=await provider.scoreBatch(batch);for(const row of validateBatchResults(response.results,batch.map(c=>c.id)))ranked.push({...semantic.find(c=>c.id===row.candidateId)!,semanticScore:semanticScore(row),reason:row.reason});}stage='golden-rerank';const order=validateGlobalOrder((await provider.rerank(selectShortlist(ranked,12))).candidateIds,semantic.map(c=>c.id));const labels=order.map(id=>cases[semantic.findIndex(c=>c.id===id)]!.id);stage='golden-boundaries';const choices=[];for(const batch of batchCandidates(repeat?[boundaryFixtures[2]!]:boundaryFixtures,2))choices.push(...validateBoundaryChoices((await provider.refineBoundaries(batch)).results,batch));completed.push({fixture:repeat?'repeat-contract':'golden-competing-highlights',repetition,order:labels,pairwisePassed:(repeat?semanticRankingGoldenV1.relationships.slice(0,1):semanticRankingGoldenV1.relationships).filter(p=>labels.indexOf(p.strong)<labels.indexOf(p.weak)).length,boundariesCorrect:choices.filter(c=>c.rangeOptionId===expectedOptionChoices[boundaryFixtures.findIndex(b=>b.candidateId===c.candidateId)]).length});}catch(e){failures.push({fixture:'golden-competing-highlights',repetition,error:e instanceof Error?e.message:'Unknown failure'});}await persist();}}
 }finally{await api('/api/generate',{model,keep_alive:0}).catch(()=>{});await persist();globalThis.fetch=originalFetch;if(failures.length)process.exitCode=1;}
}
async function runFixture(provider:OpenAICompatibleLanguageModelProvider,f:CpuFixture){
 const ranked=[];const rankStarted=Date.now();stage=`${f.name}:ranking`;
 for(const batch of batchCandidates(f.semantic,batchSize)){const response=await provider.scoreBatch(batch);for(const row of validateBatchResults(response.results,batch.map(c=>c.id)))ranked.push({...f.semantic.find(c=>c.id===row.candidateId)!,semanticScore:semanticScore(row),reason:row.reason});}
 const shortlist=selectShortlist(ranked,4);stage=`${f.name}:rerank`;const order=validateGlobalOrder((await provider.rerank(shortlist)).candidateIds,shortlist.map(c=>c.id)),rankingMs=Date.now()-rankStarted;
 const selectionStarted=Date.now(),rangeRows=[];stage=`${f.name}:final-selection`;
 for(const batch of batchCandidates(order.map(id=>f.boundary.find(b=>b.candidateId===id)!),1)){
  for(const choice of validateBoundaryChoices((await provider.refineBoundaries(batch)).results,batch)){const input=batch.find(b=>b.candidateId===choice.candidateId)!,option=input.options.find(o=>o.optionId===choice.rangeOptionId)!;
   if(option.startMs<0||option.endMs>f.durationMs||option.endMs<=option.startMs)throw Error('Invalid canonical option timing');const score=ranked.find(r=>r.id===choice.candidateId)!;rangeRows.push({candidateId:choice.candidateId,finalStartMs:option.startMs,finalEndMs:option.endMs,semanticRank:order.indexOf(choice.candidateId)+1,semanticScore:score.semanticScore,candidateScore:score.candidateScore,reason:choice.reason,optionId:choice.rangeOptionId,text:option.text});}
 }
 return{rankingMs,selectionMs:Date.now()-selectionStarted,ranking:order,selected:suppressFinalOverlap(rangeRows,cpuSelectionConfig.overlapIouThreshold,2)};
}
void main().catch(e=>{globalThis.fetch=originalFetch;console.error(e instanceof Error?e.message:'CPU benchmark failed');process.exitCode=1;});
