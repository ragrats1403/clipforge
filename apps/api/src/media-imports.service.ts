import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient } from "@clip/database";
import {
  canOperateJob,
  DomainUrlError,
  DomainError,
  normalizeImportUrl,
  isUnsupportedPageProvider,
  identifyTikTokUrl,
  identifyYouTubeUrl,
  redactImportUrl,
  URL_IMPORT_PROVIDER,
  URL_IMPORT_STAGES,
  urlImportRequestSchema,
} from "@clip/shared";
import type { Principal } from "./security.js";
import { UsageService } from "./usage.service.js";
@Injectable()
export class MediaImportsService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}
  private async context(p: Principal, projectId: string) {
    const member = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId },
      },
      select: { role: true, userId: true },
    });
    if (!member || !canOperateJob(member.role))
      throw new NotFoundException("Resource not found");
    const project = await this.db.project.findFirst({
      where: {
        id: projectId,
        workspaceId: p.workspaceId,
        workflowRuns: { none: {} },
      },
    });
    if (!project) throw new NotFoundException("Resource not found");
    return { member, project };
  }
  async create(p: Principal, projectId: string, raw: unknown) {
    if (!this.config.URL_IMPORT_ENABLED)
      throw new DomainError(
        "URL_IMPORT_DISABLED",
        "URL import is disabled",
        503,
      );
    const { member } = await this.context(p, projectId),
      parsed = urlImportRequestSchema.parse(raw);
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeImportUrl(parsed.url);
    } catch (error) {
      if (error instanceof DomainUrlError)
        throw new DomainError(error.code, error.message, 400);
      throw error;
    }
    const url = new URL(normalizedUrl);
    // Social page URLs are provider metadata/preview identities, never direct
    // media sources. This server-side guard prevents registry/UI regressions
    // from routing them into the Phase 3C downloader.
    if (identifyYouTubeUrl(url) || identifyTikTokUrl(url))
      throw new DomainError(
        "PROVIDER_IMPORT_NOT_PERMITTED",
        "Upload the original source file to create clips",
        409,
      );
    if (isUnsupportedPageProvider(url.hostname))
      throw new DomainError(
        "UNSUPPORTED_URL_PROVIDER",
        "This type of link isn't supported yet",
        400,
      );
    const fingerprint = createHash("sha256")
        .update(`${p.workspaceId}\0${projectId}\0${normalizedUrl}`)
        .digest("hex"),
      prior = await this.db.mediaImport.findUnique({
        where: { fingerprint },
        include: { job: true },
      });
    if (prior) return view(prior);
    const id = randomUUID();
    await this.usage.reserveImport(
      p.workspaceId,
      id,
      BigInt(this.config.URL_IMPORT_MAX_BYTES),
    );
    try {
      return await this.db.$transaction(async (tx) => {
        const record = await tx.mediaImport.create({
          data: {
            id,
            workspaceId: p.workspaceId,
            projectId,
            requestedByUserId: member.userId,
            sourceUrl: normalizedUrl,
            normalizedUrl,
            fingerprint,
            displayUrl: redactImportUrl(normalizedUrl),
            provider: URL_IMPORT_PROVIDER,
          },
        });
        const job = await tx.processingJob.create({
          data: {
            workspaceId: p.workspaceId,
            type: "MEDIA_URL_IMPORT",
            status: "QUEUED",
            input: { importId: id },
            mediaImportId: id,
            maxRetries: this.config.URL_IMPORT_MAX_RETRIES,
            queuedAt: new Date(),
            stages: {
              create: URL_IMPORT_STAGES.map((s) => ({
                key: s.key,
                status: "PENDING",
              })),
            },
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: id,
            jobId: job.id,
            eventType: "media.url-import.queued.v1",
            payload: {
              jobId: job.id,
              workspaceId: p.workspaceId,
              importId: id,
              jobType: "MEDIA_URL_IMPORT",
            },
          },
        });
        await tx.project.update({
          where: { id: projectId },
          data: { status: "UPLOADING" },
        });
        return view({ ...record, job });
      });
    } catch (error) {
      await this.usage.releaseSource("MEDIA_IMPORT", id);
      // A concurrent identical request can win the unique fingerprint race
      // after our initial lookup. Reuse its canonical import instead of
      // surfacing a database conflict or creating a second job.
      const concurrent = await this.db.mediaImport.findUnique({
        where: { fingerprint },
        include: { job: true },
      });
      if (concurrent) return view(concurrent);
      throw error;
    }
  }
  async get(p: Principal, projectId: string, importId: string) {
    await this.context(p, projectId);
    const row = await this.db.mediaImport.findFirst({
      where: { id: importId, projectId, workspaceId: p.workspaceId },
      include: {
        job: { include: { stages: { orderBy: { createdAt: "asc" } } } },
      },
    });
    if (!row) throw new NotFoundException("Resource not found");
    return view(row);
  }
}
function view(row: {
  id: string;
  status: string;
  displayUrl: string;
  provider: string;
  downloadedBytes: bigint;
  expectedBytes: bigint | null;
  failureCode: string | null;
  failureMessage: string | null;
  videoAssetId: string | null;
  createdAt: Date;
  updatedAt: Date;
  job?: { id: string } | null;
}) {
  return {
    id: row.id,
    importId: row.id,
    jobId: row.job?.id ?? null,
    status: row.status,
    displayUrl: row.displayUrl,
    provider: row.provider,
    downloadedBytes: row.downloadedBytes.toString(),
    expectedBytes: row.expectedBytes?.toString() ?? null,
    failureCode: row.failureCode,
    failureMessage: row.failureMessage,
    videoAssetId: row.videoAssetId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
