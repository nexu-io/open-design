import { isCloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { PrismGameObjectStore } from '../../shared/prism-game-cloud-store.ts';

function isObjectNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (isCloudError(error) && error.status === 404) return true;
  const err = error as {
    name?: string;
    Code?: string;
    code?: string;
    status?: number;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    err.name === 'NotFound' ||
    err.name === 'NoSuchKey' ||
    err.name === 'NoSuchBucket' ||
    err.Code === 'NoSuchKey' ||
    err.Code === 'NoSuchBucket' ||
    err.code === 'ENOENT' ||
    err.status === 404 ||
    err.$metadata?.httpStatusCode === 404
  );
}

/**
 * Adapts the cloud `StoragePort` (S3 CAS) into the storage-agnostic `PrismGameObjectStore`
 * consumed by the stateless Prism game catalog & bundle loader.
 */
export function createStoragePrismGameObjectStore(storage: StoragePort): PrismGameObjectStore {
  return {
    async getObjectBuffer(key: string, maxBytes?: number): Promise<Buffer | null> {
      try {
        return await storage.getObjectBuffer(key, maxBytes);
      } catch (error) {
        if (isObjectNotFoundError(error)) return null;
        throw error;
      }
    },
    async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
      await storage.putObject(key, body, contentType, body.byteLength);
    },
    async putBlobIfAbsent(key: string, body: Buffer, contentType: string): Promise<{ uploaded: boolean }> {
      return storage.putBlobIfAbsent(key, body, contentType);
    },
    async headObject(key: string): Promise<{ contentLength: number } | null> {
      const head = await storage.headObject(key);
      return head ? { contentLength: head.contentLength } : null;
    },
  };
}
