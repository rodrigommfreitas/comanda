import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against Caddy (http://localhost:8080): the same origin for the site and the API, as
 * in production. That way the tests catch what only the browser decides (cookies, proxy).
 *
 * Prerequisite: `pnpm infra:up`. `pnpm dev` starts on its own if it is not running.
 * (With the Compose `full` profile, CI runs against it.)
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /network\.spec\.ts/ },
    {
      // Tests that cut the network (they stop Caddy): they run alone, after all the
      // others, so they do not drop the connections of tests running in parallel.
      name: 'network',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /network\.spec\.ts/,
      dependencies: ['desktop'],
    },
  ],
  webServer: {
    command: 'pnpm dev',
    cwd: '..',
    url: `${BASE_URL}/api/ready`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
