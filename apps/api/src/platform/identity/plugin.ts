import type { FastifyInstance } from 'fastify';
import { forbidden } from '../errors.ts';
import type { Door } from './principal.ts';

/**
 * Resolve o Principal UMA vez por pedido, tentando as portas por ordem.
 * Os papéis não vêm daqui: são lidos pelas guardas, da base de dados, em cada pedido,
 * para que uma despromoção tenha efeito imediato.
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
 * Defesa CSRF, além do `SameSite=Lax`: uma mutação vinda de um browser noutra origem é
 * recusada. Sem cabeçalho `Origin` (curl, servidor a servidor) não há browser a enganar.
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
