import { Type } from 'typebox';

/** Every id is a string UUID (MongoDB's `_id` becomes `id` at the boundary). */
export const Uuid = Type.String({ format: 'uuid' });

export const IdParam = Type.Object({ id: Uuid }, { additionalProperties: false });
export type IdParam = Type.Static<typeof IdParam>;

/** One concrete problem in an invalid request (one per field or rule). */
export const ErrorDetail = Type.Object({
  field: Type.String(),
  rule: Type.String(),
  message: Type.String(),
});
export type ErrorDetail = Type.Static<typeof ErrorDetail>;

/**
 * The API's only error format. Produced in a single `setErrorHandler`.
 * The `requestId` lets you find the error in the logs.
 */
export const ApiError = Type.Object({
  statusCode: Type.Integer({ minimum: 400, maximum: 599 }),
  error: Type.String(),
  message: Type.String(),
  details: Type.Optional(Type.Array(ErrorDetail)),
  requestId: Type.String(),
});
export type ApiError = Type.Static<typeof ApiError>;
