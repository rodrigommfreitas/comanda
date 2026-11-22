import { Type } from 'typebox';

/** Todos os ids são UUID em string (o `_id` do MongoDB passa a `id` na fronteira). */
export const Uuid = Type.String({ format: 'uuid' });

export const IdParam = Type.Object({ id: Uuid }, { additionalProperties: false });
export type IdParam = Type.Static<typeof IdParam>;

/** Um problema concreto num pedido inválido (um por campo ou regra). */
export const ErrorDetail = Type.Object({
  field: Type.String(),
  rule: Type.String(),
  message: Type.String(),
});
export type ErrorDetail = Type.Static<typeof ErrorDetail>;

/**
 * O único formato de erro da API. Gerado num só `setErrorHandler`.
 * O `requestId` permite encontrar o erro nos logs.
 */
export const ApiError = Type.Object({
  statusCode: Type.Integer({ minimum: 400, maximum: 599 }),
  error: Type.String(),
  message: Type.String(),
  details: Type.Optional(Type.Array(ErrorDetail)),
  requestId: Type.String(),
});
export type ApiError = Type.Static<typeof ApiError>;
