import {describe,expect,it} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync,cpSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {publishingSelection} from '../../scripts/release-selection.mjs';
import {assembleMixedReleaseManifest} from '../../scripts/ghcr-release-policy.mjs';
import {validateStagingRelease} from '../../scripts/staging-release-lock.mjs';
import {targets,transferFiles,main} from '../../scripts/transfer-staging-images.mjs';

const read=(p:string)=>readFileSync(p,'utf8');
const base=JSON.parse(read('infrastructure/releases/staging-7d39f98.lock.json'));
const original=JSON.parse(read('infrastructure/releases/staging-7d39f98.evidence.json'));
const revision='3e81a17ba3178cad4292e63253f6b6ed80786d52';
const publication={GITHUB_REPOSITORY:'ragrats1403/clipforge',GITHUB_ACTOR_ID:'91531302',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',PUBLISH_ENABLED:'true',PRIVATE_CONFIRMED:'true',ALLOWED_ACTORS:'91531302',REQUESTED_IMAGE:'api-worker',APPROVED_SOURCE_REVISION:revision};
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function fixture(){
 // Synthetic new-image evidence is test-only. No future digest or review is persisted.
 const raw=JSON.stringify({manifests:[{platform:{os:'linux',architecture:'amd64'},digest:`sha256:${'a'.repeat(64)}`}]});
 const images=structuredClone(original.images);
 for(const i of images)if(/clip-(api|worker)$/.test(i.image)){i.commit=revision;i.digest=`sha256:${hash(raw)}`;i.platformDigest=`sha256:${'a'.repeat(64)}`;}
 const reviews=images.map((i)=>({...i.release.manualAssociation.evidence,digest:i.digest}));
 const manifest=assembleMixedReleaseManifest('private-mail-test',images,reviews);
 const evidence=JSON.stringify(manifest);
 const lock={schemaVersion:2,releaseVersion:manifest.releaseVersion,repository:base.repository,platform:'linux/amd64',releaseAcceptance:'RELEASE_VERIFIED',deploymentAuthorized:false,evidenceSha256:hash(evidence),images:Object.fromEntries(images.map((i)=>[i.image.split('clip-').pop(),`${i.image}@${i.digest}`])),sourceCommits:Object.fromEntries(images.map((i)=>[i.image.split('clip-').pop(),i.commit]))};
 return {raw,images,reviews,manifest,evidence,lock};
}
function harness(f=fixture()){
 const env={...publication,GITHUB_REPOSITORY_ID:'1429269280',GITHUB_REPOSITORY_OWNER_ID:'91531302',GITHUB_SHA:'b'.repeat(40),APPROVED_REVISION:'b'.repeat(40),TRANSFER_ENABLED:'true',REGISTRY_AUTH_FILE:'ephemeral-fixture',RELEASE_LOCK_FILE:'infrastructure/releases/fixture.lock.json',APPROVED_EVIDENCE_SHA256:hash(f.evidence),IMAGE_SELECTION:'api-worker'};
 const calls:string[][]=[];const reports:string[]=[];
 const command=(_binary:string,args:string[])=>{calls.push(args);if(args[0]==='copy')return '';if(args[0]==='artifacts')return args.includes('tags')?'[]':'[{"package":"previous-release"}]';if(args.includes('--config'))return JSON.stringify({architecture:'amd64',os:'linux',config:{Labels:{'org.opencontainers.image.revision':revision,'org.opencontainers.image.source':'https://github.com/ragrats1403/clipforge'}}});return f.raw;};
 return {env,calls,reports,dependencies:{command,readFile:(p:string)=>p.endsWith('.lock.json')?JSON.stringify(f.lock):Buffer.from(f.evidence),writeFile:(_p:string,v:string)=>reports.push(v)}};
}
describe('selective release preparation - mocked registries, no publication',()=>{
 it('selects exactly API and worker',()=>expect(publishingSelection(publication)).toEqual(['api','worker']));
 it.each(['','other','api,worker','../../x','clip-api'])('rejects unauthorized selection %s',value=>expect(()=>publishingSelection({...publication,REQUESTED_IMAGE:value})).toThrow());
 it.each(['PUBLISH_ENABLED','PRIVATE_CONFIRMED','ALLOWED_ACTORS','APPROVED_SOURCE_REVISION','GITHUB_ACTOR_ID','GITHUB_EVENT_NAME','GITHUB_REF'])('rejects missing publishing authorization/revision %s',key=>expect(()=>publishingSelection({...publication,[key]:''})).toThrow());
 it('requires separate source/workflow CI and verified main ancestry in workflow',()=>{const yaml=read('.github/workflows/docker-publish.yml');expect(yaml).toContain('new Set([e.GITHUB_SHA,e.APPROVED_SOURCE_REVISION])');expect(yaml).toContain("['ahead','identical']");expect(yaml).toContain('context: source');expect(yaml).toContain('ref: ${{ needs.approve.outputs.source }}');expect(yaml).toContain('IMAGE_SOURCE_REVISION: ${{ needs.approve.outputs.source }}');expect(yaml).not.toMatch(/^ {2}(push|pull_request|workflow_run):/m);});
 it('assembles independently reviewed mixed revisions and retains Web/migrate exactly',()=>{const f=fixture();expect(f.manifest.acceptanceStatus).toBe('RELEASE_VERIFIED');expect(validateStagingRelease(f.lock,f.evidence).images).toBe(4);for(const c of ['web','migrate']){expect(f.lock.images[c]).toBe(base.images[c]);expect(f.lock.sourceCommits[c]).toBe(base.sourceCommit);}expect(f.manifest).not.toHaveProperty('sourceCommit');});
 it('does not promote missing manual acceptance even with positive REST association',()=>{const f=fixture();f.images[1].restAssociation={status:'API_ASSOCIATION_VERIFIED'};expect(assembleMixedReleaseManifest('test',f.images,f.reviews.filter((r)=>!r.packageName.endsWith('clip-api'))).acceptanceStatus).toBe('RELEASE_INCOMPLETE');});
 it.each(['association','pull','digest','revision','platform','privacy'])('rejects failed %s evidence',kind=>{const f=fixture(),i=f.images.find((i)=>i.image.endsWith('clip-api'));if(kind==='association')i.restAssociation={status:'API_ASSOCIATION_MISMATCH'};if(kind==='pull')i.authenticatedDigestPull=false;if(kind==='digest')i.manifestIntegrityVerified=false;if(kind==='revision')i.sourceIdentityVerified=false;if(kind==='platform')i.platform='linux/arm64';if(kind==='privacy')i.visibility='public';expect(assembleMixedReleaseManifest('test',f.images,f.reviews).acceptanceStatus).toBe('RELEASE_INCOMPLETE');});
 it('rejects incorrect locked source revision',()=>{const f=fixture();f.lock.sourceCommits.api='c'.repeat(40);expect(()=>validateStagingRelease(f.lock,f.evidence)).toThrow(/revision/);});
 it('selects exactly two changed-image transfers',()=>{const f=fixture();expect(targets(f.lock,Buffer.from(f.evidence),'api-worker').map((i)=>i.component)).toEqual(['api','worker']);expect(()=>targets(f.lock,Buffer.from(f.evidence),'all')).toThrow();});
 it('refuses changing a retained digest even with internally valid new evidence',()=>{const f=fixture();f.images[0].digest=`sha256:${'f'.repeat(64)}`;f.reviews[0].digest=f.images[0].digest;const m=assembleMixedReleaseManifest('private-mail-test',f.images,f.reviews),text=JSON.stringify(m);f.lock.images.web=`${f.images[0].image}@${f.images[0].digest}`;f.lock.evidenceSha256=hash(text);expect(()=>targets(f.lock,Buffer.from(text),'api-worker')).toThrow(/Retained/);});
 it('never accepts the pending candidate as a release lock',()=>expect(()=>validateStagingRelease(JSON.parse(read('infrastructure/releases/private-mail-api-worker.candidate.json')),'{}')).toThrow());
 it('preserves historical rollback release acceptance',()=>expect(validateStagingRelease(base,read('infrastructure/releases/staging-7d39f98.evidence.json')).status).toBe('PREPARATION_VALIDATED'));
 it('requires safe repository paths and explicit evidence checksum',()=>{expect(()=>transferFiles({RELEASE_LOCK_FILE:'../../tmp/evil.lock.json'})).toThrow();expect(()=>transferFiles({RELEASE_LOCK_FILE:'infrastructure/releases/new.lock.json'})).toThrow();});
 it('verifies exactly two copies without changing existing inventory',()=>{const h=harness();main(h.env,h.dependencies);const copies=h.calls.filter(c=>c[0]==='copy');expect(copies).toHaveLength(2);expect(copies.every(c=>c.includes('--preserve-digests')&&c.includes('--all'))).toBe(true);expect(h.calls.flat().some(v=>/delete|retag/.test(v))).toBe(false);expect(JSON.parse(h.reports.at(-1)!).status).toBe('MIRROR_VERIFIED');});
 it('halts before copying if source authentication fails',()=>{const h=harness();h.dependencies.command=()=>{throw Error('HTTP 403')};expect(()=>main(h.env,h.dependencies)).toThrow('HTTP 403');expect(h.calls.filter(c=>c[0]==='copy')).toHaveLength(0);});
 it('rejects incorrect source revision before uploads',()=>{const h=harness(),run=h.dependencies.command;h.dependencies.command=(b,a)=>a.includes('--config')?JSON.stringify({architecture:'amd64',os:'linux',config:{Labels:{'org.opencontainers.image.revision':'c'.repeat(40)}}}):run(b,a);expect(()=>main(h.env,h.dependencies)).toThrow(/Source image identity/);expect(h.calls.filter(c=>c[0]==='copy')).toHaveLength(0);});
 it('fails destination digest mismatch and preserves incomplete receipt without retry',()=>{const h=harness(),run=h.dependencies.command;h.dependencies.command=(b,a)=>a[0]==='inspect'&&a.at(-1)?.includes('docker.pkg.dev')?'{}':run(b,a);expect(()=>main(h.env,h.dependencies)).toThrow(/digest mismatch/);expect(h.calls.filter(c=>c[0]==='copy')).toHaveLength(1);expect(JSON.parse(h.reports.at(-1)!).status).toBe('INCOMPLETE');});
 it('refuses existing immutable destination tag before any copy',()=>{const h=harness(),run=h.dependencies.command;h.dependencies.command=(b,a)=>a.includes('tags')?JSON.stringify([{tag:revision}]):run(b,a);expect(()=>main(h.env,h.dependencies)).toThrow(/tag exists/);expect(h.calls.filter(c=>c[0]==='copy')).toHaveLength(0);});
 it.each(['full','resource','malformed'])('refuses existing/unknown destination tag shape %s',shape=>{const h=harness(),run=h.dependencies.command;const tag=shape==='full'?{tag:`${revision}:old`}:{tag:`projects/p/locations/us/repositories/r/packages/clip-api/tags/${revision}`};if(shape==='full')tag.tag=`${'us-central1-docker.pkg.dev/p/r/clip-api'}:${revision}`;h.dependencies.command=(b,a)=>a.includes('tags')?JSON.stringify([shape==='malformed'?{name:revision}:tag]):run(b,a);expect(()=>main(h.env,h.dependencies)).toThrow(/tag exists/);expect(h.calls.filter(c=>c[0]==='copy')).toHaveLength(0);});
 it('runs dependency-free lock validation with no Zod or workspace install',()=>{const dir=mkdtempSync(join(tmpdir(),'clip-release-policy-'));try{mkdirSync(join(dir,'scripts'));for(const file of ['ghcr-release-policy.mjs','staging-release-lock.mjs','transfer-staging-images.mjs'])cpSync(`scripts/${file}`,join(dir,'scripts',file));const result=spawnSync(process.execPath,['--input-type=module','-e',"await import('./scripts/transfer-staging-images.mjs'); console.log('IMPORT_OK')"],{cwd:dir,encoding:'utf8'});expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('IMPORT_OK');expect(read('scripts/staging-release-lock.mjs')).not.toContain('@clip/config');}finally{rmSync(dir,{recursive:true,force:true});}});
 it('keeps original digest lock and mandatory private SMTP restrictions',()=>{const candidate=JSON.parse(read('infrastructure/releases/private-mail-api-worker.candidate.json'));expect(candidate.images.api.digest).toBeNull();expect(candidate.images.worker.digest).toBeNull();expect(candidate.deploymentAuthorized).toBe(false);expect(read('packages/config/src/index.ts')).toContain('Invalid private staging mail sink authorization/configuration');expect(read('infrastructure/compose.private-staging-mail.yml')).toContain('internal: true');expect(read('infrastructure/compose.private-staging-mail.yml')).toContain('ports: !reset []');});
});
