import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * The core demo, with FOUR devices at the same time: the customer orders and pays, the
 * grill station cooks (keyboard only), assembly marks it ready and hands it over, and
 * the status board shows the number. All live (SSE), without reloading.
 */
test('follows an order to collection across four live screens', async ({ browser, request }) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;

  const grill = await signedInPage(browser, 'cozinha@demo.comanda');
  const stations = await (await grill.request.get(`/api/stores/${storeId}/stations`)).json();
  const grillId: string = stations.items.find((s: { name: string }) => s.name === 'Grelhador').id;
  await grill.goto(`/kitchen?store=${storeId}&station=${grillId}`);

  const assembly = await signedInPage(browser, 'gerente@demo.comanda');
  await assembly.goto(`/kitchen?store=${storeId}&mode=assembly`);

  const board = await signedInPage(browser, 'caixa@demo.comanda');
  await board.goto(`/board?store=${storeId}`);

  for (const screen of [grill, assembly, board]) {
    await expect(screen.getByText('Ligado em direto')).toBeVisible();
  }
  await expectNoSeriousA11yViolations(grill);
  await expectNoSeriousA11yViolations(board);

  // --- the customer, on the phone: Clássico (grill) and fries (ready stock)
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await phone.newPage();
  await customer.goto('/demo/centro');
  await customer.getByRole('button', { name: /^Clássico/ }).click();
  await customer
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await customer.getByRole('button', { name: /^Batata frita/ }).click();
  const fries = customer.getByRole('dialog', { name: 'Batata frita' });
  await fries.getByRole('radio', { name: 'Média' }).check();
  await fries.getByRole('button', { name: /^Adicionar/ }).click();
  await customer.getByRole('link', { name: /Ver pedido/ }).click();
  await customer.getByLabel('Nome').fill('Rita');
  await customer.getByLabel('Email').fill('rita@exemplo.pt');
  await customer.getByRole('button', { name: /^Pagar/ }).click();
  await customer.getByRole('button', { name: 'Aceitar pagamento' }).click();
  await expect(customer.getByRole('status')).toHaveText('Pago: vai entrar na cozinha');
  const number = (await customer.getByText(/^[A-Z]-\d{3}$/).textContent()) ?? '';

  // --- it reaches the grill and the status board without reloading
  const preparing = board.getByRole('list', { name: 'Números a preparar' });
  const readyList = board.getByRole('list', { name: 'Números prontos' });
  await expect(preparing.getByText(number, { exact: true })).toBeVisible();
  await expect(grill.getByRole('heading', { name: number, exact: true })).toBeVisible();

  // Assembly cannot mark it ready yet: the grill has not finished.
  const markReady = assembly.getByRole('button', { name: `Marcar pronto ${number}` });
  await expect(markReady).toBeDisabled();

  // --- the grill with the keyboard only: focus on the button and Enter (like a bump bar)
  await grill.getByRole('button', { name: `Começar ${number}` }).focus();
  await grill.keyboard.press('Enter');
  await expect(customer.getByRole('status')).toHaveText('Em preparação');
  await grill.getByRole('button', { name: `Feito ${number}` }).focus();
  await grill.keyboard.press('Enter');
  await expect(grill.getByRole('button', { name: `Desfazer ${number}` })).toBeVisible();

  // --- a montagem junta e marca pronto
  await expect(markReady).toBeEnabled();
  await markReady.click();
  await expect(readyList.getByText(number, { exact: true })).toBeVisible();
  await expect(preparing.getByText(number, { exact: true })).toHaveCount(0);
  await expect(customer.getByRole('status')).toHaveText('Pronto para levantar');
  await expect(grill.getByRole('heading', { name: number, exact: true })).toHaveCount(0);

  // --- the counter hands it over: it leaves the board
  await assembly.getByRole('button', { name: `Entregar ${number}` }).click();
  await expect(readyList.getByText(number, { exact: true })).toHaveCount(0);
  await expect(customer.getByRole('status')).toHaveText('Entregue');

  for (const page of [grill, assembly, board, customer]) await page.context().close();
});
