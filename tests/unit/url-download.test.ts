import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  downloadUrlToFile,
  resolvePublicTarget,
  pinnedLookup,
  type UrlResolver,
} from "../../workers/jobs/src/url-download.js";
let server: ReturnType<typeof createServer>,
  port = 0;
const root = await mkdtemp(join(tmpdir(), "clip-url-test-"));
const publicResolver: UrlResolver = async (host) =>
  host === "private.test"
    ? [{ address: "127.0.0.1", family: 4 }]
    : [{ address: "8.8.8.8", family: 4 }];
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
    if (req.url === "/hang") return;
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

describe('request-boundary SSRF and timeout defenses', () => {
  it('pins both Node lookup callback contracts to the approved address', () => {
    const lookup = pinnedLookup({address:'8.8.8.8',family:4});
    const one=vi.fn(),all=vi.fn();
    lookup('ignored.test',{all:false},one);
    lookup('ignored.test',{all:true},all);
    expect(one).toHaveBeenCalledWith(null,'8.8.8.8',4);
    expect(all).toHaveBeenCalledWith(null,[{address:'8.8.8.8',family:4}]);
  });
  it('does not inherit environment proxy settings', async () => {
    vi.stubEnv('HTTP_PROXY','http://127.0.0.1:1');
    vi.stubEnv('HTTPS_PROXY','http://127.0.0.1:1');
    try {
      const result=await downloadUrlToFile(`http://public.test:${port}/ok`,join(root,'proxy-policy'),options);
      expect(result.downloadedBytes).toBe(5);
    } finally { vi.unstubAllEnvs(); }
  });
  it('accepts a public HTTPS DNS answer without making a network request', async () => {
    await expect(resolvePublicTarget(new URL('https://public.test/video'), publicResolver, new AbortController().signal))
      .resolves.toMatchObject({address:'8.8.8.8',family:4});
  });
  it.each(['http://127.1/a','http://2130706433/a','http://[::1]/a','http://[::ffff:7f00:1]/a','http://[fe80::1]/a','http://169.254.169.254/a'])(
    'blocks literal target before dialing %s', async raw => {
      await expect(resolvePublicTarget(new URL(raw), async()=>{throw new Error('literal must not resolve')},new AbortController().signal))
        .rejects.toMatchObject({code:'BLOCKED_NETWORK_TARGET'});
    });
  it('rejects mixed public/private DNS answers and inconsistent address families', async () => {
    for(const addresses of [[{address:'8.8.8.8',family:4 as const},{address:'10.0.0.1',family:4 as const}], [{address:'::ffff:7f00:1',family:6 as const}], [{address:'127.0.0.1',family:6 as const}]])
      await expect(resolvePublicTarget(new URL('https://public.test'),async()=>addresses,new AbortController().signal)).rejects.toMatchObject({code:'BLOCKED_NETWORK_TARGET'});
  });
  it('revalidates changed DNS on a redirect to the same hostname', async () => {
    let calls=0;
    await expect(downloadUrlToFile(`http://public.test:${port}/redirect`,join(root,'rebind'),{...options,resolver:async()=>[{address:++calls===1?'8.8.8.8':'169.254.169.254',family:4}]}))
      .rejects.toMatchObject({code:'BLOCKED_NETWORK_TARGET'});
    expect(calls).toBe(2);
  });
  it('bounds a peer that never returns headers', async () => {
    await expect(downloadUrlToFile(`http://public.test:${port}/hang`,join(root,'read-timeout'),{...options,connectTimeoutMs:30,totalTimeoutMs:100}))
      .rejects.toMatchObject({code:'REMOTE_TIMEOUT'});
  });
  it('bounds total request lifetime and preserves cancellation reason', async () => {
    await expect(downloadUrlToFile(`http://public.test:${port}/hang`,join(root,'total-timeout'),{...options,totalTimeoutMs:30}))
      .rejects.toMatchObject({code:'REMOTE_TIMEOUT'});
  });
});
