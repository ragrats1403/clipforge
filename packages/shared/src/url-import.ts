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

// Only globally routable unicast is eligible for direct media downloads. IPv6
// transition/translation mechanisms are rejected rather than hiding IPv4 policy.
export function isBlockedAddress(address: string): boolean {
  if (address.includes('%')) return true;
  const kind = isIP(address);
  if (kind === 4) {
    const [a, b, c] = address.split('.').map(Number) as [number, number, number, number];
    return a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) ||
      (a === 203 && b === 0 && c === 113) || a >= 224;
  }
  if (kind !== 6) return true;
  // WHATWG normalizes valid IPv6 (including mixed dotted/hex IPv4 notation).
  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const halves = canonical.split('::'), left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const words = halves.length === 2 ? [...left, ...Array<string>(8-left.length-right.length).fill('0'), ...right] : left;
  const first = parseInt(words[0]!, 16), second = parseInt(words[1]!, 16);
  // 2000::/3 global unicast, excluding special-use 2001::/23, documentation,
  // deprecated 6to4 and the 3fff::/20 documentation allocation.
  return (first & 0xe000) !== 0x2000 ||
    first === 0x2001 && (second < 0x200 || second === 0xdb8) ||
    first === 0x2002 || first === 0x3fff && (second & 0xf000) === 0;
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
