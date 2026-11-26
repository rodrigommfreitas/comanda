import { expect, test, type Page } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/** O "Vegetariano": nenhum outro teste o usa (os dados de demonstração são partilhados). */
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

test('política da cadeia: o gerente deixa de servir um produto, e o menu atualiza-se', async ({
  browser,
}) => {
  const owner = await signedInPage(browser, 'dono@demo.comanda');
  const manager = await signedInPage(browser, 'gerente@demo.comanda');
  const customer = await (await browser.newContext()).newPage();
  try {
    // Estado inicial garantido (não assumido): política desligada, produto servido.
    await setPolicy(owner, false);
    const ownerProducts = await productsOf(owner);
    await ownerProducts.getByLabel(PRODUCT).check();

    // Sem a política, o gerente vê a lista mas não a pode mudar. (Recarrega: a página
    // dele abriu antes de o dono repor a política.)
    await manager.reload();
    const products = await productsOf(manager);
    await expect(products).toContainText('A política da cadeia não deixa');
    await expect(products.getByLabel(PRODUCT)).toBeDisabled();

    // O dono liga a política; o gerente recarrega e desativa.
    await setPolicy(owner, true);
    await manager.reload();
    const enabled = await productsOf(manager);
    await expect(enabled.getByLabel(PRODUCT)).toBeEnabled();
    await expectNoSeriousA11yViolations(manager);

    await customer.goto('/demo/centro');
    await expect(customer.getByRole('button', { name: new RegExp(`^${PRODUCT}`) })).toBeVisible();
    await enabled.getByLabel(PRODUCT).uncheck();
    await expect(enabled.getByText('(não servido)')).toBeVisible();
    // O menu aberto recebe o aviso e tira-o, sem recarregar.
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
