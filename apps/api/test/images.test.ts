import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/** A "phone" photo: 1200×1600 (portrait), with EXIF and orientation. */
async function photo(format: 'jpeg' | 'png' = 'jpeg', width = 1200, height = 1600) {
  return sharp({ create: { width, height, channels: 3, background: '#c0392b' } })
    .withMetadata({ orientation: 1, exif: { IFD0: { Copyright: 'Fotografia de teste' } } })
    .toFormat(format)
    .toBuffer();
}

describe('product images', () => {
  let ctx: TestContext;
  let a: SeededOrg;
  let b: SeededOrg;
  let menuManager: LoggedIn;
  let jpeg: Buffer;

  beforeAll(async () => {
    ctx = await buildTestApp();
    ({ a, b } = await seedTwoOrgs(ctx.app, ctx.modules));
    menuManager = await registerUser(ctx.app, 'Gestora de menu');
    await ctx.modules.tenancy.service.setOrganizationMember(
      { organizationId: a.orgId },
      menuManager.userId,
      'menu_manager',
    );
    jpeg = await photo();
  });
  afterAll(async () => {
    await ctx.close();
  });

  const imageUrl = (org: SeededOrg) =>
    `/api/orgs/${org.orgId}/products/${org.catalog.productId}/image`;

  const upload = (
    who: LoggedIn | undefined,
    body: Buffer | string,
    contentType = 'image/jpeg',
    org: SeededOrg = a,
  ) =>
    ctx.app.inject({
      method: 'PUT',
      url: imageUrl(org),
      headers: { ...(who ? who.headers : {}), 'content-type': contentType },
      payload: body,
    });

  it('stores three 4:3 WebP widths without metadata and serves them with immutable caching', async () => {
    expect((await sharp(jpeg).metadata()).exif).toBeDefined(); // a original tem EXIF
    const res = await upload(menuManager, jpeg);
    expect(res.statusCode, res.body).toBe(200);
    const imageId: string = res.json().imageId;
    expect(imageId).toMatch(/^[0-9a-f-]{36}$/);

    for (const width of [320, 640, 960]) {
      const served = await ctx.app.inject({ url: `/api/images/${imageId}/${width}.webp` });
      expect(served.statusCode).toBe(200);
      expect(served.headers['content-type']).toBe('image/webp');
      expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      const meta = await sharp(served.rawPayload).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(width);
      expect(meta.height).toBe((width * 3) / 4);
      // EXIF (which may hold the GPS location) does not reach the served image.
      expect(meta.exif).toBeUndefined();
    }
  });

  it('accepts PNG and gives a new image a new id (the old one still exists)', async () => {
    const first = (await upload(menuManager, jpeg)).json().imageId;
    const res = await upload(menuManager, await photo('png', 800, 600), 'image/png');
    expect(res.statusCode).toBe(200);
    const second = res.json().imageId;
    expect(second).not.toBe(first);
    // Published versions may point to the old one: it is not deleted.
    expect((await ctx.app.inject({ url: `/api/images/${first}/320.webp` })).statusCode).toBe(200);
  });

  it('returns 415 for a file that claims to be JPEG and is not', async () => {
    const res = await upload(menuManager, Buffer.from('<?php echo "olá"; ?>'));
    expect(res.statusCode).toBe(415);
  });

  it('returns 415 for a type that is not an image', async () => {
    expect((await upload(menuManager, 'texto', 'text/plain')).statusCode).toBe(415);
    const json = await ctx.app.inject({
      method: 'PUT',
      url: imageUrl(a),
      headers: menuManager.headers,
      payload: { image: 'base64…' },
    });
    expect(json.statusCode).toBe(415);
  });

  it('returns 415 for a GIF (an image, but not an accepted format)', async () => {
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#000' },
    })
      .gif()
      .toBuffer();
    expect((await upload(menuManager, gif, 'image/png')).statusCode).toBe(415);
  });

  it('returns 413 above 5 MB', async () => {
    const res = await upload(menuManager, Buffer.alloc(5 * 1024 * 1024 + 1));
    expect(res.statusCode).toBe(413);
  });

  it('returns 401 without a session, 403 to store manager and cashier, and 404 to another organization', async () => {
    expect((await upload(undefined, jpeg)).statusCode).toBe(401);
    expect((await upload(a.storeManager, jpeg)).statusCode).toBe(403);
    expect((await upload(a.cashier, jpeg)).statusCode).toBe(403);
    expect((await upload(b.owner, jpeg)).statusCode).toBe(404);
    // B's product through organization A's path (A's owner cannot reach it).
    const cross = await ctx.app.inject({
      method: 'PUT',
      url: `/api/orgs/${a.orgId}/products/${b.catalog.productId}/image`,
      headers: { ...a.owner.headers, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(cross.statusCode).toBe(404);
  });

  it('shows the image on the public menu only after publishing, and the same for removing it', async () => {
    const menu = async () =>
      (await ctx.app.inject({ url: `/api/menus/${b.orgSlug}/centro` })).json().categories[0]
        .products[0];
    expect((await menu()).imageId).toBeUndefined();

    const imageId = (await upload(b.owner, jpeg, 'image/jpeg', b)).json().imageId;
    expect((await menu()).imageId).toBeUndefined(); // still a draft

    const publish = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/orgs/${b.orgId}/menu-versions`,
        headers: b.owner.headers,
      });
    expect((await publish()).statusCode).toBe(201);
    expect((await menu()).imageId).toBe(imageId);

    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: imageUrl(b),
      headers: b.owner.headers,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().imageId).toBeUndefined();
    expect((await menu()).imageId).toBe(imageId); // the published version does not change
    expect((await publish()).statusCode).toBe(201);
    expect((await menu()).imageId).toBeUndefined();
  });

  it('keeps the image when the product is edited (PUT)', async () => {
    const imageId = (await upload(menuManager, jpeg)).json().imageId;
    const current = (
      await ctx.app.inject({
        url: `/api/orgs/${a.orgId}/products/${a.catalog.productId}`,
        headers: menuManager.headers,
      })
    ).json();
    const res = await ctx.app.inject({
      method: 'PUT',
      url: `/api/orgs/${a.orgId}/products/${a.catalog.productId}`,
      headers: menuManager.headers,
      payload: {
        categoryId: current.categoryId,
        name: 'Nome novo',
        allergens: current.allergens,
        productionMode: current.productionMode,
        stationTypeId: current.stationTypeId,
        optionGroups: current.optionGroups.map(
          (g: {
            id: string;
            name: string;
            minSelect: number;
            maxSelect: number;
            options: { id: string; name: string }[];
          }) => ({
            id: g.id,
            name: g.name,
            minSelect: g.minSelect,
            maxSelect: g.maxSelect,
            options: g.options.map((o) => ({ id: o.id, name: o.name })),
          }),
        ),
      },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().imageId).toBe(imageId);
  });

  it('returns 400 for imageId in the product PUT (it only changes through the image route)', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: `/api/orgs/${a.orgId}/products/${a.catalog.productId}`,
      headers: menuManager.headers,
      payload: {
        categoryId: a.catalog.categoryId,
        name: 'X',
        allergens: [],
        productionMode: 'no_kitchen',
        optionGroups: [],
        imageId: '00000000-0000-4000-8000-000000000000',
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for a width outside the list and 404 for an unknown id when serving', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await ctx.app.inject({ url: `/api/images/${id}/500.webp` })).statusCode).toBe(400);
    expect((await ctx.app.inject({ url: `/api/images/${id}/320.webp` })).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: `/api/images/..%2F..%2Fetc/320.webp` })).statusCode).toBe(
      400,
    );
  });

  it('records adding and removing the image in the audit log', async () => {
    const res = await ctx.app.inject({
      url: `/api/orgs/${b.orgId}/audit?limit=20`,
      headers: b.owner.headers,
    });
    expect(res.statusCode, res.body).toBe(200);
    const actions = res.json().items.map((e: { action: string }) => e.action);
    expect(actions.filter((x: string) => x === 'product.image')).toHaveLength(2);
  });
});
