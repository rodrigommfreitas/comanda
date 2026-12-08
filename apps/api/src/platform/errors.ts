import type { FastifyError, FastifyInstance } from 'fastify';
import type { ApiError } from '@comanda/contract';

type ErrorDetail = NonNullable<ApiError['details']>[number];

/**
 * An error with HTTP meaning, thrown by the services and turned into an `ApiError` by
 * the single error handler. A route never answers an error "by hand".
 */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly error: string;
  readonly details: ErrorDetail[] | undefined;
  /** Extra fields that the schema of that response declares (e.g. the new total on a 409). */
  readonly extra: Readonly<Record<string, string | number>> | undefined;

  constructor(
    statusCode: number,
    error: string,
    message: string,
    details?: ErrorDetail[],
    extra?: Record<string, string | number>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.error = error;
    this.details = details;
    this.extra = extra;
  }
}

// 401 = who are you? 403 = you cannot. 404 before 403 (and for other tenants' resources).
export const unauthorized = (message = 'Autenticação necessária') =>
  new HttpError(401, 'Unauthorized', message);
export const forbidden = (message = 'Sem permissão para esta ação') =>
  new HttpError(403, 'Forbidden', message);
export const notFound = (message = 'Recurso não encontrado') =>
  new HttpError(404, 'Not Found', message);
export const conflict = (message: string) => new HttpError(409, 'Conflict', message);
export const gone = (message: string) => new HttpError(410, 'Gone', message);
export const unsupportedMediaType = (message: string) =>
  new HttpError(415, 'Unsupported Media Type', message);
export const badRequest = (message: string) => new HttpError(400, 'Bad Request', message);
export const unprocessable = (message: string, details?: ErrorDetail[]) =>
  new HttpError(422, 'Unprocessable Content', message, details);

/** Turns the Fastify validator (Ajv) errors into `details`, one per problem. */
function validationDetails(error: FastifyError): ErrorDetail[] {
  return (error.validation ?? []).map((v) => {
    const missing =
      v.keyword === 'required' && 'missingProperty' in v.params
        ? `/${String(v.params.missingProperty)}`
        : '';
    const extra =
      v.keyword === 'additionalProperties' && 'additionalProperty' in v.params
        ? `/${String(v.params.additionalProperty)}`
        : '';
    const where = error.validationContext ?? 'request';
    return {
      field: `${where}${v.instancePath}${missing}${extra}`,
      rule: v.keyword,
      message: v.message ?? 'inválido',
    };
  });
}

/** The single `setErrorHandler` and the 404 for unknown routes. All answer with an `ApiError`. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError | HttpError>((error, request, reply) => {
    const requestId = String(request.id);

    if (error instanceof HttpError) {
      const body: ApiError = {
        statusCode: error.statusCode,
        error: error.error,
        message: error.message,
        requestId,
        ...(error.details ? { details: error.details } : {}),
        ...error.extra,
      };
      return reply.code(error.statusCode).send(body);
    }

    if (error.validation) {
      const body: ApiError = {
        statusCode: 400,
        error: 'Bad Request',
        message: 'O pedido não respeita o contrato',
        details: validationDetails(error),
        requestId,
      };
      return reply.code(400).send(body);
    }

    // Fastify's own errors with a 4xx status (malformed JSON, body too large, 415...).
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      const body: ApiError = {
        statusCode: error.statusCode,
        error: error.code ?? 'Bad Request',
        message: error.message,
        requestId,
      };
      return reply.code(error.statusCode).send(body);
    }

    // Generic 500: the detail only goes to the log, found through the requestId.
    request.log.error({ err: error }, 'unhandled error');
    const body: ApiError = {
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Erro interno',
      requestId,
    };
    return reply.code(500).send(body);
  });

  app.setNotFoundHandler((request, reply) => {
    const body: ApiError = {
      statusCode: 404,
      error: 'Not Found',
      message: `Rota ${request.method} ${request.url} não existe`,
      requestId: String(request.id),
    };
    return reply.code(404).send(body);
  });
}
