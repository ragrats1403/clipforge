import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { actionLink } from "./mailpit.js";
import { enrollMfa, registerAndEnroll, totp, waitForFreshTotp } from "./mfa.js";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3101";
const origin = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";
const mailpit = process.env.MAILPIT_API_URL ?? "http://127.0.0.1:8025";

type NotificationType =
  | "MFA_ENROLLED"
  | "MFA_REPLACED"
  | "RECOVERY_CODES_REGENERATED"
  | "PASSWORD_RESET"
  | "SESSIONS_REVOKED"
  | "ADMIN_MFA_RECOVERY";
type NotificationRow = { id: string; userId: string; recipientEmail: string; idempotencyKey: string; status: string; attemptCount: number; sentAt: Date | null; outboxStatus: string };

function operator(script: string, environment: Record<string, string>) {
  const pnpm = process.env.npm_execpath;
  if (!pnpm) throw new Error("npm_execpath is required for trusted operator commands");
  return execFileSync(process.execPath, [pnpm, "exec", "tsx", resolve(script)], {
    cwd: process.cwd(),
    env: { ...process.env, ...environment },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function notification(email: string, type: NotificationType, forbidden: string[] = []) {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL! });
  await db.connect();
  let row: NotificationRow | undefined;
  await expect.poll(async () => {
    const result = await db.query<NotificationRow>(
      `SELECT n.id,n."userId",n."recipientEmail",n."idempotencyKey",n.status::text,n."attemptCount",n."sentAt",o.status::text AS "outboxStatus"
       FROM "SecurityNotification" n JOIN "User" u ON u.id=n."userId"
       LEFT JOIN "OutboxEvent" o ON o."aggregateId"=n.id
       WHERE u."normalizedEmail"=$1 AND n.type=$2
       ORDER BY n."createdAt" DESC LIMIT 1`,
      [email.toLowerCase(), type],
    );
    row = result.rows[0];
    return row ? `${row.status}:${row.outboxStatus}` : "missing";
  }, { timeout: 60_000 }).toBe("SENT:PUBLISHED");
  expect(row!.recipientEmail.toLowerCase()).toBe(email.toLowerCase());
  expect(row!.idempotencyKey).toBeTruthy();
  expect(row!.attemptCount).toBe(1);
  expect(row!.sentAt).toBeTruthy();

  let delivered: { Subject: string; Text?: string; HTML?: string } | undefined;
  await expect.poll(async () => {
    const list = await fetch(`${mailpit}/api/v1/messages`).then((response) => response.json()) as { messages?: Array<{ ID: string; To: Array<{ Address: string }> }> };
    const candidates = list.messages?.filter((message) => message.To.some((to) => to.Address.toLowerCase() === email.toLowerCase())) ?? [];
    for (const candidate of candidates) {
      const detail = await fetch(`${mailpit}/api/v1/message/${candidate.ID}`).then((response) => response.json()) as typeof delivered;
      if (detail?.Subject.includes(label(type))) { delivered = detail; return true; }
    }
    return false;
  }, { timeout: 60_000 }).toBe(true);
  const content = `${delivered!.Subject}\n${delivered!.Text ?? ""}\n${delivered!.HTML ?? ""}`;
  expect(content).toContain(label(type));
  expect(content).not.toMatch(/otpauth:|clip_session|MFA_ENCRYPTION_KEY|recovery[_ -]?code\s*[:=]/i);
  for (const secret of forbidden.filter(Boolean)) expect(content).not.toContain(secret);
  await db.end();
  return row!;
}

function label(type: NotificationType) {
  return ({
    MFA_ENROLLED: "Authenticator enrolled",
    MFA_REPLACED: "Authenticator replaced",
    RECOVERY_CODES_REGENERATED: "Recovery codes regenerated",
    PASSWORD_RESET: "Password reset completed",
    SESSIONS_REVOKED: "Account sessions revoked",
    ADMIN_MFA_RECOVERY: "Administrator MFA recovery performed",
  } as const)[type];
}

async function stepUp(page: Page, password: string, secret: string) {
  await page.goto("/security");
  await page.getByLabel("Current password").fill(password);
  await page.getByLabel("Fresh authenticator code").fill(await waitForFreshTotp(secret));
  await page.getByRole("button", { name: "Verify sensitive action" }).click();
  await expect(page.getByText("Sensitive actions unlocked briefly.")).toBeVisible();
}

test("delivers the authenticator-enrollment security notification", async ({ page }) => {
  const account = await registerAndEnroll(page, "Notification Enrollment");
  await notification(account.email, "MFA_ENROLLED", [account.password, account.secret, ...account.recoveryCodes]);
});

test("delivers the authenticator-replacement security notification", async ({ page }) => {
  const account = await registerAndEnroll(page, "Notification Replacement");
  await stepUp(page, account.password, account.secret);
  await page.getByRole("button", { name: "Replace authenticator" }).click();
  const replacement = (await page.locator("section").first().locator("code").textContent())!.trim();
  await page.getByLabel("New authenticator code").fill(totp(replacement));
  await page.getByRole("button", { name: "Activate replacement" }).click();
  await expect(page.getByRole("heading", { name: "Save these new recovery codes" })).toBeVisible();
  const codes = (await page.locator("pre").textContent())!.trim().split(/\s+/);
  await notification(account.email, "MFA_REPLACED", [account.password, account.secret, replacement, ...codes]);
});

test("delivers recovery-code-regeneration and invalidates the old set", async ({ browser, page }) => {
  const account = await registerAndEnroll(page, "Notification Recovery Codes");
  await stepUp(page, account.password, account.secret);
  await page.getByRole("button", { name: "Regenerate recovery codes" }).click();
  const codes = (await page.locator("pre").textContent())!.trim().split(/\s+/);
  expect(codes).toHaveLength(10);
  const login = await browser.newContext(), loginPage = await login.newPage();
  await loginPage.goto("/login");
  await loginPage.getByLabel("Email").fill(account.email);
  await loginPage.getByLabel("Password").fill(account.password);
  await loginPage.getByRole("button", { name: "Continue" }).click();
  await expect(loginPage.getByRole("heading", { name: "Two-factor verification" })).toBeVisible();
  const rejected = await loginPage.request.post(`${api}/auth/mfa/verify`, {
    headers: { origin, "content-type": "application/json" },
    data: { recoveryCode: account.recoveryCodes[0]! },
  });
  expect(rejected.status()).toBe(401);
  await login.close();
  await notification(account.email, "RECOVERY_CODES_REGENERATED", [account.password, account.secret, ...account.recoveryCodes, ...codes]);
});

test("delivers the completed-password-reset alert and preserves MFA", async ({ browser, page, request }) => {
  const account = await registerAndEnroll(page, "Notification Password Reset");
  const oldCookie = (await page.context().cookies(api)).find((cookie) => cookie.name === "clip_session")!;
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(account.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await page.goto(await actionLink(account.email, "Reset your password"));
  const nextPassword = "disposable notification reset password";
  await page.getByLabel("New password").fill(nextPassword);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("status")).toContainText("Password reset");
  expect((await request.get(`${api}/auth/me`, { headers: { cookie: `clip_session=${oldCookie.value}` } })).status()).toBe(401);
  const login = await browser.newContext(), loginPage = await login.newPage();
  await loginPage.goto("/login");
  await loginPage.getByLabel("Email").fill(account.email);
  await loginPage.getByLabel("Password").fill(nextPassword);
  await loginPage.getByRole("button", { name: "Continue" }).click();
  await expect(loginPage.getByRole("heading", { name: "Two-factor verification" })).toBeVisible();
  await login.close();
  await notification(account.email, "PASSWORD_RESET", [account.password, nextPassword, account.secret, ...account.recoveryCodes]);
});

test("delivers broad-session-revocation after revoking another authenticated context", async ({ browser, page }) => {
  const account = await registerAndEnroll(page, "Notification Sessions");
  const other = await browser.newContext(), otherPage = await other.newPage();
  await otherPage.goto("/login");
  await otherPage.getByLabel("Email").fill(account.email);
  await otherPage.getByLabel("Password").fill(account.password);
  await otherPage.getByRole("button", { name: "Continue" }).click();
  await otherPage.getByLabel("Six-digit code").fill(await waitForFreshTotp(account.secret));
  await otherPage.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(otherPage.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await stepUp(page, account.password, account.secret);
  await page.getByRole("button", { name: "Revoke other sessions" }).click();
  await expect.poll(async () => (await otherPage.request.get(`${api}/auth/me`)).status()).toBe(401);
  expect((await page.request.get(`${api}/auth/me`)).status()).toBe(200);
  await other.close();
  await notification(account.email, "SESSIONS_REVOKED", [account.password, account.secret, ...account.recoveryCodes]);
});

test("delivers trusted administrator MFA-recovery and revokes privileged sessions", async ({ page }) => {
  const marker = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `notification-admin-${marker}@example.test`, password = "disposable notification administrator password";
  operator("scripts/provision-admin.ts", { CLIPFORGE_ADMIN_EMAIL: email, CLIPFORGE_ADMIN_PASSWORD: password, CLIPFORGE_ADMIN_DISPLAY_NAME: "Notification Administrator" });
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  const factor = await enrollMfa(page);
  expect((await page.request.get(`${api}/admin`)).status()).toBe(200);
  operator("scripts/recover-admin-mfa.ts", { CLIPFORGE_ADMIN_EMAIL: email, CLIPFORGE_ADMIN_RECOVERY_CONFIRM: `RESET-MFA:${email}` });
  expect((await page.request.get(`${api}/admin`)).status()).toBe(401);
  await notification(email, "ADMIN_MFA_RECOVERY", [password, factor.secret, ...factor.recoveryCodes]);
});
