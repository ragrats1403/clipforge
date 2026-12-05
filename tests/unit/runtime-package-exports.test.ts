import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('keeps the isolated-probe export when preparing the actual production package manifests', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clip-runtime-exports-'));
  try {
    await mkdir(join(root, 'scripts'));
    await writeFile(join(root, 'scripts/prepare-runtime-packages.mjs'), await readFile(new URL('../../scripts/prepare-runtime-packages.mjs', import.meta.url)));
    for (const name of ['ai-engine', 'caption-engine', 'config', 'database', 'queue', 'reframe-engine', 'shared', 'storage', 'video-engine']) {
      await mkdir(join(root, 'packages', name), { recursive: true });
      await writeFile(join(root, 'packages', name, 'package.json'), JSON.stringify({ name: '@clip/'+name, type: 'module', private: true }));
    }
    await promisify(execFile)(process.execPath, [join(root, 'scripts/prepare-runtime-packages.mjs')], { windowsHide: true });
    expect(JSON.parse(await readFile(join(root, 'packages/video-engine/package.json'), 'utf8')))
      .toMatchObject({ name: '@clip/video-engine', type: 'module', exports: { './isolated-probe': './dist/isolated-probe.js' } });
  } finally { await rm(root, { recursive: true, force: true }); }
});
