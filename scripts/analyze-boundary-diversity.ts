import {readFileSync,writeFileSync} from 'node:fs';
import {suppressFinalOverlap,temporalIou,shorterIntervalCoverage,type BoundaryRefinementInput,type BoundaryRefinementResult} from '../packages/ai-engine/src/index.js';
const evidence=JSON.parse(readFileSync('.deploy-test-3f1/phase3f1d-boundary-options3.json','utf8'))as{inputs:BoundaryRefinementInput[];reports:Array<{status:string;choices:BoundaryRefinementResult[]}>};
if(evidence.reports.some(r=>r.status!=='PASS'))throw new Error('Only validated actual provider choices');
const choices=new Map(evidence.reports.flatMap(r=>r.choices).map(c=>[c.candidateId,c]));
const rows=evidence.inputs.map((input,index)=>{const choice=choices.get(input.candidateId)!,option=input.options.find(o=>o.optionId===choice.rangeOptionId)!;if(!option)throw new Error('Invalid lineage');return{candidateId:input.candidateId,semanticRank:index+1,semanticScore:0,candidateScore:0,finalStartMs:option.startMs,finalEndMs:option.endMs};});
const selected=suppressFinalOverlap(rows,.65,2),pairs=[];
for(let i=0;i<selected.length;i++)for(let j=i+1;j<selected.length;j++){const a=selected[i]!,b=selected[j]!;pairs.push({iou:temporalIou(a.finalStartMs,a.finalEndMs,b.finalStartMs,b.finalEndMs),shorterCoverage:shorterIntervalCoverage(a.finalStartMs,a.finalEndMs,b.finalStartMs,b.finalEndMs)});}
// Semantic ranks are distinct and came from the stored ranking. Zero tie-break
// sentinels above are never model scores and must not be reported as such.
const range=(r:typeof rows[number])=>({candidateId:r.candidateId,semanticRank:r.semanticRank,startMs:r.finalStartMs,endMs:r.finalEndMs});
const result={evidence:'Actual provider choices; offline deterministic reducer, not persisted new workflow',rows:rows.map(range),selected:selected.map(range),pairs};writeFileSync('.deploy-test-3f1/phase3f1d-diversity.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
