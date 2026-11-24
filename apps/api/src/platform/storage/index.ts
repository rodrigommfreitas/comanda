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
 * Onde ficam os ficheiros (as fotos dos produtos). Uma interface, como o EventBus: em
 * produção é S3 (ou compatível: R2, versitygw, MinIO), nos testes é memória. Os módulos
 * nunca sabem qual é.
 *
 * As chaves nunca se reescrevem: uma foto nova tem uma chave nova. Por isso as respostas
 * podem ficar em cache "para sempre" (`immutable`), e as versões já publicadas do menu
 * continuam a mostrar a foto que tinham.
 */
export interface ObjectStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** null se a chave não existe. */
  get(key: string): Promise<StoredObject | null>;
  /** Cria o bucket se ainda não existir (no arranque). */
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

  /** Para os testes. */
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
      // `http://host/bucket/chave` em vez de `http://bucket.host/chave`: os serviços
      // compatíveis em localhost não têm DNS para subdomínios.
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
      // Já existe (de um arranque anterior): é o caso normal.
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

/** S3 se houver `S3_ENDPOINT`; senão, memória (testes, ou desenvolvimento sem Docker). */
export function createObjectStorage(config: {
  S3_ENDPOINT?: string | undefined;
  S3_BUCKET: string;
  S3_REGION: string;
  S3_ACCESS_KEY?: string | undefined;
  S3_SECRET_KEY?: string | undefined;
}): ObjectStorage {
  if (!config.S3_ENDPOINT) return new MemoryObjectStorage();
  if (!config.S3_ACCESS_KEY || !config.S3_SECRET_KEY) {
    throw new Error('S3_ENDPOINT precisa de S3_ACCESS_KEY e S3_SECRET_KEY');
  }
  return new S3ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    bucket: config.S3_BUCKET,
    region: config.S3_REGION,
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  });
}
