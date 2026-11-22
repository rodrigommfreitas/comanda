import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { AppConfig } from './config.ts';
import type { EventBus } from './platform/eventbus/index.ts';
import { registerErrorHandling } from './platform/errors.ts';
import { healthRoutes, type HealthProbes } from './platform/health/routes.ts';
import { loggerOptions } from './platform/logger.ts';

/** Tudo o que a app recebe de fora. Os testes passam as suas versões (ex.: outra base de dados). */
export interface AppDeps {
  config: AppConfig;
  bus: EventBus;
  probes: HealthProbes;
}

/**
 * Monta a app sem a pôr a escutar: `main.api.ts` faz o `listen`, os testes usam `inject`.
 */
export async function buildApp(deps: AppDeps) {
  // O type provider TEM de ser encadeado aqui. Chamado mais tarde sobre uma variável,
  // compila e não faz nada (lab 04).
  const app = Fastify({
    logger: loggerOptions(deps.config),
    genReqId: () => randomUUID(),
    ajv: {
      customOptions: {
        // Por omissão, o Fastify APAGA em silêncio as propriedades a mais. Queremos um 400:
        // corpos fechados (`additionalProperties: false`) recusam mass assignment.
        removeAdditional: false,
      },
    },
  }).withTypeProvider<TypeBoxTypeProvider>();

  registerErrorHandling(app);

  // O swagger regista-se ANTES das rotas, senão não as vê.
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Comanda API',
        version: '0.1.0',
        description: 'Pedidos e cozinha em tempo real para cadeias de serviço rápido.',
      },
      servers: [{ url: '/' }],
    },
  });
  // Em `/api/docs` para ficar atrás do mesmo prefixo que o Caddy encaminha para a API.
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  await app.register(healthRoutes(deps.probes), { prefix: '/api' });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
