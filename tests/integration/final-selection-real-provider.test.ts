import { describe,expect,it } from 'vitest';
import { OpenAICompatibleLanguageModelProvider,validateBoundaryChoices } from '@clip/ai-engine';
import { boundaryFixtures as fixtures,expectedOptionChoices as expected } from '../ai-evals/final-selection-v1.js';

const enabled=process.env.RUN_REAL_FINAL_SELECTION_TESTS==='true';
const run=enabled?it:it.skip;

describe('Phase 1F real local boundary provider',()=>{
  run('returns valid option-only choices and records boundary quality',async()=>{const endpoint=process.env.SEMANTIC_ENDPOINT??'http://127.0.0.1:11434/v1/chat/completions',model=process.env.SEMANTIC_MODEL??'qwen3:8b';if(!endpoint.startsWith('http://127.0.0.1:11434'))throw new Error('Phase 1F real test is local-Ollama only');const provider=new OpenAICompatibleLanguageModelProvider(model,endpoint,undefined,300000,0,'strict-json-schema',{seed:42,maxOutputTokens:1024,reasoningEffort:'none'}),choices=[],usage={inputTokens:0,outputTokens:0,durationMs:0};for(let offset=0;offset<fixtures.length;offset+=4){const batch=fixtures.slice(offset,offset+4),response=await provider.refineBoundaries(batch);choices.push(...validateBoundaryChoices(response.results,batch));usage.inputTokens+=response.usage.inputTokens??0;usage.outputTokens+=response.usage.outputTokens??0;usage.durationMs+=response.usage.durationMs;}const correct=choices.filter((choice,index)=>choice.rangeOptionId===expected[index]).length;console.info(JSON.stringify({phase:'1F-boundary-eval',model,correct,total:5,...usage,choices:choices.map(choice=>choice.rangeOptionId)}));expect(choices).toHaveLength(5);expect(correct).toBeGreaterThanOrEqual(4);},300000);
});
