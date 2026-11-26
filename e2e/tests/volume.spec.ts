import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

type MenuProduct = {
  id: string;
  name: string;
  priceCents: number;
  optionGroups: { options: { id: string; priceCents: number }[] }[];
};

/**
 * A vista de volume da fritadeira (stock pronto): um pedido pago com batatas aumenta o
 * número em direto, sem recarregar. Outros testes também pedem batatas ao mesmo tempo
 * (os dados são partilhados): conta-se "pelo menos mais 2", e não um valor exato.
 */
test('vista de volume: as batatas pagas aparecem na fritadeira em direto', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const fries: MenuProduct = menu.categories
    .flatMap((c: { products: MenuProduct[] }) => c.products)
    .find((p: MenuProduct) => p.name === 'Batata frita');

  const kitchen = await signedInPage(browser, 'cozinha@demo.comanda');
  await kitchen.goto(`/kitchen?store=${storeId}`);
  await kitchen.getByRole('link', { name: 'Volume: Fritadeira' }).click();
  await expect(kitchen.getByRole('heading', { name: 'Volume · Fritadeira' })).toBeVisible();
  await expect(kitchen.getByText('Ligado em direto')).toBeVisible();

  const card = kitchen.getByRole('listitem').filter({ hasText: 'Batata frita' });
  // O número grande do cartão: "12 nos últimos 10 min".
  const recent = async () => {
    if ((await card.count()) === 0) return 0;
    const text = (await card.textContent()) ?? '';
    return Number(/(\d+)\s*nos últimos/.exec(text)?.[1] ?? '0');
  };
  const before = await recent();

  // Um cliente pede 2 batatas (tamanho pequeno) e paga no fornecedor simulado.
  const customer = await browser.newContext();
  const small = fries.optionGroups[0]?.options[0];
  const created = await customer.request.post(`/api/stores/${storeId}/orders`, {
    headers: { 'idempotency-key': randomUUID() },
    data: {
      items: [{ productId: fries.id, optionIds: small ? [small.id] : [], quantity: 2 }],
      fulfillment: 'take_away',
      customer: { name: 'Teste', email: 'teste@exemplo.pt' },
      expectedTotalCents: 2 * (fries.priceCents + (small?.priceCents ?? 0)),
    },
  });
  expect(created.status()).toBe(201);
  const order = await created.json();
  const payment = await (await customer.request.post(`/api/orders/${order.id}/payments`)).json();
  await customer.request.post(`/api/fake-provider/intents/${payment.intentId}/decision`, {
    data: { outcome: 'approve' },
  });
  await customer.close();

  await expect
    .poll(recent, { message: 'batatas nos últimos 10 minutos' })
    .toBeGreaterThanOrEqual(before + 2);
  await expectNoSeriousA11yViolations(kitchen);
  await kitchen.context().close();
});
