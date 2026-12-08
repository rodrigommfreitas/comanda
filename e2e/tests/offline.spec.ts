import { expect, test, type Page } from '@playwright/test';
import { expectNoSeriousA11yViolations, signedInPage } from './helpers.ts';

test.use({ viewport: { width: 390, height: 844 } }); // phone

/** Waits for the Service Worker to control the page (`clients.claim()` in `activate`). */
async function waitForServiceWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
    );
  });
}

test('opens the online menu offline (Service Worker copy) and does not allow ordering', async ({
  page,
  context,
}) => {
  await page.goto('/demo/centro');
  await waitForServiceWorker(page);
  // This navigation already goes through the Service Worker: network first, and it is cached.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Comanda Burgers Centro' })).toBeVisible();
  const cached = await page.evaluate(async () =>
    (await (await caches.open('comanda-pages-v1')).keys()).map((r) => new URL(r.url).pathname),
  );
  expect(cached).toContain('/demo/centro');

  // The network drops with the page open: the notice appears and the cart does not lead to checkout.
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

  // Reloading offline: the HTML comes from the copy (the menu is server-rendered).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Comanda Burgers Centro' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hambúrgueres' })).toBeVisible();

  // A page never opened on this device: the Service Worker "offline" page.
  await page.goto('/demo/aeroporto');
  await expect(page.getByRole('heading', { name: 'Sem ligação' })).toBeVisible();

  // The network comes back: everything as before.
  await context.setOffline(false);
  await page.goto('/demo/centro');
  await expect(page.getByRole('link', { name: /Ver pedido/ })).toBeVisible();
});

test('shows the "ready" notification through the Service Worker while the page is hidden', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ['notifications'],
  });
  // What the browser would show is recorded here; and the page "is hidden" (another
  // tab), which is when the notification matters. Headless Chromium always answers
  // "denied", even with the permission granted: the permission is faked too.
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

  // With the permission already granted, the page says notifications are on (no button).
  await expect(page.getByText(/Os avisos estão ligados/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Avisar-me quando estiver pronto' })).toHaveCount(
    0,
  );
  const notifications = () =>
    page.evaluate(() => Reflect.get(window, '__notifications') as { title: string }[]);
  expect(await notifications()).toEqual([]);

  // With nothing "made to order" (stock nuggets), the manager marks it ready right away.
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
