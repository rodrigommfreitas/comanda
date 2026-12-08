import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ApiError,
  DeleteAccountBody,
  LoginBody,
  Me,
  PasswordResetConfirm,
  PasswordResetRequest,
  RegisterBody,
  SessionList,
  SessionParams,
} from '@comanda/contract';
import { principalOf, userIdOf, type Guards } from '../../platform/identity/index.ts';
import type { PasswordReset } from './password-reset.ts';
import type { IdentityService, IssuedSession } from './service.ts';

export const SESSION_COOKIE = 'comanda_session';

export interface IdentityRouteOptions {
  service: IdentityService;
  passwordReset: PasswordReset;
  deleteAccount: (userId: string, password: string) => Promise<void>;
  guards: Guards;
  secureCookies: boolean;
  loginRateLimitMax: number;
  passwordResetRateLimitMax: number;
}

/**
 * The key of the per IP AND email limits (login and reset): stops brute force (or spam)
 * against one account without blocking a whole office behind the same IP. Runs in
 * `preHandler`, after the body is read and validated.
 */
function ipAndEmail(request: FastifyRequest): string {
  const body: unknown = request.body;
  const email =
    typeof body === 'object' && body !== null && 'email' in body && typeof body.email === 'string'
      ? body.email.trim().toLowerCase()
      : '';
  return `${request.ip}:${email}`;
}

const tags = ['contas e sessão'];

export function setSessionCookie(
  reply: FastifyReply,
  session: IssuedSession,
  secure: boolean,
): void {
  reply.setCookie(SESSION_COOKIE, session.token, {
    httpOnly: true, // page JavaScript cannot read it: an XSS does not steal the session
    sameSite: 'lax', // not sent on POSTs from other sites (CSRF)
    secure, // only in production: on http://localhost the browser would refuse the cookie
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
          summary: 'Creates an account and opens the session',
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
            // After the body is read and validated: the email is part of the key.
            hook: 'preHandler',
            keyGenerator: ipAndEmail,
          },
        },
        schema: {
          tags,
          summary: 'Opens a session (httpOnly cookie)',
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
          summary: "Ends this browser's session (always 204)",
          response: { 204: Type.Null(), 403: ApiError },
        },
      },
      async (request, reply) => {
        await service.logout(request.cookies[SESSION_COOKIE]);
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.code(204).send(null);
      },
    );

    // ------------------------------------------------------------ recuperar a palavra-passe
    app.post(
      '/auth/password-reset',
      {
        config: {
          rateLimit: {
            max: options.passwordResetRateLimitMax,
            timeWindow: '1 hour',
            hook: 'preHandler',
            // Against using the form to flood someone's mailbox.
            keyGenerator: ipAndEmail,
          },
        },
        schema: {
          tags,
          summary: 'Sends a link to choose a new password (always 202)',
          description:
            'A resposta é a mesma exista a conta ou não, e chega antes do envio: nem ela nem o tempo dela revelam que emails estão registados.',
          body: PasswordResetRequest,
          response: { 202: Type.Null(), 400: ApiError, 403: ApiError, 429: ApiError },
        },
      },
      async (request, reply) => {
        // No `await`: sending (and the account lookup) continues after the response.
        void options.passwordReset
          .request(request.body.email)
          .catch((error: unknown) => request.log.error({ error }, 'password reset not sent'));
        return reply.code(202).send(null);
      },
    );

    app.post(
      '/auth/password-reset/confirm',
      {
        config: { rateLimit: { max: options.loginRateLimitMax, timeWindow: '1 minute' } },
        schema: {
          tags,
          summary: 'Changes the password with the emailed token and ends every session',
          body: PasswordResetConfirm,
          response: {
            204: Type.Null(),
            400: ApiError,
            403: ApiError,
            410: ApiError,
            429: ApiError,
          },
        },
      },
      async (request, reply) => {
        await options.passwordReset.confirm(request.body.token, request.body.password);
        // This browser's session (if any) also ended: the cookie stops working.
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.code(204).send(null);
      },
    );

    app.get(
      '/auth/me',
      {
        preHandler: guards.requireUser,
        schema: {
          tags,
          security: [{ sessionCookie: [] }],
          summary: 'Who I am and where I have roles',
          response: { 200: Me, 401: ApiError },
        },
      },
      async (request) => service.me(userIdOf(request)),
    );

    // ------------------------------------------------------------ session management
    /** This browser's session id (people-only routes: the principal is a session). */
    const currentSession = (request: Parameters<typeof principalOf>[0]) => {
      const principal = principalOf(request);
      return principal.kind === 'user' ? principal.sessionId : '';
    };
    const sessionTags = ['contas e sessão'];
    const mine = { 401: ApiError, 403: ApiError } as const;

    app.delete(
      '/me',
      {
        preHandler: guards.requireUser,
        schema: {
          tags: sessionTags,
          security: [{ sessionCookie: [] }],
          summary: 'Deletes my account (asks for the password again)',
          description:
            'Sai de todas as equipas (409 se for a única dona de uma organização), os pedidos ficam sem nome nem email, e todas as sessões terminam.',
          body: DeleteAccountBody,
          response: { 204: Type.Null(), 400: ApiError, 409: ApiError, ...mine },
        },
      },
      async (request, reply) => {
        await options.deleteAccount(userIdOf(request), request.body.password);
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.code(204).send(null);
      },
    );

    app.get(
      '/me/sessions',
      {
        preHandler: guards.requireUser,
        schema: {
          tags: sessionTags,
          security: [{ sessionCookie: [] }],
          summary: "My open sessions (and which one is this browser's)",
          response: { 200: SessionList, ...mine },
        },
      },
      async (request) => ({
        items: await service.sessions(userIdOf(request), currentSession(request)),
      }),
    );

    app.delete(
      '/me/sessions',
      {
        preHandler: guards.requireUser,
        schema: {
          tags: sessionTags,
          security: [{ sessionCookie: [] }],
          summary: "Ends every other session (only this browser's remains)",
          response: { 204: Type.Null(), ...mine },
        },
      },
      async (request, reply) => {
        await service.endOtherSessions(userIdOf(request), currentSession(request));
        return reply.code(204).send(null);
      },
    );

    app.delete(
      '/me/sessions/:id',
      {
        preHandler: guards.requireUser,
        schema: {
          tags: sessionTags,
          security: [{ sessionCookie: [] }],
          summary: "Ends one of my sessions (this browser's also clears the cookie)",
          params: SessionParams,
          response: { 204: Type.Null(), 400: ApiError, 404: ApiError, ...mine },
        },
      },
      async (request, reply) => {
        await service.endSession(userIdOf(request), request.params.id);
        if (request.params.id === currentSession(request)) {
          reply.clearCookie(SESSION_COOKIE, { path: '/' });
        }
        return reply.code(204).send(null);
      },
    );
  };
}
