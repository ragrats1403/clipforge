import {createHash} from 'node:crypto';
import {generateClipCandidates,generateRangeOptions,type SemanticCandidateInput,type CanonicalWord,type BoundaryRefinementInput} from '@clip/ai-engine';

export const cpuCandidateConfig={minDurationMs:15000,targetDurationMs:35000,maxDurationMs:60000,boundarySearchRadiusMs:5000,maxRawWindows:500,maxFinalCandidates:8,overlapIouThreshold:.65,minCandidateWords:8,inferredGapMs:500,strongGapMs:1200,diversityRadiusMs:60000,maxCandidatesPerRegion:3};
export const cpuSelectionConfig={preMaxMs:10000,postMaxMs:10000,maxStartOptions:4,maxEndOptions:4,maxRangeOptions:3,minDurationMs:15000,maxDurationMs:60000,topCandidateCount:4,maxClips:2,overlapIouThreshold:.65,batchSize:1,maxContextChars:1200,strongGapMs:1200};
type Evidence={transcript:{durationMs:string|number;words:Array<{index:number;text:string;startMs:number;endMs:number;segmentId?:string;segmentIndex?:number|null}>;segments:Array<{id?:string;index:number;text:string;startMs:number;endMs:number}>}};
export function buildCpuFixture(name:string,evidence:Evidence,maximumMs?:number){
 const source=evidence.transcript,segmentIds=new Map(source.segments.map(s=>[s.id,s.index]));
 const durationMs=Math.min(Number(source.durationMs),maximumMs??Number(source.durationMs));
 const words:CanonicalWord[]=source.words.filter(w=>w.endMs<=durationMs).map((w,index)=>({index,text:w.text,startMs:w.startMs,endMs:w.endMs,segmentIndex:w.segmentIndex??segmentIds.get(w.segmentId)??null}));
 if(!words.length||words.some(w=>w.endMs<=w.startMs||w.startMs<0))throw Error('Invalid saved canonical timing');
 const segments=source.segments.filter(s=>s.startMs<durationMs).map(s=>({index:s.index,text:s.text,startMs:s.startMs,endMs:Math.min(s.endMs,durationMs)}));
 const generated=generateClipCandidates(words,segments,durationMs,cpuCandidateConfig).candidates;
 const candidates=generated.map((c,index)=>({...c,id:`00000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`}));
 const semantic:SemanticCandidateInput[]=candidates.map(c=>({id:c.id,text:c.text,preContext:words.filter(w=>w.endMs<=c.startMs&&w.endMs>=c.startMs-10000).map(w=>w.text).join(' ').slice(-1200),postContext:words.filter(w=>w.startMs>=c.endMs&&w.startMs<=c.endMs+10000).map(w=>w.text).join(' ').slice(0,1200),durationMs:c.durationMs,candidateScore:c.candidateScore,boundaryScore:c.boundaryScore,contextScore:c.contextScore}));
 const boundary:BoundaryRefinementInput[]=candidates.map(c=>{const s=semantic.find(s=>s.id===c.id)!;return{candidateId:c.id,preContext:s.preContext,originalCandidate:s.text,postContext:s.postContext,options:generateRangeOptions(c,words,cpuSelectionConfig)}});
 const fingerprint=createHash('sha256').update(JSON.stringify({durationMs,words,semantic,boundary,cpuCandidateConfig,cpuSelectionConfig})).digest('hex');
 return{name,durationMs,wordCount:words.length,fingerprint,candidates,semantic,boundary};
}
export type CpuFixture=ReturnType<typeof buildCpuFixture>;

export function nativeCpuRequest(body:{model:string;temperature:number;seed:number;max_tokens:number;reasoning_effort:string;messages:unknown;response_format:{json_schema:{schema:unknown}}}){
 if(!['qwen3:8b','qwen3:4b-q4_K_M'].includes(body.model)||body.temperature!==0||body.seed!==42||body.max_tokens!==1024||body.reasoning_effort!=='none')throw Error('Unexpected benchmark inference contract');
 return{model:body.model,messages:body.messages,format:body.response_format.json_schema.schema,think:false,stream:false,keep_alive:'5m',options:{temperature:0,seed:42,num_predict:1024,num_ctx:4096,num_thread:4,num_gpu:0}};
}
