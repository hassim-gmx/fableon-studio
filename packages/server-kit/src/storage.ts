import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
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

  async presignGet(key: string, expiresInSeconds = 300, downloadName?: string): Promise<string> {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(downloadName
          ? {
              ResponseContentDisposition: `attachment; filename="${downloadName.replace(/"/g, "")}"`,
            }
          : {}),
      }),
      { expiresIn: Math.min(expiresInSeconds, MAX_PRESIGN_SECONDS) },
    );
  }

  /**
   * Stream a large object in parts (exports): bytes are buffered and uploaded in parts of exactly
   * `partSize` (only the last part may be smaller, as S3 and Cloudflare R2 require), so memory
   * stays flat however big the file gets. Call `finish` or `abort`.
   */
  async multipart(
    key: string,
    contentType: string,
    partSize = 8 * 1024 * 1024,
  ): Promise<{
    uploadId: string;
    write: (chunk: Buffer) => Promise<void>;
    finish: () => Promise<void>;
    abort: () => Promise<void>;
  }> {
    const created = await this.s3.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
    );
    const uploadId = created.UploadId;
    if (!uploadId) throw new Error("The storage service did not start the upload");
    const parts: { ETag: string; PartNumber: number }[] = [];
    let pending: Buffer[] = [];
    let pendingSize = 0;
    const upload = async (body: Buffer) => {
      const PartNumber = parts.length + 1;
      const res = await this.s3.send(
        new UploadPartCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber,
          Body: body,
        }),
      );
      parts.push({ ETag: res.ETag ?? "", PartNumber });
    };
    return {
      uploadId,
      write: async (chunk) => {
        pending.push(chunk);
        pendingSize += chunk.length;
        // Cut parts of exactly partSize; whatever is left waits for the next write.
        while (pendingSize >= partSize) {
          const all = Buffer.concat(pending);
          await upload(all.subarray(0, partSize));
          const rest = all.subarray(partSize);
          pending = rest.length ? [rest] : [];
          pendingSize = rest.length;
        }
      },
      finish: async () => {
        if (pendingSize > 0 || parts.length === 0) await upload(Buffer.concat(pending));
        pending = [];
        pendingSize = 0;
        await this.s3.send(
          new CompleteMultipartUploadCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            MultipartUpload: { Parts: parts },
          }),
        );
      },
      abort: async () => {
        await this.s3
          .send(
            new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }),
          )
          .catch(() => undefined);
      },
    };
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
