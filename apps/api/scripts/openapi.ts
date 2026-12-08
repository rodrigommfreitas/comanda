import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';

/**
 * Generates `apps/api/openapi.json` from the registered routes, without a database.
 * CI runs this and fails if the committed file ends up different.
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
console.log(`openapi.json written to ${target}`);
