import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  resolve: { alias: {
    '@clip/video-engine/isolated-media': `${root}packages/video-engine/src/isolated-media.ts`,
    '@clip/video-engine/isolated-probe': `${root}packages/video-engine/src/isolated-probe.ts`,
    '@clip/ai-engine': `${root}packages/ai-engine/src/index.ts`,
    '@clip/caption-engine': `${root}packages/caption-engine/src/index.ts`,
    '@clip/config': `${root}packages/config/src/index.ts`,
    '@clip/database': `${root}packages/database/src/index.ts`,
    '@clip/queue': `${root}packages/queue/src/index.ts`,
    '@clip/reframe-engine': `${root}packages/reframe-engine/src/index.ts`,
    '@clip/shared': `${root}packages/shared/src/index.ts`,
    '@clip/storage': `${root}packages/storage/src/index.ts`
    ,'@clip/video-engine': `${root}packages/video-engine/src/index.ts`
  } },
  test: { include: ['tests/**/*.test.ts', 'tests/**/*.spec.ts'], environment: 'node', setupFiles:['./tests/integration-resource-setup.ts'], testTimeout: 60000, hookTimeout: 60000, fileParallelism: false }
});
