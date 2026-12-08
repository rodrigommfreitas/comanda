import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD } from './helpers.ts';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

/** An SSE connection opened through Caddy, with the instance that served it and the text received. */
async function openStream(storeId: string) {
  const controller = new AbortController();
  const res = await fetch(`${BASE_URL}/api/stores/${storeId}/stream?channels=menu`, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  const instance = res.headers.get('x-comanda-instance') ?? '?';
  let received = '';
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  // Reads in the background until the connection is closed.
  void (async () => {
    try {
      for (;;) {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) return;
        received += decoder.decode(chunk.value, { stream: true });
      }
    } catch {
      // abortada no fim do teste
    }
  })();
  return { instance, received: () => received, close: () => controller.abort() };
}

/**
 * The plan's proof (§12): with TWO API instances behind Caddy, an event created on one
 * reaches the screens connected to the other (through Redis Pub/Sub).
 *
 * Connections are opened until there is one on each instance (Caddy round-robins) and
 * ONE action is taken: the notice must reach both, and one of them is necessarily on an
 * instance other than the one that handled the action. Skipped with `pnpm dev` (a single instance).
 */
test('delivers a notice created on one instance to the connections of the other', async ({
  request,
}) => {
  const menu = await (await request.get('/api/menus/demo/centro')).json();
  const storeId: string = menu.store.id;
  const productId: string = menu.categories.at(-1).products[0].id;

  const streams = [];
  for (let i = 0; i < 4 && new Set(streams.map((s) => s.instance)).size < 2; i++) {
    streams.push(await openStream(storeId));
  }
  const instances = new Set(streams.map((s) => s.instance));
  try {
    test.skip(instances.size < 2, 'Só com várias instâncias (perfil `full` do Compose)');

    // The action: the manager marks a product sold out (and restocks it at the end, the data is shared).
    const login = await request.post('/api/auth/login', {
      data: { email: 'gerente@demo.comanda', password: DEMO_PASSWORD },
    });
    expect(login.status()).toBe(200);
    const url = `/api/stores/${storeId}/availability/${productId}`;
    await request.put(url, { data: { soldOut: false } });
    const action = await request.put(url, { data: { soldOut: true } });
    expect(action.status()).toBe(200);
    const actionInstance = action.headers()['x-comanda-instance'];

    for (const stream of streams) {
      await expect
        .poll(stream.received, {
          message: `the connection on ${stream.instance} did not receive the notice (action on ${actionInstance})`,
        })
        .toContain(`"productId":"${productId}"`);
    }
    // At least one of the connections was on an instance other than the action's.
    expect([...instances].some((i) => i !== actionInstance)).toBe(true);
    await request.put(url, { data: { soldOut: false } });
  } finally {
    for (const s of streams) s.close();
  }
});
