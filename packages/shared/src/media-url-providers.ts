import { z } from "zod";
import { DomainUrlError, normalizeImportUrl } from "./url-import.js";

export const mediaProviderIds = ["DIRECT_HTTP", "YOUTUBE", "TIKTOK", "UNKNOWN"] as const;
export type MediaProviderId = (typeof mediaProviderIds)[number];
export type ProviderResolutionStatus =
  | "IMPORTABLE"
  | "METADATA_ONLY"
  | "AUTH_REQUIRED"
  | "ORIGINAL_FILE_REQUIRED"
  | "UNSUPPORTED";
export type ProviderCapabilities = {
  recognizesUrl: boolean;
  metadata: boolean;
  preview: boolean;
  mediaImport: boolean;
  requiresAuth: boolean;
  ownershipAware: boolean;
};
export type ProviderUrlIdentity = {
  provider: MediaProviderId;
  canonicalUrl: string;
  providerContentId: string | null;
};
export type ProviderResolution = ProviderUrlIdentity & {
  status: ProviderResolutionStatus;
  capabilities: ProviderCapabilities;
  reasonCode: string | null;
  title: string | null;
  creatorName: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  publishedAt: string | null;
  previewType: "EMBED" | "NONE";
  embedUrl: string | null;
};

export const resolveMediaUrlRequestSchema = z.object({ url: z.string().trim().min(1).max(4096) }).strict();

const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]),
  tiktokHosts = new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]),
  youtubeId = /^[A-Za-z0-9_-]{11}$/,
  tiktokId = /^\d{5,30}$/,
  directExtensions = new Set([".mp4", ".mov", ".webm", ".m4v"]);

function hostname(url: URL) { return url.hostname.toLowerCase().replace(/\.$/, ""); }
function base(identity: ProviderUrlIdentity, status: ProviderResolutionStatus, capabilities: ProviderCapabilities, reasonCode: string | null, embedUrl: string | null = null): ProviderResolution {
  return { ...identity, status, capabilities, reasonCode, title: null, creatorName: null, thumbnailUrl: null, durationSeconds: null, publishedAt: null, previewType: embedUrl ? "EMBED" : "NONE", embedUrl };
}

export function identifyYouTubeUrl(url: URL): ProviderUrlIdentity | null {
  const host = hostname(url);
  if (!youtubeHosts.has(host)) return null;
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] ?? null;
  else if (url.pathname === "/watch") id = url.searchParams.get("v");
  else {
    const parts = url.pathname.split("/").filter(Boolean);
    if (["shorts", "embed"].includes(parts[0] ?? "")) id = parts[1] ?? null;
  }
  if (!id || !youtubeId.test(id)) throw new DomainUrlError("INVALID_PROVIDER_URL", "Enter a valid YouTube video URL");
  return { provider: "YOUTUBE", providerContentId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
}

export function identifyTikTokUrl(url: URL): ProviderUrlIdentity | null {
  const host = hostname(url);
  if (!tiktokHosts.has(host)) return null;
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com")
    return { provider: "TIKTOK", providerContentId: null, canonicalUrl: url.toString() };
  const parts = url.pathname.split("/").filter(Boolean), videoIndex = parts.indexOf("video"), id = videoIndex >= 1 ? parts[videoIndex + 1] : null;
  if (!id || !tiktokId.test(id)) throw new DomainUrlError("INVALID_PROVIDER_URL", "Enter a valid TikTok video URL");
  return { provider: "TIKTOK", providerContentId: id, canonicalUrl: `https://www.tiktok.com/@_/video/${id}` };
}

export function resolveMediaUrlIdentity(raw: string): ProviderResolution {
  const normalized = normalizeImportUrl(raw), url = new URL(normalized), youtube = identifyYouTubeUrl(url);
  if (youtube) return base(youtube, "ORIGINAL_FILE_REQUIRED", { recognizesUrl: true, metadata: true, preview: true, mediaImport: false, requiresAuth: false, ownershipAware: false }, "ORIGINAL_FILE_REQUIRED", `https://www.youtube.com/embed/${youtube.providerContentId}`);
  const tiktok = identifyTikTokUrl(url);
  if (tiktok) return base(tiktok, "ORIGINAL_FILE_REQUIRED", { recognizesUrl: true, metadata: true, preview: tiktok.providerContentId !== null, mediaImport: false, requiresAuth: true, ownershipAware: true }, "ORIGINAL_FILE_REQUIRED", tiktok.providerContentId ? `https://www.tiktok.com/player/v1/${tiktok.providerContentId}` : null);
  const path = url.pathname.toLowerCase(), extension = [...directExtensions].find((value) => path.endsWith(value));
  if (extension)
    return base({ provider: "DIRECT_HTTP", canonicalUrl: normalized, providerContentId: null }, "IMPORTABLE", { recognizesUrl: true, metadata: false, preview: false, mediaImport: true, requiresAuth: false, ownershipAware: false }, null);
  return base({ provider: "UNKNOWN", canonicalUrl: normalized, providerContentId: null }, "UNSUPPORTED", { recognizesUrl: false, metadata: false, preview: false, mediaImport: false, requiresAuth: false, ownershipAware: false }, "UNKNOWN_PROVIDER");
}
