import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrdersJobs } from '../src/modules/orders/index.ts';
import { OrderModel } from '../src/modules/orders/model.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';
import { registerUser, TEST_PASSWORD, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { orderBody, seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';
import { openStream } from './helpers/sse.ts';

const DAY = 24 * 60 * 60 * 1000;

describe('customer accounts: orders on the account, history, account deletion and GDPR', () => {
  let ctx: TestContext;
  let base: string;
  let a: SeededOrg;
  let b: SeededOrg;

  beforeAll(async () => {
    ctx = await buildTestApp();
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
    base = await ctx.app.listen({ port: 0, host: '127.0.0.1' }); // for SSE
  });
  afterAll(async () => {
    await ctx.close();
  });

  /** An online order, with `who`'s session (or as a guest, without it). */
  async function place(org: SeededOrg, who?: LoggedIn) {
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/stores/${org.storeId}/orders`,
      headers: { 'idempotency-key': randomUUID(), ...(who ? who.headers : {}) },
      payload: orderBody(org.catalog, { customer: { name: 'Rita', email: 'rita@exemplo.pt' } }),
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ id: string; number: string }>();
  }

  const myOrders = (who: LoggedIn, query = '') =>
    ctx.app.inject({ url: `/api/me/orders${query}`, headers: who.headers });

  it('keeps orders placed with a session on the account, across chains', async () => {
    const rita = await registerUser(ctx.app, 'Rita');
    const first = await place(a, rita);
    const second = await place(b, rita); // another chain
    await place(a); // guest: belongs to nobody

    const res = await myOrders(rita);
    expect(res.statusCode, res.body).toBe(200);
    const { items } = res.json();
    // Newest first, with each order's store and chain.
    expect(items.map((i: { order: { id: string } }) => i.order.id)).toEqual([second.id, first.id]);
    expect(items[0].organization).toEqual({ name: b.orgName, slug: b.orgSlug });
    expect(items[1].store).toEqual({ name: a.storeName, slug: 'centro' });
    // The account never leaves through the API.
    expect(res.body).not.toContain(rita.userId);

    // Another person sees nothing; without a session, 401.
    const stranger = await registerUser(ctx.app);
    expect((await myOrders(stranger)).json().items).toEqual([]);
    expect((await ctx.app.inject({ url: '/api/me/orders' })).statusCode).toBe(401);
  });

  it('paginates the history by cursor, and returns 400 for a broken cursor', async () => {
    const person = await registerUser(ctx.app);
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push((await place(a, person)).id);
    const page1 = (await myOrders(person, '?limit=2')).json();
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeDefined();
    const page2 = (
      await myOrders(person, `?limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`)
    ).json();
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeUndefined();
    const seen = [...page1.items, ...page2.items].map((i: { order: { id: string } }) => i.order.id);
    expect(seen).toEqual([...ids].reverse());
    expect((await myOrders(person, '?cursor=estragado')).statusCode).toBe(400);
  });

  it('shows the order to the account on another device (REST and SSE), without the order cookie', async () => {
    const rita = await registerUser(ctx.app);
    const order = await place(a, rita);
    // Only the session (another device): no `comanda_order` cookie.
    const view = await ctx.app.inject({ url: `/api/orders/${order.id}`, headers: rita.headers });
    expect(view.statusCode, view.body).toBe(200);
    const stream = await openStream(`${base}/api/orders/${order.id}/stream`, rita.headers);
    expect(stream.status).toBe(200);
    stream.close();

    // Another person, or nobody: 404 (it does not confirm the order exists).
    const stranger = await registerUser(ctx.app);
    expect(
      (await ctx.app.inject({ url: `/api/orders/${order.id}`, headers: stranger.headers }))
        .statusCode,
    ).toBe(404);
    expect((await ctx.app.inject({ url: `/api/orders/${order.id}` })).statusCode).toBe(404);
    const strangerStream = await openStream(
      `${base}/api/orders/${order.id}/stream`,
      stranger.headers,
    );
    expect(strangerStream.status).toBe(404);
  });

  it('deletes the account after the password again: anonymous orders, sessions and connections closed', async () => {
    const rita = await registerUser(ctx.app, 'Rita');
    const order = await place(a, rita);
    const stream = await openStream(`${base}/api/orders/${order.id}/stream`, rita.headers);
    expect(stream.status).toBe(200);

    const remove = (who: LoggedIn | null, payload: object) =>
      ctx.app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: who ? who.headers : {},
        payload,
      });
    expect((await remove(null, { password: TEST_PASSWORD })).statusCode).toBe(401);
    expect((await remove(rita, {})).statusCode).toBe(400);
    expect((await remove(rita, { password: 'errada' })).statusCode).toBe(403);

    const res = await remove(rita, { password: TEST_PASSWORD });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.cookies.find((c) => c.name === 'comanda_session')?.value).toBe('');

    // The session no longer works, the SSE connection closed, and the account cannot log in.
    expect((await ctx.app.inject({ url: '/api/auth/me', headers: rita.headers })).statusCode).toBe(
      401,
    );
    await expect.poll(() => stream.ended()).toBe(true);
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: rita.email, password: TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(401);

    // The order stays (the store accounts need it), but with no name, email or account.
    const stored = await OrderModel.collection.findOne({ _id: order.id } as never);
    expect(stored?.customer).toEqual({ name: '' });
    expect(stored?.customerUserId).toBeUndefined();
    const list = await ctx.app.inject({
      url: `/api/stores/${a.storeId}/orders`,
      headers: a.storeManager.headers,
    });
    const listed = list.json().items.find((o: { id: string }) => o.id === order.id);
    expect(listed.customerName).toBe('');

    // The email is free again: a new account inherits nothing.
    const again = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: rita.email, password: TEST_PASSWORD, name: 'Rita' },
    });
    expect(again.statusCode).toBe(201);
  });

  it('returns 409 when the only owner of an organization deletes the account, and allows it with another owner', async () => {
    const remove = (who: LoggedIn) =>
      ctx.app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: who.headers,
        payload: { password: TEST_PASSWORD },
      });
    const refused = await remove(a.owner);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().message).toContain(a.orgName);
    // Nothing changed: the session and the role remain.
    expect(
      (await ctx.app.inject({ url: '/api/auth/me', headers: a.owner.headers })).statusCode,
    ).toBe(200);

    // A second owner who also works in a store: deletes the account and leaves everything.
    const coOwner = await registerUser(ctx.app);
    await ctx.modules.tenancy.service.setOrganizationMember(
      { organizationId: a.orgId },
      coOwner.userId,
      'org_owner',
    );
    await ctx.modules.tenancy.service.setStoreMember(
      { organizationId: a.orgId, storeId: a.storeId },
      coOwner.userId,
      'cashier',
    );
    expect((await remove(coOwner)).statusCode).toBe(204);
    expect(await ctx.modules.tenancy.service.memberships(coOwner.userId)).toEqual({
      organizations: [],
      stores: [],
    });
    // A primeira dona continua dona.
    const me = (await ctx.app.inject({ url: '/api/auth/me', headers: a.owner.headers })).json();
    expect(me.organizations).toContainEqual(
      expect.objectContaining({ id: a.orgId, role: 'org_owner' }),
    );
  });

  it('removes the name and email of guests older than 90 days in the worker (idempotent)', async () => {
    const withAccount = await registerUser(ctx.app);
    const oldGuest = await place(a);
    const recentGuest = await place(a);
    const oldWithAccount = await place(a, withAccount);
    // Move the creation date back directly (Mongoose does not allow changing `createdAt`).
    const longAgo = new Date(Date.now() - 91 * DAY);
    for (const id of [oldGuest.id, oldWithAccount.id]) {
      await OrderModel.collection.updateOne({ _id: id } as never, { $set: { createdAt: longAgo } });
    }

    const jobs = createOrdersJobs({ bus: new MemoryEventBus() });
    expect(await jobs.anonymizeOldGuests()).toBeGreaterThanOrEqual(1);
    const customerOf = async (id: string) =>
      (await OrderModel.collection.findOne({ _id: id } as never))?.customer;
    expect(await customerOf(oldGuest.id)).toEqual({ name: '' });
    expect(await customerOf(recentGuest.id)).toEqual({ name: 'Rita', email: 'rita@exemplo.pt' });
    // With an account: the person decides (by deleting the account), not the deadline.
    expect(await customerOf(oldWithAccount.id)).toEqual({ name: 'Rita', email: 'rita@exemplo.pt' });
    expect(await jobs.anonymizeOldGuests()).toBe(0);
  });
});
