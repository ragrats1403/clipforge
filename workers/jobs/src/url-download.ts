import { createHash } from "node:crypto";
import { promises as dns } from "node:dns";
import { createWriteStream } from "node:fs";
import { request as httpRequest, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import {
  DomainUrlError,
  isBlockedAddress,
  isBlockedHostname,
  normalizeImportUrl,
} from "@clip/shared";

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type UrlResolver = (
  hostname: string,
  signal: AbortSignal,
) => Promise<ResolvedAddress[]>;
export type DownloadProgress = {
  downloadedBytes: number;
  expectedBytes: number | undefined;
};
export type DownloadResult = DownloadProgress & {
  sha256: string;
  contentType: string;
  finalUrl: string;
};
export type DownloadOptions = {
  maxBytes: number;
  redirectLimit: number;
  dnsTimeoutMs: number;
  connectTimeoutMs: number;
  readTimeoutMs: number;
  totalTimeoutMs: number;
  userAgent: string;
  resolver?: UrlResolver;
  onProgress?: (value: DownloadProgress) => void | Promise<void>;
  testOnlyDialAddress?: (
    url: URL,
    validated: ResolvedAddress,
  ) => ResolvedAddress;
};

export class UrlImportTransportError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = false,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "UrlImportTransportError";
  }
}
export const systemResolver: UrlResolver = async (hostname, signal) => {
  if (signal.aborted) throw signal.reason;
  try {
    return (await dns.lookup(hostname, { all: true, verbatim: true })).map(
      (x) => ({ address: x.address, family: x.family as 4 | 6 }),
    );
  } catch {
    throw new UrlImportTransportError(
      "DNS_RESOLUTION_FAILED",
      "The source hostname could not be resolved",
      true,
    );
  }
};

export async function resolvePublicTarget(
  url: URL,
  resolver: UrlResolver,
  signal: AbortSignal,
  timeoutMs = 5_000,
) {
  if (signal.aborted) throw signal.reason;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (isBlockedHostname(hostname))
    throw new UrlImportTransportError(
      "BLOCKED_NETWORK_TARGET",
      "This address cannot be imported",
    );
  const literal = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) as 4 | 6 }]
    : await withTimeout(
        resolver(hostname, signal),
        timeoutMs,
        new UrlImportTransportError(
          "DNS_RESOLUTION_FAILED",
          "The source hostname resolution timed out",
          true,
        ),
      );
  if (!literal.length)
    throw new UrlImportTransportError(
      "DNS_RESOLUTION_FAILED",
      "The source hostname did not resolve",
      true,
    );
  if (literal.some((x) => isIP(x.address) !== x.family || isBlockedAddress(x.address)))
    throw new UrlImportTransportError(
      "BLOCKED_NETWORK_TARGET",
      "This address cannot be imported",
    );
  return literal[0]!;
}

export async function downloadUrlToFile(
  rawUrl: string,
  filePath: string,
  options: DownloadOptions,
  outerSignal?: AbortSignal,
): Promise<DownloadResult> {
  const controller = new AbortController(),
    total = setTimeout(
      () =>
        controller.abort(
          new UrlImportTransportError(
            "REMOTE_TIMEOUT",
            "The source took too long to download",
            true,
          ),
        ),
      options.totalTimeoutMs,
    );
  const abort = () => controller.abort(outerSignal?.reason);
  outerSignal?.addEventListener("abort", abort, { once: true });
  if (outerSignal?.aborted) abort();
  try {
    return await follow(
      normalizeImportUrl(rawUrl),
      filePath,
      options,
      controller.signal,
      new Set(),
      0,
    );
  } finally {
    clearTimeout(total);
    outerSignal?.removeEventListener("abort", abort);
  }
}

