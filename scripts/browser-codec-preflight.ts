import {chromium} from '@playwright/test';
import {mkdir, writeFile} from 'node:fs/promises';
import {assertMediaCapabilities, inspectMediaCapabilities} from '../tests/e2e/browser-media.js';
async function main() {
const output = '.deploy-test-s2c1-browser-fix';
await mkdir(output, {recursive: true});
for (const channel of ['chrome', undefined] as const) {
  const browser = await chromium.launch(channel ? {channel} : {});
  try {
    const evidence = await inspectMediaCapabilities(browser);
    await writeFile(`${output}/codec-${channel ?? 'bundled'}.json`, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({channel: channel ?? 'bundled', ...evidence}));
    if (channel === 'chrome') assertMediaCapabilities(evidence);
  } finally {await browser.close();}
}

}
main().catch(error => {console.error(error); process.exitCode = 1;});
