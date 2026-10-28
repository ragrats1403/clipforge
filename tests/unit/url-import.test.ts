import { describe, expect, it } from "vitest";
import {
  isBlockedAddress,
  isBlockedHostname,
  normalizeImportUrl,
  redactImportUrl,
} from "@clip/shared";

describe("URL import security policy", () => {
  it("normalizes public HTTP URLs without fragments", () =>
    expect(normalizeImportUrl("https://example.com/a.mp4#x")).toBe(
      "https://example.com/a.mp4",
    ));
  it.each(["file:///tmp/a", "ftp://example.com/a", "data:video/mp4,a"])(
    "rejects unsupported scheme %s",
    (value) => expect(() => normalizeImportUrl(value)).toThrow(),
  );
  it.each(["localhost", "x.localhost", "service.internal"])(
    "blocks internal hostname %s",
    (value) => expect(isBlockedHostname(value)).toBe(true),
  );
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.1.2.3",
    "224.0.0.1",
    "::1",
    "fc00::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe",
    "ff02::1", "::", "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b:1::1",
    "198.18.0.1", "198.19.255.255", "192.0.0.1", "192.0.2.1",
    "192.88.99.1", "198.51.100.1", "203.0.113.1", "255.255.255.255",
    "2001:db8::1", "2001::1", "2002:7f00:1::", "3fff::1", "fe80::1%eth0", "invalid",
  ])("blocks private address %s", (value) =>
    expect(isBlockedAddress(value)).toBe(true),
  );
  it.each(["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001::200e"])(
    "accepts public address %s",
    (value) => expect(isBlockedAddress(value)).toBe(false),
  );
  it.each(['http://2130706433/a', 'http://0177.0.0.1/a', 'http://0x7f000001/a', 'http://127.1/a', 'http://[::ffff:7f00:1]/a'])(
    'canonicalizes nonstandard IP before the destination decision %s', raw => {
      const host = new URL(normalizeImportUrl(raw)).hostname.replace(/^\[|\]$/g, '');
      expect(isBlockedAddress(host)).toBe(true);
    });
  it.each(['http://example.test:8080/media.mp4', 'https://example.test:8443/media.mp4'])(
    'preserves explicit-port public media imports %s', raw => expect(normalizeImportUrl(raw)).toBe(raw));
  it.each(['https://user:password@example.test/a', 'https://example.test:99999/a', 'not a url'])(
    'rejects malformed or credential-bearing URLs %s', raw => expect(() => normalizeImportUrl(raw)).toThrow());
  it("redacts query credentials", () =>
    expect(redactImportUrl("https://cdn.example/a.mp4?token=secret#x")).toBe(
      "https://cdn.example/a.mp4",
    ));
  it.each([
    "https://cdn.example/video.mp4?token=secret",
    "https://cdn.example/video.mp4?X-Amz-Signature=secret",
    "https://cdn.example/video.mp4?api_key=secret",
  ])("rejects credential-bearing query URLs %s", (value) =>
    expect(() => normalizeImportUrl(value)).toThrow(/credential-bearing/),
  );
  it("allows ordinary non-secret query parameters", () =>
    expect(normalizeImportUrl("https://cdn.example/video.mp4?v=2")).toBe(
      "https://cdn.example/video.mp4?v=2",
    ));
});
