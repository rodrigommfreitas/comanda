import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * The menu tests use the demo organization ("demo"). The seed is idempotent: it creates
 * whatever is missing and leaves the rest alone.
 */
export default function globalSetup() {
  execSync('pnpm seed', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'inherit',
  });
}
