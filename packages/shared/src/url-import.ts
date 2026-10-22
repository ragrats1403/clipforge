import { isIP } from "node:net";
import { z } from "zod";

export const URL_IMPORT_PROVIDER = "DIRECT_HTTP_MEDIA" as const;
export const urlImportRequestSchema = z
  .object({ url: z.string().trim().min(1).max(4096) })
  .strict();

export function normalizeImportUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DomainUrlError("INVALID_URL", "Enter a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new DomainUrlError(
      "UNSUPPORTED_SCHEME",
      "Only HTTP and HTTPS links are supported",
    );
  if (url.username || url.password)
    throw new DomainUrlError(
      "INVALID_URL",
      "URLs containing credentials are not supported",
    );
  for (const name of url.searchParams.keys()) {
    if (
      /^(?:access[_-]?token|api[_-]?key|auth|credential|key|signature|sig|token|x-amz-(?:credential|signature|security-token))$/i.test(
        name,
      )
    ) {
      throw new DomainUrlError(
        "INVALID_URL",
        "Signed or credential-bearing URLs are not supported",
      );
    }
  }
  url.hash = "";
  return url.toString();
}

export function redactImportUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "[invalid-url]";
  }
}

export function isBlockedHostname(hostname: string): boolean {
  const value = hostname.toLowerCase().replace(/\.$/, "");
  return (
    value === "localhost" ||
    value.endsWith(".localhost") ||
    value.endsWith(".local") ||
    value.endsWith(".internal")
  );
}
export function isUnsupportedPageProvider(hostname: string): boolean {
  const value = hostname.toLowerCase().replace(/\.$/, "");
  return [
    "youtube.com",
    "youtu.be",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "vimeo.com",
  ].some((host) => value === host || value.endsWith(`.${host}`));
}

export function isBlockedAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const p = address.split(".").map(Number),
      a = p[0]!,
      b = p[1]!;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const value = address.toLowerCase().split("%")[0]!;
    if (value === "::" || value === "::1") return true;
    if (
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      /^fe[89ab]/.test(value)
    )
      return true;
    const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
    return mapped ? isBlockedAddress(mapped) : false;
  }
  return true;
}

export class DomainUrlError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainUrlError";
  }
}
