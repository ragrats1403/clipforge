import { describe, expect, it, vi } from "vitest";
import { DomainUrlError, resolveMediaUrlIdentity } from "@clip/shared";
import { MediaImportsService } from "../../apps/api/src/media-imports.service.js";
import { MediaUrlProvidersService } from "../../apps/api/src/media-url-providers.service.js";

describe("Phase 3D provider registry", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?t=12", "dQw4w9WgXcQ"],
    ["https://youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=abc", "dQw4w9WgXcQ"],
  ])("normalizes YouTube video identity from %s", (url, id) => {
    expect(resolveMediaUrlIdentity(url)).toMatchObject({ provider: "YOUTUBE", providerContentId: id, status: "ORIGINAL_FILE_REQUIRED", capabilities: { mediaImport: false } });
  });
  it.each(["https://youtube.com/channel/abc", "https://youtube.com/playlist?list=abc", "https://youtu.be/not-an-id"])("rejects ambiguous YouTube pages: %s", (url) => {
    expect(() => resolveMediaUrlIdentity(url)).toThrow(DomainUrlError);
  });
  it("normalizes TikTok video identity and classifies short links without expanding them", () => {
    expect(resolveMediaUrlIdentity("https://www.tiktok.com/@creator/video/7461234567890123456?lang=en")).toMatchObject({ provider: "TIKTOK", providerContentId: "7461234567890123456", status: "ORIGINAL_FILE_REQUIRED", capabilities: { mediaImport: false, requiresAuth: true } });
    expect(resolveMediaUrlIdentity("https://vm.tiktok.com/ZMexample/")).toMatchObject({ provider: "TIKTOK", providerContentId: null, status: "ORIGINAL_FILE_REQUIRED" });
  });
  it("distinguishes direct media from an unknown webpage", () => {
    expect(resolveMediaUrlIdentity("https://media.example/video.mp4?quality=source")).toMatchObject({ provider: "DIRECT_HTTP", status: "IMPORTABLE", capabilities: { mediaImport: true } });
    expect(resolveMediaUrlIdentity("https://example.com/article")).toMatchObject({ provider: "UNKNOWN", status: "UNSUPPORTED" });
  });
});

