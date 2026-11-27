import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** "auto" for R2. */
  region?: string;
  /** MinIO needs path-style addressing; R2 and S3 work with it too. */
  forcePathStyle?: boolean;
}

/** Presigned URLs live for minutes, never hours (KICKOFF 4.7). */
export const MAX_PRESIGN_SECONDS = 15 * 60;

export class ObjectStore {
  private readonly s3: S3Client;
  readonly bucket: string;

  constructor(cfg: StorageConfig) {
    this.bucket = cfg.bucket;
    this.s3 = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region ?? "auto",
      forcePathStyle: cfg.forcePathStyle ?? true,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }

  async put(
    key: string,
    body: Buffer | Uint8Array | string,
    contentType: string,
    metadata?: Record<string, string>,
  ): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(metadata ? { Metadata: metadata } : {}),
      }),
    );
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!res.Body) return null;
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      if (err instanceof NoSuchKey || err instanceof NotFound) return null;
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err) {
      if (err instanceof NotFound || err instanceof NoSuchKey) return false;
      if (typeof err === "object" && err !== null && "$metadata" in err) {
        const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode;
        if (status === 404) return false;
      }
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async presignGet(key: string, expiresInSeconds = 300): Promise<string> {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: Math.min(expiresInSeconds, MAX_PRESIGN_SECONDS),
    });
  }

  async presignPut(key: string, contentType: string, expiresInSeconds = 300): Promise<string> {
    return getSignedUrl(
      this.s3,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      {
        expiresIn: Math.min(expiresInSeconds, MAX_PRESIGN_SECONDS),
      },
    );
  }
}

const KEY_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/**
 * Content-addressed key: tenants/<tenant>/<kind>/<sha256>.<ext>. Same inputs, same key, so a
 * repeat request finds the object instead of paying for it again.
 */
export function contentKey(tenantId: string, kind: string, sha: string, ext: string): string {
  if (
    !KEY_SEGMENT.test(tenantId) ||
    !KEY_SEGMENT.test(kind) ||
    !/^[a-f0-9]{64}$/.test(sha) ||
    !/^[a-z0-9]{2,5}$/.test(ext)
  ) {
    throw new Error("contentKey: invalid segment");
  }
  return `tenants/${tenantId}/${kind}/${sha}.${ext}`;
}
