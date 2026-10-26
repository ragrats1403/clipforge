// Offline deployment preparation. Never pulls models, starts services or changes defaults.
const fourBDigest='2bfd38a7daaf4b1037efe517ccb73d1a3bbd4822cf89f1a82be1569050a114e0';
export const STAGING_OLLAMA_IMAGE='ollama/ollama@sha256:dea72d1e22270fe095b68fdf756d2b489d615643c5a2eaebbc5f569181e322d8';
export const STAGING_MODEL_PROFILES=Object.freeze({
  'qwen3-8b-baseline':Object.freeze({source:'qwen3:8b',model:'qwen3:8b',digest:'500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41',quantization:'Q4_K_M',memory:'7680m',memoryBytes:7680*1024**2}),
  'qwen3-4b-cpu-experimental':Object.freeze({source:'qwen3:4b-q4_K_M',model:`clipforge-qwen4b-q4km:sha256-${fourBDigest}`,digest:fourBDigest,quantization:'Q4_K_M',memory:'6144m',memoryBytes:6144*1024**2})
});

// Explicit local model:tag aliases only; no registry/namespace or implicit latest.
// Pinned Ollama v0.40.11 types/model/name.go: each ASCII part is 1..80 bytes,
// starts with alphanumeric/underscore, then permits alphanumeric, underscore, - .
// Syntax acceptance is separate from the reviewed profile/identity allowlist.
export function validateOllamaAlias(alias){
  if(typeof alias!=='string'||!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}:[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/.test(alias))throw Error('Invalid Ollama runtime alias');
  return alias;
}

export function validateStagingModelProfile(e){
  validateOllamaAlias(e.SEMANTIC_MODEL);
  const profile=Object.hasOwn(STAGING_MODEL_PROFILES,e.CLOUD_MODEL_PROFILE??'')?STAGING_MODEL_PROFILES[e.CLOUD_MODEL_PROFILE]:null;
  if(!profile||e.SEMANTIC_MODEL!==profile.model||e.CLOUD_MODEL_DIGEST!==profile.digest||e.OLLAMA_MEMORY_LIMIT!==profile.memory)throw Error('Staging model profile identity mismatch');
  if(e.OLLAMA_IMAGE!==STAGING_OLLAMA_IMAGE)throw Error('Reviewed Ollama runtime digest required');
  return profile;
}

// Inventory must come from the private provider's GET /api/tags at deployment time.
// This validates evidence consistency; a saved JSON file is not an authenticated live probe.
export function validateStagingModelInventory(e,inventory){
  const profile=validateStagingModelProfile(e);
  if(!Array.isArray(inventory?.models))throw Error('Provider model inventory required');
  for(const name of new Set([profile.source,profile.model])){
    const matches=inventory.models.filter(row=>row.name===name);
    if(matches.length!==1||matches[0].digest!==profile.digest||matches[0].details?.quantization_level!==profile.quantization)throw Error('Provider model revision or quantization mismatch');
  }
  return {profile:e.CLOUD_MODEL_PROFILE,model:profile.model,digest:profile.digest,status:'MODEL_INVENTORY_VALIDATED'};
}

export function validateStagingModelCompose(e,compose){
  const profile=validateStagingModelProfile(e),services=compose?.services;
  if(compose?.name!=='clip-google-staging'||!services)throw Error('Staging Compose identity required');
  // Catch a different APP_ENV_FILE or Compose interpolation changing the effective target.
  for(const name of ['api','worker','migrate'])for(const key of ['DATABASE_URL','REDIS_URL','QUEUE_NAMESPACE','S3_ENDPOINT','S3_BUCKET','WEB_ORIGIN','APP_PUBLIC_URL','AUTH_MODE','DEV_AUTH_ENABLED','SESSION_COOKIE_SECURE','MFA_ENCRYPTION_KEY','ACTION_TOKEN_SIGNING_KEY','BILLING_ENABLED','SEMANTIC_MODEL','SEMANTIC_ENDPOINT']){
    if(services[name]?.environment?.[key]!==e[key])throw Error('Effective staging application environment mismatch');
  }
  for(const name of ['api','worker']){
    if(services[name]?.environment?.SEMANTIC_MODEL!==profile.model)throw Error('API/worker model identity mismatch');
    for(const key of ['SEMANTIC_BATCH_SIZE','SEMANTIC_PROVIDER_MAX_RETRIES','REFINEMENT_BATCH_SIZE','MAX_JOB_RETRIES']){
      if(String(services[name]?.environment?.[key])!==e[key])throw Error('API/worker inference limits mismatch');
    }
  }
  const ollama=services.ollama;
  if(ollama?.image!==STAGING_OLLAMA_IMAGE||ollama.platform!=='linux/amd64'||Number(ollama.mem_limit)!==profile.memoryBytes||ollama.environment?.OLLAMA_KEEP_ALIVE!=='0')throw Error('Staging model runtime mismatch');
  for(const [key,value]of Object.entries({OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_CONTEXT_LENGTH:'4096'}))if(ollama.environment?.[key]!==value)throw Error('Staging model capacity setting mismatch');
  for(const key of ['CUDA_VISIBLE_DEVICES','HIP_VISIBLE_DEVICES','GGML_VK_VISIBLE_DEVICES'])if(ollama.environment?.[key]!=='-1')throw Error('CPU-only model runtime required');
  if(ollama.environment?.OLLAMA_VULKAN!=='false'||ollama.gpus||ollama.devices?.length||ollama.runtime==='nvidia'||ollama.deploy?.resources?.reservations?.devices?.length)throw Error('GPU attachment forbidden');
  if(services.worker?.scale!==1||String(services.worker?.environment?.WORKER_CONCURRENCY)!=='1')throw Error('Exactly one worker consumer required');
  for(const [name,service]of Object.entries(services)){
    if(service.network_mode==='host')throw Error('Host networking forbidden');
    if(name!=='proxy'&&service.ports?.some(port=>!['127.0.0.1','::1'].includes(port.host_ip)))throw Error('Private service port published');
  }
  return {status:'MODEL_COMPOSE_VALIDATED',deploymentAuthorized:false};
}
