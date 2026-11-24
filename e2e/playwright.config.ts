import { defineConfig, devices } from '@playwright/test';

/**
 * Corre contra o Caddy (http://localhost:8080): a mesma origem para o site e a API, como
 * em produção. Assim os testes apanham o que só o browser decide (cookies, proxy).
 *
 * Pré-requisito: `pnpm infra:up`. O `pnpm dev` arranca sozinho se não estiver a correr.
 * (Quando houver o perfil `full` do Compose, a CI corre contra ele.)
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
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /rede\.spec\.ts/ },
    {
      // Testes que cortam a rede (param o Caddy): correm sozinhos, depois de todos os
      // outros, para não derrubarem as ligações dos testes em paralelo.
      name: 'rede',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /rede\.spec\.ts/,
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
