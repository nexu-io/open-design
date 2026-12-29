import { randomUUID } from 'node:crypto';
import { attachmentDisposition } from '../shared/http-header.ts';
import { constants } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { WorkspaceStore } from '../workspace.ts';
import { MAX_ASSET_BYTES } from '../shared/asset-limits.ts';
import { mediaFilename } from '../shared/render-name.ts';
import { AssetLibrary, libraryId } from './asset-library.ts';
import { isStaticImageOrGlbFilename } from './asset-probe.ts';
import { requireNativeRuntime } from '../scripts/npm-runtime.mjs';
import { pluginRoot } from '../hyperframes.ts';

/** Called behind the existing loopback host and same-origin mutation checks. */
export async function assetHttp(req: IncomingMessage, res: ServerResponse, url: URL, store: WorkspaceStore) {
  const library = new AssetLibrary(store);
  if (url.pathname === '/api/assets/upload' && req.method === 'POST') {
    const name = decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
    const requestId = url.searchParams.get('requestId') ?? '';
    const expectedModality = url.searchParams.get('modality') === 'video' ? 'video' : undefined;
    if (!/^[\w-]{1,100}$/.test(requestId) || !name || name.length > 200) throw new Error('A filename and stable requestId are required');
    if (Number(req.headers['content-length']) > MAX_ASSET_BYTES) { res.writeHead(413); res.end(); return true; }
    // Pre-gate video, audio, and non-fallback uploads before streaming; static images and GLB can be verified without FFmpeg.
    if (expectedModality === 'video' || !isStaticImageOrGlbFilename(name)) {
      await requireNativeRuntime(pluginRoot, 'media', { requireUnmanagedMedia: true, retryScope: 'same_request' });
    }
    const staging = await store.safePath('uploads', library.root);
    await mkdir(staging, { recursive: true, mode: 0o700 });
    const filename = path.join(staging, randomUUID()); let size = 0;
    try {
      const file = await open(filename, 'wx', 0o600);
      let sink: ReturnType<typeof file.createWriteStream> | undefined;
      try {
        sink = file.createWriteStream({ autoClose: false });
        await pipeline(req, new Transform({ transform(chunk, _encoding, callback) {
          size += chunk.length; callback(size > MAX_ASSET_BYTES ? new Error('Asset exceeds 500 MB') : null, chunk);
        } }), sink);
      } finally {
        sink?.destroy();
        await file.close();
      }
      const asset = await library.importFile(filename, { requestId, name, expectedModality,
        assetId: url.searchParams.get('assetId') ?? undefined, parentVersionId: url.searchParams.get('parentVersionId') ?? undefined });
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ asset }));
    } finally { await rm(filename, { force: true }).catch(() => {}); }
    return true;
  }
  const media = url.pathname.match(/^\/api\/assets\/([^/]+)\/versions\/([^/]+)\/(?:file|media|thumbnail)$/);
  if (!media || !['GET', 'HEAD'].includes(req.method ?? '')) return false;
  if (!libraryId(media[1]) || !libraryId(media[2])) throw new Error('ASSET_VERSION_UNAVAILABLE');
  const { filename, version } = await library.resolve({ assetId: media[1], versionId: media[2] }, true);
  const etag = `"sha256:${version.sha256}"`;
  const isDownload = url.searchParams.has('download');
  const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined;
  const matchesEtag = Boolean(
    ifNoneMatch && (
      ifNoneMatch.trim() === '*'
      || ifNoneMatch.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag)
    ),
  );
  if (req.method === 'GET' && !req.headers.range && !isDownload && matchesEtag) {
    res.writeHead(304, {
      'Access-Control-Allow-Origin': '*',
      ETag: etag,
      'Cache-Control': 'private, no-cache',
    });
    res.end();
    return true;
  }
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== version.bytes) throw new Error('Asset file is missing or changed');
    let start = 0, end = info.size - 1, status = 200;
    if (req.headers.range) {
      const match = req.headers.range.match(/^bytes=(\d*)-(\d*)$/);
      if (!match || !match[1] && !match[2]) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); res.end(); return true; }
      start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
      end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); res.end(); return true; }
      status = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
    }
    const title = url.searchParams.get('title');
    const downloadName = title?.trim() ? mediaFilename(title, path.extname(version.filename)) : version.filename;
    const plainDownloadName = /^[\x20-\x7e]+$/.test(downloadName) ? downloadName : version.filename;
    res.writeHead(status, { 'Access-Control-Allow-Origin': '*', 'Content-Type': version.mimeType, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
      ETag: etag, 'Cache-Control': isDownload ? 'private, no-store' : 'private, no-cache',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff',
      ...(isDownload ? { 'Content-Disposition': attachmentDisposition(downloadName, plainDownloadName) } : {}) });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
  } finally { await file.close(); }
  return true;
}
