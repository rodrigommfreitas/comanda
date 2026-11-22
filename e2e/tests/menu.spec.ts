import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } }); // telemóvel

test('cada loja mostra os preços da sua tabela', async ({ page }) => {
  await page.goto('/demo/centro');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Comanda Burgers Centro');
  await expect(page.getByRole('button', { name: /^Clássico/ })).toContainText('6,50 €');

  await page.goto('/demo/aeroporto');
  await expect(page.getByRole('button', { name: /^Clássico/ })).toContainText('7,80 €');
});

test('o detalhe do produto abre num dialog e calcula o total', async ({ page }) => {
  await page.goto('/demo/centro');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);

  const opener = page.getByRole('button', { name: /^Menu Clássico/ });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Menu Clássico' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Total: 9,90 €');

  await dialog.getByRole('radio', { name: /Salada da casa/ }).check();
  await expect(dialog).toContainText('Total: 10,40 €');
  await dialog.getByRole('spinbutton', { name: 'Quantidade' }).fill('2');
  await expect(dialog).toContainText('Total: 20,80 €');

  // O <dialog> nativo fecha com Esc e devolve o foco ao botão que o abriu.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('uma loja que não existe dá 404', async ({ page }) => {
  const res = await page.goto('/demo/nao-existe');
  expect(res?.status()).toBe(404);
});
