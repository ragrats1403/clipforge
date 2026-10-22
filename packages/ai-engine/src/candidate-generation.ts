import { createHash } from 'node:crypto';

export const CANDIDATE_GENERATION_VERSION = 'candidate-generation-v1';
export interface CandidateGenerationConfig {
  [key:string]:number;
  minDurationMs:number;targetDurationMs:number;maxDurationMs:number;boundarySearchRadiusMs:number;
  maxRawWindows:number;maxFinalCandidates:number;overlapIouThreshold:number;minCandidateWords:number;
  inferredGapMs:number;strongGapMs:number;diversityRadiusMs:number;maxCandidatesPerRegion:number;
}
export interface TimedWord { index:number;text:string;startMs:number;endMs:number;segmentIndex:number|null; }
export interface TimedSegment { index:number;startMs:number;endMs:number;text:string; }
export interface GeneratedCandidate {
  rank:number;startMs:number;endMs:number;durationMs:number;startWordIndex:number;endWordIndex:number;
  startSegmentIndex:number|null;endSegmentIndex:number|null;text:string;candidateScore:number;boundaryScore:number;
  contextScore:number;speechDensityScore:number;gapScore:number;hookHeuristicScore:number;wordCount:number;
  wordsPerSecond:number;largestGapMs:number;gapRatio:number;sentenceCount:number;segmentCount:number;
}
export interface CandidateGenerationResult { boundaryCount:number;rawWindowCount:number;scoredWindowCount:number;postOverlapCount:number;candidates:GeneratedCandidate[]; }
type Boundary={wordIndex:number;timeMs:number;strength:number};
type Scored=Omit<GeneratedCandidate,'rank'>;
const terminal=/[.!?…！？]$/u;
const continuation=/[,;:，；：]$/u;
const clamp=(value:number)=>Math.max(0,Math.min(1,value));
const rounded=(value:number)=>Math.round(clamp(value)*1_000_000)/1_000_000;

