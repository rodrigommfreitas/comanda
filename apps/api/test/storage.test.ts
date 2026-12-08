import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MemoryObjectStorage,
  S3ObjectStorage,
  type ObjectStorage,
} from '../src/platform/storage/index.ts';

/** The same behaviour in both implementations (the memory one is what the other tests use). */
function contract(make: () => ObjectStorage) {
  it('stores and returns the bytes and the content type', async () => {
    const storage = make();
    await storage.ensureReady();
    const key = `teste/${randomUUID()}.webp`;
    await storage.put(key, Buffer.from('bytes da imagem'), 'image/webp');
    const found = await storage.get(key);
    expect(found?.contentType).toBe('image/webp');
    expect(found?.body.toString()).toBe('bytes da imagem');
  });

  it('returns null for a key that does not exist', async () => {
    const storage = make();
    await storage.ensureReady();
    expect(await storage.get(`teste/${randomUUID()}.webp`)).toBeNull();
  });

  it('lets ensureReady run several times when the bucket already exists', async () => {
    const storage = make();
    await storage.ensureReady();
    await expect(storage.ensureReady()).resolves.toBeUndefined();
  });
}

describe('MemoryObjectStorage', () => contract(() => new MemoryObjectStorage()));

/**
 * Against a real S3 service (`pnpm infra:up` locally: the Compose versitygw; in CI, a
 * container started in the previous step). Skipped without `S3_ENDPOINT`.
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
