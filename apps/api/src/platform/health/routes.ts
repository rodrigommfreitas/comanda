import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { ApiError, Health, Readiness } from '@comanda/contract';

export interface HealthProbes {
  mongo: () => Promise<boolean>;
}

/**
 * `/health`: the process answers (used by Docker to restart it).
 * `/ready`: the dependencies are reachable (used by the proxy to pick instances).
 */
export function healthRoutes(probes: HealthProbes): FastifyPluginAsyncTypebox {
  return async (app) => {
    app.get(
      '/health',
      {
        schema: {
          tags: ['plataforma'],
          summary: 'The process is alive',
          response: { 200: Health, 500: ApiError },
        },
      },
      async () => ({ status: 'ok' as const, uptime: process.uptime() }),
    );

    app.get(
      '/ready',
      {
        schema: {
          tags: ['plataforma'],
          summary: 'The dependencies are reachable',
          response: { 200: Readiness, 503: Readiness, 500: ApiError },
        },
      },
      async (_request, reply) => {
        const mongo = (await probes.mongo()) ? ('up' as const) : ('down' as const);
        const ready = mongo === 'up';
        return reply
          .code(ready ? 200 : 503)
          .send({ status: ready ? 'ready' : 'unavailable', checks: { mongo } });
      },
    );
  };
}
