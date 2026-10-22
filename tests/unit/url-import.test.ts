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
    "::ffff:127.0.0.1",
  ])("blocks private address %s", (value) =>
    expect(isBlockedAddress(value)).toBe(true),
  );
  it.each(["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"])(
    "accepts public address %s",
    (value) => expect(isBlockedAddress(value)).toBe(false),
  );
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