export function candidateGenerationFingerprint(transcriptFingerprint:string,config:CandidateGenerationConfig,generationVersion=CANDIDATE_GENERATION_VERSION):string {
  return createHash('sha256').update(JSON.stringify({transcriptFingerprint,generationVersion,config})).digest('hex');
}
export function temporalIoU(a:{startMs:number;endMs:number},b:{startMs:number;endMs:number}):number {
  const intersection=Math.max(0,Math.min(a.endMs,b.endMs)-Math.max(a.startMs,b.startMs));
  if(!intersection)return 0;const union=Math.max(a.endMs,b.endMs)-Math.min(a.startMs,b.startMs);return intersection/union;
}
export function extractCandidateBoundaries(words:TimedWord[],segments:TimedSegment[],config:CandidateGenerationConfig):{starts:Boundary[];ends:Boundary[];count:number}{
  if(!words.length)return{starts:[],ends:[],count:0};const starts=new Map<number,Boundary>(),ends=new Map<number,Boundary>();
  const put=(map:Map<number,Boundary>,value:Boundary)=>{const current=map.get(value.wordIndex);if(!current||value.strength>current.strength)map.set(value.wordIndex,value);};
  put(starts,{wordIndex:0,timeMs:words[0]!.startMs,strength:1});put(ends,{wordIndex:words.length-1,timeMs:words.at(-1)!.endMs,strength:1});
  const segmentStarts=new Set(segments.map(s=>s.startMs)),segmentEnds=new Set(segments.map(s=>s.endMs));
  for(let i=0;i<words.length;i++){const word=words[i]!,next=words[i+1];
    if(segmentStarts.has(word.startMs))put(starts,{wordIndex:i,timeMs:word.startMs,strength:.8});
    if(segmentEnds.has(word.endMs))put(ends,{wordIndex:i,timeMs:word.endMs,strength:.8});
    if(terminal.test(word.text)){put(ends,{wordIndex:i,timeMs:word.endMs,strength:.9});if(next)put(starts,{wordIndex:i+1,timeMs:next.startMs,strength:.85});}
    if(next){const gap=Math.max(0,next.startMs-word.endMs);if(gap>=config.inferredGapMs){const strength=gap>=config.strongGapMs?1:.75;put(ends,{wordIndex:i,timeMs:word.endMs,strength});put(starts,{wordIndex:i+1,timeMs:next.startMs,strength});}}
  }
  const startValues=[...starts.values()].sort((a,b)=>a.timeMs-b.timeMs||a.wordIndex-b.wordIndex),endValues=[...ends.values()].sort((a,b)=>a.timeMs-b.timeMs||a.wordIndex-b.wordIndex);
  return{starts:startValues,ends:endValues,count:new Set([...startValues.map(x=>`s${x.wordIndex}`),...endValues.map(x=>`e${x.wordIndex}`)]).size};
}
export function generateClipCandidates(words:TimedWord[],segments:TimedSegment[],durationMs:number,config:CandidateGenerationConfig):CandidateGenerationResult {
  validateInput(words,durationMs,config);if(!words.length)return{boundaryCount:0,rawWindowCount:0,scoredWindowCount:0,postOverlapCount:0,candidates:[]};
  const boundaries=extractCandidateBoundaries(words,segments,config),usableStart=words[0]!.startMs,usableEnd=words.at(-1)!.endMs,usableDuration=usableEnd-usableStart;
  if(usableDuration<config.minDurationMs){const candidates=words.length>=config.minCandidateWords?[scoreWindow(words,segments,0,words.length-1,1,1,true,config)]:[];return{boundaryCount:boundaries.count,rawWindowCount:candidates.length,scoredWindowCount:candidates.length,postOverlapCount:candidates.length,candidates:candidates.map((c,i)=>({...c,rank:i+1}))};}
  const perStart=9,maxStarts=Math.max(1,Math.ceil(config.maxRawWindows/perStart)),starts=evenSample(boundaries.starts,maxStarts),raw=new Map<string,{start:Boundary;end:Boundary}>();
  for(const start of starts){for(const target of [config.minDurationMs,config.targetDurationMs,config.maxDurationMs]){for(const end of nearest(boundaries.ends,start.timeMs+target,config.boundarySearchRadiusMs,3)){const duration=end.timeMs-start.timeMs;if(end.wordIndex>=start.wordIndex&&duration>=config.minDurationMs&&duration<=config.maxDurationMs){raw.set(`${start.wordIndex}:${end.wordIndex}`,{start,end});if(raw.size>=config.maxRawWindows)break;}}if(raw.size>=config.maxRawWindows)break;}if(raw.size>=config.maxRawWindows)break;}
  const scored=[...raw.values()].map(({start,end})=>scoreWindow(words,segments,start.wordIndex,end.wordIndex,start.strength,end.strength,false,config)).sort(compareCandidates);
  const overlap:Scored[]=[];for(const candidate of scored){if(overlap.every(existing=>temporalIoU(existing,candidate)<=config.overlapIouThreshold))overlap.push(candidate);}
  const diverse:Scored[]=[];for(const candidate of overlap){const center=(candidate.startMs+candidate.endMs)/2,count=diverse.filter(existing=>Math.abs((existing.startMs+existing.endMs)/2-center)<=config.diversityRadiusMs).length;if(count<config.maxCandidatesPerRegion){diverse.push(candidate);if(diverse.length>=config.maxFinalCandidates)break;}}
  return{boundaryCount:boundaries.count,rawWindowCount:raw.size,scoredWindowCount:scored.length,postOverlapCount:overlap.length,candidates:diverse.map((candidate,index)=>({...candidate,rank:index+1}))};
}
function scoreWindow(words:TimedWord[],segments:TimedSegment[],startIndex:number,endIndex:number,startStrength:number,endStrength:number,short:boolean,config:CandidateGenerationConfig):Scored{
  const selected=words.slice(startIndex,endIndex+1),start=selected[0]!,end=selected.at(-1)!,duration=end.endMs-start.startMs,gaps=selected.slice(0,-1).map((word,i)=>Math.max(0,selected[i+1]!.startMs-word.endMs)),totalGap=gaps.reduce((a,b)=>a+b,0),largestGap=Math.max(0,...gaps),wps=selected.length/(duration/1000),gapRatio=duration?totalGap/duration:0;
  const previous=words[startIndex-1],next=words[endIndex+1],naturalStart=short||startIndex===0||Boolean(previous&&terminal.test(previous.text))||Boolean(previous&&start.startMs-previous.endMs>=config.inferredGapMs),naturalEnd=short||endIndex===words.length-1||terminal.test(end.text)||Boolean(next&&next.startMs-end.endMs>=config.inferredGapMs);
  const boundary=rounded((startStrength+endStrength)/2),context=rounded((naturalStart?0.5:0.15)+(naturalEnd?0.5:0.15)-(continuation.test(end.text)?.15:0)),speech=rounded(1-Math.abs(wps-2.4)/2.4),gap=rounded(1-Math.min(1,gapRatio/.35)*.7-Math.min(1,largestGap/Math.max(1,duration))*.3),first=selected.slice(0,Math.min(8,selected.length)),hook=rounded((first.some(w=>/[!?！？]$/u.test(w.text))?.55:.2)+(first.at(-1)!.endMs-start.startMs<=5000?.25:0)+(wps>=2?.2:0));
  const candidateScore=rounded(.35*boundary+.3*context+.2*speech+.1*gap+.05*hook),segmentIndexes=new Set(selected.map(w=>w.segmentIndex).filter((x):x is number=>x!==null));
  return{startMs:start.startMs,endMs:end.endMs,durationMs:duration,startWordIndex:start.index,endWordIndex:end.index,startSegmentIndex:start.segmentIndex,endSegmentIndex:end.segmentIndex,text:selected.map(w=>w.text).join(' ').slice(0,10000),candidateScore,boundaryScore:boundary,contextScore:context,speechDensityScore:speech,gapScore:gap,hookHeuristicScore:hook,wordCount:selected.length,wordsPerSecond:Math.round(wps*1000)/1000,largestGapMs:largestGap,gapRatio:Math.round(gapRatio*1_000_000)/1_000_000,sentenceCount:selected.filter(w=>terminal.test(w.text)).length,segmentCount:segmentIndexes.size};
}
function compareCandidates(a:Scored,b:Scored):number{return b.candidateScore-a.candidateScore||b.boundaryScore-a.boundaryScore||a.startMs-b.startMs||a.endMs-b.endMs||a.text.localeCompare(b.text);}
function nearest(values:Boundary[],target:number,radius:number,limit:number):Boundary[]{return values.filter(v=>Math.abs(v.timeMs-target)<=radius).sort((a,b)=>Math.abs(a.timeMs-target)-Math.abs(b.timeMs-target)||b.strength-a.strength||a.timeMs-b.timeMs).slice(0,limit);}
function evenSample<T>(values:T[],limit:number):T[]{if(values.length<=limit)return values;if(limit===1)return[values[0]!];const result:T[]=[];for(let i=0;i<limit;i++)result.push(values[Math.round(i*(values.length-1)/(limit-1))]!);return result;}
function validateInput(words:TimedWord[],durationMs:number,config:CandidateGenerationConfig):void{
  if(!Number.isInteger(durationMs)||durationMs<=0)throw new Error('Transcript duration must be a positive integer');if(config.minDurationMs<=0||config.minDurationMs>config.targetDurationMs||config.targetDurationMs>config.maxDurationMs)throw new Error('Candidate duration configuration is invalid');
  let prior=-1;for(const word of words){if(word.startMs<0||word.endMs<=word.startMs||word.startMs<prior||word.endMs>durationMs+500)throw new Error('Transcript word timing is invalid');prior=word.startMs;}
}
