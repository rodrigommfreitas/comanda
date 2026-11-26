import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BusEvent } from '../src/platform/eventbus/index.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

const HOUR = 60 * 60 * 1000;

describe('versões do menu agendadas, canceladas e repostas', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;
  /** O relógio do teste: só o `Date` é simulado (os temporizadores do driver continuam). */
  let clock = Date.now();
  const at = (ms: number) => {
    clock = ms;
    vi.setSystemTime(ms);
  };

  beforeAll(async () => {
    ctx = await buildTestApp();
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
    vi.useFakeTimers({ toFake: ['Date'] });
    at(Date.now());
  });
  afterAll(async () => {
    vi.useRealTimers();
    await ctx.close();
  });
  afterEach(() => at(clock));

  const base = (org: SeededOrg) => `/api/orgs/${org.orgId}`;
  const call = (
    org: SeededOrg,
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    payload?: object,
    who: 'owner' | 'storeManager' | 'cashier' = 'owner',
  ) =>
    ctx.app.inject({
      method,
      url: `${base(org)}${path}`,
      headers: org[who].headers,
      ...(payload ? { payload } : {}),
    });
  const setPrice = (org: SeededOrg, cents: number) =>
    call(org, 'PUT', `/products/${org.catalog.productId}/prices`, {
      prices: [{ priceListId: org.catalog.priceListId, cents }],
      options: [
        {
          optionId: org.catalog.optionId,
          prices: [{ priceListId: org.catalog.priceListId, cents: 120 }],
        },
      ],
    });
  const publicPrice = async (org: SeededOrg) =>
    (await ctx.app.inject({ url: `/api/menus/${org.orgSlug}/centro` })).json().categories[0]
      .products[0].priceCents;
  const versions = async (org: SeededOrg) =>
    (await call(org, 'GET', '/menu-versions')).json().items as {
      id: string;
      status: string;
      restoredFrom?: string;
    }[];
  const activateDue = () => ctx.modules.catalog.service.activateDue();

  it('agendada: fica à espera, e o worker põe-na em vigor à hora certa (e avisa as lojas)', async () => {
    expect((await setPrice(a, 800)).statusCode).toBe(200);
    const when = new Date(clock + HOUR).toISOString();
    const res = await call(a, 'POST', '/menu-versions', { effectiveFrom: when });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: 'scheduled', active: false, effectiveFrom: when });
    const scheduledId: string = res.json().id;

    // Antes da hora: as lojas continuam com o preço antigo, e o worker não faz nada.
    expect(await publicPrice(a)).toBe(750);
    expect(await activateDue()).toBe(0);

    const events: BusEvent[] = [];
    const off = ctx.bus.subscribe(`menu:${a.storeId}`, (e) => events.push(e));
    at(clock + HOUR + 1000);
    expect(await activateDue()).toBe(1);
    off();

    expect(await publicPrice(a)).toBe(800);
    expect(events).toEqual([
      expect.objectContaining({ type: 'menu.published', payload: { versionId: scheduledId } }),
    ]);
    const list = await versions(a);
    expect(list.find((v) => v.id === scheduledId)?.status).toBe('active');
    // A passagem seguinte já não tem nada para fazer.
    expect(await activateDue()).toBe(0);

    // Na auditoria, quem a pôs em vigor foi o sistema.
    const audit = (await call(a, 'GET', '/audit?limit=5')).json().items;
    expect(audit[0]).toMatchObject({
      action: 'menu.activate',
      actor: { kind: 'system' },
      target: { id: scheduledId },
    });
  });

  it('dois workers ao mesmo tempo: a versão entra em vigor UMA vez, com um só aviso', async () => {
    await setPrice(a, 810);
    const id = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    const events: BusEvent[] = [];
    const off = ctx.bus.subscribe(`menu:${a.storeId}`, (e) => events.push(e));
    at(clock + HOUR + 1000);
    const results = await Promise.all([activateDue(), activateDue()]);
    off();
    expect(results.reduce((x, y) => x + y, 0)).toBe(1);
    expect(events).toHaveLength(1);
    expect((await versions(a)).find((v) => v.id === id)?.status).toBe('active');
  });

  it('cancelar antes da hora: nunca entra em vigor; cancelar outra vez ou uma em vigor → 409', async () => {
    await setPrice(a, 999);
    const id = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    const cancelled = await call(a, 'POST', `/menu-versions/${id}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: 'cancelled' });
    expect(cancelled.json().cancelledAt).toBeDefined();

    at(clock + 2 * HOUR);
    expect(await activateDue()).toBe(0);
    expect(await publicPrice(a)).toBe(810);
    expect((await call(a, 'POST', `/menu-versions/${id}/cancel`)).statusCode).toBe(409);
    const active = (await versions(a)).find((v) => v.status === 'active');
    expect((await call(a, 'POST', `/menu-versions/${active?.id}/cancel`)).statusCode).toBe(409);
  });

  it('uma publicação imediata mais recente ganha a uma agendada que ainda não foi ativada', async () => {
    await setPrice(a, 820);
    const scheduled = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    // A hora da agendada passa, mas o worker ainda não correu; entretanto publica-se já.
    at(clock + HOUR + 5000);
    await setPrice(a, 830);
    const now = await call(a, 'POST', '/menu-versions');
    expect(now.json()).toMatchObject({ status: 'active' });
    expect(await activateDue()).toBe(0);
    expect(await publicPrice(a)).toBe(830);
    expect((await versions(a)).find((v) => v.id === scheduled)?.status).toBe('past');
  });

  it('repor: publica uma cópia da versão antiga, em vigor já, com restoredFrom', async () => {
    const original = a.catalog.versionId; // a do seed, com o preço 750
    const res = await call(a, 'POST', `/menu-versions/${original}/restore`);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: 'active', restoredFrom: original });
    expect(res.json().id).not.toBe(original);
    expect(await publicPrice(a)).toBe(750);
    // A em vigor não se repõe; uma agendada (nunca esteve em vigor) também não.
    expect((await call(a, 'POST', `/menu-versions/${res.json().id}/restore`)).statusCode).toBe(409);
    const pending = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    expect((await call(a, 'POST', `/menu-versions/${pending}/restore`)).statusCode).toBe(409);
    await call(a, 'POST', `/menu-versions/${pending}/cancel`);
  });

  it('datas: no passado → em vigor já; mais de um ano à frente → 422; corpo a mais → 400', async () => {
    const past = await call(a, 'POST', '/menu-versions', {
      effectiveFrom: new Date(clock - HOUR).toISOString(),
    });
    expect(past.json()).toMatchObject({ status: 'active' });
    const far = await call(a, 'POST', '/menu-versions', {
      effectiveFrom: new Date(clock + 400 * 24 * HOUR).toISOString(),
    });
    expect(far.statusCode).toBe(422);
    expect((await call(a, 'POST', '/menu-versions', { quando: 'já' })).statusCode).toBe(400);
  });

  it('permissões: o gerente de loja não agenda, não cancela, não repõe, não compara', async () => {
    const id = a.catalog.versionId;
    expect((await call(a, 'POST', '/menu-versions', {}, 'storeManager')).statusCode).toBe(403);
    expect(
      (await call(a, 'POST', `/menu-versions/${id}/cancel`, undefined, 'storeManager')).statusCode,
    ).toBe(403);
    expect(
      (await call(a, 'POST', `/menu-versions/${id}/restore`, undefined, 'cashier')).statusCode,
    ).toBe(403);
    expect((await call(a, 'GET', '/menu-diff', undefined, 'storeManager')).statusCode).toBe(403);
    // A versão de outra organização: 404.
    expect(
      (await call(a, 'POST', `/menu-versions/${b.catalog.versionId}/restore`)).statusCode,
    ).toBe(404);
  });

  describe('comparar e pré-visualizar', () => {
    it('o que muda se publicar: o preço novo do rascunho, e nada quando são iguais', async () => {
      const same = (await call(b, 'GET', '/menu-diff')).json();
      expect(same).toMatchObject({ from: b.catalog.versionId, to: 'draft', empty: true });

      await setPrice(b, 900);
      const diff = (await call(b, 'GET', '/menu-diff?from=active&to=draft')).json();
      expect(diff.empty).toBe(false);
      expect(diff.products.changed).toEqual([
        expect.objectContaining({
          name: b.catalog.productName,
          prices: [{ item: b.catalog.productName, priceList: `Tabela B`, before: 750, after: 900 }],
        }),
      ]);
    });

    it('a pré-visualização mostra o rascunho "como o cliente vê", sem mexer nas lojas', async () => {
      const res = await call(b, 'GET', `/menu-preview?store=${b.storeId}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().version).toBe('draft');
      expect(res.json().menu.categories[0].products[0].priceCents).toBe(900);
      expect(await publicPrice(b)).toBe(750);
      // Uma versão pelo id (ex.: uma agendada).
      const old = await call(
        b,
        'GET',
        `/menu-preview?store=${b.storeId}&version=${b.catalog.versionId}`,
      );
      expect(old.json().menu.categories[0].products[0].priceCents).toBe(750);
    });

    it('pré-visualizar numa loja de outra organização → 404; uma versão de outra → 404', async () => {
      expect((await call(b, 'GET', `/menu-preview?store=${a.storeId}`)).statusCode).toBe(404);
      expect(
        (await call(b, 'GET', `/menu-preview?store=${b.storeId}&version=${a.catalog.versionId}`))
          .statusCode,
      ).toBe(404);
      expect((await call(b, 'GET', `/menu-diff?from=${a.catalog.versionId}`)).statusCode).toBe(404);
    });
  });
});
