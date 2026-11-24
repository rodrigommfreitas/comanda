import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, type LoggedIn } from './helpers/auth.ts';
import { buildTestApp, type TestContext } from './helpers/build-test-app.ts';
import { seedTwoOrgs, type SeededOrg } from './helpers/seed.ts';

/** Uma foto "de telemóvel": 1200×1600 (ao alto), com EXIF e orientação. */
async function photo(format: 'jpeg' | 'png' = 'jpeg', width = 1200, height = 1600) {
  return sharp({ create: { width, height, channels: 3, background: '#c0392b' } })
    .withMetadata({ orientation: 1, exif: { IFD0: { Copyright: 'Fotografia de teste' } } })
    .toFormat(format)
    .toBuffer();
}

describe('fotos dos produtos', () => {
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

  it('guarda três larguras em WebP 4:3, sem metadados, e serve-as com cache imutável', async () => {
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
      // O EXIF (que pode ter a localização GPS) não passa para a foto servida.
      expect(meta.exif).toBeUndefined();
    }
  });

  it('aceita PNG, e uma foto nova tem um id novo (a antiga continua a existir)', async () => {
    const first = (await upload(menuManager, jpeg)).json().imageId;
    const res = await upload(menuManager, await photo('png', 800, 600), 'image/png');
    expect(res.statusCode).toBe(200);
    const second = res.json().imageId;
    expect(second).not.toBe(first);
    // As versões já publicadas podem apontar para a antiga: não se apaga.
    expect((await ctx.app.inject({ url: `/api/images/${first}/320.webp` })).statusCode).toBe(200);
  });

  it('um ficheiro que diz ser JPEG e não é → 415', async () => {
    const res = await upload(menuManager, Buffer.from('<?php echo "olá"; ?>'));
    expect(res.statusCode).toBe(415);
  });

  it('um tipo que não é imagem → 415', async () => {
    expect((await upload(menuManager, 'texto', 'text/plain')).statusCode).toBe(415);
    const json = await ctx.app.inject({
      method: 'PUT',
      url: imageUrl(a),
      headers: menuManager.headers,
      payload: { image: 'base64…' },
    });
    expect(json.statusCode).toBe(415);
  });

  it('um GIF (formato fora da lista, mesmo sendo imagem) → 415', async () => {
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#000' },
    })
      .gif()
      .toBuffer();
    expect((await upload(menuManager, gif, 'image/png')).statusCode).toBe(415);
  });

  it('mais de 5 MB → 413', async () => {
    const res = await upload(menuManager, Buffer.alloc(5 * 1024 * 1024 + 1));
    expect(res.statusCode).toBe(413);
  });

  it('permissões: sem sessão 401; gerente de loja e caixa 403; outra organização 404', async () => {
    expect((await upload(undefined, jpeg)).statusCode).toBe(401);
    expect((await upload(a.storeManager, jpeg)).statusCode).toBe(403);
    expect((await upload(a.cashier, jpeg)).statusCode).toBe(403);
    expect((await upload(b.owner, jpeg)).statusCode).toBe(404);
    // O produto de B pelo endereço da organização A (o dono de A não chega lá).
    const cross = await ctx.app.inject({
      method: 'PUT',
      url: `/api/orgs/${a.orgId}/products/${b.catalog.productId}/image`,
      headers: { ...a.owner.headers, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(cross.statusCode).toBe(404);
  });

  it('a foto só chega ao menu público depois de publicar; tirá-la também', async () => {
    const menu = async () =>
      (await ctx.app.inject({ url: `/api/menus/${b.orgSlug}/centro` })).json().categories[0]
        .products[0];
    expect((await menu()).imageId).toBeUndefined();

    const imageId = (await upload(b.owner, jpeg, 'image/jpeg', b)).json().imageId;
    expect((await menu()).imageId).toBeUndefined(); // ainda é rascunho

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
    expect((await menu()).imageId).toBe(imageId); // a versão publicada não muda
    expect((await publish()).statusCode).toBe(201);
    expect((await menu()).imageId).toBeUndefined();
  });

  it('editar o produto (PUT) mantém a foto', async () => {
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

  it('o PUT do produto não aceita imageId (muda-se só pela rota da foto) → 400', async () => {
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

  it('servir: largura fora da lista → 400; id desconhecido → 404', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await ctx.app.inject({ url: `/api/images/${id}/500.webp` })).statusCode).toBe(400);
    expect((await ctx.app.inject({ url: `/api/images/${id}/320.webp` })).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: `/api/images/..%2F..%2Fetc/320.webp` })).statusCode).toBe(
      400,
    );
  });

  it('pôr e tirar a foto ficam na auditoria', async () => {
    const res = await ctx.app.inject({
      url: `/api/orgs/${b.orgId}/audit?limit=20`,
      headers: b.owner.headers,
    });
    expect(res.statusCode, res.body).toBe(200);
    const actions = res.json().items.map((e: { action: string }) => e.action);
    expect(actions.filter((x: string) => x === 'product.image')).toHaveLength(2);
  });
});
