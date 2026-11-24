import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MemoryObjectStorage,
  S3ObjectStorage,
  type ObjectStorage,
} from '../src/platform/storage/index.ts';

/** O mesmo comportamento nas duas implementações (a de memória é a dos outros testes). */
function contract(make: () => ObjectStorage) {
  it('guarda e devolve os bytes e o tipo', async () => {
    const storage = make();
    await storage.ensureReady();
    const key = `teste/${randomUUID()}.webp`;
    await storage.put(key, Buffer.from('bytes da imagem'), 'image/webp');
    const found = await storage.get(key);
    expect(found?.contentType).toBe('image/webp');
    expect(found?.body.toString()).toBe('bytes da imagem');
  });

  it('uma chave que não existe → null', async () => {
    const storage = make();
    await storage.ensureReady();
    expect(await storage.get(`teste/${randomUUID()}.webp`)).toBeNull();
  });

  it('ensureReady pode correr várias vezes (o bucket já existe)', async () => {
    const storage = make();
    await storage.ensureReady();
    await expect(storage.ensureReady()).resolves.toBeUndefined();
  });
}

describe('MemoryObjectStorage', () => contract(() => new MemoryObjectStorage()));

/**
 * Contra um serviço S3 real (`pnpm infra:up` localmente: o versitygw do Compose; na CI,
 * um contentor arrancado no passo anterior). Sem `S3_ENDPOINT`, salta-se.
 */
const S3_ENDPOINT = process.env.S3_ENDPOINT;
describe.skipIf(!S3_ENDPOINT)('S3ObjectStorage', () =>
  contract(
    () =>
      new S3ObjectStorage({
        endpoint: S3_ENDPOINT ?? '',
        bucket: process.env.S3_BUCKET ?? 'comanda-test',
        region: 'us-east-1',
        accessKeyId: process.env.S3_ACCESS_KEY ?? '',
        secretAccessKey: process.env.S3_SECRET_KEY ?? '',
      }),
  ),
);
