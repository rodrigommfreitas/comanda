import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } }); // telemóvel

async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

/** Do menu ao botão "Pagar": um Menu Clássico com salada e laranja, e um Clássico. */
async function fillCartAndCheckout(page: Page) {
  await page.goto('/demo/centro');

  await page.getByRole('button', { name: /^Menu Clássico/ }).click();
  const menuDialog = page.getByRole('dialog', { name: 'Menu Clássico' });
  const add = menuDialog.getByRole('button', { name: /^Adicionar/ });
  // Sem acompanhamento nem bebida, não se pode adicionar.
  await expect(add).toBeDisabled();
  await menuDialog.getByRole('radio', { name: /Salada da casa/ }).check();
  await menuDialog.getByRole('radio', { name: 'Laranja' }).check();
  await expect(add).toHaveText('Adicionar · 10,40 €');
  await add.click();
  await expect(menuDialog).toBeHidden();

  await page.getByRole('button', { name: /^Clássico/ }).click();
  await page
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Adicionar/ })
    .click();

  const cartBar = page.getByRole('link', { name: /Ver pedido/ });
  await expect(cartBar).toContainText('2 itens');
  await expect(cartBar).toContainText('16,90 €');
  await cartBar.click();

  await expect(page).toHaveURL(/\/demo\/centro\/checkout$/);
  await expectNoSeriousA11yViolations(page);
  await page.getByLabel('Nome').fill('Rita');
  await page.getByLabel('Email').fill('rita@exemplo.pt');
  await page.getByRole('radio', { name: 'Comer aqui' }).check();
  await page.getByRole('button', { name: 'Pagar 16,90 €' }).click();

  await expect(page).toHaveURL(/\/pay\//);
  await expect(page.getByText('16,90 €')).toBeVisible();
}

test('pedir online, pagar no fornecedor simulado e acompanhar o pedido', async ({ page }) => {
  await fillCartAndCheckout(page);
  await expectNoSeriousA11yViolations(page);
  await page.getByRole('button', { name: 'Aceitar pagamento' }).click();

  await expect(page).toHaveURL(/\/o\//);
  await expect(page.getByText(/^[A-Z]-\d{3}$/)).toBeVisible();
  // O estado vem do servidor, depois do webhook, e não da página de pagamento.
  await expect(page.getByRole('status')).toHaveText('Pago: vai entrar na cozinha');
  await expect(page.getByText('Comer aqui')).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  // O carrinho ficou vazio depois de criar o pedido.
  await page.goto('/demo/centro');
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toHaveCount(0);
});

test('recusar o pagamento deixa o pedido à espera de pagamento', async ({ page }) => {
  await fillCartAndCheckout(page);
  await page.getByRole('button', { name: 'Recusar' }).click();
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.getByRole('status')).toHaveText('À espera de pagamento');

  // Pode tentar outra vez a partir da página do pedido.
  await page.getByRole('button', { name: 'Pagar agora' }).click();
  await page.getByRole('button', { name: 'Aceitar pagamento' }).click();
  await expect(page).toHaveURL(/\/o\//);
  await expect(page.getByRole('status')).not.toHaveText('À espera de pagamento');
  await expect(page.getByRole('button', { name: 'Pagar agora' })).toHaveCount(0);
});

test('o pedido só se vê no browser em que foi feito', async ({ page, browser }) => {
  await fillCartAndCheckout(page);
  await page.getByRole('button', { name: 'Aceitar pagamento' }).click();
  await expect(page).toHaveURL(/\/o\//);

  const other = await browser.newContext();
  const stranger = await other.newPage();
  await stranger.goto(page.url());
  await expect(stranger.getByText('Pedido não encontrado')).toBeVisible();
  await other.close();
});
