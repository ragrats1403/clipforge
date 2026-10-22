import { expect, test } from "@playwright/test";
import { authenticateCreator } from "./mfa.js";

test("creator imports a direct video link through the durable pipeline across refresh", async ({
  page,
}) => {
  const identity=await authenticateCreator(page,"URL Import Creator"),query=new URLSearchParams({workspace:identity.workspaceId}).toString();
  const title = `URL import ${Date.now()}`;
  await page.goto(`/projects?${query}`);
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByLabel("Project title").fill(title);
  await page.getByRole("button", { name: "Create Project" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.getByRole("tab", { name: "Paste link" }).click();
  await page
    .getByLabel("Import from link")
    .fill("http://public.test:3215/video.mp4");
  await page.getByRole("button", { name: "Check link" }).click();
  await expect(page.getByRole("heading", { name: "Direct video detected" })).toBeVisible();
  const importResponse = page.waitForResponse((response) =>
    response.url().endsWith("/media/import-url"),
  );
  await page.getByRole("button", { name: "Import video" }).click();
  const response = await importResponse;
  expect(response.status(), await response.text()).toBe(201);
  await expect(
    page.getByText(
      /Checking link|Downloading video|Inspecting media|Preparing source/,
    ),
  ).toBeVisible();
  await page.reload();
  await expect
    .poll(async () => page.getByText(/Source status:/).textContent(), {
      timeout: 120_000,
    })
    .toContain("READY");
  await expect(
    page.getByRole("button", { name: "Process Video" }),
  ).toBeEnabled();
  await expect(
    page.getByText(/creator-journey\.mp4|imported-video|video/i).first(),
  ).toBeVisible();
});

test("Paste Link remains usable and overflow-free at Phase 3C target viewports", async ({
  page,
}, testInfo) => {
  const identity=await authenticateCreator(page,"Responsive URL Creator"),query=new URLSearchParams({workspace:identity.workspaceId}).toString();
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const title = `Responsive URL ${viewport.width} ${Date.now()}`;
    await page.goto(`/projects?${query}`);
    await page.getByRole("button", { name: "New project" }).first().click();
    await page.getByLabel("Project title").fill(title);
    await page.getByRole("button", { name: "Create Project" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    const pasteTab = page.getByRole("tab", { name: "Paste link" });
    await expect(pasteTab).toBeVisible();
    await pasteTab.click();
    await expect(pasteTab).toHaveAttribute("aria-selected", "true");
    const input = page.getByLabel("Import from link"),
      button = page.getByRole("button", { name: "Check link" });
    await expect(input).toBeVisible();
    await expect(button).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await input.fill("ftp://example.com/video.mp4");
    await button.click();
    await expect(page.getByText("Enter a valid HTTP or HTTPS video URL.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await input.fill("https://www.youtube.com/watch?v=invalid");
    await button.click();
    await expect(page.getByText(/Enter a valid YouTube video URL/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await input.fill(`http://public.test:3215/video.mp4?viewport=${viewport.width}`);
    await button.click();
    await expect(page.getByRole("heading", { name: "Direct video detected" })).toBeVisible();
    const importResponse = page.waitForResponse((response) =>
      response.url().endsWith("/media/import-url"),
    );
    await page.getByRole("button", { name: "Import video" }).click();
    const response = await importResponse;
    expect(response.status(), await response.text()).toBe(201);
    await expect(page.getByText(/Checking link|Downloading video|Inspecting media|Preparing source/)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`paste-link-${viewport.width}x${viewport.height}.png`), fullPage: true });
    await expect.poll(async () => page.getByText(/Source status:/).textContent(), { timeout: 120_000 }).toContain("READY");
    await expect(page.getByRole("button", { name: "Process Video" })).toBeEnabled();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
