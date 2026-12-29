import { existsSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Queryable } from '../db/types.js';
import { handleShareAuthRequest } from '../share-auth/routes.js';
import type { ShareAuthService } from '../share-auth/service.js';
import type { DesignBackendMetrics } from '../observability/metrics.js';
import { handlePublicShareApiRequest, resolveLegacyShareRedirect } from './public-comments.js';

export interface ShareShellHostDeps {
  db: Queryable;
  shareAuth: ShareAuthService;
  shareShellOrigin: string;
  previewPublicOrigin: string;
  distDir?: string;
  now?: () => Date;
  metrics?: DesignBackendMetrics;
}

const STATIC_MIME: Record<string, string> = {
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json; charset=utf-8',
};

const STATIC_PREFIX = '/design-share/';

const DEFAULT_DIST_CANDIDATES = [
  fileURLToPath(new URL('../../../../packages/opendesign-share-web/dist', import.meta.url)),
  fileURLToPath(new URL('../../../packages/opendesign-share-web/dist', import.meta.url)),
  resolve(process.cwd(), 'packages/opendesign-share-web/dist'),
];

export function resolveShareWebDistDir(explicit?: string): string | null {
  const candidates = [explicit, process.env.SHARE_WEB_DIST_DIR, ...DEFAULT_DIST_CANDIDATES].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir;
  }
  return null;
}

function shareShellCsp(previewOrigin: string): string {
  return (
    "default-src 'self'; " +
    "script-src 'self'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: https:; " +
    "font-src 'self' data:; " +
    `connect-src 'self' ${previewOrigin}; ` +
    `frame-src ${previewOrigin}; ` +
    "frame-ancestors 'none'; " +
    "base-uri 'none'; " +
    "form-action 'self'"
  );
}

function decodeSafeSegments(rawPath: string): string | null {
  try {
    const parts = rawPath.split('/').map(decodeURIComponent);
    if (parts.some(seg => !seg || seg === '.' || seg === '..' || /[\\/\x00-\x1f\x7f]/.test(seg))) {
      return null;
    }
    return parts.join('/');
  } catch {
    return null;
  }
}

async function serveSpaIndex(
  res: ServerResponse,
  distDir: string | null,
  previewOrigin: string,
  status = 200,
) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', shareShellCsp(previewOrigin));
  if (!distDir) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('SHARE_SHELL_BUNDLE_UNAVAILABLE');
    return;
  }
  const html = await readFile(join(distDir, 'index.html'));
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Length', html.length);
  res.end(html);
}

async function serveStaticAsset(
  req: IncomingMessage,
  res: ServerResponse,
  distDir: string,
  relPath: string,
): Promise<boolean> {
  const safe = decodeSafeSegments(relPath);
  if (!safe) return false;
  try {
    const root = await realpath(distDir);
    const fullPath = await realpath(resolve(root, safe));
    if (!fullPath.startsWith(root + sep)) return false;
    // The SPA entry must always go through serveSpaIndex for its CSP.
    const ext = extname(fullPath).toLowerCase();
    if (ext === '.html') return false;
    const info = await stat(fullPath);
    if (!info.isFile()) return false;
    res.statusCode = 200;
    res.setHeader('Content-Type', STATIC_MIME[ext] ?? 'application/octet-stream');
    res.setHeader('Content-Length', info.size);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Cache-Control',
      safe.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    res.end(await readFile(fullPath));
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' || code === 'ELOOP') return false;
    throw error;
  }
}

/**
 * Isolated host handler for `SHARE_PUBLIC_ORIGIN` (e.g. `https://open-design.app`).
 * Strictly blocks main-site APIs (`/api/design/projects/*`, `/api/workspaces/*`,
 * `/api/internal/*`, etc.) while serving the 1:1 Share Web SPA, isolated `share-auth`,
 * public share metadata/comments APIs, and legacy `/artifact/:projectId/:slug` redirects.
 */
export async function handleShareShellHostRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ShareShellHostDeps,
): Promise<void> {
  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?', 1)[0] ?? '/';

  if (req.method === 'GET' && pathname === '/api/health/live') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ok: true, status: 'live' }));
    return;
  }

  if (await handleShareAuthRequest(req, res, deps.shareAuth)) return;

  if (
    await handlePublicShareApiRequest(req, res, {
      db: deps.db,
      shareAuth: deps.shareAuth,
      previewPublicOrigin: deps.previewPublicOrigin,
      shareShellOrigin: deps.shareShellOrigin,
      ...(deps.now && { now: deps.now }),
      ...(deps.metrics && { metrics: deps.metrics }),
    })
  ) {
    return;
  }

  // Legacy share URL redirect: `/artifact/:projectId/:slug` or `/cloud/artifact/:projectId/:slug`
  // -> 302 `/s/:publicToken` (preserving query/hash when safe).
  const legacyMatch = /^(?:\/cloud)?\/artifact\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (legacyMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const legacyProjectId = decodeURIComponent(legacyMatch[1]!);
      const legacySlug = decodeURIComponent(legacyMatch[2]!);
      const target = await resolveLegacyShareRedirect(deps.db, legacyProjectId, legacySlug);
      if (target) {
        res.statusCode = 302;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Location', `/s/${target.publicToken}`);
        res.end();
        deps.metrics?.recordPublicShareAccess({ surface: 'shell', outcome: 'success', failureCode: 'none' });
        return;
      }
    } catch {
      // Malformed encoding or lookup miss falls through to SPA not-found screen.
    }
    const distDir = resolveShareWebDistDir(deps.distDir);
    await serveSpaIndex(res, distDir, deps.previewPublicOrigin, 404);
    deps.metrics?.recordPublicShareAccess({ surface: 'shell', outcome: 'not_found', failureCode: 'not_found' });
    return;
  }

  // Block all other `/api/*`, `/metrics`, `/mcp`, `/auth/*` routes on the share shell origin.
  if (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/auth/') ||
    pathname === '/metrics' ||
    pathname === '/mcp'
  ) {
    res.statusCode = 403;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'SHARE_ORIGIN_ISOLATED' }));
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.end('METHOD_NOT_ALLOWED');
    return;
  }

  const distDir = resolveShareWebDistDir(deps.distDir);
  if (distDir && pathname.startsWith(STATIC_PREFIX)) {
    if (await serveStaticAsset(req, res, distDir, pathname.slice(STATIC_PREFIX.length))) return;
  }

  if (pathname.startsWith('/s/')) {
    await serveSpaIndex(res, distDir, deps.previewPublicOrigin, 200);
    deps.metrics?.recordPublicShareAccess({ surface: 'shell', outcome: 'success', failureCode: 'none' });
    return;
  }

  res.statusCode = 404;
  res.setHeader('Cache-Control', 'no-store');
  res.end('NOT_FOUND');
}
