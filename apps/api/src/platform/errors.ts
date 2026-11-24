import type { FastifyError, FastifyInstance } from 'fastify';
import type { ApiError } from '@comanda/contract';

type ErrorDetail = NonNullable<ApiError['details']>[number];

/**
 * Erro com significado HTTP, lançado pelos serviços e convertido em `ApiError`
 * pelo único error handler. Nunca se responde a um erro "à mão" numa rota.
 */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly error: string;
  readonly details: ErrorDetail[] | undefined;
  /** Campos a mais que o esquema dessa resposta declara (ex.: o novo total num 409). */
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

// 401 = quem és? 403 = não podes. 404 antes de 403 (e para recursos de outro inquilino).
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

/** Converte os erros do validador do Fastify (Ajv) em `details`, um por problema. */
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

/** O único `setErrorHandler` e o 404 para rotas inexistentes. Todos respondem com `ApiError`. */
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

    // Erros do próprio Fastify com estado 4xx (JSON malformado, corpo grande demais, 415...).
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      const body: ApiError = {
        statusCode: error.statusCode,
        error: error.code ?? 'Bad Request',
        message: error.message,
        requestId,
      };
      return reply.code(error.statusCode).send(body);
    }

    // 500 genérico: o detalhe fica só no log, encontrado pelo requestId.
    request.log.error({ err: error }, 'erro não tratado');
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
