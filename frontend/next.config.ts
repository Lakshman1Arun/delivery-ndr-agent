import type { NextConfig } from 'next';

const origin = process.env.BACKEND_URL?.trim().replace(/\/+$/, '');
const demoOnly = process.env.VERCEL === '1' && !origin;

const config: NextConfig = {
  ...(process.env.VERCEL ? {} : { output: 'standalone' as const }),
  // Speech Commands also supports Node file:// models. We only load HTTP assets.
  turbopack: { resolveAlias: { fs: { browser: './lib/browser-fs.ts' } } },
  env: { NEXT_PUBLIC_DEMO_ONLY: String(demoOnly) },
  async rewrites() {
    if (demoOnly) return [];
    const backend = origin || 'http://localhost:4000';
    return [{ source: '/api/:path*', destination: backend + '/api/:path*' }];
  },
};

export default config;
