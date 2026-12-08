import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } }); // phone

test('shows each store the prices of its price list', async ({ page }) => {
  await page.goto('/demo/centro');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Comanda Burgers Centro');
  await expect(page.getByRole('button', { name: /^Clássico/ })).toContainText('6,50 €');

  await page.goto('/demo/aeroporto');
  await expect(page.getByRole('button', { name: /^Clássico/ })).toContainText('7,80 €');
});

test('opens the product detail in a dialog and computes the total', async ({ page }) => {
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

  // The native <dialog> closes with Esc and returns focus to the button that opened it.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('returns 404 for a store that does not exist', async ({ page }) => {
  const res = await page.goto('/demo/nao-existe');
  expect(res?.status()).toBe(404);
});
