import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations } from './helpers.ts';

const PHOTO = fileURLToPath(new URL('../fixtures/hamburguer.jpg', import.meta.url));

/**
 * From scratch to the customer menu, only through the editor: a NEW organization (the
 * demo data stays as it is), with a category, station, price list, a product with
 * options, an image and prices, and publishing. The customer sees the product with its image.
 */
test('takes a product with an image from the catalog editor to the customer menu', async ({
  browser,
}) => {
  const suffix = randomUUID().slice(0, 8);
  const slug = `cat-${suffix}`;
  const owner = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();

  // --- the organization and the store (through the API, in the SAME context: the cookie stays in the browser)
  const register = await owner.request.post('/api/auth/register', {
    data: {
      email: `dono-${suffix}@exemplo.pt`,
      password: 'palavra-passe-longa',
      name: 'Dono do teste',
    },
  });
  expect(register.status()).toBe(201);
  const org = await (
    await owner.request.post('/api/orgs', { data: { name: `Cadeia ${suffix}`, slug } })
  ).json();
  expect(
    (
      await owner.request.post(`/api/orgs/${org.id}/stores`, {
        data: { name: 'Loja do teste', slug: 'centro' },
      })
    ).status(),
  ).toBe(201);

  await owner.goto('/admin');
  await owner.getByRole('link', { name: `Catálogo de Cadeia ${suffix}` }).click();
  await expect(owner.getByRole('heading', { name: 'Catálogo', level: 1 })).toBeVisible();

  // --- categories, stations, price list and the store price list
  await owner.getByLabel('Nova categoria').fill('Hambúrgueres');
  await owner.getByRole('button', { name: 'Criar categoria' }).click();
  await expect(owner.getByLabel('Nome da categoria Hambúrgueres')).toBeVisible();

  await owner.getByText('Posições da cozinha').click();
  await owner.getByLabel('Nova posição').fill('Grelhador');
  await owner.getByRole('button', { name: 'Criar posição' }).click();
  await expect(owner.getByLabel('Nome da posição Grelhador')).toBeVisible();

  await owner.getByText('Tabelas de preços e lojas').click();
  await owner.getByLabel('Nova tabela de preços').fill('Base');
  await owner.getByRole('button', { name: 'Criar tabela' }).click();
  await expect(owner.getByLabel('Nome da tabela Base')).toBeVisible();
  await owner.getByLabel('Loja do teste').selectOption({ label: 'Base' });
  await expect(owner.getByLabel('Loja do teste')).toHaveValue(/.+/);

  await expectNoSeriousA11yViolations(owner);

  // --- a product with an option group
  await owner.getByRole('button', { name: 'Novo produto' }).click();
  const dialog = owner.getByRole('dialog', { name: 'Novo produto' });
  await dialog.getByLabel('Nome', { exact: true }).fill('Burger da Casa');
  await dialog.getByLabel('Descrição').fill('Pão brioche e carne maturada.');
  await dialog.getByLabel('Glúten').check();
  await dialog.getByRole('button', { name: 'Acrescentar grupo de opções' }).click();
  const group = dialog.getByRole('group', { name: 'Grupo 1' });
  await group.getByLabel('Nome do grupo').fill('Tamanho');
  await group.getByLabel('Opção 1').fill('Normal');
  await group.getByRole('button', { name: 'Acrescentar opção ao grupo 1' }).click();
  await group.getByLabel('Opção 2').fill('Grande');
  await dialog.getByRole('button', { name: 'Criar produto' }).click();
  // Once created, the SAME dialog becomes "Editar …" (for the image and the prices).
  const edit = owner.getByRole('dialog', { name: 'Editar Burger da Casa' });
  await expect(edit.getByRole('status').filter({ hasText: 'Produto criado' })).toBeVisible();

  // Publishing without prices: the server refuses and says what is missing.
  await edit.getByRole('button', { name: 'Fechar' }).click();
  await owner.getByRole('button', { name: 'Publicar o menu' }).click();
  await expect(owner.getByRole('alert').filter({ hasText: 'Há produtos sem preço' })).toContainText(
    '"Burger da Casa" sem preço na tabela "Base"',
  );

  // --- image and prices
  await owner.getByRole('button', { name: 'Editar Burger da Casa' }).click();
  await edit.getByLabel('Escolher foto de Burger da Casa').setInputFiles(PHOTO);
  await expect(edit.getByRole('img', { name: 'Pré-visualização da nova foto' })).toBeVisible();
  await edit.getByRole('button', { name: 'Guardar foto' }).click();
  await expect(edit.getByRole('status').filter({ hasText: 'Foto guardada' })).toBeVisible();

  await edit.getByLabel('Preço de Burger da Casa na tabela Base').fill('7,50');
  await edit.getByLabel('Preço de Tamanho: Normal na tabela Base').fill('0');
  await edit.getByLabel('Preço de Tamanho: Grande na tabela Base').fill('1,2');
  await edit.getByRole('button', { name: 'Guardar preços' }).click();
  await expect(edit.getByRole('status').filter({ hasText: 'Preços guardados' })).toBeVisible();
  await expectNoSeriousA11yViolations(owner);
  await edit.getByRole('button', { name: 'Fechar' }).click();

  await expect(owner.getByText('Base 7,50 €')).toBeVisible();
  await owner.getByRole('button', { name: 'Publicar o menu' }).click();
  await expect(owner.getByText('Publicado: 1 produtos')).toBeVisible();

  // --- the customer (another browser, no session) sees the product with the image and the price
  const customer = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await customer.goto(`/${slug}/centro`);
  const card = customer.getByRole('button', { name: /Burger da Casa/ });
  await expect(card).toContainText('7,50');
  const photo = card.locator('img');
  await expect(photo).toHaveAttribute(
    'srcset',
    /320\.webp 320w, .*640\.webp 640w, .*960\.webp 960w/,
  );
  // The image really loaded (from S3 storage, through the API).
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await card.click();
  await expect(customer.getByRole('dialog', { name: 'Burger da Casa' })).toContainText('Grande');
});
