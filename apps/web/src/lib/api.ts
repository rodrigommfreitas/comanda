import type { Static, TSchema } from 'typebox';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import {
  ApiError,
  AuditPage,
  Category,
  CategoryList,
  MenuDiff,
  MenuPreview,
  MenuVersionList,
  MenuVersionSummary,
  ReportSummary,
  type OrgReportQuery,
  type StoreReportQuery,
  type PublishMenu,
  PriceList,
  PriceListList,
  Product,
  ProductList,
  StationType,
  type CreateCategory,
  type ProductInput,
  type ProductPrices,
  type UpdateCategory,
  BoardView,
  InviteCreated,
  InviteSummary,
  MemberList,
  SessionList,
  type CreateOrgInvite,
  type CreateStoreInvite,
  CounterPaymentResult,
  OrderPage,
  type CreateRefund,
  type OrderStatus,
  PosView,
  type CounterPayment,
  Device,
  DeviceList,
  DeviceSelf,
  PairingStarted,
  StoreAvailability,
  StoreMenu,
  type ApprovePairing,
  FakeIntent,
  OrderList,
  StationVolume,
  StationTypeList,
  type OrderTransition,
  type TicketTransition,
  Health,
  Order,
  PaymentStart,
  TotalChanged,
  type CreateOrder,
  type FakeDecision,
  Me,
  Organization,
  Store,
  StoreList,
  type CreateOrganization,
  type CreateStore,
  type LoginBody,
  type DeleteAccountBody,
  MyOrdersPage,
  type PasswordResetConfirm,
  type PasswordResetRequest,
  type RegisterBody,
  type UpdateOrganization,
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
  /** O corpo tal como veio, para respostas de erro com campos próprios (ex.: o 409 do total). */
  readonly raw: unknown;

  constructor(status: number, body: ApiError | undefined, raw: unknown) {
    super(body?.message ?? `HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.raw = raw;
  }
}

async function request<S extends TSchema>(
  path: string,
  schema: S,
  init: {
    method?: string;
    body?: unknown;
    /** Um ficheiro enviado em bruto (a foto), com o seu próprio `Content-Type`. */
    blob?: Blob;
    headers?: Record<string, string>;
  } = {},
): Promise<Static<S>> {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(init.blob ? { 'content-type': init.blob.type } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    ...(init.blob ? { body: init.blob } : {}),
  });
  const data: unknown = res.status === 204 ? null : await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new ApiRequestError(res.status, Value.Check(ApiError, data) ? data : undefined, data);
  }
  if (!Value.Check(schema, data)) {
    throw new Error(`Resposta de ${path} não respeita o contrato`);
  }
  return data;
}

const NoContent = Type.Null();

/** Os parâmetros definidos, codificados (um cursor tem caracteres que não podem ir crus). */
function toQuery(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return query.toString();
}

// O browser envia só o que o contrato do pedido declara: os tipos vêm do mesmo esquema.
export const api = {
  health: () => request('/api/health', Health),

  register: (body: RegisterBody) => request('/api/auth/register', Me, { method: 'POST', body }),
  login: (body: LoginBody) => request('/api/auth/login', Me, { method: 'POST', body }),
  logout: () => request('/api/auth/logout', NoContent, { method: 'POST' }),
  /** Sempre 202 (exista a conta ou não): a página diz o mesmo nos dois casos. */
  requestPasswordReset: (body: PasswordResetRequest) =>
    request('/api/auth/password-reset', NoContent, { method: 'POST', body }),
  confirmPasswordReset: (body: PasswordResetConfirm) =>
    request('/api/auth/password-reset/confirm', NoContent, { method: 'POST', body }),
  me: () => request('/api/auth/me', Me),
  /** "Os meus pedidos" (os feitos com a conta), por cursor. */
  myOrders: (cursor?: string) => request(`/api/me/orders?${toQuery({ cursor })}`, MyOrdersPage),
  deleteAccount: (body: DeleteAccountBody) =>
    request('/api/me', NoContent, { method: 'DELETE', body }),

  createOrganization: (body: CreateOrganization) =>
    request('/api/orgs', Organization, { method: 'POST', body }),
  organization: (orgId: string) => request(`/api/orgs/${orgId}`, Organization),
  updateOrganization: (orgId: string, body: UpdateOrganization) =>
    request(`/api/orgs/${orgId}`, Organization, { method: 'PATCH', body }),
  listStores: (orgId: string) => request(`/api/orgs/${orgId}/stores`, StoreList),
  createStore: (orgId: string, body: CreateStore) =>
    request(`/api/orgs/${orgId}/stores`, Store, { method: 'POST', body }),
  updateStore: (storeId: string, body: UpdateStore) =>
    request(`/api/stores/${storeId}`, Store, { method: 'PATCH', body }),

  createOrder: (storeId: string, body: CreateOrder, idempotencyKey: string) =>
    request(`/api/stores/${storeId}/orders`, Order, {
      method: 'POST',
      body,
      headers: { 'idempotency-key': idempotencyKey },
    }),
  order: (orderId: string) => request(`/api/orders/${orderId}`, Order),

  // Caixa (POS)
  createPosOrder: (storeId: string, body: CreateOrder, idempotencyKey: string) =>
    request(`/api/stores/${storeId}/pos/orders`, Order, {
      method: 'POST',
      body,
      headers: { 'idempotency-key': idempotencyKey },
    }),
  posQueues: (storeId: string) => request(`/api/stores/${storeId}/pos`, PosView),

  // Equipa: membros, convites e remoção
  orgMembers: (orgId: string) => request(`/api/orgs/${orgId}/members`, MemberList),
  storeMembers: (storeId: string) => request(`/api/stores/${storeId}/members`, MemberList),
  inviteToOrg: (orgId: string, body: CreateOrgInvite) =>
    request(`/api/orgs/${orgId}/invites`, InviteCreated, { method: 'POST', body }),
  inviteToStore: (storeId: string, body: CreateStoreInvite) =>
    request(`/api/stores/${storeId}/invites`, InviteCreated, { method: 'POST', body }),
  removeOrgMember: (orgId: string, userId: string) =>
    request(`/api/orgs/${orgId}/members/${userId}`, NoContent, { method: 'DELETE' }),
  removeStoreMember: (storeId: string, userId: string) =>
    request(`/api/stores/${storeId}/members/${userId}`, NoContent, { method: 'DELETE' }),
  invite: (token: string) => request(`/api/invites/${token}`, InviteSummary),
  acceptInvite: (token: string) => request(`/api/invites/${token}/accept`, Me, { method: 'POST' }),

  // As minhas sessões
  sessions: () => request('/api/me/sessions', SessionList),
  endSession: (id: string) => request(`/api/me/sessions/${id}`, NoContent, { method: 'DELETE' }),
  endOtherSessions: () => request('/api/me/sessions', NoContent, { method: 'DELETE' }),

  // Gerente: lista de pedidos, anular (pela transição) e reembolsos; auditoria
  storeOrders: (storeId: string, query: { status?: OrderStatus; cursor?: string }) =>
    request(`/api/stores/${storeId}/orders?${toQuery(query)}`, OrderPage),
  refundOrder: (orderId: string, body: CreateRefund) =>
    request(`/api/orders/${orderId}/refunds`, Order, { method: 'POST', body }),
  storeAudit: (storeId: string, cursor?: string) =>
    request(`/api/stores/${storeId}/audit?${toQuery({ cursor })}`, AuditPage),
  orgAudit: (orgId: string, cursor?: string) =>
    request(`/api/orgs/${orgId}/audit?${toQuery({ cursor })}`, AuditPage),
  counterPayment: (orderId: string, body: CounterPayment) =>
    request(`/api/orders/${orderId}/counter-payments`, CounterPaymentResult, {
      method: 'POST',
      body,
    }),
  startPayment: (orderId: string) =>
    request(`/api/orders/${orderId}/payments`, PaymentStart, { method: 'POST' }),
  fakeIntent: (intentId: string) => request(`/api/fake-provider/intents/${intentId}`, FakeIntent),
  fakeDecision: (intentId: string, body: FakeDecision) =>
    request(`/api/fake-provider/intents/${intentId}/decision`, FakeIntent, {
      method: 'POST',
      body,
    }),

  stations: (storeId: string) => request(`/api/stores/${storeId}/stations`, StationTypeList),
  kitchenQueue: (storeId: string, stationId: string) =>
    request(`/api/stores/${storeId}/kitchen?station=${stationId}`, OrderList),
  stationVolume: (storeId: string, stationId: string) =>
    request(`/api/stores/${storeId}/volume?station=${stationId}`, StationVolume),
  assemblyQueue: (storeId: string) => request(`/api/stores/${storeId}/assembly`, OrderList),
  board: (storeId: string) => request(`/api/stores/${storeId}/board`, BoardView),
  advanceTicket: (orderId: string, stationId: string, body: TicketTransition) =>
    request(`/api/orders/${orderId}/tickets/${stationId}/transitions`, Order, {
      method: 'POST',
      body,
    }),
  orderTransition: (orderId: string, body: OrderTransition) =>
    request(`/api/orders/${orderId}/transitions`, Order, { method: 'POST', body }),

  storeMenu: (storeId: string) => request(`/api/stores/${storeId}/menu`, StoreMenu),
  storeAvailability: (storeId: string) =>
    request(`/api/stores/${storeId}/availability`, StoreAvailability),
  setProductEnabled: (storeId: string, productId: string, enabled: boolean) =>
    request(`/api/stores/${storeId}/products/${productId}/enabled`, StoreAvailability, {
      method: 'PUT',
      body: { enabled },
    }),
  setAvailability: (storeId: string, productId: string, soldOut: boolean) =>
    request(`/api/stores/${storeId}/availability/${productId}`, StoreAvailability, {
      method: 'PUT',
      body: { soldOut },
    }),

  startPairing: () => request('/api/devices/pairings', PairingStarted, { method: 'POST' }),
  claimPairing: () => request('/api/devices/pairings/claim', DeviceSelf, { method: 'POST' }),
  deviceMe: () => request('/api/devices/me', DeviceSelf),
  approveDevice: (storeId: string, body: ApprovePairing) =>
    request(`/api/stores/${storeId}/devices`, Device, { method: 'POST', body }),
  devices: (storeId: string) => request(`/api/stores/${storeId}/devices`, DeviceList),
  revokeDevice: (storeId: string, deviceId: string) =>
    request(`/api/stores/${storeId}/devices/${deviceId}`, NoContent, { method: 'DELETE' }),

  // Catálogo (backoffice): o rascunho da organização.
  categories: (orgId: string) => request(`/api/orgs/${orgId}/categories`, CategoryList),
  createCategory: (orgId: string, body: CreateCategory) =>
    request(`/api/orgs/${orgId}/categories`, Category, { method: 'POST', body }),
  updateCategory: (orgId: string, id: string, body: UpdateCategory) =>
    request(`/api/orgs/${orgId}/categories/${id}`, Category, { method: 'PATCH', body }),
  deleteCategory: (orgId: string, id: string) =>
    request(`/api/orgs/${orgId}/categories/${id}`, NoContent, { method: 'DELETE' }),
  stationTypes: (orgId: string) => request(`/api/orgs/${orgId}/station-types`, StationTypeList),
  createStationType: (orgId: string, name: string) =>
    request(`/api/orgs/${orgId}/station-types`, StationType, { method: 'POST', body: { name } }),
  renameStationType: (orgId: string, id: string, name: string) =>
    request(`/api/orgs/${orgId}/station-types/${id}`, StationType, {
      method: 'PATCH',
      body: { name },
    }),
  deleteStationType: (orgId: string, id: string) =>
    request(`/api/orgs/${orgId}/station-types/${id}`, NoContent, { method: 'DELETE' }),
  priceLists: (orgId: string) => request(`/api/orgs/${orgId}/price-lists`, PriceListList),
  createPriceList: (orgId: string, name: string) =>
    request(`/api/orgs/${orgId}/price-lists`, PriceList, { method: 'POST', body: { name } }),
  renamePriceList: (orgId: string, id: string, name: string) =>
    request(`/api/orgs/${orgId}/price-lists/${id}`, PriceList, {
      method: 'PATCH',
      body: { name },
    }),
  assignPriceList: (storeId: string, priceListId: string) =>
    request(`/api/stores/${storeId}/price-list`, Store, {
      method: 'PUT',
      body: { priceListId },
    }),
  products: (orgId: string) => request(`/api/orgs/${orgId}/products`, ProductList),
  createProduct: (orgId: string, body: ProductInput) =>
    request(`/api/orgs/${orgId}/products`, Product, { method: 'POST', body }),
  updateProduct: (orgId: string, id: string, body: ProductInput) =>
    request(`/api/orgs/${orgId}/products/${id}`, Product, { method: 'PUT', body }),
  archiveProduct: (orgId: string, id: string) =>
    request(`/api/orgs/${orgId}/products/${id}`, NoContent, { method: 'DELETE' }),
  setPrices: (orgId: string, id: string, body: ProductPrices) =>
    request(`/api/orgs/${orgId}/products/${id}/prices`, Product, { method: 'PUT', body }),
  uploadImage: (orgId: string, id: string, blob: Blob) =>
    request(`/api/orgs/${orgId}/products/${id}/image`, Product, { method: 'PUT', blob }),
  removeImage: (orgId: string, id: string) =>
    request(`/api/orgs/${orgId}/products/${id}/image`, Product, { method: 'DELETE' }),
  menuVersions: (orgId: string) => request(`/api/orgs/${orgId}/menu-versions`, MenuVersionList),
  publishMenu: (orgId: string, body: PublishMenu = {}) =>
    request(`/api/orgs/${orgId}/menu-versions`, MenuVersionSummary, { method: 'POST', body }),
  cancelVersion: (orgId: string, versionId: string) =>
    request(`/api/orgs/${orgId}/menu-versions/${versionId}/cancel`, MenuVersionSummary, {
      method: 'POST',
    }),
  restoreVersion: (orgId: string, versionId: string) =>
    request(`/api/orgs/${orgId}/menu-versions/${versionId}/restore`, MenuVersionSummary, {
      method: 'POST',
    }),
  /** `from`/`to`: 'active', 'draft' ou o id de uma versão. */
  menuDiff: (orgId: string, from: string, to: string) =>
    request(`/api/orgs/${orgId}/menu-diff?${toQuery({ from, to })}`, MenuDiff),
  storeReport: (storeId: string, query: StoreReportQuery) =>
    request(`/api/stores/${storeId}/reports/summary?${toQuery(query)}`, ReportSummary),
  orgReport: (orgId: string, query: OrgReportQuery) =>
    request(`/api/orgs/${orgId}/reports/summary?${toQuery(query)}`, ReportSummary),
  menuPreview: (orgId: string, storeId: string, version: string) =>
    request(`/api/orgs/${orgId}/menu-preview?${toQuery({ store: storeId, version })}`, MenuPreview),
};

/** O 409 "o total mudou": devolve o novo total, ou undefined se o erro for outro. */
export function changedTotal(error: unknown): number | undefined {
  if (error instanceof ApiRequestError && Value.Check(TotalChanged, error.raw)) {
    return error.raw.totalCents;
  }
  return undefined;
}

/** A mensagem a mostrar ao utilizador para um erro de um pedido. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    const detail = error.body?.details?.[0];
    return detail ? `${error.message}: ${detail.field} (${detail.message})` : error.message;
  }
  return 'Não foi possível contactar o servidor.';
}

/** Para onde vai um ecrã emparelhado, conforme o seu tipo. */
export function screenUrl(device: DeviceSelf): string {
  switch (device.kind) {
    case 'board':
      return `/board?store=${device.storeId}`;
    case 'kds_assembly':
      return `/kitchen?store=${device.storeId}&mode=assembly`;
    case 'kds_station':
      return `/kitchen?store=${device.storeId}&station=${device.stationTypeIds[0] ?? ''}`;
    case 'kiosk':
      return '/kiosk';
  }
}
