import { expect, test, type Browser, type BrowserContextOptions } from '@playwright/test';
import { expectNoSeriousA11yViolations, pairScreen, signedInPage } from './helpers.ts';

const KIOSK = { width: 1080, height: 1920 };

/*
 * UM quiosque emparelhado para o ficheiro inteiro: emparelhar tem um limite por IP
 * (contra adivinhar códigos), e um ecrã novo por teste chegava lá depressa. Os testes
 * abrem contextos novos com a credencial guardada (o cookie do dispositivo).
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
 * O plano (§12) pede este fluxo em cinco contextos ao mesmo tempo: o quiosque pede e
 * escolhe "pagar na caixa" → a caixa recebe em dinheiro e dá o troco → a posição faz →
 * a montagem marca pronto → o ecrã de estado mostra o número → a caixa entrega.
 */
test('quiosque → caixa → cozinha → ecrã de estado → entrega, em direto', async ({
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

  // --- o quiosque, em inglês, para levar, a pagar na caixa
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

  // --- aparece na caixa sem recarregar; cobra-se em dinheiro, com troco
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

  // --- a cozinha prepara, a montagem marca pronto, o ecrã mostra
  await grill.getByRole('button', { name: `Começar ${number}` }).click();
  await grill.getByRole('button', { name: `Feito ${number}` }).click();
  // O número do dia repete-se noutros dias: nos dados partilhados pode haver um "A-002"
  // de ontem por acabar. O deste pedido é o que fica ativo.
  await assembly.getByRole('button', { name: `Marcar pronto ${number}`, disabled: false }).click();
  const readyList = board.getByRole('list', { name: 'Números prontos' });
  await expect(readyList.getByText(number, { exact: true })).toBeVisible();

  // --- a caixa entrega: sai do ecrã de estado
  const ready = pos.getByRole('region', { name: /Prontos para entregar/ });
  await ready.getByRole('button', { name: `Entregar ${number}` }).click();
  await expect(readyList.getByText(number, { exact: true })).toHaveCount(0);

  for (const page of [pos, grill, assembly, board, kiosk]) await page.context().close();
});

test('a caixa regista um pedido ao balcão e cobra-o com multibanco', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const pos = await signedInPage(browser, 'caixa@demo.comanda');
  await pos.goto(`/pos?store=${menu.store.id}`);
  await expect(pos.getByText('Ligado em direto')).toBeVisible();

  // A pesquisa: Enter abre o produto com esse nome (há também o "Menu Clássico").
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

test('o quiosque pergunta "Ainda está aí?" aos 60 s e apaga o pedido aos 75 s', async ({
  browser,
}) => {
  const kiosk = await openKiosk(browser);
  // O relógio do Playwright: avança o tempo em vez de esperar 75 s.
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
  // Continuar recomeça a contagem e mantém o pedido.
  await stillThere.getByRole('button', { name: 'Continuar o pedido' }).click();
  await expect(stillThere).toBeHidden();
  await expect(kiosk.getByRole('button', { name: 'Menos um: Clássico' })).toBeVisible();

  // Sem resposta: aos 75 s volta ao início, sem o pedido.
  await kiosk.clock.fastForward(76_000);
  await expect(kiosk.getByRole('button', { name: 'Português' })).toBeVisible();
  await kiosk.getByRole('button', { name: 'Português' }).click();
  await kiosk.getByRole('button', { name: 'Comer aqui' }).click();
  await expect(kiosk.getByText('Toque num produto para o adicionar.')).toBeVisible();
  await kiosk.context().close();
});

test('sem rede, o quiosque fica "temporariamente indisponível" e não aceita pedidos', async ({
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
  // (O Next tem um `alert` seu, vazio, que anuncia as mudanças de página: filtra-se.)
  const unavailable = kiosk
    .getByRole('alert')
    .filter({ hasText: 'Temporariamente indisponível. Peça na caixa, por favor.' });
  await expect(unavailable).toBeVisible();
  await expect(payHere).toBeDisabled();
  await expect(kiosk.getByRole('button', { name: 'Pagar na caixa' })).toBeDisabled();
  // O menu e o carrinho continuam à vista.
  await expect(kiosk.getByRole('button', { name: /^Clássico/ })).toBeVisible();
  await expectNoSeriousA11yViolations(kiosk);

  await kiosk.context().setOffline(false);
  // Se a ligação SSE também caiu, o browser só volta a ligar ao fim de uns segundos (o
  // `retry` do EventSource), e o quiosque espera por ela: daí o prazo maior.
  await expect(unavailable).toHaveCount(0, { timeout: 15_000 });
  await expect(payHere).toBeEnabled();
  await kiosk.context().close();
});
