import { randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import {
  JobStatus,
  OutboxStatus,
  StageStatus,
  VideoAssetStatus,
  type PrismaClient,
  type WorkspaceRole
} from "@clip/database";
import {
  canOperateJob,
  DomainError,
  MEDIA_STAGES,
  sanitizeDisplayFileName,
  sourceStorageKey,
  validateUploadDeclaration,
  type MediaUploadRequest
} from "@clip/shared";
import {
  StorageIntegrityError,
  type ObjectStorageProvider
} from "@clip/storage";
import type { Principal } from "./security.js";
import { UsageService } from "./usage.service.js";

@Injectable()
export class MediaService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("STORAGE") private readonly storage: ObjectStorageProvider,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(UsageService) private readonly usage?: UsageService
  ) {}
  private async membership(
    principal: Principal
  ): Promise<{ role: WorkspaceRole; userId: string }> {
    const row = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: principal.workspaceId,
        user: { externalId: principal.externalUserId }
      },
      select: { role: true, userId: true }
    });
    if (!row) throw new NotFoundException("Resource not found");
    return row;
  }
  private requireWrite(role: WorkspaceRole): void {
    if (!canOperateJob(role)) throw new NotFoundException("Resource not found");
  }
  private async authorized(principal: Principal, assetId: string) {
    await this.membership(principal);
    const asset = await this.db.videoAsset.findFirst({
      where: { id: assetId, workspaceId: principal.workspaceId }
    });
    if (!asset) throw new NotFoundException("Resource not found");
    return asset;
  }
  async createUpload(principal: Principal, raw: MediaUploadRequest) {
    const member = await this.membership(principal);
    this.requireWrite(member.role);
    const input = validateUploadDeclaration(raw, this.config.MAX_UPLOAD_BYTES);
    const id = randomUUID();
    const key = sourceStorageKey(principal.workspaceId, id);
    await this.usage?.reserveUpload(
      principal.workspaceId,
      id,
      BigInt(input.sizeBytes)
    );
    let asset;
    try {
      asset = await this.db.videoAsset.create({
        data: {
          id,
          workspaceId: principal.workspaceId,
          createdByUserId: member.userId,
          originalFileName: sanitizeDisplayFileName(input.fileName),
          contentType: input.contentType,
          declaredSizeBytes: BigInt(input.sizeBytes),
          storageKey: key,
          ...(input.sha256 ? { sha256: input.sha256 } : {})
        }
      });
    } catch (error) {
      await this.usage?.releaseSource("VIDEO_ASSET", id);
      throw error;
    }
    const uploadUrl = await this.storage.createSignedUploadUrl(
      key,
      input.contentType,
      this.config.SIGNED_UPLOAD_URL_TTL_SECONDS,
      input.sha256
    );
    return {
      assetId: asset.id,
      uploadUrl,
      expiresAt: new Date(
        Date.now() + this.config.SIGNED_UPLOAD_URL_TTL_SECONDS * 1000
      ).toISOString(),
      requiredHeaders: {
        "content-type": input.contentType,
        ...(input.sha256
          ? {
              "x-amz-checksum-sha256": Buffer.from(
                input.sha256,
                "hex"
              ).toString("base64")
            }
          : {})
      }
    };
  }
  async finalize(principal: Principal, assetId: string) {
    const member = await this.membership(principal);
    this.requireWrite(member.role);
    const asset = await this.authorized(principal, assetId);
    if (asset.status !== VideoAssetStatus.PENDING_UPLOAD) {
      if (asset.finalizedAt && asset.status !== VideoAssetStatus.DELETED) {
        await this.usage?.settleUpload(asset.id, asset.sizeBytes!);
        return this.get(principal, assetId);
      }
      throw new DomainError(
        "INVALID_MEDIA_TRANSITION",
        `Cannot finalize asset in ${asset.status}`,
        409
      );
    }
    // Lock before storage work: concurrent finalizers create one private snapshot
    // and one job. No caller can obtain a PUT capability for the snapshot key.
    let acceptedSize = 0;
    const jobId = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "VideoAsset" WHERE id=${asset.id} FOR UPDATE`;
      const current = await tx.videoAsset.findUniqueOrThrow({
        where: { id: asset.id }
      });
      if (current.status !== VideoAssetStatus.PENDING_UPLOAD) {
        if (!current.finalizedAt || current.status === VideoAssetStatus.DELETED)
          throw new DomainError(
            "INVALID_MEDIA_TRANSITION",
            "Upload cannot be finalized",
            409
          );
        acceptedSize = Number(current.sizeBytes);
        return (
          await tx.processingJob.findFirst({
            where: { videoAssetId: current.id, type: "MEDIA_INGESTION" }
          })
        )?.id;
      }
      let object;
      try {
        object = await this.storage.getObjectMetadata(current.storageKey);
      } catch {
        throw new DomainError(
          "UPLOAD_NOT_FOUND",
          "Uploaded object was not found",
          409
        );
      }
      if (
        object.sizeBytes <= 0 ||
        object.sizeBytes > this.config.MAX_UPLOAD_BYTES
      )
        throw new DomainError(
          "UPLOAD_SIZE_INVALID",
          "Uploaded object size is outside configured limits",
          413
        );
      if (BigInt(object.sizeBytes) !== current.declaredSizeBytes)
        throw new DomainError(
          "UPLOAD_SIZE_MISMATCH",
          "Uploaded object size does not match the declaration",
          409
        );
      if (object.contentType !== current.contentType)
        throw new DomainError(
          "UPLOAD_CONTENT_TYPE_MISMATCH",
          "Uploaded object content type does not match the declaration",
          409
        );
      if (!object.etag || !this.storage.freezeUpload)
        throw new DomainError(
          "UPLOAD_IDENTITY_UNAVAILABLE",
          "Storage cannot bind finalized upload identity",
          503
        );
      const destination = `${sourceStorageKey(current.workspaceId, current.id)}/finalized/${randomUUID()}`;
      let frozen;
      try {
        frozen = await this.storage.freezeUpload(
          current.storageKey,
          destination,
          object
        );
      } catch (error) {
        if (
          error instanceof StorageIntegrityError ||
          (error as { $metadata?: { httpStatusCode?: number } }).$metadata
            ?.httpStatusCode === 412
        )
          throw new DomainError(
            "UPLOAD_OBJECT_CHANGED",
            "Upload changed during finalization",
            409
          );
        throw error;
      }
      const identity = {
        version: 1,
        key: frozen.key,
        etag: frozen.etag!,
        sizeBytes: frozen.sizeBytes,
        contentType: frozen.contentType
      };
      if (
        frozen.key !== destination ||
        !frozen.etag ||
        frozen.sizeBytes !== object.sizeBytes ||
        frozen.contentType !== object.contentType
      )
        throw new DomainError(
          "UPLOAD_IDENTITY_UNAVAILABLE",
          "Finalized object does not match upload",
          409
        );
      await tx.videoAsset.update({
        where: { id: current.id },
        data: {
          status: VideoAssetStatus.UPLOADED,
          sizeBytes: BigInt(frozen.sizeBytes),
          storageKey: destination,
          finalizedAt: new Date()
        }
      });
      const job = await tx.processingJob.create({
        data: {
          workspaceId: current.workspaceId,
          videoAssetId: current.id,
          type: "MEDIA_INGESTION",
          status: JobStatus.QUEUED,
          input: { assetId: current.id, sourceIdentity: identity },
          maxRetries: this.config.MAX_JOB_RETRIES,
          queuedAt: new Date(),
          stages: {
            create: MEDIA_STAGES.map(stage => ({
              key: stage.key,
              status: StageStatus.PENDING
            }))
          }
        }
      });
      await tx.videoAsset.update({
        where: { id: current.id },
        data: { status: VideoAssetStatus.INSPECTING }
      });
      await tx.outboxEvent.create({
        data: {
          aggregateId: current.id,
          jobId: job.id,
          eventType: "media.ingestion.queued.v1",
          payload: {
            jobId: job.id,
            workspaceId: current.workspaceId,
            assetId: current.id,
            jobType: "MEDIA_INGESTION"
          },
          status: OutboxStatus.PENDING
        }
      });
      acceptedSize = frozen.sizeBytes;
      return job.id;
    });
    if (!jobId)
      throw new DomainError(
        "CONCURRENT_MODIFICATION",
        "Asset changed concurrently",
        409
      );
    await this.usage?.settleUpload(asset.id, BigInt(acceptedSize));
    return this.get(principal, assetId);
  }
  async get(principal: Principal, assetId: string) {
    await this.authorized(principal, assetId);
    const row = await this.db.videoAsset.findUniqueOrThrow({
      where: { id: assetId },
      include: {
        metadata: true,
        jobs: {
          where: { type: "MEDIA_INGESTION" },
          take: 1,
          include: { stages: { orderBy: { createdAt: "asc" } } }
        },
        artifacts: true
      }
    });
    const { jobs, ...asset } = row;
    return serialize({ ...asset, inspectionJob: jobs[0] ?? null });
  }
  async artifacts(principal: Principal, assetId: string) {
    await this.authorized(principal, assetId);
    return (
      await this.db.artifact.findMany({
        where: { videoAssetId: assetId, workspaceId: principal.workspaceId }
      })
    ).map(serialize);
  }
  async artifactUrl(principal: Principal, assetId: string, artifactId: string) {
    const asset = await this.authorized(principal, assetId);
    if (asset.status === VideoAssetStatus.DELETED)
      throw new NotFoundException("Resource not found");
    const artifact = await this.db.artifact.findFirst({
      where: {
        id: artifactId,
        videoAssetId: asset.id,
        workspaceId: principal.workspaceId
      }
    });
    if (!artifact) throw new NotFoundException("Resource not found");
    const ext = artifact.type === "MEDIA_PROXY" ? "mp4" : "jpg";
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        artifact.storageKey,
        `${asset.id}.${ext}`,
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
  async sourceUrl(principal: Principal, assetId: string) {
    const asset = await this.authorized(principal, assetId);
    if (asset.status === VideoAssetStatus.DELETED)
      throw new NotFoundException("Resource not found");
    return {
      expiresInSeconds: this.config.SIGNED_URL_TTL_SECONDS,
      url: await this.storage.createSignedDownloadUrl(
        asset.storageKey,
        asset.originalFileName,
        this.config.SIGNED_URL_TTL_SECONDS
      )
    };
  }
}
function serialize<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item
    )
  ) as T;
}
