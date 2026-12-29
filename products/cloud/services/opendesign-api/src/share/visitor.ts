import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { DesignPublicationRecord, Queryable } from '../db/types.js';
import { previewGuard } from '../preview-guard.js';
import { ShelfError, type ShelfClient } from '../shelf/client.js';
import type { DesignBackendMetrics, ShareStopSurface } from '../observability/metrics.js';
import {
  SHARE_VIEWER_BRIDGE_RUNTIME_REVISION,
  shareViewerBridgeScript,
} from './bridge/share-viewer-bridge.js';
import { resolvePublicShareOrigin, resolveShareShellOrigin, type ShareOrigins } from './origin.js';

interface VisitorDependencies extends ShareOrigins {
  db: Queryable;
  shelf: Pick<ShelfClient, 'readFileStream'>;
  metrics?: DesignBackendMetrics;
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

const MAX_BRIDGED_HTML_BYTES = 16 * 1024 * 1024;
let cachedBridgeScriptTag: string | undefined;

function getBridgeScriptTag(): string {
  if (!cachedBridgeScriptTag) {
    // Prevent premature closing of the script tag if a literal sequence ever appears.
    const scriptBody = shareViewerBridgeScript().replace(/<\/script/gi, '<\\/script');
    cachedBridgeScriptTag = `<script data-share-viewer-bridge="${SHARE_VIEWER_BRIDGE_RUNTIME_REVISION}">${scriptBody}</script>`;
  }
  return cachedBridgeScriptTag;
}

function injectShareViewerBridge(sourceHtml: string): string {
  const script = getBridgeScriptTag();
  const doctype = /^\s*<!doctype[^>]*>/i.exec(sourceHtml);
  const offset = doctype?.[0].length ?? 0;
  return sourceHtml.slice(0, offset) + script + sourceHtml.slice(offset);
}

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

function artifactCsp(frameAncestors: string, allowPopups: boolean): string {
  const sandbox = allowPopups
    ? 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox'
    : 'sandbox allow-scripts';
  return (
    `frame-ancestors ${frameAncestors}; object-src 'none'; base-uri 'none'; ` +
    "form-action 'none'; default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https: blob:; " +
    "style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; " +
    `media-src 'self' https: data: blob:; connect-src 'self' https:; ${sandbox}`
  );
}

async function serveBridgedHtml(
  req: IncomingMessage,
  res: ServerResponse,
  shelf: VisitorDependencies['shelf'],
  file: { projectId: string; revision: string; path: string; sizeBytes: number; contentType?: string },
  frameAncestors: string,
  signal: AbortSignal,
) {
  if (!/\.html?$/i.test(file.path)) {
    return fail(res, 400, 'SHARE_BRIDGE_REQUIRES_HTML');
  }
  if (file.sizeBytes > MAX_BRIDGED_HTML_BYTES) {
    return fail(res, 413, 'ARTIFACT_TOO_LARGE');
  }
  // Include `no-transform` so edge proxies never rewrite user-authored HTML (e.g. Cloudflare email obfuscation).
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  res.setHeader('Content-Security-Policy', artifactCsp(frameAncestors, true));
  res.setHeader('Content-Type', mime['.html']!);
  // Allow the dedicated share shell origin to issue credential-free HEAD probes.
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const result = await shelf.readFileStream({
    projectId: file.projectId,
    revision: file.revision,
    path: file.path,
    signal,
  });
  if (result.status !== 'ok') {
    return fail(res, 502, 'INVALID_SNAPSHOT');
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of result.stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BRIDGED_HTML_BYTES) {
      await result.stream.cancel();
      return fail(res, 413, 'ARTIFACT_TOO_LARGE');
    }
    chunks.push(buf);
  }
  const bridged = Buffer.from(injectShareViewerBridge(Buffer.concat(chunks).toString('utf8')), 'utf8');
  res.setHeader('Content-Length', bridged.length);
  res.end(bridged);
}

async function asset(
  req: IncomingMessage,
  res: ServerResponse,
  shelf: VisitorDependencies['shelf'],
  row: AssetRecord,
  raw: string,
  frameAncestors: string,
  commentBridge: boolean,
  signal: AbortSignal,
) {
  const path = decodePath(raw);
  const file = row.files_manifest.find(item => item.path === path);
  if (!path || !file) return fail(res, 404, 'NOT_FOUND');
  if (commentBridge) {
    return serveBridgedHtml(
      req,
      res,
      shelf,
      { ...file, projectId: row.snapshot_shelf_project_id, revision: '1' },
      frameAncestors,
      signal,
    );
  }
  return serveSnapshotFile(
    req,
    res,
    shelf,
    { ...file, projectId: row.snapshot_shelf_project_id, revision: '1' },
    frameAncestors,
    signal,
  );
}

