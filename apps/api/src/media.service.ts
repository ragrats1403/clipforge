import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AppConfig } from '@clip/config';
import { JobStatus, OutboxStatus, StageStatus, VideoAssetStatus, type PrismaClient, type WorkspaceRole } from '@clip/database';
import { canOperateJob, DomainError, MEDIA_STAGES, sanitizeDisplayFileName, sourceStorageKey, validateUploadDeclaration, type MediaUploadRequest } from '@clip/shared';
import type { ObjectStorageProvider } from '@clip/storage';
import type { Principal } from './security.js';
import { UsageService } from './usage.service.js';

@Injectable()
export class MediaService {
  constructor(@Inject('PRISMA') private readonly db: PrismaClient, @Inject('STORAGE') private readonly storage: ObjectStorageProvider, @Inject('CONFIG') private readonly config: AppConfig, @Inject(UsageService) private readonly usage?:UsageService) {}
  private async membership(principal: Principal): Promise<{ role: WorkspaceRole; userId: string }> {
    const row = await this.db.workspaceMember.findFirst({ where: { workspaceId: principal.workspaceId, user: { externalId: principal.externalUserId } }, select: { role: true, userId: true } });
    if (!row) throw new NotFoundException('Resource not found'); return row;
  }
  private requireWrite(role: WorkspaceRole): void { if (!canOperateJob(role)) throw new NotFoundException('Resource not found'); }
  private async authorized(principal: Principal, assetId: string) {
    await this.membership(principal); const asset = await this.db.videoAsset.findFirst({ where: { id: assetId, workspaceId: principal.workspaceId } });
    if (!asset) throw new NotFoundException('Resource not found'); return asset;
  }
  async createUpload(principal: Principal, raw: MediaUploadRequest) {
    const member = await this.membership(principal); this.requireWrite(member.role);
    const input = validateUploadDeclaration(raw, this.config.MAX_UPLOAD_BYTES); const id = randomUUID(); const key = sourceStorageKey(principal.workspaceId, id);
    await this.usage?.reserveUpload(principal.workspaceId,id,BigInt(input.sizeBytes));
    let asset;try{asset=await this.db.videoAsset.create({ data: { id, workspaceId: principal.workspaceId, createdByUserId: member.userId, originalFileName: sanitizeDisplayFileName(input.fileName), contentType: input.contentType, declaredSizeBytes: BigInt(input.sizeBytes), storageKey: key } });}catch(error){await this.usage?.releaseSource('VIDEO_ASSET',id);throw error;}
    const uploadUrl = await this.storage.createSignedUploadUrl(key, input.contentType, this.config.SIGNED_UPLOAD_URL_TTL_SECONDS);
    return { assetId: asset.id, uploadUrl, expiresAt: new Date(Date.now() + this.config.SIGNED_UPLOAD_URL_TTL_SECONDS * 1000).toISOString(), requiredHeaders: { 'content-type': input.contentType } };
  }
  async finalize(principal: Principal, assetId: string) {
    const member = await this.membership(principal); this.requireWrite(member.role); const asset = await this.authorized(principal, assetId);
    if (asset.status !== VideoAssetStatus.PENDING_UPLOAD) {
      if (asset.status !== VideoAssetStatus.DELETED) return this.get(principal, assetId);
      throw new DomainError('INVALID_MEDIA_TRANSITION', `Cannot finalize asset in ${asset.status}`, 409);
    }
    let object; try { object = await this.storage.getObjectMetadata(asset.storageKey); } catch { throw new DomainError('UPLOAD_NOT_FOUND', 'Uploaded object was not found', 409); }
    if (object.sizeBytes <= 0 || object.sizeBytes > this.config.MAX_UPLOAD_BYTES) throw new DomainError('UPLOAD_SIZE_INVALID', 'Uploaded object size is outside configured limits', 413);
    if (BigInt(object.sizeBytes) !== asset.declaredSizeBytes) throw new DomainError('UPLOAD_SIZE_MISMATCH', 'Uploaded object size does not match the declaration', 409);
    if (object.contentType !== asset.contentType) throw new DomainError('UPLOAD_CONTENT_TYPE_MISMATCH', 'Uploaded object content type does not match the declaration', 409);
    const jobId = await this.db.$transaction(async (tx) => {
      const uploaded = await tx.videoAsset.updateMany({ where: { id: asset.id, workspaceId: principal.workspaceId, status: VideoAssetStatus.PENDING_UPLOAD }, data: { status: VideoAssetStatus.UPLOADED, sizeBytes: BigInt(object.sizeBytes), finalizedAt: new Date() } });
      if (uploaded.count !== 1) return (await tx.processingJob.findFirst({ where: { videoAssetId: asset.id, type: 'MEDIA_INGESTION' } }))?.id;
      const job = await tx.processingJob.create({ data: { workspaceId: principal.workspaceId, videoAssetId: asset.id, type: 'MEDIA_INGESTION', status: JobStatus.QUEUED, input: { assetId: asset.id }, maxRetries: this.config.MAX_JOB_RETRIES, queuedAt: new Date(), stages: { create: MEDIA_STAGES.map((stage) => ({ key: stage.key, status: StageStatus.PENDING })) } } });
      await tx.videoAsset.update({ where: { id: asset.id }, data: { status: VideoAssetStatus.INSPECTING } });
      await tx.outboxEvent.create({ data: { aggregateId: asset.id, jobId: job.id, eventType: 'media.ingestion.queued.v1', payload: { jobId: job.id, workspaceId: principal.workspaceId, assetId: asset.id, jobType: 'MEDIA_INGESTION' }, status: OutboxStatus.PENDING } });
      return job.id;
    });
    if (!jobId) throw new DomainError('CONCURRENT_MODIFICATION', 'Asset changed concurrently', 409); await this.usage?.settleUpload(asset.id,BigInt(object.sizeBytes)); return this.get(principal, assetId);
  }
  async get(principal: Principal, assetId: string) {
    await this.authorized(principal, assetId); const row = await this.db.videoAsset.findUniqueOrThrow({ where: { id: assetId }, include: { metadata: true, jobs: { where: { type: 'MEDIA_INGESTION' }, take: 1, include: { stages: { orderBy: { createdAt: 'asc' } } } }, artifacts: true } });
    const { jobs, ...asset } = row; return serialize({ ...asset, inspectionJob: jobs[0] ?? null });
  }
  async artifacts(principal: Principal, assetId: string) { await this.authorized(principal, assetId); return (await this.db.artifact.findMany({ where: { videoAssetId: assetId, workspaceId: principal.workspaceId } })).map(serialize); }
  async artifactUrl(principal: Principal, assetId: string, artifactId: string) {
    const asset = await this.authorized(principal, assetId); const artifact = await this.db.artifact.findFirst({ where: { id: artifactId, videoAssetId: asset.id, workspaceId: principal.workspaceId } });
    if (!artifact) throw new NotFoundException('Resource not found'); const ext = artifact.type === 'MEDIA_PROXY' ? 'mp4' : 'jpg';
    return { expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS, url: await this.storage.createSignedDownloadUrl(artifact.storageKey, `${asset.id}.${ext}`, this.config.SIGNED_URL_TTL_SECONDS) };
  }
  async sourceUrl(principal: Principal, assetId: string) { const asset = await this.authorized(principal, assetId); return { expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS, url: await this.storage.createSignedDownloadUrl(asset.storageKey, asset.originalFileName, this.config.SIGNED_URL_TTL_SECONDS) }; }
}
function serialize<T>(value: T): T { return JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item)) as T; }
