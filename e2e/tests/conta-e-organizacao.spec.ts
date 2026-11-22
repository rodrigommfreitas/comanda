import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Sem violações graves de acessibilidade (WCAG A/AA) na página atual. */
async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test('registar, criar organização e loja, sair', async ({ page, context }) => {
  const id = randomUUID().slice(0, 8);
  const email = `e2e-${id}@teste.comanda`;

  await page.goto('/register');
  await expectNoSeriousA11yViolations(page);
  await page.getByLabel('Nome').fill('Pessoa E2E');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Palavra-passe').fill('palavra-passe-e2e');
  await page.getByRole('button', { name: 'Criar conta' }).click();

  // O registo abre a sessão e segue para o backoffice.
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText(`Sessão de Pessoa E2E (${email})`)).toBeVisible();

  // O cookie de sessão existe e o JavaScript da página não o consegue ler.
  const session = (await context.cookies()).find((c) => c.name === 'comanda_session');
  expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  expect(await page.evaluate(() => document.cookie)).not.toContain('comanda_session');

  // O <summary> abre o <details>; o botão de submeter tem o mesmo texto.
  await page.locator('summary', { hasText: 'Criar organização' }).click();
  await page.getByLabel('Nome', { exact: true }).fill(`Cadeia ${id}`);
  await page.getByLabel('Endereço', { exact: true }).fill(`cadeia-${id}`);
  await page.getByRole('button', { name: 'Criar organização' }).click();

  const org = page.getByRole('article', { name: new RegExp(`Cadeia ${id}`) });
  await expect(org).toBeVisible();
  await expect(org.getByText('Sem lojas.')).toBeVisible();

  await org.locator('summary', { hasText: 'Criar loja' }).click();
  await org.getByLabel('Nome da loja').fill('Loja da Praça');
  await org.getByLabel('Endereço da loja').fill('praca');
  await org.getByRole('button', { name: 'Criar loja' }).click();
  await expect(org.getByRole('list', { name: `Lojas de Cadeia ${id}` })).toContainText(
    'Loja da Praça',
  );
  await expectNoSeriousA11yViolations(page);

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/admin');
  await expect(page.getByText('Precisa de entrar')).toBeVisible();
});

test('palavra-passe errada mostra o erro numa região live', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('ninguem@teste.comanda');
  await page.getByLabel('Palavra-passe').fill('errada-errada');
  await page.getByRole('button', { name: 'Entrar' }).click();
  // O Next tem a sua própria região `alert` (anúncio de rotas), fora do <main>.
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Email ou palavra-passe incorretos',
  );
});
