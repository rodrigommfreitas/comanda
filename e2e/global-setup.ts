import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Os testes do menu usam a organização de demonstração ("demo"). O seed é idempotente:
 * cria o que faltar e não mexe no resto.
 */
export default function globalSetup() {
  execSync('pnpm seed', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'inherit',
  });
}
