import { batchCandidates,OpenAICompatibleLanguageModelProvider,selectShortlist,semanticScore,validateBatchResults,validateGlobalOrder,type SemanticCandidateInput } from '@clip/ai-engine';
import { semanticRankingGoldenV1 } from './semantic-ranking-v1.js';

async function main(){
const runs=Number.parseInt(process.env.SEMANTIC_EVAL_RUNS??'5',10),model=process.env.SEMANTIC_MODEL??'qwen3:8b',endpoint=process.env.SEMANTIC_ENDPOINT??'http://127.0.0.1:11434/v1/chat/completions';
if(!Number.isInteger(runs)||runs<1||runs>20)throw new Error('SEMANTIC_EVAL_RUNS must be an integer from 1 through 20');
if(endpoint!=='http://127.0.0.1:11434/v1/chat/completions')throw new Error('Local evaluation only permits the loopback Ollama endpoint');
const provider=new OpenAICompatibleLanguageModelProvider(model,endpoint,'ollama',300000,0,'strict-json-schema',{seed:42,maxOutputTokens:1024,reasoningEffort:'none'});
const inputs:SemanticCandidateInput[]=semanticRankingGoldenV1.candidates.map((candidate,index)=>({id:`00000000-0000-4000-8000-${String(index+1).padStart(12,'0')}`,text:candidate.text,preContext:'',postContext:'',durationMs:12000,candidateScore:.5,boundaryScore:.75,contextScore:.7}));
const labels=new Map(inputs.map((input,index)=>[input.id,semanticRankingGoldenV1.candidates[index]!.id]));
type Run={run:number;pairwisePassed:number;outcomes:Record<string,boolean>;top1:string;top3:string[];inputTokens:number;outputTokens:number;totalTokens:number;batchDurationsMs:number[];globalRerankDurationMs:number;overallDurationMs:number};
const completed:Run[]=[],failures:Array<{run:number;error:string}>=[];
for(let run=1;run<=runs;run++){
 const started=Date.now(),ranked:Array<SemanticCandidateInput&{semanticScore:number;reason:string}>=[],batchDurationsMs:number[]=[];let inputTokens=0,outputTokens=0;
 try{
  for(const batch of batchCandidates(inputs,4)){const response=await provider.scoreBatch(batch);batchDurationsMs.push(response.usage.durationMs);inputTokens+=response.usage.inputTokens??0;outputTokens+=response.usage.outputTokens??0;for(const result of validateBatchResults(response.results,batch.map(candidate=>candidate.id))){const input=batch.find(candidate=>candidate.id===result.candidateId)!;ranked.push({...input,semanticScore:semanticScore(result),reason:result.reason});}}
  const shortlist=selectShortlist(ranked,12),rerank=await provider.rerank(shortlist);inputTokens+=rerank.usage.inputTokens??0;outputTokens+=rerank.usage.outputTokens??0;const order=validateGlobalOrder(rerank.candidateIds,shortlist.map(candidate=>candidate.id)),ranks=new Map(order.map((id,index)=>[labels.get(id)!,index+1])),outcomes=Object.fromEntries(semanticRankingGoldenV1.relationships.map(pair=>[pair.pair,ranks.get(pair.strong)!<ranks.get(pair.weak)!]));
  completed.push({run,pairwisePassed:Object.values(outcomes).filter(Boolean).length,outcomes,top1:labels.get(order[0]!)!,top3:order.slice(0,3).map(id=>labels.get(id)!),inputTokens,outputTokens,totalTokens:inputTokens+outputTokens,batchDurationsMs,globalRerankDurationMs:rerank.usage.durationMs,overallDurationMs:Date.now()-started});
 }catch(error){failures.push({run,error:error instanceof Error?`${error.name}: ${error.message}`:'Unknown error'});}
}
const values=(key:'inputTokens'|'outputTokens'|'totalTokens'|'overallDurationMs')=>completed.map(run=>run[key]),summary=(numbers:number[])=>numbers.length?{average:Math.round(numbers.reduce((sum,value)=>sum+value,0)/numbers.length),min:Math.min(...numbers),max:Math.max(...numbers)}:null;
const pairConsistency=Object.fromEntries(semanticRankingGoldenV1.relationships.map(pair=>[pair.pair,`${completed.filter(run=>run.outcomes[pair.pair]).length}/${completed.length}`])),accuracies=completed.map(run=>run.pairwisePassed/5),top1Counts=Object.fromEntries([...new Set(completed.map(run=>run.top1))].map(label=>[label,completed.filter(run=>run.top1===label).length])),top3Counts=Object.fromEntries(semanticRankingGoldenV1.candidates.map(candidate=>[candidate.id,completed.filter(run=>run.top3.includes(candidate.id)).length]).filter(([,count])=>Number(count)>0));
console.log(JSON.stringify({provider:'local-ollama',model,promptVersion:'semantic-ranking-prompt-v4',settings:{temperature:0,seed:42,maxOutputTokens:1024,reasoningEffort:'none',structuredOutputMode:'strict-json-schema',batchSize:4,shortlistSize:12},requestedRuns:runs,completedRuns:completed.length,structuredFailures:failures.length,failures,runs:completed,aggregate:{pairConsistency,meanPairwiseAccuracy:accuracies.length?accuracies.reduce((sum,value)=>sum+value,0)/accuracies.length:null,minRunAccuracy:accuracies.length?Math.min(...accuracies):null,maxRunAccuracy:accuracies.length?Math.max(...accuracies):null,top1Counts,top3MembershipCounts:top3Counts,inputTokens:summary(values('inputTokens')),outputTokens:summary(values('outputTokens')),totalTokens:summary(values('totalTokens')),overallDurationMs:summary(values('overallDurationMs'))}},null,2));
if(completed.length!==runs)process.exitCode=1;
}
void main().catch(error=>{console.error(error instanceof Error?`${error.name}: ${error.message}`:'Unknown error');process.exitCode=1;});
