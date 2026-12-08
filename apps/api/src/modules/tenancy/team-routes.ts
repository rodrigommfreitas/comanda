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
   * After accepting: `identity` issues a NEW session token (against session fixation,
   * plan §10), puts it in the cookie and returns the updated `me`. Wired in `app.ts`:
   * `tenancy` does not import `identity` (which already depends on it).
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
    // ------------------------------------------------------------ organization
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
          summary: 'Invites to an organization role (the link is returned only once)',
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
          summary: 'Removes from the organization and cuts their real-time connections at once',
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

    // ------------------------------------------------------------ store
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
          summary: 'Invites to the store (a store manager only for cashier or kitchen)',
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
          summary: 'Removes from the store and cuts their connections in this store at once',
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

    // ------------------------------------------------------------ the invitee
    app.get(
      '/invites/:token',
      {
        schema: {
          tags,
          summary: 'What the invite grants (without the invited email); 410 if used or expired',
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
          summary:
            'Accepts the invite (only the account with the invited email); renews the session',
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
