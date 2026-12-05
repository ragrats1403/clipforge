import {
  Inject,
  Injectable,
  NotFoundException,
  Optional
} from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import type { PrismaClient } from "@clip/database";
import {
  canOperateJob,
  DomainError,
  DomainUrlError,
  resolveMediaUrlIdentity,
  resolveMediaUrlRequestSchema,
  type ProviderResolution
} from "@clip/shared";
import type { Principal } from "./security.js";

type HttpClient = typeof fetch;
@Injectable()
export class MediaUrlProvidersService {
  constructor(
    @Inject("PRISMA") private readonly db: PrismaClient,
    @Inject("CONFIG") private readonly config: AppConfig,
    @Optional()
    @Inject("MEDIA_URL_HTTP_CLIENT")
    private readonly http: HttpClient = fetch
  ) {}
  private async authorize(p: Principal, projectId: string) {
    const member = await this.db.workspaceMember.findFirst({
      where: {
        workspaceId: p.workspaceId,
        user: { externalId: p.externalUserId }
      },
      select: { role: true }
    });
    if (!member || !canOperateJob(member.role))
      throw new NotFoundException("Resource not found");
    if (
      !(await this.db.project.count({
        where: { id: projectId, workspaceId: p.workspaceId }
      }))
    )
      throw new NotFoundException("Resource not found");
  }
  async resolve(p: Principal, projectId: string, raw: unknown) {
    await this.authorize(p, projectId);
    const input = resolveMediaUrlRequestSchema.parse(raw);
    let result: ProviderResolution;
    try {
      result = resolveMediaUrlIdentity(input.url);
    } catch (error) {
      if (error instanceof DomainUrlError)
        throw new DomainError(error.code, error.message, 400);
      throw error;
    }
    if (result.provider === "YOUTUBE") return this.youtube(result);
    if (result.provider === "TIKTOK" && this.config.TIKTOK_PROVIDER_ENABLED)
      return {
        ...result,
        status: "AUTH_REQUIRED" as const,
        reasonCode: "PROVIDER_AUTH_REQUIRED"
      };
    return result;
  }
  private async youtube(
    result: ProviderResolution
  ): Promise<ProviderResolution> {
    if (!this.config.YOUTUBE_PROVIDER_ENABLED || !this.config.YOUTUBE_API_KEY)
      return result;
    const endpoint = new URL("https://www.googleapis.com/youtube/v3/videos");
    endpoint.searchParams.set("part", "snippet,contentDetails,status");
    endpoint.searchParams.set("id", result.providerContentId!);
    endpoint.searchParams.set("key", this.config.YOUTUBE_API_KEY);
    let response: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      response = await this.http(endpoint, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000)
      });
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 1)
        break;
    }
    if (response!.status === 429)
      throw new DomainError(
        "PROVIDER_RATE_LIMITED",
        "YouTube metadata is temporarily rate limited",
        429
      );
    if (response!.status === 403)
      throw new DomainError(
        "PROVIDER_QUOTA_EXCEEDED",
        "YouTube metadata quota is unavailable",
        503
      );
    if (!response!.ok)
      throw new DomainError(
        "PROVIDER_UNAVAILABLE",
        "YouTube metadata is temporarily unavailable",
        503
      );
    let payload: {
      items?: Array<{
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: Record<string, { url?: string }>;
          publishedAt?: string;
        };
        contentDetails?: { duration?: string };
        status?: { privacyStatus?: string; embeddable?: boolean };
      }>;
    };
    try {
      payload = (await response!.json()) as typeof payload;
    } catch {
      throw new DomainError(
        "PROVIDER_RESPONSE_INVALID",
        "YouTube metadata returned an invalid response",
        503
      );
    }
    const item = payload.items?.[0];
    if (!item)
      throw new DomainError(
        "PROVIDER_CONTENT_NOT_FOUND",
        "YouTube video was not found",
        404
      );
    if (item.status?.privacyStatus === "private")
      throw new DomainError(
        "PROVIDER_CONTENT_PRIVATE",
        "YouTube video is private",
        409
      );
    return {
      ...result,
      title: item.snippet?.title?.slice(0, 300) ?? null,
      creatorName: item.snippet?.channelTitle?.slice(0, 200) ?? null,
      thumbnailUrl:
        item.snippet?.thumbnails?.high?.url ??
        item.snippet?.thumbnails?.medium?.url ??
        item.snippet?.thumbnails?.default?.url ??
        null,
      durationSeconds: parseIsoDuration(item.contentDetails?.duration),
      publishedAt: item.snippet?.publishedAt ?? null,
      previewType:
        item.status?.embeddable === false ? "NONE" : result.previewType,
      embedUrl: item.status?.embeddable === false ? null : result.embedUrl
    };
  }
}
function parseIsoDuration(value?: string): number | null {
  const match = value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return match
    ? Number(match[1] ?? 0) * 3600 +
        Number(match[2] ?? 0) * 60 +
        Number(match[3] ?? 0)
    : null;
}
