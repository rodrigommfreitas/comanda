import { expect, test, type Page } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

test.use({ viewport: { width: 390, height: 844 } }); // telemóvel

/** Espera que o Service Worker controle a página (o `clients.claim()` no `activate`). */
async function waitForServiceWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
    );
  });
}

test('o menu online abre sem rede (cópia do Service Worker) e não deixa encomendar', async ({
  page,
  context,
}) => {
  await page.goto('/demo/centro');
  await waitForServiceWorker(page);
  // Esta navegação já passa pelo Service Worker: rede primeiro, e fica guardada.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Comanda Burgers Centro' })).toBeVisible();
  const cached = await page.evaluate(async () =>
    (await (await caches.open('comanda-pages-v1')).keys()).map((r) => new URL(r.url).pathname),
  );
  expect(cached).toContain('/demo/centro');

  // A rede cai com a página aberta: o aviso aparece e o carrinho não leva ao checkout.
  await page.getByRole('button', { name: /^Nuggets/ }).click();
  await page
    .getByRole('dialog', { name: /^Nuggets/ })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/^Sem ligação\. O menu pode estar desatualizado/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toHaveCount(0);
  await expectNoSeriousA11yViolations(page);

  // Recarregar sem rede: o HTML vem da cópia (o menu é renderizado no servidor).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Comanda Burgers Centro' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hambúrgueres' })).toBeVisible();

  // Uma página nunca aberta neste aparelho: a página "sem ligação" do Service Worker.
  await page.goto('/demo/aeroporto');
  await expect(page.getByRole('heading', { name: 'Sem ligação' })).toBeVisible();

  // A rede volta: tudo como antes.
  await context.setOffline(false);
  await page.goto('/demo/centro');
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toBeVisible();
});

test('aviso "pronto" com a página escondida, pelo Service Worker', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ['notifications'],
  });
  // O que o browser mostraria fica registado aqui; e a página "está escondida" (outro
  // separador), que é quando o aviso faz falta. O Chromium sem janela (headless) responde
  // sempre "denied", mesmo com a permissão dada: a permissão também se simula.
  await context.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    const shown: { title: string; tag?: string; url?: unknown }[] = [];
    Object.defineProperty(window, '__notifications', { value: shown });
    ServiceWorkerRegistration.prototype.showNotification = async function (title, options) {
      shown.push({ title, tag: options?.tag, url: options?.data?.url });
    };
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
  });
  const page = await context.newPage();

  await page.goto('/demo/centro');
  await waitForServiceWorker(page);
  await page.getByRole('button', { name: /^Nuggets/ }).click();
  await page
    .getByRole('dialog', { name: /^Nuggets/ })
    .getByRole('button', { name: /^Adicionar/ })
    .click();
  await page.getByRole('link', { name: /Ver pedido/ }).click();
  await page.getByLabel('Nome').fill('Rui');
  await page.getByLabel('Email').fill('rui@exemplo.pt');
  await page.getByRole('button', { name: /^Pagar/ }).click();
  await page.getByRole('button', { name: 'Aceitar pagamento' }).click();
  await expect(page).toHaveURL(/\/o\//);
  const orderId = new URL(page.url()).pathname.split('/')[2];
  const number = ((await page.getByText(/^[A-Z]-\d{3}$/).textContent()) ?? '').trim();

  // Com a permissão já dada, a página diz que os avisos estão ligados (sem botão).
  await expect(page.getByText(/Os avisos estão ligados/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Avisar-me quando estiver pronto' })).toHaveCount(
    0,
  );
  const notifications = () =>
    page.evaluate(() => Reflect.get(window, '__notifications') as { title: string }[]);
  expect(await notifications()).toEqual([]);

  // Sem nada "por pedido" (nuggets de stock), o gerente marca logo pronto.
  const manager = await signedInPage(browser, 'gerente@demo.comanda');
  const ready = await manager.request.post(`/api/orders/${orderId}/transitions`, {
    data: { action: 'ready' },
  });
  expect(ready.status(), await ready.text()).toBe(200);

  await expect(page.getByRole('status').filter({ hasText: 'Pronto' })).toBeVisible();
  await expect
    .poll(notifications)
    .toEqual([
      { title: `O pedido ${number} está pronto`, tag: `order:/o/${orderId}`, url: `/o/${orderId}` },
    ]);
  await manager.context().close();
  await context.close();
});
