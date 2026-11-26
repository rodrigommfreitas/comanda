import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD } from './helpers.ts';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

/** Uma ligação SSE aberta pelo Caddy, com a instância que a atendeu e o texto recebido. */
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
  // Lê em segundo plano até a ligação ser fechada.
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
 * A prova do plano (§12): com DUAS instâncias da API atrás do Caddy, um evento criado numa
 * chega aos ecrãs ligados à outra (pelo Redis Pub/Sub).
 *
 * Abrem-se ligações até haver uma em cada instância (o Caddy reparte em round robin) e
 * faz-se UMA ação: o aviso tem de chegar às duas, e uma delas está necessariamente numa
 * instância diferente da que tratou a ação. Com `pnpm dev` (uma só instância) salta-se.
 */
test('um aviso criado numa instância chega às ligações da outra', async ({ request }) => {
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

    // A ação: a gerente esgota um produto (e repõe-o no fim, os dados são partilhados).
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
          message: `a ligação na ${stream.instance} não recebeu o aviso (ação na ${actionInstance})`,
        })
        .toContain(`"productId":"${productId}"`);
    }
    // Pelo menos uma das ligações estava noutra instância que não a da ação.
    expect([...instances].some((i) => i !== actionInstance)).toBe(true);
    await request.put(url, { data: { soldOut: false } });
  } finally {
    for (const s of streams) s.close();
  }
});
