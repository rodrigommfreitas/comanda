import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { ApiError, Health } from '@comanda/contract';

/**
 * Cliente HTTP tipado a partir de `packages/contract`. Nada de `fetch` solto com tipos
 * escritos à mão: a resposta é verificada contra o MESMO esquema que o servidor usa,
 * e o `Value.Check` estreita o tipo sem nenhum `as`.
 *
 * Os caminhos são relativos (`/api/...`): o site e a API estão na mesma origem.
 */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: ApiError | undefined;

  constructor(status: number, body: ApiError | undefined) {
    super(body?.message ?? `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function request<S extends TSchema>(
  path: string,
  schema: S,
  init?: RequestInit,
): Promise<Static<S>> {
  const res = await fetch(path, { ...init, credentials: 'same-origin' });
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new ApiRequestError(res.status, Value.Check(ApiError, data) ? data : undefined);
  }
  if (!Value.Check(schema, data)) {
    throw new Error(`Resposta de ${path} não respeita o contrato`);
  }
  return data;
}

export const api = {
  health: () => request('/api/health', Health),
};
