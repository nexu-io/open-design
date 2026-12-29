import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';

export interface ObjectHeadResult {
  readonly contentLength: number;
  readonly contentType?: string;
}

export interface ObjectStreamResult {
  readonly stream: Readable;
  readonly contentLength: number;
  readonly contentType?: string;
  readonly rangeStart?: number;
  readonly rangeEnd?: number;
  readonly totalLength: number;
}

export interface WorkflowObjectStorage {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getObjectBuffer(key: string): Promise<Buffer | null>;
  headObject(key: string): Promise<ObjectHeadResult | null>;
  getObjectStream(key: string, range?: { start: number; end: number }): Promise<ObjectStreamResult | null>;
}

const ALLOWED_KEY_PREFIX = 'workflow-apps/';

function assertSafeKey(key: string): string {
  if (!key.startsWith(ALLOWED_KEY_PREFIX) || key.includes('..') || key.includes('\\')) {
    throw new Error(`Invalid workflow-apps storage key: ${key}`);
  }
  return key;
}

export function createS3ObjectStorage(options: {
  readonly endpoint?: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
  readonly forcePathStyle?: boolean;
}): WorkflowObjectStorage {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    forcePathStyle: options.forcePathStyle ?? true,
    ...(options.accessKeyId && options.secretAccessKey
      ? { credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } }
      : {}),
  });

  return {
    async putObject(key, body, contentType) {
      const safeKey = assertSafeKey(key);
      await client.send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: safeKey,
          Body: body,
          ContentType: contentType,
          ContentLength: body.byteLength,
        }),
      );
    },

    async getObjectBuffer(key) {
      const safeKey = assertSafeKey(key);
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: options.bucket, Key: safeKey }));
        if (!res.Body) return null;
        const bytes = await res.Body.transformToByteArray();
        return Buffer.from(bytes);
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'NoSuchKey' || name === 'NotFound') return null;
        throw err;
      }
    },

    async headObject(key) {
      const safeKey = assertSafeKey(key);
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket: options.bucket, Key: safeKey }));
        return {
          contentLength: Number(res.ContentLength ?? 0),
          contentType: res.ContentType,
        };
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'NotFound' || name === 'NoSuchKey') return null;
        throw err;
      }
    },

    async getObjectStream(key, range) {
      const safeKey = assertSafeKey(key);
      const head = await this.headObject(safeKey);
      if (!head) return null;
      const rangeHeader = range ? `bytes=${range.start}-${range.end}` : undefined;
      const res = await client.send(
        new GetObjectCommand({
          Bucket: options.bucket,
          Key: safeKey,
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        }),
      );
      if (!res.Body) return null;
      const stream =
        res.Body instanceof Readable
          ? res.Body
          : Readable.fromWeb(res.Body.transformToWebStream() as Parameters<typeof Readable.fromWeb>[0]);
      const contentLength = range ? range.end - range.start + 1 : head.contentLength;
      return {
        stream,
        contentLength,
        contentType: res.ContentType ?? head.contentType,
        ...(range ? { rangeStart: range.start, rangeEnd: range.end } : {}),
        totalLength: head.contentLength,
      };
    },
  };
}

export function createMemoryObjectStorage(): WorkflowObjectStorage & { readonly objects: Map<string, { body: Buffer; contentType: string }> } {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    objects,
    async putObject(key, body, contentType) {
      objects.set(assertSafeKey(key), { body: Buffer.from(body), contentType });
    },
    async getObjectBuffer(key) {
      const entry = objects.get(assertSafeKey(key));
      return entry ? Buffer.from(entry.body) : null;
    },
    async headObject(key) {
      const entry = objects.get(assertSafeKey(key));
      return entry ? { contentLength: entry.body.byteLength, contentType: entry.contentType } : null;
    },
    async getObjectStream(key, range) {
      const entry = objects.get(assertSafeKey(key));
      if (!entry) return null;
      const slice = range ? entry.body.subarray(range.start, range.end + 1) : entry.body;
      return {
        stream: Readable.from([slice]),
        contentLength: slice.byteLength,
        contentType: entry.contentType,
        ...(range ? { rangeStart: range.start, rangeEnd: range.end } : {}),
        totalLength: entry.body.byteLength,
      };
    },
  };
}
