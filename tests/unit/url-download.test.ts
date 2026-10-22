import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  downloadUrlToFile,
  type UrlResolver,
} from "../../workers/jobs/src/url-download.js";
let server: ReturnType<typeof createServer>,
  port = 0;
const root = await mkdtemp(join(tmpdir(), "clip-url-test-"));
const publicResolver: UrlResolver = async (host) =>
  host === "private.test"
    ? [{ address: "127.0.0.1", family: 4 }]
    : [{ address: "203.0.113.10", family: 4 }];
const options = {
  maxBytes: 32,
  redirectLimit: 2,
  dnsTimeoutMs: 1000,
  connectTimeoutMs: 1000,
  readTimeoutMs: 1000,
  totalTimeoutMs: 3000,
  userAgent: "test",
  resolver: publicResolver,
  testOnlyDialAddress: () => ({ address: "127.0.0.1", family: 4 as const }),
};
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/ok") {
      res
        .writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": "5",
        })
        .end("video");
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/ok" }).end();
      return;
    }
    if (req.url === "/private") {
      res.writeHead(302, { location: `http://private.test:${port}/ok` }).end();
      return;
    }
    if (req.url === "/loop") {
      res.writeHead(302, { location: "/loop" }).end();
      return;
    }
    if (req.url === "/large") {
      res.writeHead(200).end("x".repeat(64));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as { port: number }).port;
      resolve();
    }),
  );
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});
describe("DNS-pinned URL downloader", () => {
  it("streams through a manually validated redirect and hashes exact bytes", async () => {
    const file = join(root, "ok");
    const result = await downloadUrlToFile(
      `http://public.test:${port}/redirect`,
      file,
      options,
    );
    expect(await readFile(file, "utf8")).toBe("video");
    expect(result.downloadedBytes).toBe(5);
    expect(result.sha256).toHaveLength(64);
  });
  it("blocks a redirect whose fresh DNS answer is private", async () => {
    await expect(
      downloadUrlToFile(
        `http://public.test:${port}/private`,
        join(root, "private"),
        options,
      ),
    ).rejects.toMatchObject({ code: "BLOCKED_NETWORK_TARGET" });
  });
  it("rejects redirect loops", async () => {
    await expect(
      downloadUrlToFile(
        `http://public.test:${port}/loop`,
        join(root, "loop"),
        options,
      ),
    ).rejects.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
  });
  it("enforces actual streamed bytes without Content-Length", async () => {
    await expect(
      downloadUrlToFile(
        `http://public.test:${port}/large`,
        join(root, "large"),
        options,
      ),
    ).rejects.toMatchObject({ code: "SOURCE_TOO_LARGE" });
  });
  it("bounds DNS resolution time", async () => {
    await expect(
      downloadUrlToFile(
        `http://public.test:${port}/ok`,
        join(root, "dns-timeout"),
        {
          ...options,
          dnsTimeoutMs: 10,
          resolver: () => new Promise(() => undefined),
        },
      ),
    ).rejects.toMatchObject({ code: "DNS_RESOLUTION_FAILED" });
  });
});
