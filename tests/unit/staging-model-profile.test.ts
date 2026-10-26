import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {semanticRankingFingerprint,finalSelectionFingerprint,type FinalSelectionConfig} from '@clip/ai-engine';
import {parseStagingEnv} from '../../scripts/validate-staging-release.mjs';
import {validateOllamaAlias,validateStagingModelProfile,validateStagingModelInventory,validateStagingModelCompose} from '../../scripts/staging-model-profile.mjs';

const base=parseStagingEnv(readFileSync('infrastructure/google-staging.env.example','utf8'));
const experimental={...base,...parseStagingEnv(readFileSync('infrastructure/google-staging.qwen3-4b.env.example','utf8'))};
const configs=[base,experimental];
const oldAlias=`clipforge-qwen3:4b-q4_K_M-sha256-${experimental.CLOUD_MODEL_DIGEST}`;
function inventory(e:Record<string,string>){const p=validateStagingModelProfile(e);return{models:[...new Set([p.source,p.model])].map(name=>({name,digest:p.digest,details:{quantization_level:'Q4_K_M'}}))};}
function compose(e:Record<string,string>){const profile=validateStagingModelProfile(e);return{name:'clip-google-staging',services:{
  api:{environment:{...e}},worker:{scale:1,environment:{...e}},migrate:{environment:{...e}},
  ollama:{image:e.OLLAMA_IMAGE,platform:'linux/amd64',mem_limit:profile.memoryBytes,environment:{OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_CONTEXT_LENGTH:'4096',OLLAMA_KEEP_ALIVE:'0',CUDA_VISIBLE_DEVICES:'-1',HIP_VISIBLE_DEVICES:'-1',GGML_VK_VISIBLE_DEVICES:'-1',OLLAMA_VULKAN:'false'}}
}};}

