import {
  CreateBucketCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';

export interface StoredObject {
  body: Buffer;
  contentType: string;
}

/**
 * Where files are stored (product images). An interface, like the EventBus: in production
 * it is S3 (or compatible: R2, versitygw, MinIO), in tests it is memory. Modules never
 * know which.
 *
 * Keys are never rewritten: a new image has a new key. That is why responses can be cached
 * "forever" (`immutable`), and already published menu versions keep showing the image
 * they had.
 */
export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** null if the key does not exist. */
  get(key: string): Promise<StoredObject | null>;
  /** Creates the bucket if it does not exist yet (at startup). */
  ensureReady(): Promise<void>;
}

export class MemoryObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, StoredObject>();

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
  }

  async get(key: string): Promise<StoredObject | null> {
    return this.objects.get(key) ?? null;
  }

  async ensureReady(): Promise<void> {}

  /** For tests. */
  get size(): number {
    return this.objects.size;
  }
}

export interface S3Settings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(settings: S3Settings) {
    this.bucket = settings.bucket;
    this.client = new S3Client({
      endpoint: settings.endpoint,
      region: settings.region,
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
      // `http://host/bucket/key` instead of `http://bucket.host/key`: compatible services
      // on localhost have no DNS for subdomains.
      forcePathStyle: true,
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!result.Body) return null;
      return {
        body: Buffer.from(await result.Body.transformToByteArray()),
        contentType: result.ContentType ?? 'application/octet-stream',
      };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  async ensureReady(): Promise<void> {
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      // It already exists (from a previous startup): the normal case.
      if (
        error instanceof S3ServiceException &&
        ['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name)
      ) {
        return;
      }
      throw error;
    }
  }
}

/** S3 if there is `S3_ENDPOINT`; otherwise memory (tests, or development without Docker). */
export function createObjectStorage(config: {
  S3_ENDPOINT?: string | undefined;
  S3_BUCKET: string;
  S3_REGION: string;
  S3_ACCESS_KEY?: string | undefined;
  S3_SECRET_KEY?: string | undefined;
}): ObjectStorage {
  if (!config.S3_ENDPOINT) return new MemoryObjectStorage();
  if (!config.S3_ACCESS_KEY || !config.S3_SECRET_KEY) {
    throw new Error('S3_ENDPOINT requires S3_ACCESS_KEY and S3_SECRET_KEY');
  }
  return new S3ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    bucket: config.S3_BUCKET,
    region: config.S3_REGION,
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  });
}
