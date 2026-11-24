import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * O gerente convida uma caixa; a pessoa cria conta pela ligação, aceita e abre a caixa.
 * Depois o gerente remove-a, e a caixa que ela tem aberta desliga-se na hora.
 */
test('convidar, aceitar, trabalhar e ser removida (a ligação cai na hora)', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const suffix = randomUUID().slice(0, 8);
  const email = `caixa-${suffix}@exemplo.pt`;
  // Um nome único: os dados de demonstração são partilhados entre execuções.
  const name = `Caixa ${suffix}`;

  // --- o gerente convida
  const manager = await signedInPage(browser, 'gerente@demo.comanda', { width: 1280, height: 900 });
  await manager.getByRole('link', { name: 'Equipa de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Equipa', exact: true })).toBeVisible();
  await expectNoSeriousA11yViolations(manager);
  // Um gerente de loja só pode dar os papéis abaixo do seu.
  await expect(manager.getByLabel('Papel').locator('option')).toHaveText(['Caixa', 'Cozinha']);
  await manager.getByLabel('Email da pessoa').fill(email);
  await manager.getByLabel('Papel').selectOption({ label: 'Caixa' });
  await manager.getByRole('button', { name: 'Criar convite' }).click();
  const link = await manager.getByLabel('Ligação do convite').inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);

  // --- a pessoa abre a ligação, cria conta e aceita
  const person = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  await person.goto(link);
  await expect(person.getByText('como caixa', { exact: false })).toBeVisible();
  await expectNoSeriousA11yViolations(person);
  await person.getByRole('link', { name: 'crie uma conta' }).click();
  await person.getByLabel('Nome').fill(name);
  await person.getByLabel('Email').fill(email);
  await person.getByLabel('Palavra-passe').fill('palavra-passe-longa');
  await person.getByRole('button', { name: 'Criar conta' }).click();
  // Volta ao convite (o `?next=`) e aceita.
  await expect(person).toHaveURL(/\/invite\//);
  await person.getByRole('button', { name: 'Aceitar o convite' }).click();
  await expect(person).toHaveURL(/\/admin$/);
  await expect(person.getByText('Comanda Burgers Centro', { exact: false }).first()).toBeVisible();

  // --- trabalha na caixa, em direto
  await person.goto(`/pos?store=${storeId}`);
  await expect(person.getByText('Ligado em direto')).toBeVisible();

  // --- o gerente remove-a: a caixa desliga-se sem ninguém recarregar
  await manager.reload();
  await manager.getByRole('button', { name: `Remover ${name}` }).click();
  const confirm = manager.getByRole('dialog', { name: `Remover ${name}?` });
  await confirm.getByRole('button', { name: 'Remover' }).click();
  await expect(manager.getByRole('button', { name: `Remover ${name}` })).toHaveCount(0);
  // A ligação cai; o browser volta a tentar, e a abertura já não a autoriza.
  await expect(person.getByText('Sem acesso a este ecrã')).toBeVisible({ timeout: 10_000 });

  // --- e a auditoria da loja tem as três ações
  await manager.goto(`/admin/audit?store=${storeId}`);
  const log = manager.getByRole('list', { name: 'Registos de auditoria' });
  await expect(log).toContainText('Removeu alguém da equipa');
  await expect(log).toContainText('Entrou na equipa');
  await expect(log).toContainText('Convidou alguém para a equipa');

  await person.context().close();
  await manager.context().close();
});

test('terminar as outras sessões desliga o outro dispositivo', async ({ browser }) => {
  // Uma pessoa NOVA, com a sua organização e loja: terminar as sessões das contas de
  // demonstração desligaria os outros testes que correm em paralelo com elas.
  const email = `dona-${randomUUID()}@exemplo.pt`;
  const password = 'palavra-passe-longa';
  const tablet = await (await browser.newContext()).newPage();
  const registered = await tablet.request.post('/api/auth/register', {
    data: { email, password, name: 'Dona Sessões' },
  });
  expect(registered.status()).toBe(201);
  const slug = `sessoes-${randomUUID().slice(0, 8)}`;
  const org = await (
    await tablet.request.post('/api/orgs', { data: { name: 'Sessões', slug } })
  ).json();
  const store = await (
    await tablet.request.post(`/api/orgs/${org.id}/stores`, {
      data: { name: 'Loja', slug: 'loja' },
    })
  ).json();
  // O "tablet" fica com o ecrã de estado aberto.
  await tablet.goto(`/board?store=${store.id}`);
  await expect(tablet.getByText('Ligado em direto')).toBeVisible();

  // No "portátil", a mesma pessoa termina as outras sessões.
  const laptop = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  await laptop.goto('/login');
  await laptop.getByLabel('Email').fill(email);
  await laptop.getByLabel('Palavra-passe').fill(password);
  await laptop.getByRole('button', { name: 'Entrar' }).click();
  await laptop.getByRole('link', { name: 'As minhas sessões' }).click();
  await expect(laptop.getByRole('list', { name: 'Sessões abertas' })).toContainText('esta sessão');
  await expectNoSeriousA11yViolations(laptop);
  await laptop.getByRole('button', { name: /^Terminar todas as outras sessões/ }).click();

  // O tablet perde a sessão: a ligação cai, e já não volta a abrir.
  await expect(tablet.getByText('Sem acesso a este ecrã')).toBeVisible({ timeout: 10_000 });
  await tablet.context().close();
  await laptop.context().close();
});
