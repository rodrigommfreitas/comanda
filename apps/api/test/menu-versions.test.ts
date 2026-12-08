import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BusEvent } from '../src/platform/eventbus/index.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

const HOUR = 60 * 60 * 1000;

describe('scheduled, cancelled and restored menu versions', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;
  /** The test clock: only `Date` is faked (the driver timers keep running). */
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

  it('keeps a scheduled version pending until the worker activates it on time (and notifies the stores)', async () => {
    expect((await setPrice(a, 800)).statusCode).toBe(200);
    const when = new Date(clock + HOUR).toISOString();
    const res = await call(a, 'POST', '/menu-versions', { effectiveFrom: when });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: 'scheduled', active: false, effectiveFrom: when });
    const scheduledId: string = res.json().id;

    // Before the time: stores keep the old price, and the worker does nothing.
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
    // The next pass has nothing left to do.
    expect(await activateDue()).toBe(0);

    // In the audit log, the system is the one that activated it.
    const audit = (await call(a, 'GET', '/audit?limit=5')).json().items;
    expect(audit[0]).toMatchObject({
      action: 'menu.activate',
      actor: { kind: 'system' },
      target: { id: scheduledId },
    });
  });

  it('activates the version ONCE, with a single notice, when two workers run at the same time', async () => {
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

  it('never activates a version cancelled in time, and returns 409 when cancelling again or an active one', async () => {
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

  it('lets a newer immediate publish win over a scheduled version not yet activated', async () => {
    await setPrice(a, 820);
    const scheduled = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    // The scheduled time passes, but the worker has not run yet; meanwhile, a publish happens now.
    at(clock + HOUR + 5000);
    await setPrice(a, 830);
    const now = await call(a, 'POST', '/menu-versions');
    expect(now.json()).toMatchObject({ status: 'active' });
    expect(await activateDue()).toBe(0);
    expect(await publicPrice(a)).toBe(830);
    expect((await versions(a)).find((v) => v.id === scheduled)?.status).toBe('past');
  });

  it('restores by publishing a copy of the old version, active now, with restoredFrom', async () => {
    const original = a.catalog.versionId; // the seed one, priced 750
    const res = await call(a, 'POST', `/menu-versions/${original}/restore`);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ status: 'active', restoredFrom: original });
    expect(res.json().id).not.toBe(original);
    expect(await publicPrice(a)).toBe(750);
    // The active one cannot be restored; nor can a scheduled one (never active).
    expect((await call(a, 'POST', `/menu-versions/${res.json().id}/restore`)).statusCode).toBe(409);
    const pending = (
      await call(a, 'POST', '/menu-versions', {
        effectiveFrom: new Date(clock + HOUR).toISOString(),
      })
    ).json().id;
    expect((await call(a, 'POST', `/menu-versions/${pending}/restore`)).statusCode).toBe(409);
    await call(a, 'POST', `/menu-versions/${pending}/cancel`);
  });

  it('activates a past date now, and returns 422 for more than a year ahead and 400 for extra body fields', async () => {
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

  it('denies a store manager scheduling, cancelling, restoring and comparing', async () => {
    const id = a.catalog.versionId;
    expect((await call(a, 'POST', '/menu-versions', {}, 'storeManager')).statusCode).toBe(403);
    expect(
      (await call(a, 'POST', `/menu-versions/${id}/cancel`, undefined, 'storeManager')).statusCode,
    ).toBe(403);
    expect(
      (await call(a, 'POST', `/menu-versions/${id}/restore`, undefined, 'cashier')).statusCode,
    ).toBe(403);
    expect((await call(a, 'GET', '/menu-diff', undefined, 'storeManager')).statusCode).toBe(403);
    // Another organization’s version: 404.
    expect(
      (await call(a, 'POST', `/menu-versions/${b.catalog.versionId}/restore`)).statusCode,
    ).toBe(404);
  });

  describe('compare and preview', () => {
    it('shows what publishing would change: the new draft price, and nothing when they match', async () => {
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

    it('previews the draft "as the customer sees it" without touching the stores', async () => {
      const res = await call(b, 'GET', `/menu-preview?store=${b.storeId}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().version).toBe('draft');
      expect(res.json().menu.categories[0].products[0].priceCents).toBe(900);
      expect(await publicPrice(b)).toBe(750);
      // A version by id (e.g. a scheduled one).
      const old = await call(
        b,
        'GET',
        `/menu-preview?store=${b.storeId}&version=${b.catalog.versionId}`,
      );
      expect(old.json().menu.categories[0].products[0].priceCents).toBe(750);
    });

    it('returns 404 when previewing in another organization’s store or with another organization’s version', async () => {
      expect((await call(b, 'GET', `/menu-preview?store=${a.storeId}`)).statusCode).toBe(404);
      expect(
        (await call(b, 'GET', `/menu-preview?store=${b.storeId}&version=${a.catalog.versionId}`))
          .statusCode,
      ).toBe(404);
      expect((await call(b, 'GET', `/menu-diff?from=${a.catalog.versionId}`)).statusCode).toBe(404);
    });
  });
});
