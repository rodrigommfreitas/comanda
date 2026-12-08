import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, request as apiRequest, test } from '@playwright/test';
import { signedInPage } from './helpers.ts';

const COMPOSE_FILE = fileURLToPath(new URL('../../infra/docker-compose.yml', import.meta.url));
/** The API directly, without Caddy (which will be stopped). */
const API_DIRECT = process.env.E2E_API_URL ?? 'http://localhost:3001';

/**
 * The running Caddy: `caddy` (development) or `caddy-full` (everything in Docker).
 * Read once, BEFORE stopping it.
 */
const CADDY_SERVICE = execFileSync(
  'docker',
  [
    'compose',
    '-f',
    COMPOSE_FILE,
    '--profile',
    'dev',
    '--profile',
    'full',
    'ps',
    '--services',
    '--status',
    'running',
  ],
  { encoding: 'utf8' },
)
  .split('\n')
  .includes('caddy-full')
  ? 'caddy-full'
  : 'caddy';

/** Stops or starts Caddy: really cuts the SSE connections it holds open. */
function caddy(action: 'stop' | 'start') {
  execFileSync('docker', ['compose', '-f', COMPOSE_FILE, action, CADDY_SERVICE], {
    stdio: 'ignore',
  });
}

/**
 * The kitchen loses the connection (the proxy goes down); meanwhile a paid order arrives;
 * the proxy comes back. The browser reconnects on its own with `Last-Event-ID`, the server
 * resends what was missed, and the order appears without reloading the page.
 *
 * (Playwright's `setOffline` does not work: it does not cut an SSE connection that is already open.)
 */
test('delivers what the kitchen missed when the network comes back (Last-Event-ID)', async ({
  browser,
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const classic = menu.categories
    .flatMap((c: { products: { id: string; name: string; priceCents: number }[] }) => c.products)
    .find((p: { name: string }) => p.name === 'Clássico');

  const grill = await signedInPage(browser, 'cozinha@demo.comanda');
  const stations = await (await grill.request.get(`/api/stores/${storeId}/stations`)).json();
  const grillId: string = stations.items.find((s: { name: string }) => s.name === 'Grelhador').id;
  // The stream connections and the Last-Event-ID each one sent.
  const streamHeaders: (string | undefined)[] = [];
  // (`allHeaders()` and not `headers()`: the latter only has the "provisional" headers.)
  grill.on('request', (r) => {
    if (r.url().includes('/stream?')) {
      void r.allHeaders().then((h) => streamHeaders.push(h['last-event-id']));
    }
  });
  await grill.goto(`/kitchen?store=${storeId}&station=${grillId}`);
  await expect(grill.getByText('Ligado em direto')).toBeVisible();

  // A first order, live: gives the browser an id to resume from. The customer talks to the
  // API directly, so it can order while Caddy is stopped.
  const customer = await apiRequest.newContext({ baseURL: API_DIRECT });
  const pay = async () => {
    const created = await customer.post(`/api/stores/${storeId}/orders`, {
      headers: { 'idempotency-key': randomUUID() },
      data: {
        items: [{ productId: classic.id, optionIds: [], quantity: 1 }],
        fulfillment: 'take_away',
        customer: { name: 'Retoma', email: 'retoma@exemplo.pt' },
        expectedTotalCents: classic.priceCents,
      },
    });
    const order = await created.json();
    const payment = await (await customer.post(`/api/orders/${order.id}/payments`)).json();
    await customer.post(`/api/fake-provider/intents/${payment.intentId}/decision`, {
      data: { outcome: 'approve' },
    });
    return order as { number: string };
  };
  const first = await pay();
  await expect(grill.getByRole('heading', { name: first.number, exact: true })).toBeVisible();

  // --- the proxy goes down: the connection is cut
  caddy('stop');
  let missed: { number: string };
  try {
    await expect(grill.getByText('Ligação perdida', { exact: false })).toBeVisible();
    missed = await pay();
  } finally {
    caddy('start');
  }

  // --- the proxy comes back: the browser reconnects on its own, with the last id it saw
  await expect(grill.getByText('Ligado em direto')).toBeVisible({ timeout: 20_000 });
  await expect(grill.getByRole('heading', { name: missed.number, exact: true })).toBeVisible();
  expect(streamHeaders[0]).toBeUndefined(); // the first connection is new
  expect(streamHeaders.at(-1)).toMatch(/^\d+$/); // the reconnection asked to resume

  // Cleanup: both orders end up done (the demo data is shared).
  for (const n of [first.number, missed.number]) {
    await grill
      .getByRole('button', { name: `Começar ${n}` })
      .first()
      .click();
    await grill
      .getByRole('button', { name: `Feito ${n}` })
      .first()
      .click();
  }
  await customer.dispose();
  await grill.context().close();
});
