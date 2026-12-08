import { expect, test, type Browser, type BrowserContextOptions } from '@playwright/test';
import { expectNoSeriousA11yViolations, pairScreen, signedInPage } from './helpers.ts';

const KIOSK = { width: 1080, height: 1920 };

/*
 * ONE paired kiosk for the whole file: pairing has a per-IP limit (against guessing
 * codes), and a new screen per test would reach it quickly. The tests open new
 * contexts with the stored credential (the device cookie).
 */
test.describe.configure({ mode: 'serial' });
let kioskState: BrowserContextOptions['storageState'];
let revokeKiosk: () => Promise<void>;

test.beforeAll(async ({ browser }) => {
  const { screen, revoke } = await pairScreen(browser, 'kiosk', KIOSK);
  await expect(screen).toHaveURL(/\/kiosk$/);
  kioskState = await screen.context().storageState();
  revokeKiosk = revoke;
});
test.afterAll(async () => {
  await revokeKiosk();
});

async function openKiosk(browser: Browser) {
  const page = await (
    await browser.newContext({ viewport: KIOSK, storageState: kioskState })
  ).newPage();
  return page;
}

/**
 * The plan (§12) asks for this flow in five contexts at the same time: the kiosk orders
 * and picks "pay at the counter" → the counter takes cash and gives change → the station
 * cooks → assembly marks it ready → the status board shows the number → the counter hands it over.
 */
test('runs kiosk → counter → kitchen → status board → handover live', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;

  const kiosk = await openKiosk(browser);
  await kiosk.goto('/kiosk');

  const pos = await signedInPage(browser, 'caixa@demo.comanda');
  await pos.goto(`/pos?store=${storeId}`);
  const grill = await signedInPage(browser, 'cozinha@demo.comanda');
  const stations = await (await grill.request.get(`/api/stores/${storeId}/stations`)).json();
  const grillId: string = stations.items.find((s: { name: string }) => s.name === 'Grelhador').id;
  await grill.goto(`/kitchen?store=${storeId}&station=${grillId}`);
  const assembly = await signedInPage(browser, 'gerente@demo.comanda');
  await assembly.goto(`/kitchen?store=${storeId}&mode=assembly`);
  const board = await signedInPage(browser, 'gerente@demo.comanda');
  await board.goto(`/board?store=${storeId}`);
  for (const page of [pos, grill, assembly, board]) {
    await expect(page.getByText('Ligado em direto')).toBeVisible();
  }
  await expectNoSeriousA11yViolations(pos);

  // --- the kiosk, in English, take away, paying at the counter
  await expectNoSeriousA11yViolations(kiosk);
  await kiosk.getByRole('button', { name: 'English' }).click();
  await kiosk.getByRole('button', { name: 'Take away' }).click();
  await kiosk.getByRole('button', { name: /^Clássico/ }).click();
  await kiosk
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Add/ })
    .click();
  await expectNoSeriousA11yViolations(kiosk);
  await kiosk.getByRole('button', { name: 'Pay at the counter' }).click();
  await expect(kiosk.getByText('Please pay at the counter.', { exact: false })).toBeVisible();
  const number = ((await kiosk.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
  expect(number).toMatch(/^[A-Z]-\d{3}$/);

  // --- it appears at the counter without reloading; charged in cash, with change
  const awaiting = pos.getByRole('region', { name: /A aguardar pagamento/ });
  await awaiting.getByRole('button', { name: `Cobrar ${number}` }).click();
  const charge = pos.getByRole('dialog', { name: `Cobrar ${number}` });
  await charge.getByRole('radio', { name: 'Dinheiro' }).check();
  await charge.getByLabel('Valor entregue (€)').fill('20');
  await expect(charge.getByText(/^Troco: /)).toBeVisible();
  await expectNoSeriousA11yViolations(pos);
  await charge.getByRole('button', { name: 'Confirmar pagamento' }).click();
  await expect(charge.getByRole('status')).toContainText(`${number} pago.`);
  await expect(charge.getByRole('status')).toContainText('Troco:');
  await charge.getByRole('button', { name: 'Fechar' }).click();
  await expect(awaiting.getByRole('button', { name: `Cobrar ${number}` })).toHaveCount(0);

  // --- the kitchen cooks, assembly marks it ready, the board shows it
  await grill.getByRole('button', { name: `Começar ${number}` }).click();
  await grill.getByRole('button', { name: `Feito ${number}` }).click();
  // The daily number repeats on other days: the shared data may hold an unfinished "A-002"
  // from yesterday. This order's one is the enabled button.
  await assembly.getByRole('button', { name: `Marcar pronto ${number}`, disabled: false }).click();
  const readyList = board.getByRole('list', { name: 'Números prontos' });
  await expect(readyList.getByText(number, { exact: true })).toBeVisible();

  // --- the counter hands it over: it leaves the status board
  const ready = pos.getByRole('region', { name: /Prontos para entregar/ });
  await ready.getByRole('button', { name: `Entregar ${number}` }).click();
  await expect(readyList.getByText(number, { exact: true })).toHaveCount(0);

  for (const page of [pos, grill, assembly, board, kiosk]) await page.context().close();
});

