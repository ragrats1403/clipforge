import { describe,it,expect,vi } from 'vitest';
import type { PrismaClient } from '@clip/database';
import { authorizeImportProbe } from '../../workers/jobs/src/import-probe-authorization.js';
const identity={workspaceId:'workspace',assetId:'import',attemptId:'attempt',sha256:'a'.repeat(64)};
function fixture(){const source={version:1,key:`workspaces/workspace/imports/import/attempt/${identity.sha256}`,sizeBytes:123,contentType:'video/mp4',etag:'etag'};
  const row={job:{input:{importProbeSource:source,importProbeSha256:identity.sha256},mediaImport:{downloadedBytes:123n}}};
  const findFirst=vi.fn().mockResolvedValue(row);return{source,row,findFirst,db:{jobAttempt:{findFirst}} as unknown as PrismaClient};}
describe('URL quarantine probe authorization (mocked DB)',()=>{
  it('binds the pre-asset import ID, exact object identity and live worker lease',async()=>{const f=fixture();
    expect(await authorizeImportProbe(f.db,'worker',identity,1024)).toEqual(f.source);
    expect(f.findFirst.mock.calls[0]![0].where).toMatchObject({id:'attempt',workerId:'worker',status:'RUNNING',job:{
      workspaceId:'workspace',mediaImportId:'import',currentAttemptId:'attempt',type:'MEDIA_URL_IMPORT',status:'RUNNING',cancelRequestedAt:null,
      mediaImport:{workspaceId:'workspace',status:'INSPECTING',videoAssetId:null}}});});
  it.each(['key','size','hash','lease','oversized'])('rejects %s substitution before storage access',async fault=>{const f=fixture();
    if(fault==='key')f.source.key='workspaces/foreign/private';if(fault==='size')f.source.sizeBytes=124;
    if(fault==='hash')f.row.job.input.importProbeSha256='b'.repeat(64);if(fault==='lease')f.findFirst.mockResolvedValue(null);
    await expect(authorizeImportProbe(f.db,'worker',identity,fault==='oversized'?100:1024)).rejects.toThrow('MEDIA_NOT_AUTHORIZED');});
});
