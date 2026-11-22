import type { NextConfig } from 'next';

/** Em desenvolvimento sem o Caddy, o próprio Next encaminha `/api` para a API (mesma origem). */
const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  // Os pacotes do monorepo exportam TypeScript sem build: o Next compila-os.
  transpilePackages: ['@comanda/contract', '@comanda/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
