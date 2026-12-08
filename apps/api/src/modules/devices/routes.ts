import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ApiError,
  ApprovePairing,
  Device,
  DeviceList,
  DeviceParams,
  DeviceSelf,
  PairingStarted,
  StoreParams,
} from '@comanda/contract';
import { notFound } from '../../platform/errors.ts';
import { accessOf, principalOf, type Guards } from '../../platform/identity/index.ts';
import type { StoreContext } from '../../platform/tenancy-context.ts';
import { auditContextOf } from '../../platform/audit.ts';
import { PAIRING_TTL_MS, type DevicesService } from './service.ts';

/** The waiting screen's secret: only sent with requests to /api/devices/pairings. */
export const PAIRING_COOKIE = 'comanda_pairing';
export const PAIRING_COOKIE_PATH = '/api/devices/pairings';
/** The paired screen's credential: sent with every request (httpOnly, long-lived). */
export const DEVICE_COOKIE = 'comanda_device';
const DEVICE_COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;

export interface DeviceRouteOptions {
  service: DevicesService;
  guards: Guards;
  secureCookies: boolean;
  rateLimitMax: number;
}

function storeContext(request: Parameters<typeof accessOf>[0], storeId: string): StoreContext {
  return { organizationId: accessOf(request).tenant.organizationId, storeId };
}

const tags = ['dispositivos'];
const security = [{ sessionCookie: [] }];
const NoContent = Type.Null();

export function deviceRoutes({
  service,
  guards,
  secureCookies,
  rateLimitMax,
}: DeviceRouteOptions): FastifyPluginAsyncTypebox {
  const manage = guards.requirePermission('device:manage', { store: 'sid' });
  return async (app) => {
    // ------------------------------------------------------------ the screen
    app.post(
      '/devices/pairings',
      {
        config: { rateLimit: { max: rateLimitMax, timeWindow: '1 minute' } },
        schema: {
          tags,
          summary: 'An unpaired screen asks for a 6-digit code (valid for 10 min)',
          response: { 201: PairingStarted, 403: ApiError, 429: ApiError },
        },
      },
      async (_request, reply) => {
        const { secret, userCode, expiresAt } = await service.startPairing();
        reply.setCookie(PAIRING_COOKIE, secret, {
          httpOnly: true,
          sameSite: 'lax',
          secure: secureCookies,
          path: PAIRING_COOKIE_PATH,
          maxAge: PAIRING_TTL_MS / 1000,
        });
        return reply.code(201).send({ userCode, expiresAt });
      },
    );

    app.post(
      '/devices/pairings/claim',
      {
        schema: {
          tags,
          summary: 'The approved screen receives ITS credential (once)',
          response: { 200: DeviceSelf, 403: ApiError, 404: ApiError, 409: ApiError, 410: ApiError },
        },
      },
      async (request, reply) => {
        const { credential, device } = await service.claim(request.cookies[PAIRING_COOKIE]);
        reply.setCookie(DEVICE_COOKIE, credential, {
          httpOnly: true, // an XSS on the screen does not take the credential
          sameSite: 'lax',
          secure: secureCookies,
          path: '/',
          maxAge: DEVICE_COOKIE_MAX_AGE_S,
        });
        reply.clearCookie(PAIRING_COOKIE, { path: PAIRING_COOKIE_PATH });
        return device;
      },
    );

    app.get(
      '/devices/me',
      {
        preHandler: guards.requireAuth,
        schema: {
          tags,
          summary: 'The screen itself: what it is and which store (404 for people)',
          response: { 200: DeviceSelf, 401: ApiError, 404: ApiError },
        },
      },
      async (request) => {
        const principal = principalOf(request);
        if (principal.kind !== 'device') throw notFound('Este pedido não vem de um dispositivo');
        return service.self(principal);
      },
    );

    // ------------------------------------------------------------ o gerente
    app.post(
      '/stores/:sid/devices',
      {
        preHandler: manage,
        config: {
          // Against guessing 6-digit codes: 10 attempts per minute per approver.
          rateLimit: {
            max: rateLimitMax,
            timeWindow: '1 minute',
            hook: 'preHandler',
            keyGenerator: (request) =>
              `${request.ip}:${request.principal?.kind === 'user' ? request.principal.userId : ''}`,
          },
        },
        schema: {
          tags,
          security,
          summary: 'Approves a screen code and says what it is',
          params: StoreParams,
          body: ApprovePairing,
          response: {
            201: Device,
            400: ApiError,
            401: ApiError,
            403: ApiError,
            404: ApiError,
            409: ApiError,
            410: ApiError,
            422: ApiError,
            429: ApiError,
          },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await service.approve(
              storeContext(request, request.params.sid),
              request.body,
              auditContextOf(request),
            ),
          ),
    );

    app.get(
      '/stores/:sid/devices',
      {
        preHandler: manage,
        schema: {
          tags,
          security,
          params: StoreParams,
          response: { 200: DeviceList, 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError },
        },
      },
      async (request) => ({ items: await service.list(storeContext(request, request.params.sid)) }),
    );

    app.delete(
      '/stores/:sid/devices/:id',
      {
        preHandler: manage,
        schema: {
          tags,
          security,
          summary: 'Revokes: the credential stops working and open connections close',
          params: DeviceParams,
          response: { 204: NoContent, 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        await service.revoke(
          storeContext(request, request.params.sid),
          request.params.id,
          auditContextOf(request),
        );
        return reply.code(204).send(null);
      },
    );
  };
}
