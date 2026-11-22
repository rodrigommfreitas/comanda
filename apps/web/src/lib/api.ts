import type { Static, TSchema } from 'typebox';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import {
  ApiError,
  Health,
  Me,
  Organization,
  Store,
  StoreList,
  type CreateOrganization,
  type CreateStore,
  type LoginBody,
  type RegisterBody,
  type UpdateStore,
} from '@comanda/contract';

/**
 * Cliente HTTP tipado a partir de `packages/contract`. Nada de `fetch` solto com tipos
 * escritos à mão: a resposta é verificada contra o MESMO esquema que o servidor usa,
 * e o `Value.Check` estreita o tipo sem nenhum `as`.
 *
 * Os caminhos são relativos (`/api/...`): o site e a API estão na mesma origem, por isso
 * o cookie de sessão (httpOnly) vai sozinho e não há CORS.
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
  init: { method?: string; body?: unknown } = {},
): Promise<Static<S>> {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    ...(init.body !== undefined
      ? { body: JSON.stringify(init.body), headers: { 'content-type': 'application/json' } }
      : {}),
  });
  const data: unknown = res.status === 204 ? null : await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new ApiRequestError(res.status, Value.Check(ApiError, data) ? data : undefined);
  }
  if (!Value.Check(schema, data)) {
    throw new Error(`Resposta de ${path} não respeita o contrato`);
  }
  return data;
}

const NoContent = Type.Null();

// O browser envia só o que o contrato do pedido declara: os tipos vêm do mesmo esquema.
export const api = {
  health: () => request('/api/health', Health),

  register: (body: RegisterBody) => request('/api/auth/register', Me, { method: 'POST', body }),
  login: (body: LoginBody) => request('/api/auth/login', Me, { method: 'POST', body }),
  logout: () => request('/api/auth/logout', NoContent, { method: 'POST' }),
  me: () => request('/api/auth/me', Me),

  createOrganization: (body: CreateOrganization) =>
    request('/api/orgs', Organization, { method: 'POST', body }),
  listStores: (orgId: string) => request(`/api/orgs/${orgId}/stores`, StoreList),
  createStore: (orgId: string, body: CreateStore) =>
    request(`/api/orgs/${orgId}/stores`, Store, { method: 'POST', body }),
  updateStore: (storeId: string, body: UpdateStore) =>
    request(`/api/stores/${storeId}`, Store, { method: 'PATCH', body }),
};

/** A mensagem a mostrar ao utilizador para um erro de um pedido. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    const detail = error.body?.details?.[0];
    return detail ? `${error.message}: ${detail.field} (${detail.message})` : error.message;
  }
  return 'Não foi possível contactar o servidor.';
}