export async function serveSnapshotFile(req: IncomingMessage, res: ServerResponse, shelf: VisitorDependencies['shelf'],
  file: { projectId: string; revision: string; path: string; sizeBytes: number; contentType?: string },
  origin: string, signal: AbortSignal) {
  const { projectId, revision, path } = file;
  // Keep the edge representation consistent with Shelf's validator and byte ranges.
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  // Also sandbox direct navigations to user-authored HTML on the shared preview host.
  res.setHeader('Content-Security-Policy', artifactCsp(origin, false));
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
  let surface: ShareStopSurface = 'visitor';
  try {
    const previewOrigin = resolvePublicShareOrigin(deps);
    if (!previewGuard(previewOrigin)(req.headers.host ?? '')) return fail(res, 403, 'PREVIEW_ORIGIN_ISOLATED');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return fail(res, 405, 'METHOD_NOT_ALLOWED');
    }
    const shareShellOrigin = resolveShareShellOrigin(deps);
    const frameAncestors = shareShellOrigin ? `${shareShellOrigin} ${previewOrigin}` : previewOrigin;
    // Match the raw target before any URL parser can collapse traversal segments.
    const rawUrl = req.url ?? '';
    const qIdx = rawUrl.indexOf('?');
    const path = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const query = qIdx >= 0 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : new URLSearchParams();
    const commentBridge = query.get('commentBridge') === '1';

    const viewer = /^\/s\/([\w-]{32})(\/meta)?$/.exec(path);
    const content = /^\/p\/([\w-]{32})\/v(\d+)\/(.+)$/.exec(path);
    surface = content ? 'asset' : viewer?.[2] ? 'meta' : 'visitor';
    const token = viewer?.[1] ?? content?.[1];
    if (!token) {
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
      return fail(res, 404, 'PUBLICATION_NOT_FOUND');
    }

    // When a dedicated interactive share shell host is configured, redirect preview-origin
    // `/s/:token` visits to the share shell host (without setting cookies or touching assets).
    if (viewer && !viewer[2] && shareShellOrigin) {
      res.statusCode = 302;
      res.setHeader('Location', `${shareShellOrigin}/s/${token}`);
      res.end();
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      return;
    }

    const [row] = (await deps.db.query<ViewerRecord | AssetRecord>(
      `SELECT public_token, status, generation, title, entry_path, published_at
       ${content ? ', snapshot_shelf_project_id, files_manifest' : ''}
       FROM design_publications pub WHERE public_token = $1
         AND EXISTS (SELECT 1 FROM design_projects p WHERE p.project_id = pub.project_id
           AND p.workspace_id = pub.workspace_id AND p.deleted_at IS NULL)`, [token])).rows;
    if (!row) {
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
      return fail(res, 404, 'PUBLICATION_NOT_FOUND');
    }
    if (row.status === 'stopped') {
      deps.metrics?.recordPublicShareAccess({
        surface,
        outcome: 'blocked_stopped',
        failureCode: 'publication_stopped',
      });
      deps.metrics?.recordShareStopEnforcement({ surface, statusCode: 410 });
      return fail(res, 410, 'PUBLICATION_STOPPED');
    }
    if (row.status !== 'active') {
      deps.metrics?.recordShareStopEnforcement({ surface, statusCode: 200, outcome: 'leaked' });
    }
    if (content) {
      const requestedGen = Number(content[2]);
      if (requestedGen !== row.generation || !('files_manifest' in row)) {
        if (commentBridge && Number.isInteger(requestedGen) && requestedGen > 0 && requestedGen < row.generation) {
          deps.metrics?.recordPublicShareAccess({ surface, outcome: 'failed', failureCode: 'other' });
          return fail(res, 409, 'SHARE_GENERATION_MISMATCH');
        }
        deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
        return fail(res, 404, 'PUBLICATION_NOT_FOUND');
      }
      await asset(req, res, deps.shelf, row, content[3]!, frameAncestors, commentBridge, controller.signal);
      if (res.statusCode === 404) {
        deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
      } else if (res.statusCode >= 500) {
        deps.metrics?.recordPublicShareAccess({
          surface,
          outcome: 'failed',
          failureCode: res.statusCode === 502 || res.statusCode === 503 ? 'shelf_unavailable' : 'internal_error',
        });
      } else if (res.statusCode >= 400) {
        deps.metrics?.recordPublicShareAccess({ surface, outcome: 'failed', failureCode: 'other' });
      } else {
        deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      }
      return;
    }
    if (viewer?.[2]) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        title: row.title, entryPath: row.entry_path, generation: row.generation, publishedAt: row.published_at,
      }));
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
      return;
    }
    shell(res, row);
    deps.metrics?.recordPublicShareAccess({ surface, outcome: 'success', failureCode: 'none' });
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) {
      deps.metrics?.recordPublicShareAccess({
        surface,
        outcome: 'failed',
        failureCode: error instanceof ShelfError ? 'shelf_unavailable' : 'internal_error',
      });
      return res.destroy();
    }
    if (error instanceof ShelfError && error.status === 404) {
      deps.metrics?.recordPublicShareAccess({ surface, outcome: 'not_found', failureCode: 'not_found' });
      return fail(res, 404, 'NOT_FOUND');
    }
    deps.metrics?.recordPublicShareAccess({
      surface,
      outcome: 'failed',
      failureCode: error instanceof ShelfError ? 'shelf_unavailable' : 'internal_error',
    });
    fail(res, 503, 'SERVICE_UNAVAILABLE');
  }
}