test('records a counter order and charges it by card', async ({ browser, request }) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const pos = await signedInPage(browser, 'caixa@demo.comanda');
  await pos.goto(`/pos?store=${menu.store.id}`);
  await expect(pos.getByText('Ligado em direto')).toBeVisible();

  // Search: Enter opens the product with that name (there is also the "Menu Clássico").
  await pos.getByRole('searchbox', { name: 'Procurar produto' }).fill('clássico');
  await pos.getByRole('searchbox', { name: 'Procurar produto' }).press('Enter');
  await pos
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await pos.getByLabel('Nome do cliente (opcional)').fill('Rui');
  await pos.getByRole('button', { name: /^Registar e cobrar/ }).click();

  const charge = pos.getByRole('dialog', { name: /^Cobrar [A-Z]-\d{3}$/ });
  await charge.getByRole('radio', { name: 'Multibanco' }).check();
  await charge.getByRole('button', { name: 'Confirmar pagamento' }).click();
  await expect(charge.getByRole('status')).toContainText('pago.');
  await charge.getByRole('button', { name: 'Fechar' }).click();
  await pos.context().close();
});

test('asks "Ainda está aí?" at 60 s and clears the kiosk order at 75 s', async ({ browser }) => {
  const kiosk = await openKiosk(browser);
  // Playwright's clock: advances time instead of waiting 75 s.
  await kiosk.clock.install();
  await kiosk.goto('/kiosk');

  await kiosk.getByRole('button', { name: 'Português' }).click();
  await kiosk.getByRole('button', { name: 'Comer aqui' }).click();
  await kiosk.getByRole('button', { name: /^Clássico/ }).click();
  await kiosk
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await expect(kiosk.getByRole('button', { name: 'Menos um: Clássico' })).toBeVisible();

  await kiosk.clock.fastForward(61_000);
  const stillThere = kiosk.getByRole('dialog', { name: 'Ainda está aí?' });
  await expect(stillThere).toBeVisible();
  // Continuing restarts the countdown and keeps the order.
  await stillThere.getByRole('button', { name: 'Continuar o pedido' }).click();
  await expect(stillThere).toBeHidden();
  await expect(kiosk.getByRole('button', { name: 'Menos um: Clássico' })).toBeVisible();

  // No answer: at 75 s it goes back to the start, without the order.
  await kiosk.clock.fastForward(76_000);
  await expect(kiosk.getByRole('button', { name: 'Português' })).toBeVisible();
  await kiosk.getByRole('button', { name: 'Português' }).click();
  await kiosk.getByRole('button', { name: 'Comer aqui' }).click();
  await expect(kiosk.getByText('Toque num produto para o adicionar.')).toBeVisible();
  await kiosk.context().close();
});

test('shows the kiosk as "temporariamente indisponível" and refuses orders when offline', async ({
  browser,
}) => {
  const kiosk = await openKiosk(browser);
  await kiosk.goto('/kiosk');
  await kiosk.getByRole('button', { name: 'Português' }).click();
  await kiosk.getByRole('button', { name: 'Levar' }).click();
  await kiosk.getByRole('button', { name: /^Clássico/ }).click();
  await kiosk
    .getByRole('dialog', { name: 'Clássico' })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  const payHere = kiosk.getByRole('button', { name: 'Pagar aqui com cartão' });
  await expect(payHere).toBeEnabled();

  await kiosk.context().setOffline(true);
  // (Next has its own empty `alert` that announces page changes: filter it out.)
  const unavailable = kiosk
    .getByRole('alert')
    .filter({ hasText: 'Temporariamente indisponível. Peça na caixa, por favor.' });
  await expect(unavailable).toBeVisible();
  await expect(payHere).toBeDisabled();
  await expect(kiosk.getByRole('button', { name: 'Pagar na caixa' })).toBeDisabled();
  // The menu and the cart stay visible.
  await expect(kiosk.getByRole('button', { name: /^Clássico/ })).toBeVisible();
  await expectNoSeriousA11yViolations(kiosk);

  await kiosk.context().setOffline(false);
  // If the SSE connection also dropped, the browser only reconnects after a few seconds
  // (the EventSource `retry`), and the kiosk waits for it: hence the longer timeout.
  await expect(unavailable).toHaveCount(0, { timeout: 15_000 });
  await expect(payHere).toBeEnabled();
  await kiosk.context().close();
});
