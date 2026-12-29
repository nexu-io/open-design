import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import type { ProjectStore } from '../projects/store.ts';
import { renameWithRetry } from '../rename-with-retry.ts';
import { ffmpegMedia, stillImageDemuxer } from './ffmpeg.ts';
import { deleteCachedFrames, hash, maintainThumbnails, prefix } from './thumbnail-cache.ts';
import { ThumbnailQueue } from './thumbnail-queue.ts';

const queue = new ThumbnailQueue();
const failures = new Map<string, number>();

async function revision(source: string) {
  const info = await lstat(source, { bigint: true });
  if (!info.isFile()) throw new Error('Invalid source');
  return hash([info.size, info.mtimeNs, info.ctimeNs, info.ino].join(':'));
}

async function cacheDirectory(root: string, create: boolean) {
  const dir = path.join(root, 'assets/thumbnails');
  if (create) await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid cache directory');
  return dir;
}

export async function removeAssetThumbnails(root: string, relativePath: string) {
  try {
    const dir = await cacheDirectory(root, false);
    await deleteCachedFrames(dir, relativePath);
  } catch {
    // Missing or read-only derived files must not block deletion of the original.
  }
}

async function cachedFrame(file: string, source: string, relative: string, version: string, size: number, signal: AbortSignal) {
  const info = await lstat(file).catch(() => null);
  if (info?.isFile() && info.size > 0 && info.size < 4 * 1024 * 1024) return readFile(file);
  if (info && !info.isFile()) throw new Error('Invalid cache entry');
  const key = source + ':' + version;
  const failed = () => (failures.get(key) ?? 0) > Date.now();
  if (failed() || !(await ffmpegMedia.resolveMediaBinaries()).ffmpeg) throw new Error('Thumbnail unavailable');

  return queue.run(file, signal, async shared => {
    if (failed() || await revision(source) !== version) throw new Error('Thumbnail unavailable');
    const dir = path.dirname(file);
    const temporary = path.join(dir, '.thumb-.tmp-' + randomUUID() + path.extname(file));
    try {
      const ok = await ffmpegMedia.extractVideoPosterFrame(source, temporary, shared, size);
      shared.throwIfAborted();
      if (!ok) {
        if (failures.size >= 512) failures.delete(failures.keys().next().value!);
        failures.set(key, Date.now() + 60_000);
        throw new Error('Thumbnail unavailable');
      }
      const bytes = await readFile(temporary);
      await maintainThumbnails(dir, {
        name: path.basename(file), relative, version,
        publish: async () => {
          shared.throwIfAborted();
          if (await revision(source) !== version) throw new Error('Source changed');
          await renameWithRetry(temporary, file);
          // Deletion or replacement can race with Windows sharing retries.
          if (await revision(source).catch(() => null) !== version) {
            await rm(file, { force: true });
            throw new Error('Source changed');
          }
        },
      });
      return bytes;
    } finally {
      await rm(temporary, { force: true });
    }
  });
}

export async function assetThumbnail(store: ProjectStore, id: string, request: Request) {
  const params = new URL(request.url).searchParams;
  const relative = params.get('path') ?? '';
  const size = params.get('w') ?? '480';
  const video = /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(relative);
  if (!isSafeRelativeAssetPath(relative) || !relative.startsWith('assets/') || /^assets\/thumbnails\//i.test(relative)
    || !(video || /\.(png|jpe?g|bmp|webp|gif|avif)$/i.test(relative)) || !['320', '480', '640'].includes(size)) {
    return new Response(null, { status: 400 });
  }

  try {
    const source = await store.resolveAssetAbsolutePath(id, relative);
    const version = await revision(source);
    const demuxer = video ? undefined : await stillImageDemuxer(source);
    const jpeg = video || demuxer === 'jpeg_pipe' || demuxer === 'bmp_pipe';
    const name = prefix(relative) + version + '-' + size + (jpeg ? '.jpg' : '.png');
    const { rootDir } = await store.getProject(id);
    const dir = await cacheDirectory(rootDir, true);
    await maintainThumbnails(dir);
    // URLs are path-based and may be reused after an external edit or restore.
    const headers = { 'Cache-Control': 'private, no-cache', ETag: '"' + name + '"' };
    if (request.headers.get('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers });
    const result = await cachedFrame(path.join(dir, name), source, relative, version, Number(size), request.signal);
    return new Response(new Uint8Array(result), {
      headers: { ...headers, 'Content-Type': jpeg ? 'image/jpeg' : 'image/png' },
    });
  } catch {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
}
