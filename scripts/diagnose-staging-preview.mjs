import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const state = JSON.parse(await readFile('.deploy-test-3f1/real-ai-run.json', 'utf8'));
for (const channel of [undefined, 'msedge']) {
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
    const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState: '.deploy-test-3f1/real-ai-session.json' }), page = await context.newPage();
    const responses = [];
    page.on('response', r => { const u = new URL(r.url()); if (u.pathname.includes('/storage/') || u.pathname.includes('/clip-local-staging-3f1/')) responses.push({ path: u.pathname, status: r.status(), type: r.headers()['content-type'] }); });
    await page.goto(`https://localhost:8443/projects/${state.projectId}?workspace=92f701cf-e6ed-4cf6-890f-5683aeda0c5f`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.getByRole('button', { name: 'Preview clip 1', exact: true }).click({ timeout: 15000 });
    const video = page.getByLabel('Final enhanced clip preview');
    const support = await video.evaluate(el => { const v = el; return { h264: v.canPlayType('video/mp4; codecs="avc1.640028"'), aac: v.canPlayType('audio/mp4; codecs="mp4a.40.2"'), error: v.error?.code, ready: v.readyState }; });
    let playback;
    try { await video.evaluate(async v => { v.muted = true; await v.play(); }); playback = 'started'; } catch (error) { playback = error.name; }
    console.log(JSON.stringify({ channel: channel ?? 'bundled-chromium', support, playback, responses }));
  } catch (error) { console.log(JSON.stringify({ channel: channel ?? 'bundled-chromium', errorName: error.name })); }
  finally { await browser?.close(); }
}
