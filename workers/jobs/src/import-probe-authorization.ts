import type { PrismaClient } from '@clip/database';
import { finalizedUploadIdentitySchema } from '@clip/shared';
import type { ProbeIdentity } from '@clip/video-engine/isolated-probe';

/** Existing v1 probe, with the import ID as the pre-asset resource identity.
 * Quarantine keys are derived, attempt scoped and cannot select another object. */
export async function authorizeImportProbe(db: PrismaClient, workerId: string, identity: ProbeIdentity, maximum: number) {
  const attempt=await db.jobAttempt.findFirst({where:{id:identity.attemptId,workerId,status:'RUNNING',leaseExpiresAt:{gt:new Date()},job:{
    type:'MEDIA_URL_IMPORT',workspaceId:identity.workspaceId,mediaImportId:identity.assetId,currentAttemptId:identity.attemptId,
    status:'RUNNING',cancelRequestedAt:null,mediaImport:{workspaceId:identity.workspaceId,status:'INSPECTING',videoAssetId:null}}},include:{job:{include:{mediaImport:true}}}});
  const input=attempt?.job.input as {importProbeSource?:unknown;importProbeSha256?:unknown}|undefined;
  const parsed=finalizedUploadIdentitySchema.safeParse(input?.importProbeSource);
  if(!attempt||!parsed.success||input?.importProbeSha256!==identity.sha256||parsed.data.sizeBytes>maximum||
    parsed.data.sizeBytes!==Number(attempt.job.mediaImport!.downloadedBytes)||
    parsed.data.key!==`workspaces/${identity.workspaceId}/imports/${identity.assetId}/${identity.attemptId}/${identity.sha256}`)
    throw new Error('MEDIA_NOT_AUTHORIZED');
  return parsed.data;
}
