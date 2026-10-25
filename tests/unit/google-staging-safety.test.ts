import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {loadConfig} from '@clip/config';
import {parseStagingEnv,validateStagingEnvironment,validateStagingRelease} from '../../scripts/validate-staging-release.mjs';
import {assertDisposableDatabaseUrl} from '../../scripts/assert-disposable-database.mjs';

const read=(p:string)=>readFileSync(p,'utf8');
const lock=JSON.parse(read('infrastructure/releases/staging-7d39f98.lock.json'));
const evidenceText=read('infrastructure/releases/staging-7d39f98.evidence.json');
const template=read('infrastructure/google-staging.env.example');
const overlay=read('infrastructure/compose.google-staging.yml');
function configured(){const e=parseStagingEnv(template),password=randomBytes(24).toString('hex');return {...e,
  STAGING_HOSTNAME:'staging.example.test',APP_PUBLIC_URL:'https://staging.example.test',WEB_ORIGIN:'https://staging.example.test',S3_PUBLIC_ENDPOINT:'https://staging.example.test',
  POSTGRES_PASSWORD:password,DATABASE_URL:`postgresql://clip_staging:${password}@postgres:5432/clip_google_staging?schema=public`,
  S3_ACCESS_KEY_ID:randomBytes(16).toString('hex'),S3_SECRET_ACCESS_KEY:randomBytes(24).toString('hex'),
  ACTION_TOKEN_SIGNING_KEY:randomBytes(32).toString('hex'),MFA_ENCRYPTION_KEY:randomBytes(32).toString('base64'),METRICS_TOKEN:randomBytes(32).toString('hex'),
  SMTP_HOST:'smtp.example.test',SMTP_USER:'fixture',SMTP_PASSWORD:randomBytes(24).toString('hex'),GRAFANA_ADMIN_PASSWORD:randomBytes(24).toString('hex'),
  OLLAMA_IMAGE:e.OLLAMA_IMAGE};}
