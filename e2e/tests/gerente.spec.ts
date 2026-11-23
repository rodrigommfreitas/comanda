import { randomUUID } from 'node:crypto';
import { expect, test, type Browser } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/** Um pedido pago de um cliente (pela API, como o browser do cliente faria). */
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
 * O gerente resolve um pedido: devolve uma parte (faltou algo), depois anula-o. O pedido
 * sai da cozinha e do ecrã de estado em direto, e as duas ações ficam na auditoria.
 */
test('o gerente reembolsa e anula; a cozinha e o ecrã atualizam; fica na auditoria', async ({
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

  // --- o gerente, na lista de pedidos da loja
  const manager = await signedInPage(browser, 'gerente@demo.comanda', { width: 1280, height: 900 });
  await manager.getByRole('link', { name: 'Pedidos de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Pedidos da loja' })).toBeVisible();
  await expectNoSeriousA11yViolations(manager);
  // O número repete-se noutros dias; o deste pedido é o mais recente (o primeiro).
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

  // --- sai da cozinha e do ecrã de estado, sem recarregar
  await expect(grill.getByRole('heading', { name: order.number, exact: true })).toHaveCount(0);
  await expect(preparing.getByText(order.number, { exact: true })).toHaveCount(0);

  // --- e fica na auditoria da loja, com os motivos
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
