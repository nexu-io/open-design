import { createReadStream } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { createS3Client } from './storage/s3.js';

export const WEB_STATIC_S3_PREFIX = 'web-static/';
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const DEFAULT_SYNC_CONCURRENCY = 8;

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

export interface StaticAssetFallbackResult {
  body: ReadableStream<Uint8Array>;
  contentLength?: number;
  contentType?: string;
}

export interface StaticAssetFallback {
  getStaticAsset(assetPath: string, signal?: AbortSignal): Promise<StaticAssetFallbackResult | null>;
  onError?: (error: unknown, assetPath: string) => void;
}

export type StaticAssetS3SyncClient = Pick<ReturnType<typeof createS3Client>, 'headObject' | 'putObject'>;

export interface SyncStaticAssetsOptions {
  concurrency?: number;
  signal?: AbortSignal;
}

export interface SyncStaticAssetsResult {
  uploaded: number;
  skipped: number;
}

export function staticAssetS3Key(assetPath: string): string {
  return WEB_STATIC_S3_PREFIX + assetPath;
}

export function staticMimeType(filePath: string): string {
  return mime[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

export function resolveWebDistDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.WEB_DIST_DIR || resolve(import.meta.dirname, '../../web/out');
}

export function createS3StaticAssetFallback(
  s3: Pick<ReturnType<typeof createS3Client>, 'getObjectOptional'>,
  onError?: (error: unknown, assetPath: string) => void,
): StaticAssetFallback {
  return {
    getStaticAsset(assetPath, signal) {
      return s3.getObjectOptional(staticAssetS3Key(assetPath), signal);
    },
    ...(onError && { onError }),
  };
}

function hasSafeStaticSegments(segments: readonly string[]): boolean {
  return (
    segments.length >= 3 &&
    segments[0] === '_next' &&
    segments[1] === 'static' &&
    segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..' && !/[\\/\x00-\x1f\x7f]/.test(segment))
  );
}

async function canonical(path: string) {
  try {
    return await realpath(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

async function lookup(root: string, path: string) {
  const file = await canonical(join(root, path));
  if (!file) return null;
  // An escaping symlink must never be treated as a client-side route.
  if (file !== root && !file.startsWith(root + sep)) return 'blocked' as const;
  return { file, info: await stat(file) };
}

function isWithinRoot(target: string, root: string): boolean {
  return target === root || target.startsWith(root + sep);
}

interface StaticAssetFile {
  fsPath: string;
  relPath: string;
}

async function collectStaticFiles(
  dir: string,
  staticRoot: string,
  relParts: readonly string[],
  visitedDirs: Set<string>,
  out: StaticAssetFile[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.name || entry.name === '.' || entry.name === '..' || /[\\/\x00-\x1f\x7f]/.test(entry.name)) {
      continue;
    }
    const fullPath = join(dir, entry.name);
    const nextParts = [...relParts, entry.name];
    if (entry.isSymbolicLink()) {
      const target = await canonical(fullPath);
      if (!target || !isWithinRoot(target, staticRoot)) continue;
      const targetStat = await stat(target);
      if (targetStat.isDirectory()) {
        if (visitedDirs.has(target)) continue;
        visitedDirs.add(target);
        await collectStaticFiles(target, staticRoot, nextParts, visitedDirs, out);
      } else if (targetStat.isFile() && !entry.name.toLowerCase().endsWith('.map')) {
        out.push({ fsPath: target, relPath: nextParts.join('/') });
      }
      continue;
    }
    if (entry.isDirectory()) {
      const target = await canonical(fullPath);
      if (!target || !isWithinRoot(target, staticRoot) || visitedDirs.has(target)) continue;
      visitedDirs.add(target);
      await collectStaticFiles(fullPath, staticRoot, nextParts, visitedDirs, out);
      continue;
    }
    if (entry.isFile() && !entry.name.toLowerCase().endsWith('.map')) {
      out.push({ fsPath: fullPath, relPath: nextParts.join('/') });
    }
  }
}

export async function syncImmutableStaticAssetsToS3(
  dir: string,
  s3: StaticAssetS3SyncClient,
  opts?: SyncStaticAssetsOptions,
): Promise<SyncStaticAssetsResult> {
  opts?.signal?.throwIfAborted();
  const root = await canonical(dir);
  if (!root) return { uploaded: 0, skipped: 0 };
  const staticRoot = await canonical(join(root, '_next', 'static'));
  if (!staticRoot || !isWithinRoot(staticRoot, root)) return { uploaded: 0, skipped: 0 };
  const staticStat = await stat(staticRoot);
  if (!staticStat.isDirectory()) return { uploaded: 0, skipped: 0 };

  const files: StaticAssetFile[] = [];
  await collectStaticFiles(staticRoot, staticRoot, [], new Set([staticRoot]), files);
  if (!files.length) return { uploaded: 0, skipped: 0 };
  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const requestedConcurrency = opts?.concurrency ?? DEFAULT_SYNC_CONCURRENCY;
  const concurrency = Math.max(1, Math.min(Number.isFinite(requestedConcurrency) ? Math.floor(requestedConcurrency) : DEFAULT_SYNC_CONCURRENCY, files.length));
  let cursor = 0;
  let uploaded = 0;
  let skipped = 0;

  async function worker() {
    while (true) {
      opts?.signal?.throwIfAborted();
      const index = cursor++;
      const file = files[index];
      if (!file) return;
      const key = staticAssetS3Key('_next/static/' + file.relPath);
      const existing = await s3.headObject(key, opts?.signal);
      if (existing) {
        skipped++;
        continue;
      }
      const body = await readFile(file.fsPath, { signal: opts?.signal });
      await s3.putObject(key, body, {
        contentType: staticMimeType(file.relPath),
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        ...(opts?.signal && { signal: opts.signal }),
      });
      uploaded++;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { uploaded, skipped };
}

export async function serveWeb(
  req: IncomingMessage,
  res: ServerResponse,
  raw: string,
  dir: string,
  fallback?: StaticAssetFallback,
): Promise<200 | 400 | 404 | 503 | 'unavailable'> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return 404;
  // Decode before normalization so encoded dot segments cannot disappear.
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch (error) {
    if (error instanceof URIError) return 400;
    throw error;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\')) return 400;
  const segments = decoded.split('/').filter(part => part && part !== '.');
  if (segments.includes('..')) return 400;
  const [first] = segments;
  if (first === 'auth' || first === 'api' || first === 'artifacts' || first === 'frames' || first === 'metrics') return 404;

  const root = await canonical(dir);
  const index = root && await lookup(root, 'index.html');
  if (index === 'blocked') return 404;
  if (!root || !index || !index.info.isFile()) return 'unavailable';

  const path = segments.join('/');
  let entry = path ? await lookup(root, path) : index;
  let wasDirectory = false;
  if (entry && entry !== 'blocked' && entry.info.isDirectory()) {
    wasDirectory = true;
    entry = await lookup(root, join(path, 'index.html'));
  }
  if (entry === 'blocked') return 404;
  if (!entry) {
    if (
      fallback &&
      !wasDirectory &&
      path.startsWith('_next/static/') &&
      !path.toLowerCase().endsWith('.map') &&
      hasSafeStaticSegments(segments)
    ) {
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableFinished) controller.abort();
      };
      res.once('close', onClose);
      let fallbackResult: StaticAssetFallbackResult | null;
      try {
        fallbackResult = await fallback.getStaticAsset(path, controller.signal);
      } catch (error) {
        res.removeListener('close', onClose);
        if (controller.signal.aborted) return 503;
        fallback.onError?.(error, path);
        return 503;
      }
      if (!fallbackResult) {
        res.removeListener('close', onClose);
        return 404;
      }
      if (controller.signal.aborted) {
        res.removeListener('close', onClose);
        await fallbackResult.body.cancel().catch(() => {});
        return 503;
      }
      const ext = extname(path).toLowerCase();
      const headers: Record<string, string | number> = {
        'Content-Type': mime[ext] ?? fallbackResult.contentType ?? 'application/octet-stream',
        'Cache-Control': IMMUTABLE_CACHE_CONTROL,
      };
      if (
        fallbackResult.contentLength !== undefined &&
        Number.isFinite(fallbackResult.contentLength) &&
        fallbackResult.contentLength >= 0
      ) {
        headers['Content-Length'] = fallbackResult.contentLength;
      }
      if (req.method === 'HEAD') {
        res.removeListener('close', onClose);
        await fallbackResult.body.cancel().catch(() => {});
        res.writeHead(200, headers);
        res.end();
        return 200;
      }
      try {
        res.writeHead(200, headers);
        await pipeline(
          Readable.fromWeb(fallbackResult.body as import('node:stream/web').ReadableStream<Uint8Array>),
          res,
          { signal: controller.signal },
        );
        return 200;
      } catch (error) {
        if (controller.signal.aborted) {
          if (!res.destroyed) res.destroy();
          return 200;
        }
        throw error;
      } finally {
        res.removeListener('close', onClose);
      }
    }
    const accept = req.headers.accept?.toLowerCase();
    if (first === '_next' || extname(path) ||
        (accept && !accept.includes('text/html') && !accept.includes('*/*'))) return 404;
    entry = index;
  }
  if (!entry.info.isFile()) return 404;

  const ext = extname(entry.file).toLowerCase();
  const cache = ext === '.html' ? 'no-cache'
    : path.startsWith('_next/static/') ? IMMUTABLE_CACHE_CONTROL
    : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': mime[ext] ?? 'application/octet-stream',
    'Content-Length': entry.info.size,
    'Cache-Control': cache,
  });
  if (req.method === 'HEAD') res.end();
  else await pipeline(createReadStream(entry.file), res);
  return 200;
}