describe('Optional cloud CPU model profile (offline only)',()=>{
 it('rejects the original 81-character tag before provider startup',()=>{expect(oldAlias.split(':')[1]).toHaveLength(81);expect(()=>validateStagingModelProfile({...experimental,SEMANTIC_MODEL:oldAlias})).toThrow('Invalid Ollama runtime alias');});
 it('accepts the exact corrected template alias and preserves independent artifact identity',()=>{expect(experimental.SEMANTIC_MODEL).toBe(`clipforge-qwen4b-q4km:sha256-${experimental.CLOUD_MODEL_DIGEST}`);expect(experimental.SEMANTIC_MODEL.split(':')[1]).toHaveLength(71);expect(validateStagingModelProfile(experimental)).toMatchObject({digest:'2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0',source:'qwen3:4b-q4_K_M',quantization:'Q4_K_M'});});
 it('accepts an otherwise valid 80-character tag syntactically without approving an unknown profile alias',()=>{const alias=`model:${'a'.repeat(80)}`;expect(validateOllamaAlias(alias)).toBe(alias);expect(()=>validateStagingModelProfile({...experimental,SEMANTIC_MODEL:alias})).toThrow('identity mismatch');});
 it.each([`model:${'a'.repeat(81)}`,`${'a'.repeat(81)}:tag`,'model:','model','-model:tag','model:.tag','model:has space','model:bad/tag','model:bad@tag','model:é','namespace/model:tag','model:tag\n'])('rejects unsupported runtime alias syntax %j',alias=>{expect(()=>validateOllamaAlias(alias)).toThrow();});
 it.each(['CLOUD_MODEL_DIGEST','SEMANTIC_MODEL'])('rejects missing required %s identity',key=>{expect(()=>validateStagingModelProfile({...experimental,[key]:undefined})).toThrow();});
 it.each(['source','alias'])('rejects missing %s quantization evidence',which=>{const receipt=inventory(experimental);Object.assign(receipt.models[which==='source'?0:1]!.details,{quantization_level:undefined});expect(()=>validateStagingModelInventory(experimental,receipt)).toThrow('quantization mismatch');});
 it.each(configs)('validates explicit $CLOUD_MODEL_PROFILE without promoting the local default',e=>{const p=validateStagingModelProfile(e);expect(p.model).toBe(e.SEMANTIC_MODEL);expect(validateStagingModelInventory(e,inventory(e)).status).toBe('MODEL_INVENTORY_VALIDATED');expect(validateStagingModelCompose(e,compose(e)).deploymentAuthorized).toBe(false);});
 it('keeps the baseline template and application defaults intact',()=>{expect(base.SEMANTIC_MODEL).toBe('qwen3:8b');expect(experimental.SEMANTIC_MODEL).toContain(experimental.CLOUD_MODEL_DIGEST);expect(experimental.SEMANTIC_MODEL).not.toBe('qwen3:4b-q4_K_M');expect(experimental.SEMANTIC_BATCH_SIZE).toBe(base.SEMANTIC_BATCH_SIZE);expect(experimental.SEMANTIC_PROVIDER_MAX_RETRIES).toBe('2');expect(experimental.REFINEMENT_BATCH_SIZE).toBe('4');});
 it.each([
  {CLOUD_MODEL_PROFILE:'unknown'},{CLOUD_MODEL_PROFILE:'toString'},
  {SEMANTIC_MODEL:'qwen3:4b-q4_K_M'},{SEMANTIC_MODEL:'qwen3:8b'},
  {CLOUD_MODEL_DIGEST:'0'.repeat(64)},{OLLAMA_MEMORY_LIMIT:'12g'},
  {OLLAMA_IMAGE:'ollama/ollama:latest'}
 ])('rejects unreviewed model/profile setting %j',change=>{expect(()=>validateStagingModelProfile({...experimental,...change})).toThrow();});
 it.each(['missing-alias','missing-source','wrong-alias-digest','wrong-source-digest','wrong-quantization','duplicate-alias','missing-inventory'])('rejects %s rather than falling back',mutation=>{const receipt=inventory(experimental);if(mutation==='missing-alias')receipt.models.pop();if(mutation==='missing-source')receipt.models.shift();if(mutation==='wrong-alias-digest')receipt.models[1]!.digest='0'.repeat(64);if(mutation==='wrong-source-digest')receipt.models[0]!.digest='0'.repeat(64);if(mutation==='wrong-quantization')receipt.models[1]!.details.quantization_level='Q8_0';if(mutation==='duplicate-alias')receipt.models.push(receipt.models[1]!);expect(()=>validateStagingModelInventory(experimental,mutation==='missing-inventory'?{}:receipt)).toThrow();});
 it('separates existing ranking and selection fingerprints by model revision',()=>{
  const ranking={batchSize:8,shortlistSize:15,maxCandidateChars:4000,preContextSeconds:10,postContextSeconds:10,providerMaxRetries:2,structuredOutputMode:'strict-json-schema'};
  const selection:FinalSelectionConfig={preMaxMs:5000,postMaxMs:5000,maxStartOptions:5,maxEndOptions:5,maxRangeOptions:12,minDurationMs:1000,maxDurationMs:10000,topCandidateCount:12,maxClips:2,overlapIouThreshold:.65,batchSize:4,maxContextChars:2000,strongGapMs:1000};
  const models=[base.SEMANTIC_MODEL,experimental.SEMANTIC_MODEL,oldAlias,experimental.SEMANTIC_MODEL.replace(experimental.CLOUD_MODEL_DIGEST,'f'.repeat(64))];
  expect(new Set(models.map(m=>semanticRankingFingerprint('same-evidence','openai-compatible',m,ranking))).size).toBe(4);
  expect(new Set(models.map(m=>finalSelectionFingerprint('same-ranking','openai-compatible',m,selection,{seed:42}))).size).toBe(4);
 });
 it.each(['api-model','worker-model','limits','memory','gpu-env','gpu-device','host-network','public-port','worker-replicas','worker-concurrency','ollama-parallel','context','effective-database','effective-origin','effective-auth','migrate-database'])('rejects merged Compose drift: %s',mutation=>{
  const c=compose(experimental),services=c.services;
  if(mutation==='api-model')services.api.environment.SEMANTIC_MODEL=base.SEMANTIC_MODEL;
  if(mutation==='worker-model')services.worker.environment.SEMANTIC_MODEL=base.SEMANTIC_MODEL;
  if(mutation==='limits')services.api.environment.SEMANTIC_PROVIDER_MAX_RETRIES='99';
  if(mutation==='memory')services.ollama.mem_limit=12*1024**3;
  if(mutation==='gpu-env')services.ollama.environment.CUDA_VISIBLE_DEVICES='0';
  if(mutation==='gpu-device')Object.assign(services.ollama,{gpus:'all'});
  if(mutation==='host-network')Object.assign(services.ollama,{network_mode:'host'});
  if(mutation==='public-port')Object.assign(services.ollama,{ports:[{host_ip:'0.0.0.0',published:'11434'}]});
  if(mutation==='worker-replicas')services.worker.scale=2;
  if(mutation==='worker-concurrency')services.worker.environment.WORKER_CONCURRENCY='2';
  if(mutation==='ollama-parallel')services.ollama.environment.OLLAMA_NUM_PARALLEL='2';
  if(mutation==='context')services.ollama.environment.OLLAMA_CONTEXT_LENGTH='32768';
  if(mutation==='effective-database')services.worker.environment.DATABASE_URL='postgresql://postgres/clip_platform';
  if(mutation==='effective-origin')services.api.environment.WEB_ORIGIN='http://localhost:3100';
  if(mutation==='effective-auth')services.api.environment.AUTH_MODE='dev';
  if(mutation==='migrate-database')services.migrate.environment.DATABASE_URL='postgresql://postgres/clip_platform';
  expect(()=>validateStagingModelCompose(experimental,c)).toThrow();
 });
});
