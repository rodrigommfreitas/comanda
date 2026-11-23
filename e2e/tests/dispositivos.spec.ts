import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * Emparelhar um ecrã de estado SEM login de pessoa: o ecrã mostra um código, o gerente
 * aprova-o no backoffice, e o ecrã vai sozinho para o seu modo. Revogar derruba-o já.
 */
test('emparelhar um ecrã de estado e revogá-lo', async ({ browser }) => {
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
  // O gerente vê o ecrã novo na lista.
  await expect(devices.getByRole('list', { name: 'Dispositivos emparelhados' })).toContainText(
    `TV ${userCode}`,
  );

  // O ecrã recebe a aprovação em direto, reclama a credencial e abre o ecrã de estado.
  await expect(tv).toHaveURL(/\/board\?store=/);
  await expect(tv.getByText('Ligado em direto')).toBeVisible();
  await expect(tv.getByRole('heading', { name: 'Pronto para levantar' })).toBeVisible();
  // E não há sessão de pessoa nenhuma neste browser: só a credencial do dispositivo.
  expect((await tv.context().cookies()).map((c) => c.name)).not.toContain('comanda_session');

  // Revogar: a ligação aberta cai e o ecrã deixa de ter acesso.
  await devices.getByRole('button', { name: `Revogar TV ${userCode}` }).click();
  await expect(tv.getByText('Sem acesso a este ecrã')).toBeVisible();

  await tv.context().close();
  await manager.context().close();
});

test('esgotar na cozinha desativa o produto no menu do cliente, em direto', async ({ browser }) => {
  const kitchen = await signedInPage(browser, 'gerente@demo.comanda');
  const menu = await (await kitchen.request.get('/api/menus/demo/centro')).json();
  await kitchen.goto(`/kitchen?store=${menu.store.id}&mode=assembly`);
  await expect(kitchen.getByText('Ligado em direto')).toBeVisible();
  await kitchen.getByText('Esgotar produtos').click();
  const toggle = kitchen.getByRole('checkbox', { name: /Nuggets/ });
  // Os dados de demonstração são partilhados: garante-se o estado inicial, não se assume.
  await toggle.uncheck();

  const customer = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await customer.goto('/demo/centro');
  const nuggets = customer.getByRole('button', { name: /^Nuggets/ });
  await expect(nuggets).toBeEnabled();

  await toggle.check();

  // Sem recarregar: o canal `menu` avisa e o menu do servidor é pedido de novo.
  await expect(nuggets).toBeDisabled();
  await expect(nuggets).toContainText('Esgotado');

  await toggle.uncheck();
  await expect(nuggets).toBeEnabled();
  await expect(nuggets).toContainText('4,50 €');

  await customer.context().close();
  await kitchen.context().close();
});
