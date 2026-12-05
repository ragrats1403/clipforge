'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {windowBudget,claimStart}=require('./private-gce-controller.cjs');

test('packet rebind is read after review and unbound changes fail closed',()=>{const {boundPacketIdentity}=require('./private-gce-controller.cjs'),crypto=require('node:crypto');const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-e2e-packet-'));try{const bind=text=>{fs.writeFileSync(path.join(root,'guest-packet.tar.gz'),text);const sha=crypto.createHash('sha256').update(text).digest('hex');fs.writeFileSync(path.join(root,'preflight.json'),JSON.stringify({sourceFiles:{'guest-packet.tar.gz':sha}}));return sha;};const original=bind('original');assert.equal(boundPacketIdentity(root),original);const updated=bind('corrected-during-review');assert.equal(boundPacketIdentity(root),updated);fs.writeFileSync(path.join(root,'guest-packet.tar.gz'),'unbound');assert.throws(()=>boundPacketIdentity(root),/PREFLIGHT_PACKET_INTEGRITY/);}finally{fs.rmSync(root,{recursive:true,force:true});}});

test('failed cleanup remains quarantined and cannot enter recoverable retry',()=>{const {verifiedRecoveryCleanup}=require('./private-gce-controller.cjs');assert.equal(verifiedRecoveryCleanup(undefined),false);assert.equal(verifiedRecoveryCleanup({cleaned:true,cachePreserved:true}),true);for(const value of [{cleaned:false,cachePreserved:true},{cleaned:true},{cleaned:true,cachePreserved:false,ownedSessionRemoved:false}])assert.throws(()=>verifiedRecoveryCleanup(value),/CLEANUP_QUARANTINE_REQUIRED/);});
test('security and unclean-daemon failures never become ordinary recovery',()=>{const {isSecurityBoundary}=require('./private-gce-controller.cjs');for(const code of ['APPLICATION_IMAGE_CHANGED','EXECUTOR_POLICY_CHANGED','PRIVATE_CONTAINER_IDENTITY_CHANGED','DAEMON_CACHE_NOT_QUIESCENT','UNEXPECTED_PRIVATE_SERVICE','GLOBAL_PROJECT_MAPPING_CHANGED','HOST_WATCHDOG_FAILED'])assert.equal(isSecurityBoundary(code),true,code);for(const code of ['COMMAND_FAILED_DOCKER','CONTAINER_CREATE_CLIENT_TIMEOUT','SERVICE_READINESS_TIMEOUT'])assert.equal(isSecurityBoundary(code),false,code);});
test('guest failure and premature clean exit cannot be hidden by a stalled client',async()=>{const {guestFailure}=require('./private-gce-controller.cjs');await assert.rejects(guestFailure(Promise.reject(Error('WATCHDOG_FAILED'))),/WATCHDOG_FAILED/);await assert.rejects(guestFailure(Promise.resolve()),/GUEST_EXITED_BEFORE_CLIENT_COMPLETION/);});
test('staging, client and cleanup share the original fixed E2E clock',()=>{const start=100000;assert.deepEqual(windowBudget(start,start+600000),{elapsed:600000,setup:0,client:600000,cleanup:870000});assert.equal(windowBudget(start,start+1200000).cleanup,270000);assert.equal(windowBudget(start,start+1470000).cleanup,0);assert.ok(windowBudget(start,start+1470001).cleanup<0);assert.throws(()=>windowBudget(start,start-1),/CLOCK_ORIGIN_INVALID/);});
test('delayed setup cannot acquire a new ten-minute client window',()=>{for(const elapsed of [720001,900000,1200000,1320000,1500000])assert.ok(windowBudget(0,elapsed).client<600000);});
test('one-start authority cannot be replayed after errors or process restarts',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-e2e-authority-'));try{fs.writeFileSync(path.join(root,'authorization.json'),JSON.stringify({maximumStarts:1,ceilingUsd:.5,nativeSeconds:1800,externalSeconds:1500,terminationSeconds:2100}));assert.equal(claimStart(root,{requestedAt:'fixture'}),1);assert.throws(()=>claimStart(root,{requestedAt:'retry'}),/EEXIST/);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'start-1.json'))).requestedAt,'fixture');}finally{fs.rmSync(root,{recursive:true,force:true});}});
test('an expanded or ambiguous authorization is rejected before writing a start claim',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-e2e-authority-'));try{fs.writeFileSync(path.join(root,'authorization.json'),JSON.stringify({maximumStarts:2,ceilingUsd:.5,nativeSeconds:1800,externalSeconds:1500,terminationSeconds:2100}));assert.throws(()=>claimStart(root,{}),/AUTHORIZATION_ENVELOPE_INVALID/);assert.equal(fs.existsSync(path.join(root,'start-1.json')),false);}finally{fs.rmSync(root,{recursive:true,force:true});}});
test('a consumed grant remains unusable even in a fresh checkout without a start receipt',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'private-e2e-exhausted-'));try{fs.writeFileSync(path.join(root,'authorization.json'),JSON.stringify({maximumStarts:0,consumedStarts:1,ceilingUsd:.5,nativeSeconds:1800,externalSeconds:1500,terminationSeconds:2100}));assert.throws(()=>claimStart(root,{}),/AUTHORIZATION_ENVELOPE_INVALID/);assert.equal(fs.existsSync(path.join(root,'start-1.json')),false);}finally{fs.rmSync(root,{recursive:true,force:true});}});

test('durable stage evidence rejects stale start claims and prevents workflow replay',()=>{
 const {checkpointStatus,checkpointBinding,claimVideo,writeCheckpoint}=require('./private-gce-controller.cjs');
 const crypto=require('node:crypto');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'clipforge-checkpoint-'));
 try{
  const evidence=path.join(root,'evidence');fs.mkdirSync(evidence);
  const sourceFiles={};
  for(const name of ['deployment.json','private-operator-input.json','guest-packet.tar.gz']){
   const content=name==='deployment.json'?JSON.stringify({}):name;
   fs.writeFileSync(path.join(root,name),content);
   sourceFiles[name]=crypto.createHash('sha256').update(content).digest('hex');
  }
  writeCheckpoint(path.join(root,'preflight.json'),{sourceFiles});
  writeCheckpoint(path.join(root,'start-1.json'),{requestedAt:'original'});
  const binding=checkpointBinding(root);
  writeCheckpoint(path.join(evidence,'checkpoint-cleanup.json'),{binding,data:{cleaned:false}});
  claimVideo(evidence,binding);
  assert.equal(checkpointStatus(root).stages.cleanup.data.cleaned,false);
  assert.equal(checkpointStatus(root).liveStateVerified,false);
  assert.throws(()=>claimVideo(evidence,binding),/VIDEO_OUTCOME_UNCERTAIN_NO_REPLAY/);
  writeCheckpoint(path.join(root,'start-1.json'),{requestedAt:'different'});
  assert.throws(()=>checkpointStatus(root),/STALE_DEPLOYMENT_CHECKPOINT/);
  fs.writeFileSync(path.join(root,'deployment.json'),'changed');
  assert.throws(()=>checkpointStatus(root),/CHECKPOINT_SOURCE_CHANGED/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('fresh-root checkpoints bind the exact temporary disk authority',()=>{
 const {checkpointBinding}=require('./private-gce-controller.cjs');const crypto=require('node:crypto');const root=fs.mkdtempSync(path.join(os.tmpdir(),'clipforge-disk-binding-'));
 try{
  for(const [name,value] of Object.entries({'deployment.json':JSON.stringify({mediaRootPolicy:'fresh-per-attempt-v1'}),'private-operator-input.json':'private','guest-packet.tar.gz':'packet','start-1.json':'start','preflight.json':null}))if(name!=='preflight.json')fs.writeFileSync(path.join(root,name),value);
  const sourceFiles={};for(const name of ['deployment.json','private-operator-input.json','guest-packet.tar.gz'])sourceFiles[name]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex');
  fs.writeFileSync(path.join(root,'preflight.json'),JSON.stringify({sourceFiles}));
  assert.throws(()=>checkpointBinding(root),/DATA_DISK_AUTHORITY_REQUIRED/);
  fs.writeFileSync(path.join(root,'temporary-data-disk.json'),JSON.stringify({disk:{id:'1234567890123456'}}));
  const first=checkpointBinding(root);fs.writeFileSync(path.join(root,'temporary-data-disk.json'),JSON.stringify({disk:{id:'9876543210987654'}}));
  assert.notEqual(checkpointBinding(root),first);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
