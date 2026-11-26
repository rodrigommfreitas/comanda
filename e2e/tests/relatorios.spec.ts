import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * Os números exatos testam-se na API (reports.test.ts, com pedidos conhecidos). Aqui,
 * com os dados de demonstração partilhados, testa-se o ecrã: o intervalo, o filtro por
 * loja, a tabela ao lado de cada gráfico, o CSV e quem vê o quê.
 */
test('a analista vê a cadeia, filtra por loja e exporta CSV', async ({ browser }) => {
  const analyst = await signedInPage(browser, 'analista@demo.comanda', {
    width: 1280,
    height: 900,
  });
  await analyst.getByRole('link', { name: 'Relatórios de Comanda Burgers' }).click();
  await expect(analyst.getByRole('heading', { name: 'Relatórios', level: 1 })).toBeVisible();
  await expect(analyst.getByRole('heading', { name: 'Por loja' })).toBeVisible();
  const byStore = analyst.getByRole('table', { name: 'Por loja' });
  await expect(byStore.getByRole('row')).toHaveCount(3); // cabeçalho + Centro + Aeroporto
  await expectNoSeriousA11yViolations(analyst);

  // Cada gráfico tem os mesmos números numa tabela.
  await analyst.getByText('Ver os números').first().click();
  await expect(
    analyst
      .getByRole('table', { name: 'Pedidos por hora (hora local de cada loja)' })
      .getByRole('row'),
  ).toHaveCount(25); // cabeçalho + 24 horas

  // Um intervalo à escolha, e só uma loja.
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

  // CSV: separador ";" e euros com vírgula, para o Excel em português.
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

test('o gerente vê os relatórios da sua loja, e não os da cadeia', async ({ browser }) => {
  const manager = await signedInPage(browser, 'gerente@demo.comanda', {
    width: 1280,
    height: 900,
  });
  await manager.getByRole('link', { name: 'Relatórios de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Por canal' })).toBeVisible();
  // Só uma loja: sem a tabela por loja nem o filtro.
  await expect(manager.getByRole('heading', { name: 'Por loja' })).toHaveCount(0);
  await expect(manager.getByRole('combobox', { name: 'Loja' })).toHaveCount(0);
  await expectNoSeriousA11yViolations(manager);

  // O endereço da cadeia, escrito à mão: o servidor recusa (403), e a página diz porquê.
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
