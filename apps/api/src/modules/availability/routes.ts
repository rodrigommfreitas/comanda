import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  AvailabilityParams,
  SetAvailability,
  SetProductEnabled,
  StoreAvailability,
  StoreParams,
} from '@comanda/contract';
import { auditContextOf } from '../../platform/audit.ts';
import { accessOf, type Guards } from '../../platform/identity/index.ts';
import type { AvailabilityService } from './service.ts';

const tags = ['disponibilidade'];
const security = [{ sessionCookie: [] }];
const errors = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

export function availabilityRoutes(
  service: AvailabilityService,
  guards: Guards,
): FastifyPluginAsyncTypebox {
  const ctxOf = (request: Parameters<typeof accessOf>[0], storeId: string) => ({
    organizationId: accessOf(request).tenant.organizationId,
    storeId,
  });
  return async (app) => {
    app.get(
      '/stores/:sid/availability',
      {
        preHandler: guards.requireAccess({ store: 'sid' }),
        schema: {
          tags,
          security,
          params: StoreParams,
          response: { 200: StoreAvailability, ...errors },
        },
      },
      async (request) =>
        service.list(ctxOf(request, request.params.sid), accessOf(request).permissions),
    );

    app.put(
      '/stores/:sid/availability/:productId',
      {
        // Caixa, cozinha (pessoas ou KDS emparelhados) e gerente.
        preHandler: guards.requirePermission('availability:edit', { store: 'sid' }),
        schema: {
          tags,
          security,
          summary: 'Esgota ou repõe um produto nesta loja (em direto em todos os canais)',
          params: AvailabilityParams,
          body: SetAvailability,
          response: { 200: StoreAvailability, ...errors },
        },
      },
      async (request) =>
        service.set(
          ctxOf(request, request.params.sid),
          accessOf(request).permissions,
          request.params.productId,
          request.body.soldOut,
        ),
    );

    app.put(
      '/stores/:sid/products/:productId/enabled',
      {
        // O gerente (e o dono). A política da cadeia verifica-se no serviço (403).
        preHandler: guards.requirePermission('product:toggle', { store: 'sid' }),
        schema: {
          tags,
          security,
          summary:
            'A loja passa a servir, ou deixa de servir, um produto do catálogo (se a política da cadeia deixar)',
          params: AvailabilityParams,
          body: SetProductEnabled,
          response: { 200: StoreAvailability, ...errors },
        },
      },
      async (request) =>
        service.setEnabled(
          ctxOf(request, request.params.sid),
          auditContextOf(request),
          accessOf(request).permissions,
          request.params.productId,
          request.body.enabled,
        ),
    );
  };
}
