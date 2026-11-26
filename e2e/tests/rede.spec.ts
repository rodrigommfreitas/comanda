import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, request as apiRequest, test } from '@playwright/test';
import { signedInPage } from './helpers.ts';

const COMPOSE_FILE = fileURLToPath(new URL('../../infra/docker-compose.yml', import.meta.url));
/** A API diretamente, sem o Caddy (que vai estar parado). */
const API_DIRECT = process.env.E2E_API_URL ?? 'http://localhost:3001';

/**
 * O Caddy que está a correr: `caddy` (desenvolvimento) ou `caddy-full` (tudo em Docker).
 * Lido uma vez, ANTES de o parar.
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

/** Para ou arranca o Caddy: corta (de verdade) as ligações SSE abertas por ele. */
function caddy(action: 'stop' | 'start') {
  execFileSync('docker', ['compose', '-f', COMPOSE_FILE, action, CADDY_SERVICE], {
    stdio: 'ignore',
  });
}

/**
 * A cozinha perde a ligação (o proxy cai); entretanto chega um pedido pago; o proxy
 * volta. O browser religa sozinho com `Last-Event-ID`, o servidor reenvia o que faltou, e
 * o pedido aparece sem recarregar a página.
 *
 * (O `setOffline` do Playwright não serve: não corta uma ligação SSE que já está aberta.)
 */
test('a cozinha perde a rede e, ao voltar, recebe o que faltou (Last-Event-ID)', async ({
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
  // As ligações ao fluxo e o Last-Event-ID que cada uma levou.
  const streamHeaders: (string | undefined)[] = [];
  // (`allHeaders()` e não `headers()`: este só tem os cabeçalhos "provisórios".)
  grill.on('request', (r) => {
    if (r.url().includes('/stream?')) {
      void r.allHeaders().then((h) => streamHeaders.push(h['last-event-id']));
    }
  });
  await grill.goto(`/kitchen?store=${storeId}&station=${grillId}`);
  await expect(grill.getByText('Ligado em direto')).toBeVisible();

  // Um primeiro pedido, ao vivo: dá ao browser um id para retomar. O cliente fala com a
  // API diretamente, para poder pedir enquanto o Caddy está parado.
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

  // --- o proxy cai: a ligação corta-se
  caddy('stop');
  let missed: { number: string };
  try {
    await expect(grill.getByText('Ligação perdida', { exact: false })).toBeVisible();
    missed = await pay();
  } finally {
    caddy('start');
  }

  // --- o proxy volta: o browser religa sozinho, com o último id que viu
  await expect(grill.getByText('Ligado em direto')).toBeVisible({ timeout: 20_000 });
  await expect(grill.getByRole('heading', { name: missed.number, exact: true })).toBeVisible();
  expect(streamHeaders[0]).toBeUndefined(); // a primeira ligação é nova
  expect(streamHeaders.at(-1)).toMatch(/^\d+$/); // a religação pediu a retoma

  // Arrumar: os dois pedidos ficam feitos (os dados de demonstração são partilhados).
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
