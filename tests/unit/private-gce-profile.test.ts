import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {bindPrivateGceTopology,validatePrivateGceCompose} from '../../scripts/private-gce-profile.mjs';
const session='1234567890abcdef',profile={session,workerId:'private-gce-'+session,workerFingerprint:Array(32).fill('AA').join(':'),tlsRoot:'/run/clipforge-private-e2e-'+session,policyFile:'/run/clipforge-private-e2e-'+session+'/runtime.json'};
const inventory=()=>({daemonSession:session,daemonDataRoot:'/var/tmp/clipforge-media-isolated-'+session+'/docker-data',networkId:'a'.repeat(64),networkInternal:true,gateway:'172.30.247.1',services:Object.fromEntries(['postgres','minio','proxy'].map((service,i)=>[service,{id:String(i+1).repeat(64),service,project:'clip-google-staging',networkId:'a'.repeat(64),ip:'172.30.247.'+(i+2)}]))});
describe('private GCE offline topology admission, not target reachability',()=>{
 it('derives one matching broker/worker route and IAP-only upstream from owned inventory',()=>{
  const value=bindPrivateGceTopology(profile,inventory());expect(value.broker.host).toBe(value.workerExtraHost);expect(value.broker.port).toBe(19443);
  expect(value.browserForward).toMatchObject({local:'127.0.0.1:18443',remote:'172.30.247.4:443'});
  expect(value.createsPublicListener).toBe(false);expect(value.workerUid).toBe(10001);
  expect(value.broker.runtimeScript).toContain(session);
 });
 it.each(['0.0.0.0','8.8.8.8','127.0.0.1'])('rejects wildcard/public/loopback gateway %s',gateway=>expect(()=>bindPrivateGceTopology(profile,{...inventory(),gateway})).toThrow());
 it('rejects foreign daemon and service ownership rather than touching legacy state',()=>{
  expect(()=>bindPrivateGceTopology(profile,{...inventory(),daemonDataRoot:'/var/lib/docker'})).toThrow();
  const v=inventory();v.services.postgres.project='legacy';expect(()=>bindPrivateGceTopology(profile,v)).toThrow();
 });
 it('pins the worker numeric identity for exact private-key group permissions',()=>{
  const file=readFileSync('infrastructure/Dockerfile.worker','utf8');expect(file).toContain('--gid 10001 clip');expect(file).toContain('--uid 10001 --gid clip');expect(file).toContain('USER clip');
 });
 const images=Object.fromEntries(['web','api','worker','migrate'].map(role=>[role,`ghcr.io/example/${role}@sha256:${'a'.repeat(64)}`]));
 const config=()=>({name:'clip-google-staging',networks:{default:{internal:true}},services:{...Object.fromEntries(Object.entries(images).map(([role,image])=>[role,{image,restart:'no',pull_policy:'never'}])),worker:{image:images.worker,restart:'no',pull_policy:'never',scale:1,environment:{WORKER_CONCURRENCY:'1'}},ollama:{restart:'no',pull_policy:'never',environment:{OLLAMA_NUM_PARALLEL:'1'}}}});
 it('admits a private pinned single-job configuration, never deployment authority',()=>expect(validatePrivateGceCompose(config(),{images})).toMatchObject({deploymentAuthorized:false}));
 it('binds the MinIO image-declared initializer data volume explicitly',()=>{
  const v:any=config();v.services['minio-init']={restart:'no',pull_policy:'never'};
  expect(()=>validatePrivateGceCompose(v,{images})).toThrow('PRIVATE_INITIALIZER_NAMED_VOLUME_REQUIRED');
  v.volumes={'private-minio-init-data':{}};v.services['minio-init'].volumes=[{type:'volume',source:'private-minio-init-data',target:'/data'}];
  expect(validatePrivateGceCompose(v,{images}).deploymentAuthorized).toBe(false);
  v.services['minio-init'].volumes[0].source='unknown';expect(()=>validatePrivateGceCompose(v,{images})).toThrow('PRIVATE_INITIALIZER_NAMED_VOLUME_REQUIRED');
 });
 it('requires explicit owned proxy data/config mounts after the private override',()=>{
  const v:any=config();v.volumes={'caddy-data':{},'private-caddy-config':{}};
  v.services.proxy={restart:'no',pull_policy:'never',volumes:[{type:'volume',source:'caddy-data',target:'/data'},{type:'volume',source:'private-caddy-config',target:'/config'}]};
  expect(validatePrivateGceCompose(v,{images}).deploymentAuthorized).toBe(false);
  for(const target of ['/data','/config']){const missing=structuredClone(v);missing.services.proxy.volumes=missing.services.proxy.volumes.filter((x:any)=>x.target!==target);expect(()=>validatePrivateGceCompose(missing,{images})).toThrow('PRIVATE_PROXY_NAMED_VOLUME_REQUIRED');}
  v.volumes['private-caddy-config']={external:true};expect(()=>validatePrivateGceCompose(v,{images})).toThrow('PRIVATE_PROXY_NAMED_VOLUME_REQUIRED');
 });
 it('rejects unpinned images, public ports, host networking, restarts and control sockets',()=>{
  const cases=[{image:'worker:latest'},{pull_policy:'always'},{ports:[{published:'443'}]},{network_mode:'host'},{restart:'unless-stopped'},{volumes:[{source:'/var/run/docker.sock',target:'/var/run/docker.sock'}]}];
  for(const change of cases){const v=config();Object.assign(v.services.worker,change);expect(()=>validatePrivateGceCompose(v,{images})).toThrow();}
 });
});
