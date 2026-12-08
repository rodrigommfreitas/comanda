import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * Pairing a status board WITHOUT a person logging in: the screen shows a code, the manager
 * approves it in the backoffice, and the screen switches to its mode by itself. Revoking drops it at once.
 */
test('pairs a status board and revokes it', async ({ browser }) => {
  const tv = await (
    await browser.newContext({ viewport: { width: 1920, height: 1080 } })
  ).newPage();
  await tv.goto('/pair');
  const code = tv.getByLabel(/^Código \d/);
  await expect(code).toBeVisible();
  await expectNoSeriousA11yViolations(tv);
  const userCode = ((await code.textContent()) ?? '').trim();
  expect(userCode).toMatch(/^\d{6}$/);

  const manager = await signedInPage(browser, 'dono@demo.comanda', { width: 1280, height: 900 });
  const devices = manager.locator('details', {
    has: manager.getByText('Dispositivos de Comanda Burgers Centro'),
  });
  await devices.getByText('Dispositivos de Comanda Burgers Centro').click();
  await devices.getByLabel('Código do ecrã').fill(userCode);
  await devices.getByLabel('Nome do ecrã').fill(`TV ${userCode}`);
  await devices.getByLabel('Tipo').selectOption('board');
  await devices.getByRole('button', { name: 'Emparelhar' }).click();
  // The manager sees the new screen in the list.
  await expect(devices.getByRole('list', { name: 'Dispositivos emparelhados' })).toContainText(
    `TV ${userCode}`,
  );

  // The screen receives the approval live, claims the credential and opens the status board.
  await expect(tv).toHaveURL(/\/board\?store=/);
  await expect(tv.getByText('Ligado em direto')).toBeVisible();
  await expect(tv.getByRole('heading', { name: 'Pronto para levantar' })).toBeVisible();
  // And there is no person session in this browser: only the device credential.
  expect((await tv.context().cookies()).map((c) => c.name)).not.toContain('comanda_session');

  // Revoking: the open connection drops and the screen loses access.
  await devices.getByRole('button', { name: `Revogar TV ${userCode}` }).click();
  await expect(tv.getByText('Sem acesso a este ecrã')).toBeVisible();

  await tv.context().close();
  await manager.context().close();
});

test('disables the product on the customer menu live when the kitchen marks it sold out', async ({
  browser,
}) => {
  const kitchen = await signedInPage(browser, 'gerente@demo.comanda');
  const menu = await (await kitchen.request.get('/api/menus/demo/centro')).json();
  await kitchen.goto(`/kitchen?store=${menu.store.id}&mode=assembly`);
  await expect(kitchen.getByText('Ligado em direto')).toBeVisible();
  await kitchen.getByText('Esgotar produtos').click();
  const toggle = kitchen.getByRole('checkbox', { name: /Nuggets/ });
  // The demo data is shared: the initial state is ensured, not assumed.
  await toggle.uncheck();

  const customer = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await customer.goto('/demo/centro');
  const nuggets = customer.getByRole('button', { name: /^Nuggets/ });
  await expect(nuggets).toBeEnabled();

  await toggle.check();

  // Without reloading: the `menu` channel notifies and the server menu is fetched again.
  await expect(nuggets).toBeDisabled();
  await expect(nuggets).toContainText('Esgotado');

  await toggle.uncheck();
  await expect(nuggets).toBeEnabled();
  await expect(nuggets).toContainText('4,50 €');

  await customer.context().close();
  await kitchen.context().close();
});
