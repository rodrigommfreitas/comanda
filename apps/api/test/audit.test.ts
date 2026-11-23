import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditModel } from '../src/modules/audit/model.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { payOrder, placeOrder, seedOrg, type SeededOrg } from './helpers/seed.ts';

type Entry = {
  action: string;
  actor: { kind: string; name: string };
  target: { id: string; label?: string };
  reason?: string;
  before?: unknown;
  after?: unknown;
  storeId?: string;
  requestId: string;
};

describe('auditoria: ações sensíveis, na mesma transação', () => {
  let ctx: TestContext;
  let org: SeededOrg;
  let other: SeededOrg;

  beforeAll(async () => {
    ctx = await buildTestApp();
    org = await seedOrg(ctx.app, ctx.modules, 'Aud');
    other = await seedOrg(ctx.app, ctx.modules, 'Outra');
  });
  afterAll(async () => {
    await ctx.close();
  });

  const orgAudit = (query = '') =>
    ctx.app.inject({
      method: 'GET',
      url: `/api/orgs/${org.orgId}/audit${query}`,
      headers: org.owner.headers,
    });
  const storeAudit = (headers = org.storeManager.headers, query = '') =>
    ctx.app.inject({ method: 'GET', url: `/api/stores/${org.storeId}/audit${query}`, headers });
  const setPrice = (cents: number) =>
    ctx.app.inject({
      method: 'PUT',
      url: `/api/orgs/${org.orgId}/products/${org.catalog.productId}/prices`,
      headers: org.owner.headers,
      payload: { prices: [{ priceListId: org.catalog.priceListId, cents }], options: [] },
    });

  it('mudar um preço fica registado: quem, o quê, antes e depois, e o requestId', async () => {
    const res = await setPrice(790);
    expect(res.statusCode, res.body).toBe(200);
    const [entry]: Entry[] = (await orgAudit()).json().items;
    expect(entry?.action).toBe('price.update');
    expect(entry?.actor).toMatchObject({ kind: 'user', name: 'Dono Aud' });
    expect(entry?.target).toMatchObject({
      id: org.catalog.productId,
      label: org.catalog.productName,
    });
    expect(JSON.stringify(entry?.after)).toContain('790');
    // O id do pedido HTTP (o mesmo dos logs e do ApiError): um UUID gerado pelo Fastify.
    expect(entry?.requestId).toMatch(/^[0-9a-f-]{36}$/);
    await setPrice(750);
  });

  it('se a escrita da auditoria falhar, a ação também não fica (transação)', async () => {
    const before = (await orgAudit()).json().items.length;
    const failing = vi.spyOn(AuditModel, 'create').mockRejectedValueOnce(new Error('disco cheio'));
    expect((await setPrice(999)).statusCode).toBe(500);
    failing.mockRestore();
    // O preço não mudou: o menu publicado ainda não, mas o rascunho é o que se lê aqui.
    const product = await ctx.app.inject({
      method: 'GET',
      url: `/api/orgs/${org.orgId}/products/${org.catalog.productId}`,
      headers: org.owner.headers,
    });
    expect(JSON.stringify(product.json().prices)).not.toContain('999');
    expect((await orgAudit()).json().items.length).toBe(before);
  });

  it('pagamento na caixa, anular e reembolsar aparecem na auditoria da loja, com motivo', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    await payOrder(ctx.app, order);
    await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/refunds`,
      headers: org.storeManager.headers,
      payload: { amountCents: 100, reason: 'Faltou a bebida' },
    });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/transitions`,
      headers: org.storeManager.headers,
      payload: { action: 'cancel', reason: 'Cliente desistiu' },
    });

    const items: Entry[] = (await storeAudit()).json().items;
    const forOrder = items.filter((e) => e.target.id === order.id);
    expect(forOrder.map((e) => e.action)).toEqual(['order.cancel', 'order.refund']);
    expect(forOrder[0]).toMatchObject({
      reason: 'Cliente desistiu',
      storeId: org.storeId,
      target: { label: order.number },
    });
    expect(forOrder[0]?.after).toEqual({ status: 'cancelled', refundedCents: 750 });
  });

  it('uma ação recusada não deixa entrada (anular duas vezes → um só registo)', async () => {
    const order = await placeOrder(ctx.app, org.storeId, org.catalog);
    const cancel = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/orders/${order.id}/transitions`,
        headers: org.storeManager.headers,
        payload: { action: 'cancel', reason: 'Duplicado' },
      });
    expect((await cancel()).statusCode).toBe(200);
    expect((await cancel()).statusCode).toBe(409);
    const items: Entry[] = (await storeAudit()).json().items;
    expect(items.filter((e) => e.target.id === order.id)).toHaveLength(1);
  });

  it('emparelhar e revogar um ecrã ficam registados', async () => {
    await ctx.app.inject({
      method: 'DELETE',
      url: `/api/stores/${org.storeId}/devices/${org.device.deviceId}`,
      headers: org.owner.headers,
    });
    const actions = (await storeAudit()).json().items.map((e: Entry) => e.action);
    expect(actions).toContain('device.revoke');
    expect(actions).toContain('device.approve');
  });

  it('a da organização inclui as das lojas; a da loja não inclui as da marca', async () => {
    const orgActions = (await orgAudit('?limit=100')).json().items.map((e: Entry) => e.action);
    expect(orgActions).toEqual(expect.arrayContaining(['price.update', 'order.cancel']));
    const storeActions = (await storeAudit(org.storeManager.headers, '?limit=100'))
      .json()
      .items.map((e: Entry) => e.action);
    expect(storeActions).not.toContain('price.update');
    expect(storeActions).not.toContain('menu.publish');
  });

  it('pagina por cursor, do mais recente para o mais antigo, sem repetir', async () => {
    const all: Entry[] = (await orgAudit('?limit=100')).json().items;
    const seen: Entry[] = [];
    let cursor: string | undefined;
    do {
      const page = (await orgAudit(`?limit=3${cursor ? `&cursor=${cursor}` : ''}`)).json();
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.map((e) => e.requestId)).toEqual(all.map((e) => e.requestId));
    expect((await orgAudit('?cursor=lixo')).statusCode).toBe(400);
  });

  it('a caixa não vê a auditoria (403); o gerente de loja não vê a da organização (403); outra org 404', async () => {
    expect((await storeAudit(org.cashier.headers)).statusCode).toBe(403);
    const managerOnOrg = await ctx.app.inject({
      method: 'GET',
      url: `/api/orgs/${org.orgId}/audit`,
      headers: org.storeManager.headers,
    });
    // Tem papel numa loja da organização: sabe que ela existe, mas não tem `audit:org`.
    expect(managerOnOrg.statusCode).toBe(403);
    expect((await storeAudit(other.owner.headers)).statusCode).toBe(404);
    expect((await storeAudit({ cookie: '' })).statusCode).toBe(401);
  });
});
