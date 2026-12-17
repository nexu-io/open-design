import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DesignPublicationRecord, Queryable } from '../db/types.js';
import { previewGuard } from '../preview-guard.js';
import { ShelfError, type ShelfClient } from '../shelf/client.js';
import { resolvePublicShareOrigin, type ShareOrigins } from './origin.js';

interface VisitorDependencies extends ShareOrigins {
  db: Queryable;
  shelf: Pick<ShelfClient, 'readFileStream'>;
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

function decodePath(raw: string) {
  try {
    const parts = raw.split('/').map(decodeURIComponent);
    if (parts.some(s => !s.trim() || s === '.' || s === '..' || /[\\/\x00-\x1f\x7f]/.test(s))) return null;
    return parts.join('/');
  } catch {
    return null;
  }
}

function fail(res: ServerResponse, status: number, code: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(code);
}

type ViewerRecord = Pick<DesignPublicationRecord,
  'public_token' | 'status' | 'generation' | 'title' | 'entry_path' | 'published_at'>;
type AssetRecord = ViewerRecord & Pick<DesignPublicationRecord, 'snapshot_shelf_project_id' | 'files_manifest'>;

function shell(res: ServerResponse, row: ViewerRecord) {
  const title = row.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const path = row.entry_path.split('/').map(encodeURIComponent).join('/');
  const src = `/p/${row.public_token}/v${row.generation}/${path}`;
  res.setHeader('Content-Type', mime['.html']!);
  res.setHeader('Content-Security-Policy',
    "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>` +
    '<style>iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style></head><body>' +
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" src="${src}"></iframe></body></html>`);
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

async function asset(req: IncomingMessage, res: ServerResponse, shelf: VisitorDependencies['shelf'],
  row: AssetRecord, raw: string, origin: string, signal: AbortSignal) {
  const path = decodePath(raw);
  const file = row.files_manifest.find(item => item.path === path);
  if (!path || !file) return fail(res, 404, 'NOT_FOUND');
  return serveSnapshotFile(req, res, shelf, {
    ...file, projectId: row.snapshot_shelf_project_id, revision: '1',
  }, origin, signal);
}

export async function serveSnapshotFile(req: IncomingMessage, res: ServerResponse, shelf: VisitorDependencies['shelf'],
  file: { projectId: string; revision: string; path: string; sizeBytes: number; contentType?: string },
  origin: string, signal: AbortSignal) {
  const { projectId, revision, path } = file;
  // Keep the edge representation consistent with Shelf's validator and byte ranges.
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  // Also sandbox direct navigations to user-authored HTML on the shared preview host.
  res.setHeader('Content-Security-Policy', `frame-ancestors ${origin}; object-src 'none'; base-uri 'none'; ` +
    "form-action 'none'; default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https: blob:; " +
    "style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; " +
    "media-src 'self' https: data: blob:; connect-src 'self' https:; sandbox allow-scripts");
  // Module scripts and fonts are cross-origin from the opaque sandbox.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Accept-Ranges', 'bytes');
  const size = file.sizeBytes;
  const range = req.headers.range && req.method === 'GET' ? byteRange(req.headers.range, size) : undefined;
  if (range === null) {
    res.setHeader('Content-Range', 'bytes */' + size);
    return fail(res, 416, 'INVALID_RANGE');
  }
  const ifNoneMatch = req.headers['if-none-match'];
  const result = await shelf.readFileStream({
    projectId, revision, path, signal,
    ...(range && { range: `bytes=${range.start}-${range.end}` }), ...(ifNoneMatch && { ifNoneMatch }),
  });
  if (result.etag) res.setHeader('ETag', result.etag);
  if (result.status === 'not_modified') {
    res.statusCode = 304;
    res.end();
    return;
  }
  const length = range ? range.end - range.start + 1 : size;
  if (result.revision !== revision || (result.sizeBytes !== undefined && result.sizeBytes !== length)) {
    await result.stream.cancel();
    return fail(res, 502, 'INVALID_SNAPSHOT');
  }
  res.setHeader('Content-Type', mime[extname(path).toLowerCase()] ?? file.contentType ?? 'application/octet-stream');
  res.setHeader('Content-Length', length);
  if (range) {
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  }
  if (req.method === 'HEAD') {
    await result.stream.cancel();
    res.end();
    return;
  }
  await pipeline(result.stream, res, { signal });
}

export async function handlePublicShareRequest(req: IncomingMessage, res: ServerResponse, deps: VisitorDependencies) {
  res.removeHeader('Set-Cookie');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableFinished) controller.abort(); });
  try {
    const origin = resolvePublicShareOrigin(deps);
    if (!previewGuard(origin)(req.headers.host ?? '')) return fail(res, 403, 'PREVIEW_ORIGIN_ISOLATED');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return fail(res, 405, 'METHOD_NOT_ALLOWED');
    }
    // Match the raw target before any URL parser can collapse traversal segments.
    const path = req.url?.split('?', 1)[0] ?? '';
    const viewer = /^\/s\/([\w-]{32})(\/meta)?$/.exec(path);
    const content = /^\/p\/([\w-]{32})\/v(\d+)\/(.+)$/.exec(path);
    const token = viewer?.[1] ?? content?.[1];
    if (!token) return fail(res, 404, 'PUBLICATION_NOT_FOUND');
    const [row] = (await deps.db.query<ViewerRecord | AssetRecord>(
      `SELECT public_token, status, generation, title, entry_path, published_at
       ${content ? ', snapshot_shelf_project_id, files_manifest' : ''}
       FROM design_publications pub WHERE public_token = $1
         AND EXISTS (SELECT 1 FROM design_projects p WHERE p.project_id = pub.project_id
           AND p.workspace_id = pub.workspace_id AND p.deleted_at IS NULL)`, [token])).rows;
    if (!row) return fail(res, 404, 'PUBLICATION_NOT_FOUND');
    if (row.status === 'stopped') return fail(res, 410, 'PUBLICATION_STOPPED');
    if (content) {
      if (content[2] !== String(row.generation) || !('files_manifest' in row)) {
        return fail(res, 404, 'PUBLICATION_NOT_FOUND');
      }
      return await asset(req, res, deps.shelf, row, content[3]!, origin, controller.signal);
    }
    if (viewer?.[2]) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        title: row.title, entryPath: row.entry_path, generation: row.generation, publishedAt: row.published_at,
      }));
      return;
    }
    shell(res, row);
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    if (error instanceof ShelfError && error.status === 404) return fail(res, 404, 'NOT_FOUND');
    fail(res, 503, 'SERVICE_UNAVAILABLE');
  }
}
