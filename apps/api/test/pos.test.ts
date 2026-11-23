import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { pairDevice, type PairedDevice } from './helpers/devices.ts';
import { orderBody, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';

/** O total do produto do seed, sem extras. */
const TOTAL = 750;

describe('caixa e quiosque: canal, fila e pagamento ao balcão', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let other: SeededOrg;
  let kitchen: LoggedIn;
  let kiosk: PairedDevice;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Caixa');
    other = await seedOrg(ctx.app, ctx.modules, 'Outra');
    kitchen = await registerUser(ctx.app, 'Cozinha');
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: org.orgId, storeId: org.storeId },
      kitchen.userId,
      'kitchen',
    );
    kiosk = await pairDevice(ctx.app, org.owner, org.storeId, 'kiosk');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const body = (overrides: object = {}) => orderBody(org.catalog, overrides);
  const atCounter = (headers: Record<string, string>, payload: object = body()) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/pos/orders`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload,
    });
  const publicOrder = (headers: Record<string, string>, payload: object) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload,
    });
  const pay = (orderId: string, headers: Record<string, string>, payload: object) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/counter-payments`,
      headers,
      payload,
    });
  const queues = () =>
    ctx.app.inject({
      method: 'GET',
      url: `/api/stores/${org.storeId}/pos`,
      headers: org.cashier.headers,
    });

  describe('o canal vem de quem pede, nunca do corpo', () => {
    it('a caixa regista um pedido `pos`, sem cookie do pedido e com 10 min para pagar', async () => {
      const res = await atCounter(org.cashier.headers, body({ customer: undefined }));
      expect(res.statusCode, res.body).toBe(201);
      const order = res.json();
      expect(order.channel).toBe('pos');
      expect(order.customerName).toBe('');
      expect(res.cookies.find((c) => c.name === 'comanda_order')).toBeUndefined();
      const window = Date.parse(order.expiresAt) - Date.parse(order.createdAt);
      // `createdAt` é do Mongoose, alguns milissegundos depois do relógio do serviço.
      expect(Math.abs(window - 10 * 60 * 1000)).toBeLessThan(1000);
    });

    it('o quiosque emparelhado cria um pedido `kiosk`, sem nome nem email', async () => {
      const res = await publicOrder(
        kiosk.headers,
        body({ customer: undefined, payAtCounter: true }),
      );
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().channel).toBe('kiosk');
      expect(res.json().payAtCounter).toBe(true);
      // O cookie do pedido existe (para "pagar aqui"), mas dura pouco.
      const cookie = res.cookies.find((c) => c.name === 'comanda_order');
      expect(cookie?.maxAge).toBe(30 * 60);
    });

    it('um convidado faz um pedido `online`, que exige o email', async () => {
      const ok = await publicOrder({}, body());
      expect(ok.json().channel).toBe('online');
      const noEmail = await publicOrder({}, body({ customer: { name: 'Ana' } }));
      expect(noEmail.statusCode).toBe(400);
    });

    it('"pagar na caixa" só existe no quiosque', async () => {
      expect((await publicOrder({}, body({ payAtCounter: true }))).statusCode).toBe(400);
      expect((await atCounter(org.cashier.headers, body({ payAtCounter: true }))).statusCode).toBe(
        400,
      );
    });

    it('um ecrã que não é quiosque não pede (403); um de outra loja não vê a loja (404)', async () => {
      const board = await publicOrder(org.device.headers, body());
      expect(board.statusCode).toBe(403);
      const foreign = await publicOrder(other.device.headers, body());
      expect(foreign.statusCode).toBe(404);
    });

    it('a rota da caixa: sem sessão 401, quiosque 403, sem papel 404, cozinha 403', async () => {
      expect((await atCounter({})).statusCode).toBe(401);
      // O quiosque tem `order:create`, mas a caixa é de pessoas.
      expect((await atCounter(kiosk.headers)).statusCode).toBe(403);
      const stranger = await registerUser(ctx.app, 'Cliente');
      expect((await atCounter(stranger.headers)).statusCode).toBe(404);
      expect((await atCounter(kitchen.headers)).statusCode).toBe(403);
    });
  });

  describe('as filas da caixa', () => {
    it('a aguardar: os da caixa e os do quiosque com "pagar na caixa"; nunca os online', async () => {
      const pos = (await atCounter(org.cashier.headers)).json();
      const counterKiosk = (
        await publicOrder(kiosk.headers, body({ customer: undefined, payAtCounter: true }))
      ).json();
      const hereKiosk = (await publicOrder(kiosk.headers, body({ customer: undefined }))).json();
      const online = (await publicOrder({}, body())).json();

      const res = await queues();
      expect(res.statusCode).toBe(200);
      const ids = res.json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(ids).toEqual(expect.arrayContaining([pos.id, counterKiosk.id]));
      expect(ids).not.toContain(hereKiosk.id);
      expect(ids).not.toContain(online.id);
    });

    it('a cozinha não vê as filas da caixa (403)', async () => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/stores/${org.storeId}/pos`,
        headers: kitchen.headers,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('receber na caixa', () => {
    const newCounterOrder = async () => (await atCounter(org.cashier.headers)).json();

    it('em dinheiro calcula o troco, marca pago e cria os tickets', async () => {
      const published = vi.spyOn(ctx.bus, 'publish');
      const order = await newCounterOrder();
      const res = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: 1000,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().changeCents).toBe(1000 - TOTAL);
      expect(res.json().order.status).toBe('paid');
      expect(res.json().order.tickets).toHaveLength(1);
      // A cozinha e a caixa são avisadas, como num pagamento online.
      const channels = published.mock.calls.map(([channel]) => channel);
      expect(channels).toContain(`position:${org.storeId}:${org.catalog.stationTypeId}`);
      expect(channels).toContain(`pos:${org.storeId}`);
      published.mockRestore();

      const awaiting = (await queues()).json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(awaiting).not.toContain(order.id);
    });

    it('multibanco e MB Way: sem troco', async () => {
      for (const method of ['card', 'mbway']) {
        const order = await newCounterOrder();
        const res = await pay(order.id, org.cashier.headers, { method });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json().changeCents).toBe(0);
      }
    });

    it('o pedido do quiosque com "pagar na caixa" recebe-se igual', async () => {
      const order = (
        await publicOrder(kiosk.headers, body({ customer: undefined, payAtCounter: true }))
      ).json();
      const res = await pay(order.id, org.cashier.headers, { method: 'card' });
      expect(res.statusCode, res.body).toBe(200);
    });

    it('valor entregue a menos → 422; dinheiro sem valor → 400; método inventado → 400', async () => {
      const order = await newCounterOrder();
      const short = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: TOTAL - 1,
      });
      expect(short.statusCode).toBe(422);
      expect((await pay(order.id, org.cashier.headers, { method: 'cash' })).statusCode).toBe(400);
      expect((await pay(order.id, org.cashier.headers, { method: 'cheque' })).statusCode).toBe(400);
      // Nada ficou pago.
      const awaiting = (await queues()).json().awaitingPayment.map((o: { id: string }) => o.id);
      expect(awaiting).toContain(order.id);
    });

    it('um pedido já pago → 409', async () => {
      const order = await newCounterOrder();
      expect((await pay(order.id, org.cashier.headers, { method: 'card' })).statusCode).toBe(200);
      expect((await pay(order.id, org.cashier.headers, { method: 'card' })).statusCode).toBe(409);
    });

    it('duas caixas ao mesmo tempo: exatamente um 200 e um 409', async () => {
      const order = await newCounterOrder();
      const results = await Promise.all([
        pay(order.id, org.cashier.headers, { method: 'card' }),
        pay(order.id, org.storeManager.headers, { method: 'mbway' }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    });

    it('sem sessão 401; quiosque 403; cozinha 403; outra organização 404', async () => {
      const order = await newCounterOrder();
      const card = { method: 'card' };
      expect((await pay(order.id, {}, card)).statusCode).toBe(401);
      expect((await pay(order.id, kiosk.headers, card)).statusCode).toBe(403);
      expect((await pay(order.id, kitchen.headers, card)).statusCode).toBe(403);
      expect((await pay(order.id, other.cashier.headers, card)).statusCode).toBe(404);
    });

    it('pronto → aparece em "prontos"; entregue → sai', async () => {
      const order = await newCounterOrder();
      await pay(order.id, org.cashier.headers, { method: 'card' });
      const kitchenDoes = (action: string) =>
        ctx.app.inject({
          method: 'POST',
          url: `/api/orders/${order.id}/tickets/${org.catalog.stationTypeId}/transitions`,
          headers: kitchen.headers,
          payload: { action },
        });
      const transition = (action: string, who: LoggedIn) =>
        ctx.app.inject({
          method: 'POST',
          url: `/api/orders/${order.id}/transitions`,
          headers: who.headers,
          payload: { action },
        });
      await kitchenDoes('start');
      await kitchenDoes('done');
      expect((await transition('ready', kitchen)).statusCode).toBe(200);

      const ready = () => queues().then((r) => r.json().ready.map((o: { id: string }) => o.id));
      expect(await ready()).toContain(order.id);
      expect((await transition('collect', org.cashier)).statusCode).toBe(200);
      expect(await ready()).not.toContain(order.id);
    });

    it('um pedido online por pagar também se pode pagar na caixa', async () => {
      const order = await placeOrder(ctx.app, org.storeId, org.catalog);
      const res = await pay(order.id, org.cashier.headers, {
        method: 'cash',
        amountTenderedCents: TOTAL,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().changeCents).toBe(0);
    });
  });
});
