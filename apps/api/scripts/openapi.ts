import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';

/**
 * Gera `apps/api/openapi.json` a partir das rotas registadas, sem base de dados.
 * A CI corre isto e falha se o ficheiro versionado ficar diferente.
 */
const config = loadConfig({ NODE_ENV: 'test', MONGO_URL: 'mongodb://unused' });
const app = await buildApp({
  config,
  bus: new MemoryEventBus(),
  probes: { mongo: async () => false },
});
await app.ready();

const target = fileURLToPath(new URL('../openapi.json', import.meta.url));
await writeFile(target, `${JSON.stringify(app.swagger(), null, 2)}\n`);
await app.close();
console.log(`openapi.json escrito em ${target}`);
