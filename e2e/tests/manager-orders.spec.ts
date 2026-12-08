import { randomUUID } from 'node:crypto';
import { expect, test, type Browser } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/** A customer's paid order (through the API, as the customer's browser would do). */
async function paidOrder(browser: Browser, storeId: string, productId: string, total: number) {
  const customer = await browser.newContext();
  const created = await customer.request.post(`/api/stores/${storeId}/orders`, {
    headers: { 'idempotency-key': randomUUID() },
    data: {
      items: [{ productId, optionIds: [], quantity: 1 }],
      fulfillment: 'take_away',
      customer: { name: 'Teste', email: 'teste@exemplo.pt' },
      expectedTotalCents: total,
    },
  });
  expect(created.status()).toBe(201);
  const order = await created.json();
  const payment = await (await customer.request.post(`/api/orders/${order.id}/payments`)).json();
  await customer.request.post(`/api/fake-provider/intents/${payment.intentId}/decision`, {
    data: { outcome: 'approve' },
  });
  await customer.close();
  return order as { id: string; number: string };
}

/**
 * The manager resolves an order: refunds part of it (something was missing), then cancels
 * it. The order leaves the kitchen and the board live, and both actions are in the audit log.
 */
test('lets the manager refund and cancel, updating kitchen and board, with an audit trail', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const classic = menu.categories
    .flatMap((c: { products: { id: string; name: string; priceCents: number }[] }) => c.products)
    .find((p: { name: string }) => p.name === 'Clássico');

  const grill = await signedInPage(browser, 'cozinha@demo.comanda');
  const stations = await (await grill.request.get(`/api/stores/${storeId}/stations`)).json();
  const grillId: string = stations.items.find((s: { name: string }) => s.name === 'Grelhador').id;
  await grill.goto(`/kitchen?store=${storeId}&station=${grillId}`);
  const board = await signedInPage(browser, 'caixa@demo.comanda');
  await board.goto(`/board?store=${storeId}`);
  for (const page of [grill, board]) await expect(page.getByText('Ligado em direto')).toBeVisible();

  const order = await paidOrder(browser, storeId, classic.id, classic.priceCents);
  const preparing = board.getByRole('list', { name: 'Números a preparar' });
  await expect(preparing.getByText(order.number, { exact: true })).toBeVisible();
  await expect(grill.getByRole('heading', { name: order.number, exact: true })).toBeVisible();

  // --- the manager, in the store order list
  const manager = await signedInPage(browser, 'gerente@demo.comanda', { width: 1280, height: 900 });
  await manager.getByRole('link', { name: 'Pedidos de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Pedidos da loja' })).toBeVisible();
  await expectNoSeriousA11yViolations(manager);
  // The number repeats on other days; this order's is the most recent (the first).
  await manager
    .getByRole('button', { name: `Ver ${order.number}` })
    .first()
    .click();
  const dialog = manager.getByRole('dialog', { name: `Pedido ${order.number}` });
  await expect(dialog).toBeVisible();
  await expectNoSeriousA11yViolations(manager);

  await dialog.getByLabel('Valor a devolver (€)').fill('1');
  await dialog.getByLabel('Motivo do reembolso').fill('Faltou o molho');
  await dialog.getByRole('button', { name: 'Reembolsar' }).click();
  await expect(dialog.getByText('devolvido 1,00 €', { exact: false })).toBeVisible();

  await dialog.getByLabel('Motivo da anulação').fill('Cliente desistiu');
  await dialog.getByRole('button', { name: `Anular ${order.number}` }).click();
  await expect(dialog.getByText('Motivo da anulação: Cliente desistiu')).toBeVisible();

  // --- it leaves the kitchen and the status board, without reloading
  await expect(grill.getByRole('heading', { name: order.number, exact: true })).toHaveCount(0);
  await expect(preparing.getByText(order.number, { exact: true })).toHaveCount(0);

  // --- and it is in the store audit log, with the reasons
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await manager.goto('/admin');
  await manager.getByRole('link', { name: 'Auditoria de Comanda Burgers Centro' }).click();
  const log = manager.getByRole('list', { name: 'Registos de auditoria' });
  const cancelEntry = log.getByRole('listitem').filter({ hasText: 'Anulou um pedido' }).first();
  await expect(cancelEntry).toContainText(order.number);
  await expect(cancelEntry).toContainText('Motivo: Cliente desistiu');
  await expect(
    log.getByRole('listitem').filter({ hasText: 'Reembolsou um pedido' }).first(),
  ).toContainText('Motivo: Faltou o molho');
  await expectNoSeriousA11yViolations(manager);

  for (const page of [grill, board, manager]) await page.context().close();
});
