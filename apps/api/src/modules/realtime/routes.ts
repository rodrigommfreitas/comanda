import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import { ApiError, OrderParams, StoreParams } from '@comanda/contract';
import { forbidden, HttpError, notFound, unauthorized } from '../../platform/errors.ts';
import {
  accessForStore,
  canUseStation,
  principalKeys,
  type AccessResolver,
} from '../../platform/identity/index.ts';
import { PAIRING_COOKIE, type DevicesService } from '../devices/index.ts';
import { ORDER_COOKIE, type OrdersService } from '../orders/index.ts';
import { parseChannels } from './channels.ts';
import type { SseHub } from './sse.ts';

export interface RealtimeRouteOptions {
  hub: SseHub;
  access: AccessResolver;
  orders: OrdersService;
  devices: DevicesService;
  storeExists(storeId: string): Promise<boolean>;
}

const StreamQuery = Type.Object(
  { channels: Type.String({ minLength: 1, maxLength: 500, pattern: '^[a-z0-9:,-]+$' }) },
  { additionalProperties: false },
);

const tags = ['tempo real'];
// The success response is a text/event-stream, written outside the serializer.
const streamDescription =
  'Fluxo text/event-stream: `id: <seq da loja>` e `data: <StreamEvent em JSON>`. Ao religar, ' +
  'o browser envia `Last-Event-ID` e recebe o que faltou (ou `resync`, se já expirou).';

/** The header `EventSource` sends on its own when reconnecting. */
const lastEventIdOf = (request: { headers: Record<string, string | string[] | undefined> }) => {
  const value = request.headers['last-event-id'];
  return typeof value === 'string' ? value : undefined;
};

export function realtimeRoutes(options: RealtimeRouteOptions): FastifyPluginAsyncTypebox {
  const { hub, access, orders } = options;
  return async (app) => {
    app.get(
      '/stores/:sid/stream',
      {
        schema: {
          tags,
          summary: 'One SSE connection per screen, with several store channels',
          description: streamDescription,
          params: StoreParams,
          querystring: StreamQuery,
          response: { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        const storeId = request.params.sid;
        const specs = parseChannels(request.query.channels, storeId);
        if (!Array.isArray(specs)) {
          throw new HttpError(400, 'Bad Request', 'Canais inválidos', [specs]);
        }

        // Each channel is authorized ON OPEN, with the same rules as the routes.
        const needsIdentity = specs.some((s) => s.requirement.kind !== 'public');
        if (needsIdentity) {
          const principal = request.principal;
          if (!principal) throw unauthorized();
          const granted = await accessForStore(access, principal, storeId);
          if (!granted) throw notFound(); // another store: do not even confirm it exists
          for (const spec of specs) {
            const req = spec.requirement;
            if (req.kind === 'permission' && !granted.permissions.has(req.permission)) {
              throw forbidden(`Sem permissão para o canal ${spec.busChannel.split(':')[0]}`);
            }
            // A station KDS only opens the channels of ITS stations.
            if (spec.stationTypeId && !canUseStation(granted, spec.stationTypeId)) {
              throw forbidden('Esta posição não é deste ecrã');
            }
          }
        } else if (!(await options.storeExists(storeId))) {
          throw notFound();
        }

        hub.stream(
          request,
          reply,
          specs.map((s) => s.busChannel),
          request.principal ? { keys: principalKeys(request.principal), storeId } : undefined,
          { storeId, lastEventId: lastEventIdOf(request) },
        );
      },
    );

    app.get(
      '/orders/:id/stream',
      {
        schema: {
          tags,
          summary: 'The order status live (the customer who placed it, or the store staff)',
          description: streamDescription,
          params: OrderParams,
          response: { 400: ApiError, 404: ApiError },
        },
      },
      async (request, reply) => {
        // The same rules as GET /orders/:id: throws 404 to whoever cannot see it.
        const order = await orders.getForViewer(request.params.id, {
          token: request.cookies[ORDER_COOKIE],
          principal: request.principal,
        });
        const owner = request.principal
          ? { keys: principalKeys(request.principal), storeId: order.storeId }
          : undefined;
        hub.stream(request, reply, [`order:${order.storeId}:${order.id}`], owner, {
          storeId: order.storeId,
          lastEventId: lastEventIdOf(request),
        });
      },
    );

    app.get(
      '/devices/pairings/stream',
      {
        schema: {
          tags,
          summary: 'The unpaired screen waits here for `pairing.approved`',
          description: streamDescription,
          response: { 404: ApiError },
        },
      },
      async (request, reply) => {
        const pairingId = await options.devices.pairingIdFor(request.cookies[PAIRING_COOKIE]);
        if (!pairingId) throw notFound('Emparelhamento desconhecido: peça um novo código');
        hub.stream(request, reply, [`pairing:${pairingId}`]);
      },
    );
  };
}
