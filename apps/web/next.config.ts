import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/** In development without Caddy, Next itself forwards `/api` to the API (same origin). */
const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  // For the Docker image: `next build` gathers in `.next/standalone` only the files the
  // server uses (with a `server.js`), instead of the whole `node_modules`. In a monorepo,
  // tracing starts at the root, to find the `contract` and `ui` packages.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  // The monorepo packages export TypeScript without a build: Next compiles them.
  transpilePackages: ['@comanda/contract', '@comanda/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