describe("Phase 3D official metadata and no-social-download guard", () => {
  const principal = { externalUserId: "user", workspaceId: "00000000-0000-4000-8000-000000000001" }, projectId = "00000000-0000-4000-8000-000000000002";
  function dbStub() {
    return {
      workspaceMember: { findFirst: vi.fn().mockResolvedValue({ role: "OWNER", userId: "00000000-0000-4000-8000-000000000003" }) },
      project: { count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue({ id: projectId }) },
    };
  }
  it("returns YouTube metadata only from the fixed official API host", async () => {
    const http = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ snippet: { title: "Video", channelTitle: "Creator", publishedAt: "2026-01-01T00:00:00Z", thumbnails: { high: { url: "https://i.ytimg.com/thumb.jpg" } } }, contentDetails: { duration: "PT1M2S" }, status: { privacyStatus: "public", embeddable: true } }] }), { status: 200 }));
    const service = new MediaUrlProvidersService(dbStub() as never, { YOUTUBE_PROVIDER_ENABLED: true, YOUTUBE_API_KEY: "secret", TIKTOK_PROVIDER_ENABLED: false } as never, http);
    const result = await service.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(result).toMatchObject({ provider: "YOUTUBE", status: "ORIGINAL_FILE_REQUIRED", title: "Video", creatorName: "Creator", durationSeconds: 62 });
    const called = http.mock.calls[0]![0] as URL;
    expect(called.origin).toBe("https://www.googleapis.com");
    expect(called.pathname).toBe("/youtube/v3/videos");
  });
  it("works without a YouTube key and maps official API failures", async () => {
    const noKey = new MediaUrlProvidersService(dbStub() as never, { YOUTUBE_PROVIDER_ENABLED: false, TIKTOK_PROVIDER_ENABLED: false } as never, vi.fn());
    await expect(noKey.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).resolves.toMatchObject({ status: "ORIGINAL_FILE_REQUIRED", title: null });
    for (const [status, code] of [[404, "PROVIDER_UNAVAILABLE"], [403, "PROVIDER_QUOTA_EXCEEDED"], [429, "PROVIDER_RATE_LIMITED"]] as const) {
      const http = vi.fn().mockResolvedValue(new Response("{}", { status }));
      const service = new MediaUrlProvidersService(dbStub() as never, { YOUTUBE_PROVIDER_ENABLED: true, YOUTUBE_API_KEY: "secret", TIKTOK_PROVIDER_ENABLED: false } as never, http);
      await expect(service.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).rejects.toMatchObject({ code });
    }
  });
  it("classifies missing, private, non-embeddable, and malformed YouTube metadata", async () => {
    const config = { YOUTUBE_PROVIDER_ENABLED: true, YOUTUBE_API_KEY: "secret", TIKTOK_PROVIDER_ENABLED: false } as never;
    for (const [payload, expected] of [
      [{ items: [] }, { code: "PROVIDER_CONTENT_NOT_FOUND" }],
      [{ items: [{ status: { privacyStatus: "private" } }] }, { code: "PROVIDER_CONTENT_PRIVATE" }],
    ] as const) {
      const service = new MediaUrlProvidersService(dbStub() as never, config, vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })));
      await expect(service.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).rejects.toMatchObject(expected);
    }
    const nonEmbeddable = new MediaUrlProvidersService(dbStub() as never, config, vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ status: { privacyStatus: "public", embeddable: false } }] }), { status: 200 })));
    await expect(nonEmbeddable.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).resolves.toMatchObject({ previewType: "NONE", embedUrl: null });
    const malformed = new MediaUrlProvidersService(dbStub() as never, config, vi.fn().mockResolvedValue(new Response("not-json", { status: 200 })));
    await expect(malformed.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).rejects.toMatchObject({ code: "PROVIDER_RESPONSE_INVALID" });
  });
  it("reports TikTok authentication truthfully without enabling media import", async () => {
    const enabled = new MediaUrlProvidersService(dbStub() as never, { YOUTUBE_PROVIDER_ENABLED: false, TIKTOK_PROVIDER_ENABLED: true } as never, vi.fn());
    await expect(enabled.resolve(principal, projectId, { url: "https://www.tiktok.com/@creator/video/7461234567890123456" })).resolves.toMatchObject({ status: "AUTH_REQUIRED", reasonCode: "PROVIDER_AUTH_REQUIRED", capabilities: { mediaImport: false } });
  });
  it("enforces workspace/project authorization before provider resolution", async () => {
    const db = dbStub();
    db.project.count.mockResolvedValue(0);
    const http = vi.fn();
    const service = new MediaUrlProvidersService(db as never, { YOUTUBE_PROVIDER_ENABLED: true, YOUTUBE_API_KEY: "secret", TIKTOK_PROVIDER_ENABLED: false } as never, http);
    await expect(service.resolve(principal, projectId, { url: "https://youtu.be/dQw4w9WgXcQ" })).rejects.toMatchObject({ status: 404 });
    expect(http).not.toHaveBeenCalled();
  });
  it.each(["https://youtu.be/dQw4w9WgXcQ", "https://www.tiktok.com/@creator/video/7461234567890123456"])("never creates a Phase 3C job for social page URL %s", async (url) => {
    const db = dbStub(), usage = { reserveImport: vi.fn(), releaseSource: vi.fn() }, service = new MediaImportsService(db as never, { URL_IMPORT_ENABLED: true } as never, usage as never);
    await expect(service.create(principal, projectId, { url })).rejects.toMatchObject({ code: "PROVIDER_IMPORT_NOT_PERMITTED" });
    expect(usage.reserveImport).not.toHaveBeenCalled();
  });
});
