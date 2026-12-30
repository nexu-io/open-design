import type { StoragePort } from '../contracts/storage.ts';
import type { Logger } from '../infra/logger.ts';
import { STUDIO_ASSET_PREFIX, studioAssetMime } from './studio-asset-types.ts';
import { matchesIfNoneMatch } from './api-static-helpers.ts';
import { buildCompressedStaticResponse } from './static-compression.ts';

export function createStudioAssetFallback(storage: StoragePort, logger: Logger) {
  const misses = new Map<string, number>();
  let active = 0;
  let windowEnd = 0;
  let reads = 0;
  const busy = new Error('Studio archive read limit reached');

  async function load(key: string) {
    // Limit distinct fast misses as well as concurrent reads. Cache hits and
    // requests sharing an in-flight load do not consume this budget.
    if (Date.now() >= windowEnd) {
      reads = 0;
      windowEnd = Date.now() + 1000;
    }
    if (active >= 12 || reads >= 120) throw busy;
    reads++;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    active++;
    try {
      const read = storage.getObjectBuffer(key, 32 * 1024 * 1024, controller.signal);
      return await Promise.race([
        read,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error('Studio asset read timed out'));
          }, 1500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      active--;
    }
  }

  return async (pathname: string, method: string, headers: Headers) => {
    const match = /^\/editor-assets\/([\w.-]+-[\w-]{8}(\.[a-z0-9]+))$/.exec(pathname);
    if (!match || match[1].length > 255 || match[1].includes('..') || match[2] === '.map') return null;
    const mime = studioAssetMime(match[1]);
    if (!mime || (misses.get(pathname) ?? 0) > Date.now()) return null;
    const key = STUDIO_ASSET_PREFIX + match[1];
    try {
      const response = await buildCompressedStaticResponse(key, mime, matchesIfNoneMatch, {
        load: () => load(key),
        immutable: true,
        cacheControl: 'public, max-age=31536000, immutable',
        headOnly: method === 'HEAD',
        acceptEncoding: headers.get('accept-encoding'),
        etag: true,
        ifNoneMatch: headers.get('if-none-match'),
      });
      logger.info('Studio asset archive', { outcome: response ? 'hit' : 'miss' });
      return response;
    } catch (error) {
      if (error === busy) {
        logger.info('Studio asset archive', { outcome: 'limited' });
        return null;
      }
      if (misses.size >= 1024) misses.delete(misses.keys().next().value!);
      misses.set(pathname, Date.now() + 5000);
      const missing = error instanceof Error && error.name === 'NoSuchKey';
      logger.info('Studio asset archive', { outcome: missing ? 'miss' : 'error' });
      return null;
    }
  };
}
