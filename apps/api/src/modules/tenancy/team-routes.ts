import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import {
  ApiError,
  CreateOrgInvite,
  CreateStoreInvite,
  InviteCreated,
  InviteParams,
  InviteSummary,
  Me,
  MemberList,
  OrgMemberParams,
  OrgParams,
  StoreMemberParams,
  StoreParams,
} from '@comanda/contract';
import { auditContextOf } from '../../platform/audit.ts';
import { accessOf, userIdOf, type Guards } from '../../platform/identity/index.ts';
import type { TeamService } from './team.ts';

export interface TeamRouteOptions {
  team: TeamService;
  guards: Guards;
  /**
   * Depois de aceitar: o `identity` emite um token de sessão NOVO (contra a fixação de
   * sessão, plano §10), põe-no no cookie e devolve o `me` atualizado. Liga-se em
   * `app.ts`: o `tenancy` não importa o `identity` (que já depende dele).
   */
  afterAccept(request: FastifyRequest, reply: FastifyReply, userId: string): Promise<Me>;
}

const tags = ['equipa'];
const NoContent = Type.Null();
const security = [{ sessionCookie: [] }];
const errors = { 400: ApiError, 401: ApiError, 403: ApiError, 404: ApiError } as const;

export function teamRoutes({
  team,
  guards,
  afterAccept,
}: TeamRouteOptions): FastifyPluginAsyncTypebox {
  const org = { org: 'oid' } as const;
  const store = { store: 'sid' } as const;
  const storeCtx = (request: FastifyRequest, storeId: string) => ({
    organizationId: accessOf(request).tenant.organizationId,
    storeId,
  });
  return async (app) => {
    // ------------------------------------------------------------ organização
    app.get(
      '/orgs/:oid/members',
      {
        preHandler: guards.requirePermission('org:members', org),
        schema: { tags, security, params: OrgParams, response: { 200: MemberList, ...errors } },
      },
      async (request) => ({ items: await team.organizationMembers(accessOf(request).tenant) }),
    );

    app.post(
      '/orgs/:oid/invites',
      {
        preHandler: guards.requirePermission('org:members', org),
        schema: {
          tags,
          security,
          summary: 'Convida para um papel na organização (a ligação vem uma só vez)',
          params: OrgParams,
          body: CreateOrgInvite,
          response: { 201: InviteCreated, ...errors },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await team.inviteToOrganization(
              accessOf(request).tenant,
              request.body,
              auditContextOf(request),
            ),
          ),
    );

    app.delete(
      '/orgs/:oid/members/:uid',
      {
        preHandler: guards.requirePermission('org:members', org),
        schema: {
          tags,
          security,
          summary: 'Remove da organização e corta já as suas ligações em tempo real',
          params: OrgMemberParams,
          response: { 204: NoContent, ...errors, 422: ApiError },
        },
      },
      async (request, reply) => {
        await team.removeFromOrganization(
          accessOf(request).tenant,
          request.params.uid,
          auditContextOf(request),
        );
        return reply.code(204).send(null);
      },
    );

    // ------------------------------------------------------------ loja
    app.get(
      '/stores/:sid/members',
      {
        preHandler: guards.requirePermission('store:members', store),
        schema: { tags, security, params: StoreParams, response: { 200: MemberList, ...errors } },
      },
      async (request) => ({
        items: await team.storeMembers(storeCtx(request, request.params.sid)),
      }),
    );

    app.post(
      '/stores/:sid/invites',
      {
        preHandler: guards.requirePermission('store:members', store),
        schema: {
          tags,
          security,
          summary: 'Convida para a loja (um gerente de loja só para caixa ou cozinha)',
          params: StoreParams,
          body: CreateStoreInvite,
          response: { 201: InviteCreated, ...errors },
        },
      },
      async (request, reply) =>
        reply
          .code(201)
          .send(
            await team.inviteToStore(
              storeCtx(request, request.params.sid),
              accessOf(request),
              request.body,
              auditContextOf(request),
            ),
          ),
    );

    app.delete(
      '/stores/:sid/members/:uid',
      {
        preHandler: guards.requirePermission('store:members', store),
        schema: {
          tags,
          security,
          summary: 'Remove da loja e corta já as suas ligações nesta loja',
          params: StoreMemberParams,
          response: { 204: NoContent, ...errors },
        },
      },
      async (request, reply) => {
        await team.removeFromStore(
          storeCtx(request, request.params.sid),
          accessOf(request),
          request.params.uid,
          auditContextOf(request),
        );
        return reply.code(204).send(null);
      },
    );

    // ------------------------------------------------------------ quem foi convidado
    app.get(
      '/invites/:token',
      {
        schema: {
          tags,
          summary: 'O que o convite dá (sem o email convidado); 410 se usado ou expirado',
          params: InviteParams,
          response: { 200: InviteSummary, 400: ApiError, 404: ApiError, 410: ApiError },
        },
      },
      async (request) => team.summary(request.params.token),
    );

    app.post(
      '/invites/:token/accept',
      {
        preHandler: guards.requireUser,
        schema: {
          tags,
          security,
          summary: 'Aceita o convite (só a conta com o email convidado); renova a sessão',
          params: InviteParams,
          response: { 200: Me, ...errors, 410: ApiError },
        },
      },
      async (request, reply) => {
        const userId = userIdOf(request);
        await team.accept(request.params.token, userId, auditContextOf(request));
        return afterAccept(request, reply, userId);
      },
    );
  };
}
