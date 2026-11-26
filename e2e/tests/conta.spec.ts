import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations } from './helpers.ts';

/**
 * Uma pessoa NOVA (o teste apaga a conta no fim): pede com a conta, vê o pedido no
 * histórico, repete-o, acompanha-o noutro aparelho, e apaga a conta.
 */
test('conta de cliente: histórico, repetir, outro aparelho e apagar a conta', async ({
  browser,
}) => {
  const email = `cliente-${randomUUID().slice(0, 8)}@exemplo.pt`;
  const password = 'palavra-passe-do-cliente';
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const registered = await page.request.post('/api/auth/register', {
    data: { email, password, name: 'Marta' },
  });
  expect(registered.status()).toBe(201);

  // --- pedir com a conta: o checkout já vem preenchido
  await page.goto('/demo/centro');
  await expect(page.getByRole('link', { name: 'Os meus pedidos' })).toBeVisible();
  await page.getByRole('button', { name: /^Nuggets/ }).click();
  await page
    .getByRole('dialog', { name: /^Nuggets/ })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await page.getByRole('link', { name: /Ver pedido/ }).click();
  await expect(page.getByText('Este pedido fica no histórico da sua conta.')).toBeVisible();
  await expect(page.getByLabel('Nome')).toHaveValue('Marta');
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await page.getByRole('button', { name: 'Aceitar pagamento' }).click();
  await expect(page).toHaveURL(/\/o\//);
  const orderUrl = page.url();
  const number = ((await page.getByText(/^[A-Z]-\d{3}$/).textContent()) ?? '').trim();

  // --- o histórico, e "Repetir": o mesmo no carrinho da loja
  await page.goto('/account');
  const orders = page.getByRole('list', { name: 'Os meus pedidos' });
  const card = orders.getByRole('article', { name: new RegExp(`^${number} · `) });
  await expect(card).toContainText('1 × Nuggets (6)');
  await expectNoSeriousA11yViolations(page);
  await card.getByRole('button', { name: `Repetir o pedido ${number}` }).click();
  await expect(card.getByRole('status')).toContainText('Juntámos 1 item ao carrinho');
  await card.getByRole('link', { name: /^Ir para o menu de/ }).click();
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toContainText('1 item');

  // --- outro aparelho: entra com a conta e acompanha o pedido sem o cookie do pedido
  const other = await browser.newContext();
  const phone = await other.newPage();
  const login = await phone.request.post('/api/auth/login', { data: { email, password } });
  expect(login.status()).toBe(200);
  await phone.goto(orderUrl);
  await expect(phone.getByText(number, { exact: true })).toBeVisible();

  // --- apagar a conta: as sessões dos dois aparelhos terminam
  await page.goto('/account');
  await page.getByText('Apagar a minha conta').click();
  await page.getByLabel('Palavra-passe').fill('errada');
  await page.getByRole('button', { name: 'Apagar a conta para sempre' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'A palavra-passe não está certa' }),
  ).toBeVisible();
  await page.getByLabel('Palavra-passe').fill(password);
  await page.getByRole('button', { name: 'Apagar a conta para sempre' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'A sua conta foi apagada' }),
  ).toBeVisible();
  expect((await phone.request.get('/api/auth/me')).status()).toBe(401);
  await phone.goto(orderUrl);
  await expect(phone.getByText('Pedido não encontrado')).toBeVisible();
  await other.close();
  await context.close();
});
