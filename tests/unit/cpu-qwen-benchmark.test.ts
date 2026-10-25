import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {buildCpuFixture,nativeCpuRequest,cpuCandidateConfig,cpuSelectionConfig} from '../ai-evals/cpu-qwen-fixtures.js';

const request={model:'qwen3:8b',temperature:0,seed:42,max_tokens:1024,reasoning_effort:'none',messages:[{role:'system',content:'Unmodified production system message'},{role:'user',content:'Untrusted transcript evidence'}],response_format:{json_schema:{schema:{type:'object',properties:{results:{type:'array'}}}}}};
const words=Array.from({length:160},(_,index)=>({index,text:index%12===11?'learning.':'Evidence',startMs:index*500,endMs:index*500+400,segmentId:`segment-${Math.floor(index/20)}`}));
const segments=Array.from({length:8},(_,index)=>({id:`segment-${index}`,index,text:'Evidence for learning.',startMs:index*10000,endMs:index*10000+9900}));
const evidence={transcript:{durationMs:80000,words,segments}};
describe('CPU-only Qwen benchmark isolation',()=>{
 it.each(['qwen3:8b','qwen3:4b-q4_K_M'])('preserves prompts/schema and forces identical CPU controls for %s',model=>{const body={...request,model},native=nativeCpuRequest(body);expect(native.messages).toBe(body.messages);expect(native.format).toBe(body.response_format.json_schema.schema);expect(native.options).toEqual({temperature:0,seed:42,num_predict:1024,num_ctx:4096,num_thread:4,num_gpu:0});expect(native.think).toBe(false);});
 it.each([{model:'other-model'},{temperature:.6},{seed:7},{max_tokens:4096},{reasoning_effort:'high'}])('rejects unintended experimental differences %j',change=>{expect(()=>nativeCpuRequest({...request,...change})).toThrow();});
 it('reuses deterministic canonical generation and retains genuine word timing',()=>{const before=JSON.stringify(evidence),a=buildCpuFixture('synthetic',evidence),b=buildCpuFixture('synthetic',evidence);expect(a.fingerprint).toBe(b.fingerprint);expect(a.candidates.length).toBeGreaterThan(0);for(const candidate of a.candidates){expect(candidate.startMs).toBe(words[candidate.startWordIndex]!.startMs);expect(candidate.endMs).toBe(words[candidate.endWordIndex]!.endMs);}expect(JSON.stringify(evidence)).toBe(before);expect(cpuCandidateConfig.maxFinalCandidates).toBe(8);expect(cpuSelectionConfig.maxRangeOptions).toBe(3);});
 it('refuses corrupt timing and identifies derived medium windows separately',()=>{expect(()=>buildCpuFixture('bad',{transcript:{...evidence.transcript,words:[{...words[0]!,endMs:0}]}})).toThrow('timing');expect(buildCpuFixture('derived',evidence,40000).durationMs).toBe(40000);});
 it('cannot send model traffic to development endpoint or invoke persistent jobs',()=>{const source=readFileSync('tests/ai-evals/run-cpu-qwen-benchmark.ts','utf8');expect(source).toContain("endpoint='http://127.0.0.1:11435'");expect(source).toContain("RUN_CPU_QWEN_BENCHMARK!=='1'");expect(source).toContain('Concurrent inference forbidden');expect(source).not.toMatch(/createPrismaClient|stripe\.|11434|dotenv|loadConfig/);});
});
