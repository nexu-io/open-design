import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { studioAssetArchiveConfig } from '../infra/config.ts';
import { createLogger, sanitizeLogErrorMessage } from '../infra/logger.ts';
import { StorageService } from '../infra/storage.ts';
import { isHashedAsset, STUDIO_ASSET_PREFIX as prefix, studioAssetMime } from '../entrypoints/studio-asset-types.ts';

// Before enabling the switch, configure 14-day expiry on studio-editor-assets/
// in that bucket or files will accumulate. Each upload restarts the 14 days.
// Versioned buckets also need noncurrent-version expiration for studio-editor-assets/.
export async function archiveStudioAssets(storage: Pick<StorageService, 'putObject'>, directory: string) {
  const logger = createLogger();
  const counts = { uploaded: 0, failed: 0 };
  const controller = new AbortController();
  const { signal } = controller;
  let firstError: string | undefined;

  async function upload() {
    const entries = await readdir(directory, { withFileTypes: true });
    const assets = entries.filter(entry => entry.isFile() && isHashedAsset(entry.name));
    if (!assets.length) throw new Error('Empty Studio build');
    const pending = assets.values();
    await Promise.all(Array.from({ length: 16 }, async () => {
      for (const { name } of pending) {
        if (signal.aborted) return;
        try {
          const data = await readFile(path.join(directory, name), { signal });
          const mime = studioAssetMime(name) ?? 'application/octet-stream';
          await storage.putObject(prefix + name, data, mime, data.length, signal);
          counts.uploaded++;
        } catch (error) {
          counts.failed++;
          firstError ??= name + ': ' + sanitizeLogErrorMessage(error);
        }
      }
    }));
    if (firstError) throw new Error(firstError);
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      upload(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('deadline exceeded'));
        }, 240_000);
      }),
    ]);
    logger.info('Studio asset archive complete', counts);
  } catch (error) {
    logger.error('Studio asset archive failed and is incomplete', { ...counts, error: sanitizeLogErrorMessage(error) });
    if (signal.aborted && import.meta.main) process.exit(0);
  } finally {
    clearTimeout(timer);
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
    createLogger().error('Studio asset archive skipped because startup failed', { error: sanitizeLogErrorMessage(error) });
  } finally {
    storage?.close();
  }
}