describe('Google staging preparation (offline, no cloud operations)',()=>{
 it('pins precisely four approved images with no local build or latest tag',()=>{expect(Object.keys(lock.images).sort()).toEqual(['api','migrate','web','worker']);for(const image of Object.values(lock.images)){expect(overlay).toContain(`image: ${image}`);expect(image).toMatch(/@sha256:[a-f0-9]{64}$/);}expect(overlay.match(/build: !reset null/g)).toHaveLength(4);expect(lock.deploymentAuthorized).toBe(false);expect(lock.workflowConclusion).toBe('failure');});
 it('validates preserved actual four-image evidence without claiming a green publication workflow',()=>{expect(read('.gitattributes')).toContain('infrastructure/releases/*.json text eol=lf');expect(validateStagingRelease(lock,evidenceText)).toMatchObject({images:4,deploymentAuthorized:false});expect(JSON.parse(evidenceText).images.every((i:{restAssociation:{status:string}})=>i.restAssociation.status==='API_ASSOCIATION_INCONCLUSIVE')).toBe(true);});
 it('rejects a wrong locked digest even with intact actual evidence',()=>{expect(()=>validateStagingRelease({...lock,images:{...lock.images,web:lock.images.web.replace(/.$/,'0')}},evidenceText)).toThrow('digest mismatch');});
 it.each(['privacy','missing-review','wrong-review-digest','wrong-source','rest-mismatch'])('rejects %s despite a freshly recomputed evidence checksum',mutation=>{const evidence=JSON.parse(evidenceText);if(mutation==='privacy')evidence.images[0].visibility='public';if(mutation==='missing-review')delete evidence.images[0].release.manualAssociation.evidence;if(mutation==='wrong-review-digest')evidence.images[0].release.manualAssociation.evidence.digest=`sha256:${'0'.repeat(64)}`;if(mutation==='wrong-source')evidence.sourceCommit='0'.repeat(40);if(mutation==='rest-mismatch')evidence.images[0].restAssociation.status='API_ASSOCIATION_MISMATCH';const text=JSON.stringify(evidence);expect(()=>validateStagingRelease({...lock,evidenceSha256:createHash('sha256').update(text).digest('hex')},text)).toThrow();});
 it('rejects missing/tampered release evidence and any attempted activation',()=>{expect(()=>validateStagingRelease(lock,'{}')).toThrow('checksum');expect(()=>validateStagingRelease({...lock,deploymentAuthorized:true},'{}')).toThrow();});
 it('does not trust a forged RELEASE_VERIFIED label',()=>{const text=JSON.stringify({sourceCommit:lock.sourceCommit,workflowRunUrl:lock.publicationRun,images:[]});expect(()=>validateStagingRelease({...lock,evidenceSha256:createHash('sha256').update(text).digest('hex')},text)).toThrow('incomplete');});
 it('refuses mutable tags even if evidence is internally checksum-consistent',()=>{const text=JSON.stringify({sourceCommit:lock.sourceCommit,workflowRunUrl:lock.publicationRun,images:[]});expect(()=>validateStagingRelease({...lock,images:{...lock.images,web:'clip-web:latest'},evidenceSha256:createHash('sha256').update(text).digest('hex')},text)).toThrow();});
 it('keeps the checked-in template deliberately nonfunctional',()=>{expect(()=>validateStagingEnvironment(parseStagingEnv(template))).toThrow();expect(()=>parseStagingEnv('AUTH_MODE=session\nAUTH_MODE=dev')).toThrow('duplicate');});
 it('accepts isolated synthetic deployment config through actual application validation',()=>{const e=configured();expect(validateStagingEnvironment(e).deploymentAuthorized).toBe(false);expect(loadConfig(e).SESSION_COOKIE_SECURE).toBe(true);});
 it('accepts the optional revision-bound 4B identity without changing schemas or limits',()=>{const e={...configured(),...parseStagingEnv(read('infrastructure/google-staging.qwen3-4b.env.example'))};expect(validateStagingEnvironment(e).modelIdentity).toBe('PROVIDER_CHECK_PENDING');const actual=loadConfig(e);expect(actual.SEMANTIC_MODEL).toBe(e.SEMANTIC_MODEL);expect(actual.SEMANTIC_BATCH_SIZE).toBe(8);expect(actual.REFINEMENT_BATCH_SIZE).toBe(4);expect(actual.SEMANTIC_PROVIDER_MAX_RETRIES).toBe(2);});
 it.each(['POSTGRES_DB','QUEUE_NAMESPACE','S3_BUCKET','AUTH_MODE','SESSION_COOKIE_SECURE','WORKER_CONCURRENCY','SMTP_SECURE','SEMANTIC_MODEL'])('fails closed on an unsafe %s',key=>{expect(()=>validateStagingEnvironment({...configured(),[key]:'unsafe'})).toThrow();});
 it('refuses canonical data, live billing, mismatched origins and unpinned inference',()=>{for(const change of [{DATABASE_URL:'postgresql://localhost/clip_platform'},{STRIPE_SECRET_KEY:'sk_live_rejected_fixture'},{WEB_ORIGIN:'https://different.example.test'},{OLLAMA_IMAGE:'ollama/ollama:latest'}])expect(()=>validateStagingEnvironment({...configured(),...change})).toThrow();expect(()=>assertDisposableDatabaseUrl('postgresql://postgres/clip_google_staging')).toThrow('non-disposable');});
 it('publishes only proxy ingress, retains persistent volumes and bounded shutdown',()=>{expect(overlay).toContain('ports: !override ["80:80", "443:443"]');expect(overlay.match(/ports:/g)).toHaveLength(1);expect(overlay).toContain('stop_grace_period: 310s');expect(overlay).toContain('noeviction');expect(overlay).not.toContain('external: true');for(const name of ['postgres-data','redis-data','minio-data','worker-scratch'])expect(read('infrastructure/compose.production.yml')).toContain(name);});
 it('preserves signature paths and blocks operational endpoints at public ingress',()=>{const caddy=read('infrastructure/Caddyfile.google-staging');expect(caddy).toContain('handle_path /api/*');expect(caddy).toContain('handle /{$S3_BUCKET}/*');expect(caddy).not.toContain('tls internal');expect(caddy).toContain('respond @private 404');});
 it('leaves deployment and benchmark jobs unconditionally disabled',()=>{for(const f of ['deploy-staging','benchmark-ai']){const text=read(`.github/workflows/${f}.yml`);expect(text).toContain('if: ${{ false }}');expect(text).toContain('permissions: {}');}});
});

 describe('private staging offline SMTP policy',()=>{
 const mail={DEPLOYMENT_PROFILE:'private-staging-acceptance',PRIVATE_STAGING_MAIL_SINK:'true',SMTP_HOST:'private-staging-mailpit',SMTP_PORT:'1025',SMTP_SECURE:'false',SMTP_USER:'',SMTP_PASSWORD:'',EMAIL_FROM:'acceptance@clipforge.invalid'};
 it('accepts the explicit sink through shared API/worker validation',()=>{expect(validateStagingEnvironment({...configured(),...mail}).status).toBe('CONFIGURATION_VALIDATED');});
 it.each(['PRIVATE_STAGING_MAIL_SINK','DEPLOYMENT_PROFILE','SMTP_HOST','SMTP_PORT'])('rejects missing %s before offline acceptance',(key)=>{expect(()=>validateStagingEnvironment({...configured(),...mail,[key]:undefined})).toThrow();});
 });
