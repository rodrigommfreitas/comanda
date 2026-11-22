import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Um MongoDB real (replica set de um nó) para toda a suíte, arrancado uma vez.
    globalSetup: ['test/helpers/global-setup.ts'],
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
