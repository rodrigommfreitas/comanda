import { expect, test, type Page } from '@playwright/test';
import {
  contextOptions,
  expectNoSeriousA11yViolations,
  signedInPage,
  tileWindows,
} from './helpers.ts';

/** The "Vegetariano": no other test uses it (the demo data is shared). */
const PRODUCT = 'Vegetariano';

async function setPolicy(owner: Page, allowed: boolean) {
  const policy = owner.getByLabel('Os gerentes de Comanda Burgers podem desativar produtos');
  if (allowed) await policy.check();
  else await policy.uncheck();
  await expect(policy).toBeChecked({ checked: allowed });
}

async function productsOf(page: Page) {
  await page.getByText('Produtos de Comanda Burgers Centro').first().click();
  return page.getByRole('group', { name: 'Produtos servidos em Comanda Burgers Centro' }).first();
}

test('lets a manager stop serving a product under the chain policy, and the menu updates', async ({
  browser,
}) => {
  const owner = await signedInPage(browser, 'dono@demo.comanda');
  const manager = await signedInPage(browser, 'gerente@demo.comanda');
  const customer = await (await browser.newContext(contextOptions())).newPage();
  // Recording the demo: owner, manager and customer side by side (no-op otherwise).
  await tileWindows([owner, manager, customer]);
  try {
    // Initial state ensured (not assumed): policy off, product served.
    await setPolicy(owner, false);
    const ownerProducts = await productsOf(owner);
    await ownerProducts.getByLabel(PRODUCT).check();

    // Without the policy, the manager sees the list but cannot change it. (Reload: their
    // page opened before the owner reset the policy.)
    await manager.reload();
    const products = await productsOf(manager);
    await expect(products).toContainText('A política da cadeia não deixa');
    await expect(products.getByLabel(PRODUCT)).toBeDisabled();

    // The owner turns the policy on; the manager reloads and disables.
    await setPolicy(owner, true);
    await manager.reload();
    const enabled = await productsOf(manager);
    await expect(enabled.getByLabel(PRODUCT)).toBeEnabled();
    await expectNoSeriousA11yViolations(manager);

    await customer.goto('/demo/centro');
    await expect(customer.getByRole('button', { name: new RegExp(`^${PRODUCT}`) })).toBeVisible();
    await enabled.getByLabel(PRODUCT).uncheck();
    await expect(enabled.getByText('(não servido)')).toBeVisible();
    // The open menu receives the notice and removes it, without reloading.
    await expect(customer.getByRole('button', { name: new RegExp(`^${PRODUCT}`) })).toHaveCount(0);

    await enabled.getByLabel(PRODUCT).check();
    await expect(customer.getByRole('button', { name: new RegExp(`^${PRODUCT}`) })).toBeVisible();
  } finally {
    await setPolicy(owner, false);
    await owner.context().close();
    await manager.context().close();
    await customer.context().close();
  }
});
