import { Readable } from 'node:stream';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';

export const WID_A = '11111111-1111-4111-8111-111111111111';
export const PID_A = '22222222-2222-4222-8222-222222222222';
export const UID_A = '33333333-3333-4333-8333-333333333333';
export const JID_A = '44444444-4444-4444-8444-444444444444';

export class InMemoryStorage implements StoragePort {
  readonly objects = new Map<string, { bytes: Buffer; contentType: string }>();
  readonly trace: string[] = [];
  failDeleteKey?: string;
  copyObject?: (sourceKey: string, destinationKey: string, contentType?: string) => Promise<void>;

  async putObject(
    key: string,
    body: Buffer | Uint8Array | Readable | string,
    contentType: string,
  ): Promise<void> {
    this.trace.push(`put:${key}`);
    const bytes = Buffer.isBuffer(body)
      ? Buffer.from(body)
      : body instanceof Uint8Array
        ? Buffer.from(body)
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : await (async () => {
              const chunks: Buffer[] = [];
              for await (const chunk of body) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
              }
              return Buffer.concat(chunks);
            })();
    this.objects.set(key, { bytes, contentType });
  }

  async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
    this.trace.push(`putBlobIfAbsent:${key}`);
    if (this.objects.has(key)) return { uploaded: false };
    this.objects.set(key, { bytes: Buffer.from(body), contentType });
    return { uploaded: true };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const item = this.objects.get(key);
    if (!item) throw new Error(`NoSuchKey: ${key}`);
    return Buffer.from(item.bytes);
  }

  async getObjectStream(key: string) {
    const item = this.objects.get(key);
    if (!item) throw new Error(`NoSuchKey: ${key}`);
    return {
      stream: Readable.from([Buffer.from(item.bytes)]),
      contentLength: item.bytes.byteLength,
      contentType: item.contentType,
    };
  }

  async headObject(key: string) {
    const item = this.objects.get(key);
    if (!item) return null;
    return { contentLength: item.bytes.byteLength, contentType: item.contentType };
  }

  async deleteObject(key: string): Promise<void> {
    this.trace.push(`deleteObject:${key}`);
    if (this.failDeleteKey === key) {
      throw new Error(`Simulated S3 delete error for ${key}`);
    }
    this.objects.delete(key);
  }

  async deletePrefix(prefix: string): Promise<number> {
    this.trace.push(`deletePrefix:${prefix}`);
    let count = 0;
    for (const key of this.objects.keys()) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
        count += 1;
      }
    }
    return count;
  }

  async presignPut(key: string): Promise<string> {
    return `https://s3.test/${key}`;
  }

  async presignGet(key: string): Promise<string> {
    return `https://s3.test/${key}`;
  }

  async ensureBucketAndCors(): Promise<void> {}
}

export function createFakeDb(options: {
  selectQueue?: unknown[][];
  onUpdate?: (table: unknown, values: unknown) => unknown[];
  onInsert?: (table: unknown, values: unknown) => unknown[];
  trace?: string[];
}) {
  const queue = [...(options.selectQueue ?? [])];
  const trace = options.trace ?? [];
  const makeSelect = () => {
    const chain = Object.assign(Promise.resolve(queue.shift() ?? []), {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      for: () => chain,
    });
    return chain;
  };

  const exec: Record<string, unknown> = {
    select: makeSelect,
    execute: async () => {
      trace.push('db:execute');
      return [];
    },
    insert: (table: unknown) => ({
      values(values: unknown) {
        trace.push('db:insert');
        const result = Promise.resolve().then(() => options.onInsert ? options.onInsert(table, values) : [values]);
        const chain = Object.assign(result, {
          onConflictDoUpdate: () => chain,
          onConflictDoNothing: () => chain,
          returning: () => result,
        });
        return chain;
      },
    }),
    update: (table: unknown) => ({
      set(values: unknown) {
        trace.push('db:update');
        const result = Promise.resolve().then(() => options.onUpdate ? options.onUpdate(table, values) : [{ id: JID_A }]);
        const chain = Object.assign(result, {
          where: () => chain,
          returning: () => result,
        });
        return chain;
      },
    }),
    delete: () => {
      const result = Promise.resolve([]);
      const chain = Object.assign(result, {
        where: () => chain,
        returning: () => result,
      });
      return chain;
    },
    transaction: async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => {
      trace.push('db:tx:begin');
      const res = await fn(exec as unknown as Database);
      trace.push('db:tx:commit');
      return res;
    },
  };
  return exec as unknown as Database;
}
