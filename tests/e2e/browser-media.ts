import type { Browser } from '@playwright/test';

export interface CodecEvidence {
  version: string;
  executable: string;
  mime: Record<string, string>;
  capabilities: Record<string, boolean>;
}
export function assertMediaCapabilities(evidence: CodecEvidence): void {
  const missing = ['video', 'audio', 'combined'].filter(key =>
    !evidence.mime[key] || evidence.capabilities[key] !== true);
  if (missing.length) throw new Error(`BROWSER_CODEC_UNSUPPORTED: ${missing.join(', ')}; ${evidence.version}; ${evidence.executable}. Select installed Chrome explicitly; no fallback or download is permitted.`);
}
export async function inspectMediaCapabilities(browser: Browser): Promise<CodecEvidence> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route('http://localhost/codec-preflight', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Codec preflight</title>'}));
    await page.goto('http://localhost/codec-preflight');
    const session = await context.newCDPSession(page);
    const command = await session.send('Browser.getBrowserCommandLine');
    const result = await page.evaluate(async () => {
      const video = {contentType: 'video/mp4; codecs="avc1.640028"', width: 1080, height: 1920, bitrate: 1800000, framerate: 24};
      const audio = {contentType: 'audio/mp4; codecs="mp4a.40.2"', channels: '1', bitrate: 128000, samplerate: 48000};
      const element = document.createElement('video');
      const mime = {
        video: element.canPlayType(video.contentType), audio: element.canPlayType(audio.contentType),
        combined: element.canPlayType('video/mp4; codecs="avc1.640028, mp4a.40.2"')
      };
      const capabilities: Record<string, boolean> = {};
      for (const [key, config] of Object.entries({video: {video}, audio: {audio}, combined: {video, audio}})) {
        capabilities[key] = !!navigator.mediaCapabilities && (await navigator.mediaCapabilities.decodingInfo({type: 'file', ...config})).supported;
      }
      return {mime, capabilities};
    });
    return {version: browser.version(), executable: command.arguments[0], ...result};
  } finally { await context.close(); }
}
