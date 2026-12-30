import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { studioAssetArchiveConfig } from '../infra/config.ts';
import { createLogger, sanitizeLogErrorMessage } from '../infra/logger.ts';
import { StorageService } from '../infra/storage.ts';
import { STUDIO_ASSET_PREFIX as prefix, studioAssetMime } from '../entrypoints/studio-asset-types.ts';

const manifestKey = prefix + '.archive/manifest.json';
const lockKey = prefix + '.archive/lock';
const retentionMs = 7 * 24 * 60 * 60 * 1000;
const manifestSchema = z.object({
  current: z.array(z.string()),
  retired: z.record(z.string(), z.number().nonnegative()),
});

function assetKey(name: string) {
  if (!name || /\.map$/i.test(name) || name.split('/').some(part => !part || part.startsWith('.') || part.includes('\\'))) {
    throw new Error('Invalid Studio archive asset name');
  }
  return prefix + name;
}

// Serialize even the inventory read with cleanup. A rollback may need a file
// that another job is about to delete. Only the lease owner can release it.
async function acquire(storage: StorageService) {
  const client = storage.internalClient;
  const target = { Bucket: storage.bucket, Key: lockKey };
  const owner = randomUUID();
  for (;;) {
    try {
      const { ETag } = await client.send(new PutObjectCommand({ ...target, Body: owner, IfNoneMatch: '*' }));
      if (!ETag) throw new Error('Missing Studio archive lease ETag');
      return () => client.send(new DeleteObjectCommand({ ...target, IfMatch: ETag }));
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412) throw error;
    }
    const lock = await client.send(new HeadObjectCommand(target)).catch(error => {
      if (error.name !== 'NotFound') throw error;
      return undefined;
    });
    // The command has a four-minute hard deadline, including time waiting here.
    if (lock?.ETag && lock.LastModified && Date.now() - lock.LastModified.getTime() > 600_000) {
      await client.send(new DeleteObjectCommand({ ...target, IfMatch: lock.ETag }));
    } else {
      await sleep(500);
    }
  }
}

async function forEachAsset(names: string[], run: (name: string) => Promise<void>) {
  const pending = names.values();
  // Drain all workers before releasing the lease, including on failure.
  const results = await Promise.allSettled(Array.from({ length: 16 }, async () => {
    for (const name of pending) await run(name);
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

export async function archiveStudioAssets(storage: StorageService, directory: string, now = Date.now) {
  const logger = createLogger();
  const counts = { uploaded: 0, skipped: 0, deleted: 0 };
  const deadline = import.meta.main ? setTimeout(() => {
    logger.error('Studio asset archive exceeded four minutes', counts);
    process.exit(0);
  }, 240_000) : undefined;
  try {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    const current = entries.filter(entry => entry.isFile() && !/\.map$/i.test(entry.name))
      .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
    if (!current.length) throw new Error('Empty Studio build');
    const release = await acquire(storage);
    try {
      const keys = new Set(await storage.listKeys(prefix));
      const previous = keys.has(manifestKey)
        ? manifestSchema.parse(JSON.parse((await storage.getObjectBuffer(manifestKey)).toString()))
        : { current: [], retired: {} };
      const missing = current.filter(name => !keys.has(assetKey(name)));
      counts.skipped = current.length - missing.length;
      await forEachAsset(missing, async name => {
        const mime = studioAssetMime(name) ?? 'application/octet-stream';
        await storage.putObject(assetKey(name), await readFile(path.join(directory, name)), mime);
        counts.uploaded++;
      });

      const timestamp = now();
      const retired = new Map<string, number>(Object.entries(previous.retired));
      for (const name of previous.current) retired.set(name, timestamp);
      for (const name of current) retired.delete(name);
      const serialize = () => JSON.stringify({ current, retired: Object.fromEntries(retired) });
      // Persist rollback protection even if a subsequent cleanup request fails.
      const next = serialize();
      if (next !== JSON.stringify(previous)) await storage.putObject(manifestKey, next, 'application/json');

      const expired = [...retired].filter(([, since]) => timestamp - since > retentionMs);
      await forEachAsset(expired.map(([name]) => name), async name => {
        const key = assetKey(name);
        if (keys.has(key)) {
          await storage.deleteObject(key);
          counts.deleted++;
        }
        retired.delete(name);
      });
      if (expired.length) await storage.putObject(manifestKey, serialize(), 'application/json');
    } finally {
      await release();
    }
    logger.info('Studio asset archive complete', counts);
  } catch (error) {
    logger.error('Studio asset archive failed', { ...counts, error: sanitizeLogErrorMessage(error) });
  } finally {
    clearTimeout(deadline);
  }
}

if (import.meta.main) {
  let storage: StorageService | undefined;
  try {
    const config = studioAssetArchiveConfig.parse(process.env);
    if (config.STUDIO_ASSET_ARCHIVE_ENABLED) {
      storage = new StorageService({
        bucket: config.S3_BUCKET, region: config.S3_REGION, endpoint: config.S3_ENDPOINT,
        forcePathStyle: config.S3_FORCE_PATH_STYLE,
        accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      });
      await archiveStudioAssets(storage, 'studio/build/editor-assets');
    }
  } catch (error) {
    createLogger().error('Studio asset archive startup failed', { error: sanitizeLogErrorMessage(error) });
  } finally {
    storage?.close();
  }
}
