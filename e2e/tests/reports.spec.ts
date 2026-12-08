import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * The exact numbers are tested in the API (reports.test.ts, with known orders). Here,
 * with the shared demo data, the screen is tested: the range, the store filter, the
 * table next to each chart, the CSV, and who sees what.
 */
test('lets the analyst see the chain, filter by store and export CSV', async ({ browser }) => {
  const analyst = await signedInPage(browser, 'analista@demo.comanda', {
    width: 1280,
    height: 900,
  });
  await analyst.getByRole('link', { name: 'Relatórios de Comanda Burgers' }).click();
  await expect(analyst.getByRole('heading', { name: 'Relatórios', level: 1 })).toBeVisible();
  await expect(analyst.getByRole('heading', { name: 'Por loja' })).toBeVisible();
  const byStore = analyst.getByRole('table', { name: 'Por loja' });
  await expect(byStore.getByRole('row')).toHaveCount(3); // header + Centro + Aeroporto
  await expectNoSeriousA11yViolations(analyst);

  // Each chart has the same numbers in a table.
  await analyst.getByText('Ver os números').first().click();
  await expect(
    analyst
      .getByRole('table', { name: 'Pedidos por hora (hora local de cada loja)' })
      .getByRole('row'),
  ).toHaveCount(25); // header + 24 hours

  // A custom range, and a single store.
  await analyst.getByLabel('De', { exact: true }).fill('2026-01-01');
  await analyst.getByLabel('Até', { exact: true }).fill('2026-01-31');
  await analyst.getByRole('button', { name: 'Ver', exact: true }).click();
  await expect(
    analyst.getByRole('status').filter({ hasText: 'De 2026-01-01 a 2026-01-31' }),
  ).toBeVisible();
  await analyst
    .getByRole('combobox', { name: 'Loja' })
    .selectOption({ label: 'Comanda Burgers Aeroporto' });
  await expect(byStore.getByRole('row')).toHaveCount(2);
  await expect(byStore).toContainText('Comanda Burgers Aeroporto');

  // CSV: ";" separator and euros with a decimal comma, for Excel in Portuguese.
  const [download] = await Promise.all([
    analyst.waitForEvent('download'),
    analyst.getByRole('button', { name: 'Exportar CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('relatorio-2026-01-01-2026-01-31.csv');
  const csv = await readFile((await download.path()) ?? '', 'utf8');
  expect(csv).toContain('Loja;Pedidos;Bruto (€);Reembolsado (€);Líquido (€)');
  expect(csv).toContain('Comanda Burgers Aeroporto;');
  await analyst.context().close();
});

test('shows the manager their store reports, and not the chain ones', async ({ browser }) => {
  const manager = await signedInPage(browser, 'gerente@demo.comanda', {
    width: 1280,
    height: 900,
  });
  await manager.getByRole('link', { name: 'Relatórios de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Por canal' })).toBeVisible();
  // A single store: no per-store table and no filter.
  await expect(manager.getByRole('heading', { name: 'Por loja' })).toHaveCount(0);
  await expect(manager.getByRole('combobox', { name: 'Loja' })).toHaveCount(0);
  await expectNoSeriousA11yViolations(manager);

  // The chain address, typed by hand: the server refuses (403), and the page says why.
  const menu = await (await manager.request.get('/api/menus/demo/centro')).json();
  const orgs = await (await manager.request.get('/api/auth/me')).json();
  const orgId: string = orgs.stores[0].organizationId;
  expect(menu.store.id).toBeTruthy();
  await manager.goto(`/admin/reports?org=${orgId}`);
  await expect(
    manager.getByRole('alert').filter({ hasText: 'Sem permissão para esta ação' }),
  ).toBeVisible();
  await manager.context().close();
});
