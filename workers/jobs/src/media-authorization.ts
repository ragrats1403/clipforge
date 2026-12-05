import type { PrismaClient } from '@clip/database';
import { finalizedUploadIdentitySchema } from '@clip/shared';
import type { ProbeIdentity } from '@clip/video-engine/isolated-probe';

export type AuthorizedMediaOperation = 'probe' | 'proxy' | 'thumbnail' | 'audio' | 'audio-window' | 'clip';

/** Shared service/data-access boundary. The operation is selected by a closed
 * broker contract, never a supplied job type or worker identity. */
export async function authorizeMediaAttempt(db: PrismaClient, workerId: string, identity: ProbeIdentity,
  operation: AuthorizedMediaOperation, maxInputBytes: number, sourceArtifactId?: string) {
  const ingestion = ['probe', 'proxy', 'thumbnail'].includes(operation);
  const attempt = await db.jobAttempt.findFirst({ where: {
    id: identity.attemptId, workerId, status: 'RUNNING', leaseExpiresAt: { gt: new Date() }, job: {
      workspaceId: identity.workspaceId, videoAssetId: identity.assetId,
      type: ingestion ? 'MEDIA_INGESTION' : operation === 'audio' || operation === 'audio-window' ? 'TRANSCRIPTION' : 'FINAL_CLIP_RENDERING',
      status: 'RUNNING', cancelRequestedAt: null, currentAttemptId: identity.attemptId,
      videoAsset: { workspaceId: identity.workspaceId, status: ingestion ? 'INSPECTING' : 'READY',
        ...(operation === 'audio-window' ? {} : { sha256: identity.sha256 }) },
    },
  }, include: { job: { include: {
    videoAsset: { include: { metadata: { where: { inspectionVersion: 'ffprobe-v1' }, orderBy: { createdAt: 'desc' }, take: 1 } } },
    transcript: true,
    clipRenderSet: { include: { finalSelectionSet: { include: { selections: true } } } },
  } } } });
  const asset = attempt?.job.videoAsset;
  if (!attempt || !asset) throw new Error('MEDIA_NOT_AUTHORIZED');
  if (ingestion) {
    const parsed = finalizedUploadIdentitySchema.safeParse((attempt.job.input as { sourceIdentity?: unknown })?.sourceIdentity);
    if (!parsed.success || parsed.data.key !== asset.storageKey || parsed.data.sizeBytes !== Number(asset.sizeBytes) ||
        parsed.data.contentType !== asset.contentType || parsed.data.sizeBytes > maxInputBytes)
      throw new Error('MEDIA_NOT_AUTHORIZED');
    return { attempt, source: parsed.data };
  }
  const sizeBytes = Number(asset.sizeBytes);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxInputBytes || !asset.metadata[0] ||
      !asset.sha256 || !/^[a-f0-9]{64}$/.test(asset.sha256))
    throw new Error('MEDIA_NOT_AUTHORIZED');
  if ((operation === 'audio' || operation === 'audio-window') && (attempt.job.transcript?.workspaceId !== identity.workspaceId ||
      attempt.job.transcript.videoAssetId !== identity.assetId || attempt.job.transcript.status !== 'BUILDING' ||
      attempt.job.transcript.sourceSha256 !== asset.sha256 ||
      asset.metadata[0].audioStreamCount < 1)) throw new Error('MEDIA_NOT_AUTHORIZED');
  if (operation === 'audio-window') {
    if (!sourceArtifactId) throw new Error('MEDIA_NOT_AUTHORIZED');
    const artifact = await db.artifact.findFirst({ where: { id: sourceArtifactId, workspaceId: identity.workspaceId,
      videoAssetId: identity.assetId, type: 'TRANSCRIPTION_AUDIO', sourceSha256: asset.sha256,
      sha256: identity.sha256, contentType: 'audio/flac', processingVersion: { startsWith: 'flac-mono-16k-v1' } } });
    if (!artifact || !Number.isSafeInteger(Number(artifact.sizeBytes)) || Number(artifact.sizeBytes) <= 0 ||
        Number(artifact.sizeBytes) > maxInputBytes) throw new Error('MEDIA_NOT_AUTHORIZED');
    return { attempt, source: { key: artifact.storageKey, sizeBytes: Number(artifact.sizeBytes), contentType: artifact.contentType } };
  }
  if (operation === 'clip') {
    const set = attempt.job.clipRenderSet;
    if (!set || set.workspaceId !== identity.workspaceId || set.videoAssetId !== identity.assetId || set.status !== 'BUILDING' ||
        set.finalSelectionSet.workspaceId !== identity.workspaceId || set.finalSelectionSet.videoAssetId !== identity.assetId ||
        set.finalSelectionSet.status !== 'READY') throw new Error('MEDIA_NOT_AUTHORIZED');
  }
  return { attempt, source: { key: asset.storageKey, sizeBytes, contentType: asset.contentType } };
}
