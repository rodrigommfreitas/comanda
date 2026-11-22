import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApiError,
  CreateOrder,
  IdempotencyHeaders,
  Order,
  OrderParams,
  StoreParams,
  TotalChanged,
} from '@comanda/contract';
import type { OrdersService } from './service.ts';

export const ORDER_COOKIE = 'comanda_order';
const ORDER_ACCESS_MAX_AGE_S = 2 * 24 * 60 * 60;

/**
 * O cookie de acesso ao pedido fica preso ao caminho `/api/orders/<id>`: o browser só o
 * envia nos pedidos desse pedido, e um convidado pode ter vários pedidos, um cookie cada.
 */
function setOrderCookie(reply: FastifyReply, orderId: string, token: string, secure: boolean) {
  reply.setCookie(ORDER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: `/api/orders/${orderId}`,
    maxAge: ORDER_ACCESS_MAX_AGE_S,
  });
}

export interface OrderRouteOptions {
  service: OrdersService;
  secureCookies: boolean;
}

export function orderRoutes({
  service,
  secureCookies,
}: OrderRouteOptions): FastifyPluginAsyncTypebox {
  const tags = ['pedidos'];
  return async (app) => {
    app.post(
      '/stores/:sid/orders',
      {
        schema: {
          tags,
          summary: 'Cria um pedido por pagar (o servidor calcula os preços)',
          params: StoreParams,
          headers: IdempotencyHeaders,
          body: CreateOrder,
          response: {
            201: Order,
            200: Order, // a mesma Idempotency-Key: o mesmo pedido
            400: ApiError,
            403: ApiError,
            404: ApiError,
            409: TotalChanged,
            422: ApiError,
          },
        },
      },
      async (request, reply) => {
        const { order, accessToken, replayed } = await service.create(
          request.params.sid,
          request.body,
          request.headers['idempotency-key'],
        );
        setOrderCookie(reply, order.id, accessToken, secureCookies);
        return reply.code(replayed ? 200 : 201).send(order);
      },
    );

    app.get(
      '/orders/:id',
      {
        schema: {
          tags,
          summary: 'Detalhe do pedido: o cliente que o fez, ou a equipa da loja',
          params: OrderParams,
          response: { 200: Order, 400: ApiError, 404: ApiError },
        },
      },
      async (request) =>
        service.getForViewer(request.params.id, {
          token: request.cookies[ORDER_COOKIE],
          userId: request.principal?.userId,
        }),
    );
  };
}
