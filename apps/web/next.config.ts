import type { NextConfig } from 'next';
const config: NextConfig = {
  devIndicators: false,
  // pnpm's standalone trace requires symlinks that native Windows/OneDrive may
  // forbid. Production containers build on Linux and retain standalone output.
  ...(process.platform === 'win32' ? {} : { output: 'standalone' as const }),
  productionBrowserSourceMaps: false,
};
export default config;
