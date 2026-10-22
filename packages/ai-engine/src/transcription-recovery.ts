import {normalizeTranscript,secondsToMilliseconds,TranscriptionError,type ProviderTranscript} from './index.js';

export const ALIGNMENT_RECOVERY_VERSION='targeted-whisper-alignment-v1';
export const RECOVERY_PADDING_MS=[6000,10000] as const;
export const MAX_RECOVERY_WORDS=8;
export type AlignmentEvidence={kind:'original';result:ProviderTranscript}|{kind:'region';wordIndex:number;attempt:number;startMs:number;endMs:number;result:ProviderTranscript};
export type RegionTranscriber=(startMs:number,endMs:number)=>Promise<ProviderTranscript>;
const token=(text:string)=>text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const invalid=(message:string):never=>{throw new TranscriptionError('PROVIDER_RESPONSE_INVALID',message);};
export function reconcileProviderSegmentEnvelopes(original:ProviderTranscript):ProviderTranscript{
 if(!Array.isArray(original.words)||!Array.isArray(original.segments))invalid('Provider transcript has invalid arrays');
 if(original.words.some(w=>w.segmentIndex===undefined))return original;
 let changed=false;const copy=structuredClone(original);
 for(const [i,segment]of copy.segments.entries()){
  const members=copy.words.filter(w=>w.segmentIndex===i);if(!members.length)continue;
  if(token(members.map(w=>w.text).join(' '))!==token(segment.text))invalid('Provider segment text does not match its word lineage');
  const start=Math.min(segment.startSeconds,...members.map(w=>w.startSeconds)),end=Math.max(segment.endSeconds,...members.map(w=>w.endSeconds));
  if(segment.startSeconds-start>.5||end-segment.endSeconds>.5)invalid('Provider segment envelope discrepancy exceeds 500 ms');
  if(start!==segment.startSeconds||end!==segment.endSeconds){segment.startSeconds=start;segment.endSeconds=end;changed=true;}
 }
 return changed?copy:original;
}

/** Replace timing only after a new acoustic inference reproduces unique lexical anchors.
 * Never rewrites transcript text or silently repairs arbitrary malformed output. */
export async function recoverTranscriptAlignment(original:ProviderTranscript,durationMs:number,transcribe:RegionTranscriber,evidence:(value:AlignmentEvidence)=>Promise<void>,signal?:AbortSignal):Promise<ProviderTranscript>{
  await evidence({kind:'original',result:original});
  const prepared=reconcileProviderSegmentEnvelopes(original);
  try{normalizeTranscript(prepared,durationMs);return prepared;}catch(error){if(!(error instanceof TranscriptionError))throw error;}
  const bad=original.words.flatMap((word,index)=>{
    if(!Number.isFinite(word.startSeconds)||!Number.isFinite(word.endSeconds)||word.startSeconds<0||word.endSeconds<word.startSeconds)return [];
    return secondsToMilliseconds(word.endSeconds)<=secondsToMilliseconds(word.startSeconds)?[index]:[];
  });
  if(!bad.length||bad.length>MAX_RECOVERY_WORDS)invalid('Alignment recovery unavailable: invalid transcript or recovery budget exceeded');
  const recovered=structuredClone(prepared);
  for(const index of bad){
    signal?.throwIfAborted();
    const word=original.words[index]!;
    if(!token(word.text))invalid(`Unrecoverable non-speech token alignment at source ${secondsToMilliseconds(word.startSeconds)} ms`);
    const from=Math.max(0,index-3),to=Math.min(original.words.length,index+4),anchors=original.words.slice(from,to).map(w=>token(w.text));
    if(anchors.length<3||anchors.some(t=>!t))invalid('Alignment recovery requires unambiguous lexical context');
    const segmentIndexes=original.segments.flatMap((s,i)=>word.startSeconds>=s.startSeconds&&word.endSeconds<=s.endSeconds?[i]:[]);
    const segmentIndex=word.segmentIndex??(segmentIndexes.length===1?segmentIndexes[0]:undefined);
    if(segmentIndex===undefined||!original.segments[segmentIndex])invalid('Alignment recovery requires unambiguous segment lineage');
    let accepted=false;
    for(const [attempt,padding]of RECOVERY_PADDING_MS.entries()){
      const center=secondsToMilliseconds(word.startSeconds),startMs=Math.max(0,center-padding),endMs=Math.min(durationMs,center+padding);
      if(endMs<=startMs)break;
      const region=await transcribe(startMs,endMs);
      await evidence({kind:'region',wordIndex:index,attempt:attempt+1,startMs,endMs,result:region});
      let valid=true;try{normalizeTranscript(reconcileProviderSegmentEnvelopes(region),endMs-startMs);}catch{valid=false;}
      if(!valid)continue;
      const texts=region.words.map(w=>token(w.text)),matches:number[]=[];
      for(let i=0;i+anchors.length<=texts.length;i++)if(anchors.every((t,j)=>t===texts[i+j]))matches.push(i);
      if(matches.length!==1)continue;
      const aligned=region.words[matches[0]!+index-from]!;
      const start=aligned.startSeconds+startMs/1000,end=aligned.endSeconds+startMs/1000;
      const startInteger=secondsToMilliseconds(start),endInteger=secondsToMilliseconds(end);
      const previous=recovered.words[index-1],next=recovered.words[index+1];
      if(startInteger<0||endInteger>durationMs||endInteger<=startInteger||end-start>2||Math.abs(start-word.startSeconds)>2||Math.abs(end-word.endSeconds)>2||previous&&start<previous.endSeconds||next&&end>next.startSeconds)continue;
      recovered.words[index]={...word,startSeconds:start,endSeconds:end,segmentIndex,confidence:aligned.confidence};
      const segment=recovered.segments[segmentIndex!]!;
      // Segment expansion is derived solely from this observed acoustic interval.
      segment.startSeconds=Math.min(segment.startSeconds,start);segment.endSeconds=Math.max(segment.endSeconds,end);
      accepted=true;break;
    }
    if(!accepted)invalid(`Alignment recovery exhausted at source ${secondsToMilliseconds(word.startSeconds)} ms (${ALIGNMENT_RECOVERY_VERSION})`);
  }
  normalizeTranscript(recovered,durationMs);
  return recovered;
}
