import { Type } from 'typebox';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '@comanda/contract';
import { buildTestApp } from './helpers/build-test-app.ts';

/**
 * O error handler é o único sítio que produz `ApiError`. Testamo-lo com rotas
 * registadas só aqui, antes de a app ficar pronta.
 */
describe('error handler', () => {
  let ctx: Awaited<ReturnType<typeof buildTestApp>>;

  beforeAll(async () => {
    ctx = await buildTestApp();
    const Body = Type.Object(
      { name: Type.String({ minLength: 1 }) },
      { additionalProperties: false },
    );
    ctx.app.post(
      '/test/closed',
      { schema: { body: Body, response: { 204: Type.Null(), 400: ApiError } } },
      async (_req, reply) => reply.code(204).send(null),
    );
    ctx.app.get('/test/boom', async () => {
      throw new Error('segredo interno');
    });
    await ctx.app.ready();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('corpo inválido → 400 com details e requestId', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/test/closed', payload: {} });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
    expect(body.requestId).toEqual(expect.any(String));
    expect(body.details).toContainEqual(
      expect.objectContaining({ field: 'body/name', rule: 'required' }),
    );
  });

  it('propriedade a mais → 400, e não é apagada em silêncio', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/test/closed',
      payload: { name: 'ok', organizationId: 'outra' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().details).toContainEqual(
      expect.objectContaining({ field: 'body/organizationId', rule: 'additionalProperties' }),
    );
  });

  it('erro inesperado → 500 genérico, sem a mensagem interna', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/test/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Erro interno',
      requestId: expect.any(String),
    });
    expect(res.body).not.toContain('segredo');
  });

  it('rota inexistente → 404 no formato ApiError', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/nao-existe' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ statusCode: 404, error: 'Not Found' });
  });
});
