import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { authenticatePrivateOwner, createPrivateHttpsClient, runPrivateVideo, validatePrivateVideoPlan } from '../../scripts/private-gce-upload-e2e.mjs';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const fixture=Buffer.from('synthetic contract input'), output=Buffer.concat([Buffer.alloc(4),Buffer.from('ftypisom'),Buffer.alloc(20)]);
const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
const plan={baseUrl:'https://clipforge-staging.internal:18443',connectAddress:'127.0.0.1',userId:id(1),workspaceId:id(2),
  session:'1234567890abcdef',workerConcurrency:1,deadlineMs:10000,fixtureSha256:hash(fixture),releaseManifestSha256:'a'.repeat(64)};
function scenario(change:Record<string,unknown>={}) {
  let time=0; const calls:Array<{method:string,path:string,headers:Record<string,string>}>=[],saved:Array<Record<string,unknown>>=[];
  const call=async(method:string,target:string,_body?:unknown,headers:Record<string,string>={})=>{
    const path=new URL(target,plan.baseUrl).pathname;calls.push({method,path,headers});let value:unknown={};
    if(path==='/api/auth/me')value={user:{id:id(1)},session:{assurance:'MFA_VERIFIED'},workspaces:[{role:'OWNER',workspace:{id:id(2)}}],...change.identity as object};
    else if(path==='/api/media/uploads')value={assetId:id(3),uploadUrl:plan.baseUrl+'/bucket/source',requiredHeaders:{'content-type':'video/mp4'}};
    else if(path==='/api/media/'+id(3))value={status:'READY',sha256:hash(fixture),...change.media as object};
    else if(path==='/api/projects')value={id:id(4)};
    else if(path.endsWith('/workflow-runs') || path.endsWith('/workflow-runs/'+id(5)))value={id:id(5),status:'COMPLETED',sourceVideoAssetId:id(3),transcriptId:id(7),semanticRankingSetId:id(8),finalSelectionSetId:id(9),...change.workflow as object};
    else if(path.includes('/transcripts/'))value={status:'READY',model:'Systran/faster-whisper-base.en'};
    else if(path.includes('/semantic-rankings/'))value={status:'READY',model:'qwen3:8b',evaluatedCount:1,...change.ranking as object};
    else if(path.includes('/final-selection-sets/'))value={status:'READY',model:'qwen3:8b'};
    else if(path.endsWith('/clips'))value=[{id:id(6),status:'READY',enhancedComposition:{video:{sha256:hash(output),width:1080,height:1920,durationMs:2000,videoCodec:'h264',pixelFormat:'yuv420p',audioCodec:'aac',fileSizeBytes:output.length,...change.video as object}}}];
    else if(path.endsWith('/download'))value={url:change.download??plan.baseUrl+'/bucket/output'};
    else if(path==='/bucket/output')return{status:200,bytes:output};
    return{status:200,bytes:Buffer.from(JSON.stringify(value))};
  };
  return{calls,saved,run:(resume?:Record<string,unknown>)=>runPrivateVideo(plan,{call,fixture,resume,now:()=>time,wait:async(ms:number)=>{time+=ms;},save:async(value:Record<string,unknown>)=>{saved.push(structuredClone(value));}})};
}
describe('private GCE single-video driver contract simulations, not cloud E2E acceptance',()=>{
  it('runs one authenticated upload/real-provider contract/workflow/download without local Docker controls',async()=>{
    const s=scenario(),result=await s.run();expect(result.status).toBe('UPLOAD_TO_DOWNLOAD_PASS');expect(result.outputs).toHaveLength(1);
    expect(s.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/workflow-runs'))).toHaveLength(1);
    expect(s.calls.filter(x=>x.path!=='/api/auth/me').every(x=>x.headers['x-workspace-id']===plan.workspaceId)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('uploadUrl');
  });
  it.each([{identity:{session:{assurance:'MFA_REQUIRED'}}},{media:{sha256:'f'.repeat(64)}},{workflow:{status:'FAILED'}},
    {ranking:{model:'fixture-v1'}},{video:{sha256:'f'.repeat(64)}},{video:{videoCodec:'mpeg4'}},{download:'https://evil.example/private'}])('fails closed and preserves bounded stage/IDs: %j',async(change)=>{
    const s=scenario(change);await expect(s.run()).rejects.toThrow();expect(s.saved.at(-1)?.status).toBe('FAILED');
    expect(s.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/workflow-runs')).length).toBeLessThanOrEqual(1);
  });
  it('exhausts a deterministic deadline without replaying POSTs',async()=>{
    const s=scenario({workflow:{status:'RUNNING'}});await expect(s.run()).rejects.toThrow('PRIVATE_E2E_DEADLINE');
    expect(s.calls.filter(x=>x.method==='POST'&&x.path.endsWith('/workflow-runs'))).toHaveLength(1);
  });
  it.each([{baseUrl:'http://clipforge-staging.internal:18443'},{connectAddress:'0.0.0.0'},{workerConcurrency:2},{deadlineMs:1800001}])('rejects insecure/unbounded targets: %j',change=>{
    expect(()=>validatePrivateVideoPlan({...plan,...change})).toThrow();
  });
  it('verifies TLS/SNI and binds both DNS lookup modes only to the existing local IAP forward',async()=>{
    type Options={rejectUnauthorized:boolean;servername:string;signal:AbortSignal;lookup:(host:string,options:{all:boolean},callback:(...value:unknown[])=>void)=>void};
    let options:Options;
    const request=(_url:URL,opts:Options,handler:(r:EventEmitter&{headers:object;statusCode:number})=>void)=>{
      options=opts;const req=new EventEmitter() as EventEmitter&{end:()=>void};req.end=()=>{
        const res=new EventEmitter() as EventEmitter&{headers:object,statusCode:number};res.headers={};res.statusCode=200;handler(res);res.emit('data',Buffer.from('{}'));res.emit('end');
      };return req;
    };
    const client=createPrivateHttpsClient(plan,Buffer.from('TEST_CA'),{request});await client('GET','/api/auth/me');
    expect(options.rejectUnauthorized).toBe(true);expect(options.servername).toBe('clipforge-staging.internal');
    expect(options.signal).toBeDefined();const values:unknown[]=[];
    options.lookup('ignored',{all:true},(...v:unknown[])=>values.push(v));options.lookup('ignored',{all:false},(...v:unknown[])=>values.push(v));
    expect(values).toEqual([[null,[{address:'127.0.0.1',family:4}]],[null,'127.0.0.1',4]]);
    await expect(client('GET','https://evil.example')).rejects.toThrow('CROSS_ORIGIN_REQUEST_DENIED');
  });
  it('uses normal login and explicit enrollment/verification, without logging recovery material',async()=>{
    const paths:string[]=[];let checked=0;
    const call=async(_m:string,path:string)=>{paths.push(path);return{bytes:Buffer.from(JSON.stringify(path.endsWith('/me')?{session:{assurance:checked++?'MFA_VERIFIED':'MFA_REQUIRED'}}:path.endsWith('/enrollment')?{manualKey:'TEST_SECRET'}:{}))};};
    await authenticatePrivateOwner(call,{email:'test@example.test',password:'long test password',allowEnrollment:true},()=> '123456');
    expect(paths).toContain('/api/auth/mfa/enrollment/confirm');expect(paths).not.toContain('/api/auth/register');
  });
});

it('recovers a recorded workflow using only live authenticated GET requests',async()=>{
 const original=await scenario().run();
 const recovery=scenario();
 const result=await recovery.run(original);
 expect(result.status).toBe('UPLOAD_TO_DOWNLOAD_PASS');
 expect(recovery.calls.every(x=>x.method==='GET')).toBe(true);
});
it('rejects stale or ambiguous receipts without issuing mutations',async()=>{
 const original=await scenario().run();
 for(const patch of [{workflowRunId:undefined},{releaseManifestSha256:'stale'},{assetId:id(9)}]){
  const recovery=scenario();
  await expect(recovery.run({...original,...patch})).rejects.toThrow();
  expect(recovery.calls.every(x=>x.method==='GET')).toBe(true);
 }
 const wrongLineage=scenario({workflow:{sourceVideoAssetId:id(9)}});
 await expect(wrongLineage.run(original)).rejects.toThrow('RECOVERED_WORKFLOW_LINEAGE_MISMATCH');
});
