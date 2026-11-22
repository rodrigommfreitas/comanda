import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { ApiError, LoginBody, Me, RegisterBody } from '@comanda/contract';
import { principalOf, type Guards } from '../../platform/identity/index.ts';
import type { IdentityService, IssuedSession } from './service.ts';

export const SESSION_COOKIE = 'comanda_session';

export interface IdentityRouteOptions {
  service: IdentityService;
  guards: Guards;
  secureCookies: boolean;
  loginRateLimitMax: number;
}

const tags = ['contas e sessão'];

function setSessionCookie(reply: FastifyReply, session: IssuedSession, secure: boolean): void {
  reply.setCookie(SESSION_COOKIE, session.token, {
    httpOnly: true, // o JavaScript da página não o lê: um XSS não rouba a sessão
    sameSite: 'lax', // não vai em POSTs vindos de outros sites (CSRF)
    secure, // só em produção: em http://localhost o browser recusaria o cookie
    path: '/',
    expires: session.expiresAt,
  });
}

export function identityRoutes(options: IdentityRouteOptions): FastifyPluginAsyncTypebox {
  const { service, guards, secureCookies } = options;

  return async (app) => {
    app.post(
      '/auth/register',
      {
        schema: {
          tags,
          summary: 'Cria uma conta e abre a sessão',
          body: RegisterBody,
          response: { 201: Me, 400: ApiError, 403: ApiError, 409: ApiError },
        },
      },
      async (request, reply) => {
        const { me, session } = await service.register(request.body, request.headers['user-agent']);
        setSessionCookie(reply, session, secureCookies);
        return reply.code(201).send(me);
      },
    );

    app.post(
      '/auth/login',
      {
        config: {
          rateLimit: {
            max: options.loginRateLimitMax,
            timeWindow: '1 minute',
            // Depois de o corpo ser lido e validado: o email faz parte da chave.
            hook: 'preHandler',
            // Por IP E email: trava a força bruta sobre uma conta sem bloquear um escritório
            // inteiro (vários clientes atrás do mesmo IP).
            keyGenerator: (request) => {
              const body: unknown = request.body;
              const email =
                typeof body === 'object' &&
                body !== null &&
                'email' in body &&
                typeof body.email === 'string'
                  ? body.email.trim().toLowerCase()
                  : '';
              return `${request.ip}:${email}`;
            },
          },
        },
        schema: {
          tags,
          summary: 'Abre uma sessão (cookie httpOnly)',
          body: LoginBody,
          response: { 200: Me, 400: ApiError, 401: ApiError, 403: ApiError, 429: ApiError },
        },
      },
      async (request, reply) => {
        const { me, session } = await service.login(
          request.body,
          request.headers['user-agent'],
          request.cookies[SESSION_COOKIE],
        );
        setSessionCookie(reply, session, secureCookies);
        return me;
      },
    );

    app.post(
      '/auth/logout',
      {
        schema: {
          tags,
          summary: 'Termina a sessão deste browser (sempre 204)',
          response: { 204: Type.Null(), 403: ApiError },
        },
      },
      async (request, reply) => {
        await service.logout(request.cookies[SESSION_COOKIE]);
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.code(204).send(null);
      },
    );

    app.get(
      '/auth/me',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags,
          security: [{ sessionCookie: [] }],
          summary: 'Quem sou e onde tenho papéis',
          response: { 200: Me, 401: ApiError },
        },
      },
      async (request) => service.me(principalOf(request).userId),
    );
  };
}
