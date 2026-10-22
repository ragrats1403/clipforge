import { expect, test } from "@playwright/test";
import { authenticateCreator } from "./mfa.js";

test.setTimeout(180_000);

async function createProject(page: import("@playwright/test").Page, title: string,query:string) {
  await page.goto(`/projects?${query}`);
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project title").fill(title);
  await page.getByRole("button", { name: "Create Project" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.getByRole("tab", { name: "Paste link" }).click();
  await expect(page.getByRole("tab", { name: "Paste link" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Import from link")).toBeVisible();
}

test("social links are resolved without creating imports or downloading media", async ({ page }) => {
  const identity=await authenticateCreator(page,"Social Provider Creator"),query=new URLSearchParams({workspace:identity.workspaceId}).toString();await createProject(page, `Provider resolution ${Date.now()}`,query);
  const input = page.getByLabel("Import from link");

  await input.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Check link" }).click();
  await expect(page.getByRole("heading", { name: "YouTube link detected" })).toBeVisible();
  await expect(page.getByText(/can't be imported directly/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Preview" })).toBeVisible();

  await input.fill("https://www.tiktok.com/@creator/video/7312345678901234567");
  await page.getByRole("button", { name: "Check link" }).click();
  await expect(page.getByRole("heading", { name: "TikTok link detected" })).toBeVisible();
  await expect(page.getByText(/Upload the original file/)).toBeVisible();
  await page.getByRole("button", { name: "Upload original" }).click();
  await expect(page.getByRole("tab", { name: "Upload file" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Upload your source video")).toBeVisible();
});

test("unsupported webpages remain clear and provider cards are responsive", async ({ page }, testInfo) => {
  const identity=await authenticateCreator(page,"Responsive Provider Creator"),query=new URLSearchParams({workspace:identity.workspaceId}).toString();
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await createProject(page, `Provider ${viewport.width} ${Date.now()}`,query);
    const input = page.getByLabel("Import from link");
    await input.fill("https://example.com/watch/something");
    await page.getByRole("button", { name: "Check link" }).click();
    await expect(page.getByRole("heading", { name: "Unsupported webpage" })).toBeVisible();
    await expect(page.getByText("This link type is not supported.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`provider-${viewport.width}x${viewport.height}.png`), fullPage: true });
  }
});
