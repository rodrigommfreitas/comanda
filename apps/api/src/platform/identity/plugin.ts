import type { FastifyInstance } from 'fastify';
import { forbidden } from '../errors.ts';
import type { Door } from './principal.ts';

/**
 * Resolves the Principal ONCE per request, trying the ports in order.
 * Roles do not come from here: the guards read them from the database on every request,
 * so that a demotion takes effect immediately.
 */
export function registerIdentity(app: FastifyInstance, doors: readonly Door[]): void {
  app.decorateRequest('principal', null);
  app.decorateRequest('access', null);
  app.addHook('onRequest', async (request) => {
    for (const door of doors) {
      const principal = await door(request);
      if (principal) {
        request.principal = principal;
        return;
      }
    }
  });
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defence, on top of `SameSite=Lax`: a mutation from a browser on another origin is
 * refused. Without an `Origin` header (curl, server to server) there is no browser to trick.
 */
export function registerOriginCheck(app: FastifyInstance, allowed: ReadonlySet<string>): void {
  app.addHook('onRequest', async (request) => {
    if (!UNSAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin !== undefined && !allowed.has(origin)) {
      throw forbidden('Origem não autorizada');
    }
  });
}