async function follow(
  raw: string,
  filePath: string,
  o: DownloadOptions,
  signal: AbortSignal,
  seen: Set<string>,
  depth: number,
): Promise<DownloadResult> {
  if (seen.has(raw))
    throw new UrlImportTransportError(
      "TOO_MANY_REDIRECTS",
      "The source redirected in a loop",
    );
  seen.add(raw);
  const url = new URL(raw),
    target = await resolvePublicTarget(
      url,
      o.resolver ?? systemResolver,
      signal,
      o.dnsTimeoutMs,
    ),
    response = await open(url, target, o, signal);
  if (response.status >= 300 && response.status < 400) {
    response.stream.resume();
    const location = response.headers.location;
    if (!location)
      throw new UrlImportTransportError(
        "TOO_MANY_REDIRECTS",
        "The source returned an invalid redirect",
      );
    if (depth >= o.redirectLimit)
      throw new UrlImportTransportError(
        "TOO_MANY_REDIRECTS",
        "The source redirected too many times",
      );
    let next: string;
    try {
      next = normalizeImportUrl(new URL(location, url).toString());
    } catch (error) {
      if (error instanceof DomainUrlError)
        throw new UrlImportTransportError(
          "REDIRECT_BLOCKED",
          "The source redirected to an unsupported address",
        );
      throw error;
    }
    return follow(next, filePath, o, signal, seen, depth + 1);
  }
  if (response.status === 401 || response.status === 403)
    throw new UrlImportTransportError(
      "REMOTE_ACCESS_DENIED",
      "The source does not allow access",
    );
  if (response.status === 404)
    throw new UrlImportTransportError(
      "REMOTE_NOT_FOUND",
      "The source was not found",
    );
  if (response.status === 408)
    throw new UrlImportTransportError(
      "REMOTE_TIMEOUT",
      "The source timed out",
      true,
    );
  if (response.status === 429)
    throw new UrlImportTransportError(
      "REMOTE_RATE_LIMITED",
      "The source is rate limited",
      true,
      parseRetryAfter(response.headers["retry-after"]),
    );
  if (response.status < 200 || response.status >= 300)
    throw new UrlImportTransportError(
      "REMOTE_UNAVAILABLE",
      "The source is temporarily unavailable",
      response.status >= 500,
    );
  const rawLength = response.headers["content-length"],
    length = parseLength(Array.isArray(rawLength) ? rawLength[0] : rawLength);
  if (length !== undefined && length > o.maxBytes) {
    response.stream.destroy();
    throw new UrlImportTransportError(
      "SOURCE_TOO_LARGE",
      "This video exceeds the import size limit",
    );
  }
  const hash = createHash("sha256");
  let bytes = 0,
    last = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > o.maxBytes) {
        done(
          new UrlImportTransportError(
            "SOURCE_TOO_LARGE",
            "This video exceeds the import size limit",
          ),
        );
        return;
      }
      hash.update(chunk);
      if (bytes - last >= 1024 * 1024) {
        last = bytes;
        void o.onProgress?.({ downloadedBytes: bytes, expectedBytes: length });
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(
      response.stream,
      meter,
      createWriteStream(filePath, { flags: "wx", mode: 0o600 }),
      { signal },
    );
  } catch (error) {
    if (error instanceof UrlImportTransportError) throw error;
    if (signal.aborted)
      throw (
        signal.reason ??
        new UrlImportTransportError("IMPORT_CANCELLED", "Import cancelled")
      );
    throw new UrlImportTransportError(
      "REMOTE_CONNECTION_FAILED",
      "The source connection failed",
      true,
    );
  }
  await o.onProgress?.({ downloadedBytes: bytes, expectedBytes: length });
  return {
    downloadedBytes: bytes,
    expectedBytes: length,
    sha256: hash.digest("hex"),
    contentType: String(
      response.headers["content-type"] ?? "application/octet-stream",
    ).split(";")[0]!,
    finalUrl: raw,
  };
}

// DNS results have already been authorized. This callback never consults DNS.
export function pinnedLookup(target: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [target]);
    else callback(null, target.address, target.family);
  };
}

function open(
  url: URL,
  target: ResolvedAddress,
  o: DownloadOptions,
  signal: AbortSignal,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  stream: import("node:http").IncomingMessage;
}> {
  return new Promise((resolve, reject) => {
    const dial = o.testOnlyDialAddress?.(url, target) ?? target;
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      {
        protocol: url.protocol,
        hostname: o.testOnlyDialAddress ? dial.address : url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        agent: false, // Do not inherit environment/global proxy agents.
        headers: {
          host: url.host,
          "user-agent": o.userAgent,
          accept: "video/*,application/octet-stream;q=0.8",
          "accept-encoding": "identity",
        },
        servername: url.hostname,
        signal,
        ...(o.testOnlyDialAddress
          ? {}
          : {
              lookup: pinnedLookup(dial),
            }),
      } as RequestOptions,
      (response) => {
        response.setTimeout(o.readTimeoutMs, () =>
          response.destroy(
            new UrlImportTransportError(
              "REMOTE_TIMEOUT",
              "The source stopped responding",
              true,
            ),
          ),
        );
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          stream: response,
        });
      },
    );
    // A pinned lookup bypasses a second DNS resolution and ignores HTTP_PROXY.
    // Check the connected peer as defense in depth; fixture dialing is injected
    // only by trusted test code, never by user input or environment configuration.
    request.once('socket', socket => {
      socket.once('connect', () => {
        const actual = socket.remoteAddress;
        const canonical = (address: string) => isIP(address) === 6 ? new URL(`http://[${address}]/`).hostname : address;
        if (!actual || canonical(actual) !== canonical(dial.address) || (!o.testOnlyDialAddress && isBlockedAddress(actual)))
          request.destroy(new UrlImportTransportError('BLOCKED_NETWORK_TARGET', 'The source connection is not permitted'));
      });
    });
    request.setTimeout(o.connectTimeoutMs, () =>
      request.destroy(
        new UrlImportTransportError(
          "REMOTE_TIMEOUT",
          "The source connection timed out",
          true,
        ),
      ),
    );
    request.once("error", (error) =>
      reject(
        signal.aborted ? signal.reason : error instanceof UrlImportTransportError
          ? error
          : new UrlImportTransportError(
              "REMOTE_CONNECTION_FAILED",
              "The source connection failed",
              true,
            ),
      ),
    );
    request.end();
  });
}
function parseLength(value: string | undefined) {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}
function parseRetryAfter(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 60_000);
  const date = Date.parse(raw);
  return Number.isNaN(date)
    ? undefined
    : Math.min(Math.max(0, date - Date.now()), 60_000);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, error: Error) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(error), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (reason) => {
        clearTimeout(timer);
        reject(reason);
      },
    );
  });
}
