import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

/**
 * The manager invites a cashier; the person signs up through the link, accepts and opens
 * the counter. Then the manager removes them, and their open counter disconnects at once.
 */
test('invites, accepts, works and is removed (the connection drops at once)', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const suffix = randomUUID().slice(0, 8);
  const email = `caixa-${suffix}@exemplo.pt`;
  // A unique name: the demo data is shared between runs.
  const name = `Caixa ${suffix}`;

  // --- o gerente convida
  const manager = await signedInPage(browser, 'gerente@demo.comanda', { width: 1280, height: 900 });
  await manager.getByRole('link', { name: 'Equipa de Comanda Burgers Centro' }).click();
  await expect(manager.getByRole('heading', { name: 'Equipa', exact: true })).toBeVisible();
  await expectNoSeriousA11yViolations(manager);
  // A store manager can only grant the roles below their own.
  await expect(manager.getByLabel('Papel').locator('option')).toHaveText(['Caixa', 'Cozinha']);
  await manager.getByLabel('Email da pessoa').fill(email);
  await manager.getByLabel('Papel').selectOption({ label: 'Caixa' });
  await manager.getByRole('button', { name: 'Criar convite' }).click();
  const link = await manager.getByLabel('Ligação do convite').inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);

  // --- the person opens the link, signs up and accepts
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
  // Back to the invite (the `?next=`) and accept.
  await expect(person).toHaveURL(/\/invite\//);
  await person.getByRole('button', { name: 'Aceitar o convite' }).click();
  await expect(person).toHaveURL(/\/admin$/);
  await expect(person.getByText('Comanda Burgers Centro', { exact: false }).first()).toBeVisible();

  // --- works at the counter, live
  await person.goto(`/pos?store=${storeId}`);
  await expect(person.getByText('Ligado em direto')).toBeVisible();

  // --- the manager removes them: the counter disconnects without anyone reloading
  await manager.reload();
  await manager.getByRole('button', { name: `Remover ${name}` }).click();
  const confirm = manager.getByRole('dialog', { name: `Remover ${name}?` });
  await confirm.getByRole('button', { name: 'Remover' }).click();
  await expect(manager.getByRole('button', { name: `Remover ${name}` })).toHaveCount(0);
  // The connection drops; the browser retries, and opening no longer authorizes it.
  await expect(person.getByText('Sem acesso a este ecrã')).toBeVisible({ timeout: 10_000 });

  // --- and the store audit log has the three actions
  await manager.goto(`/admin/audit?store=${storeId}`);
  const log = manager.getByRole('list', { name: 'Registos de auditoria' });
  await expect(log).toContainText('Removeu alguém da equipa');
  await expect(log).toContainText('Entrou na equipa');
  await expect(log).toContainText('Convidou alguém para a equipa');

  await person.context().close();
  await manager.context().close();
});

test('disconnects the other device when ending the other sessions', async ({ browser }) => {
  // A NEW person, with their own organization and store: ending the sessions of the demo
  // accounts would disconnect the other tests running in parallel with them.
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
  // The "tablet" keeps the status board open.
  await tablet.goto(`/board?store=${store.id}`);
  await expect(tablet.getByText('Ligado em direto')).toBeVisible();

  // On the "laptop", the same person ends the other sessions.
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

  // The tablet loses the session: the connection drops and never opens again.
  await expect(tablet.getByText('Sem acesso a este ecrã')).toBeVisible({ timeout: 10_000 });
  await tablet.context().close();
  await laptop.context().close();
});
