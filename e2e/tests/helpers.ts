import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type Page } from '@playwright/test';

/** As contas do `pnpm seed` (palavra-passe de teste). */
export const DEMO_PASSWORD = 'comanda-demo';

export async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  // Com os elementos em falta, para se saber onde corrigir.
  expect(
    serious.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/** Um contexto de browser novo (um "dispositivo"), já com sessão de uma conta do seed. */
export async function signedInPage(
  browser: Browser,
  email: string,
  viewport = { width: 1920, height: 1080 },
) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Palavra-passe').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  return page;
}

/**
 * Emparelha um ecrã novo pelo caminho real: o ecrã mostra o código em `/pair`, e o dono
 * aprova-o no backoffice com o tipo pedido. Devolve o ecrã (já no seu modo) e a página
 * do dono, para o poder revogar no fim.
 */
export async function pairScreen(
  browser: Browser,
  kind: 'kiosk' | 'board',
  viewport: { width: number; height: number },
) {
  const screen = await (await browser.newContext({ viewport })).newPage();
  await screen.goto('/pair');
  const code = screen.getByLabel(/^Código \d/);
  await expect(code).toBeVisible();
  const userCode = ((await code.textContent()) ?? '').trim();

  const owner = await signedInPage(browser, 'dono@demo.comanda', { width: 1280, height: 900 });
  const devices = owner.locator('details', {
    has: owner.getByText('Dispositivos de Comanda Burgers Centro'),
  });
  await devices.getByText('Dispositivos de Comanda Burgers Centro').click();
  await devices.getByLabel('Código do ecrã').fill(userCode);
  const name = `${kind} ${userCode}`;
  await devices.getByLabel('Nome do ecrã').fill(name);
  await devices.getByLabel('Tipo').selectOption(kind);
  await devices.getByRole('button', { name: 'Emparelhar' }).click();

  const revoke = async () => {
    await devices.getByRole('button', { name: `Revogar ${name}` }).click();
    await owner.context().close();
    await screen.context().close();
  };
  return { screen, revoke };
}
