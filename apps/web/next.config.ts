import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/** Em desenvolvimento sem o Caddy, o próprio Next encaminha `/api` para a API (mesma origem). */
const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  // Para a imagem Docker: `next build` junta em `.next/standalone` só os ficheiros que o
  // servidor usa (com um `server.js`), em vez de todo o `node_modules`. Num monorepo, o
  // rastreio começa na raiz, para encontrar os pacotes `contract` e `ui`.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  // Os pacotes do monorepo exportam TypeScript sem build: o Next compila-os.
  transpilePackages: ['@comanda/contract', '@comanda/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
