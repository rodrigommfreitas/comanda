import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { expectNoSeriousA11yViolations } from './helpers.ts';

/** A NEW organization with a product published at 5.00 € (the demo data stays as it is). */
async function seedOrganization(request: APIRequestContext, suffix: string) {
  const ok = async (res: Promise<APIResponse>) => {
    const r = await res;
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await ok(
    request.post('/api/auth/register', {
      data: { email: `menu-${suffix}@exemplo.pt`, password: 'palavra-passe-longa', name: 'Dona' },
    }),
  );
  const org = await ok(
    request.post('/api/orgs', { data: { name: `Versões ${suffix}`, slug: `v-${suffix}` } }),
  );
  const base = `/api/orgs/${org.id}`;
  const store = await ok(
    request.post(`${base}/stores`, { data: { name: 'Loja', slug: 'centro' } }),
  );
  const category = await ok(request.post(`${base}/categories`, { data: { name: 'Bebidas' } }));
  const list = await ok(request.post(`${base}/price-lists`, { data: { name: 'Base' } }));
  await ok(request.put(`/api/stores/${store.id}/price-list`, { data: { priceListId: list.id } }));
  const product = await ok(
    request.post(`${base}/products`, {
      data: {
        categoryId: category.id,
        name: 'Limonada',
        allergens: [],
        productionMode: 'no_kitchen',
        optionGroups: [],
      },
    }),
  );
  const setPrice = (cents: number) =>
    ok(
      request.put(`${base}/products/${product.id}/prices`, {
        data: { prices: [{ priceListId: list.id, cents }], options: [] },
      }),
    );
  await setPrice(500);
  await ok(request.post(`${base}/menu-versions`, { data: {} }));
  return { orgId: org.id, slug: org.slug, base, setPrice };
}

/** Tomorrow at 06:00, local time (the test browser runs in the same time zone). */
function tomorrowAtSix(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T06:00`;
}

test('schedules, compares, previews, activates on time and restores a menu version', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const suffix = randomUUID().slice(0, 8);
  const owner = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  const { orgId, slug, base, setPrice } = await seedOrganization(owner.request, suffix);

  // The customer has the menu open (and keeps it so until the end: everything changes live).
  const customer = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await customer.goto(`/${slug}/centro`);
  const card = customer.getByRole('button', { name: /Limonada/ });
  await expect(card).toContainText('5,00');

  // --- the draft changes price: compare and preview, without the stores seeing anything
  await setPrice(600);
  await owner.goto(`/admin/catalog?org=${orgId}`);
  await owner.getByRole('button', { name: 'O que muda' }).click();
  const diff = owner.getByRole('region', { name: 'O que muda se publicar o rascunho' });
  await expect(diff.getByRole('row', { name: /Limonada Base 5,00 € 6,00 €/ })).toBeVisible();
  await expectNoSeriousA11yViolations(owner);

  await owner.getByRole('link', { name: 'Pré-visualizar o rascunho' }).click();
  await expect(owner.getByRole('note')).toContainText('rascunho');
  await expect(owner.getByText('6,00 €')).toBeVisible();
  await expectNoSeriousA11yViolations(owner);
  await owner.getByRole('link', { name: 'Voltar ao catálogo' }).click();
  await expect(card).toContainText('5,00');

  // --- schedule through the form (for tomorrow) and cancel
  await owner.getByLabel('Agendar').check();
  await owner.getByLabel('Data e hora de entrada em vigor').fill(tomorrowAtSix());
  await owner.getByRole('button', { name: 'Agendar a publicação' }).click();
  await expect(owner.getByRole('status').filter({ hasText: 'Agendada para' })).toBeVisible();
  const versions = owner.getByRole('list', { name: 'Versões publicadas' });
  await expect(versions.getByText(/Agendada para .* 06:00/)).toBeVisible();
  await versions.getByRole('button', { name: /^Cancelar o agendamento/ }).click();
  const confirm = owner.getByRole('dialog', { name: 'Cancelar o agendamento?' });
  await confirm.getByRole('button', { name: 'Cancelar o agendamento' }).click();
  await expect(versions.getByText('Cancelada')).toBeVisible();

  // --- a version scheduled 12 s from now: the worker activates it, and the customer's open
  // menu changes by itself (menu.published → reload), without anyone touching anything.
  const soon = new Date(Date.now() + 12_000).toISOString();
  const scheduled = await owner.request.post(`${base}/menu-versions`, {
    data: { effectiveFrom: soon },
  });
  expect(scheduled.status()).toBe(201);
  await expect(card).toContainText('5,00'); // not yet
  await expect(card).toContainText('6,00', { timeout: 40_000 });

  // --- restore the old version: the customer sees 5.00 € again
  await owner.reload();
  await versions.getByRole('button', { name: /^Repor/ }).click();
  await expect(owner.getByRole('status').filter({ hasText: 'Reposta' })).toBeVisible();
  await expect(card).toContainText('5,00');
  await expect(versions.getByText('reposta a partir de uma versão anterior')).toBeVisible();
});
