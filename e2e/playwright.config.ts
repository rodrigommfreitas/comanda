import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against Caddy (http://localhost:8080): the same origin for the site and the API, as
 * in production. That way the tests catch what only the browser decides (cookies, proxy).
 *
 * Prerequisite: `pnpm infra:up`. `pnpm dev` starts on its own if it is not running.
 * (With the Compose `full` profile, CI runs against it.)
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

/**
 * Recording the demo (`PW_TILE=1`): windows without a fixed viewport, so the page follows
 * the window size. A null viewport refuses the device's scale and mobile flags, so only its
 * user agent and browser are kept.
 */
const chrome = devices['Desktop Chrome'];
const DESKTOP =
  process.env.PW_TILE === '1'
    ? { userAgent: chrome.userAgent, defaultBrowserType: chrome.defaultBrowserType }
    : chrome;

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
    // For recording the demo, both off by default. `PW_SLOWMO=600` slows every action down
    // (ms), so a headed run can be followed by eye. `PW_ACTION_TIMEOUT=5000` makes an action
    // that never finds its element fail on that line, instead of the whole test timing out.
    launchOptions: { slowMo: Number(process.env.PW_SLOWMO ?? 0) },
    actionTimeout: Number(process.env.PW_ACTION_TIMEOUT ?? 0),
  },
  projects: [
    { name: 'desktop', use: DESKTOP, testIgnore: /network\.spec\.ts/ },
    {
      // Tests that cut the network (they stop Caddy): they run alone, after all the
      // others, so they do not drop the connections of tests running in parallel.
      name: 'network',
      use: DESKTOP,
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
