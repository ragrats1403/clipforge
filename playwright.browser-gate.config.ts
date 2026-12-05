import { defineConfig } from "@playwright/test";
const profiles: Record<
  string,
  { files: string[]; count: number; channel?: "chrome" }
> = {
  standard: {
    files: [
      "admin-mfa.spec.ts",
      "mfa-security-management.spec.ts",
      "session-auth.spec.ts",
      "creator-journey.spec.ts",
      "creator-ui.spec.ts",
      "security-notifications.spec.ts"
    ],
    count: 19,
    channel: "chrome"
  },
  retry: { files: ["retry-journey.spec.ts"], count: 1, channel: "chrome" },
  url: {
    files: ["url-import.spec.ts", "social-url-providers.spec.ts"],
    count: 4,
    channel: "chrome"
  },
  "strict-dev": {
    files: ["session-auth.spec.ts"],
    count: 1,
    channel: "chrome"
  },
  bundled: {
    files: [
      "admin-mfa.spec.ts",
      "mfa-security-management.spec.ts",
      "creator-ui.spec.ts"
    ],
    count: 8
  }
};
const profile = process.env.GATE_PROFILE ?? "standard";
const selected = profiles[profile];
if (!selected) throw new Error("Unknown browser gate profile");
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: selected.files,
  ...(profile === "strict-dev"
    ? { grep: /password reset uses delivered token/ }
    : {}),
  metadata: {
    profile,
    expectedCount: selected.count,
    browserChannel: selected.channel ?? "bundled Chromium"
  },
  timeout: 180000,
  globalTimeout: 1800000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  maxFailures: 1,
  outputDir: `.deploy-test-s2c1-browser-fix/artifacts/${profile}`,
  reporter: [
    ["list"],
    [
      "json",
      { outputFile: `.deploy-test-s2c1-browser-fix/${profile}-results.json` }
    ]
  ],
  use: {
    baseURL: "http://127.0.0.1:3100",
    browserName: "chromium",
    ...(selected.channel ? { channel: selected.channel } : {}),
    actionTimeout: 15000,
    navigationTimeout: 30000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure"
  }
});
