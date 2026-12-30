import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import { WORKFLOW_APPS_UI_PREFIX } from '@open-design/workflow-apps-contracts';

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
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

export function resolveWorkflowAppsWebDistDir(explicit?: string): string | null {
  const candidates = [
    explicit,
    process.env.WORKFLOW_APPS_WEB_DIST_DIR,
    fileURLToPath(new URL('../../../../packages/workflow-apps-web/dist', import.meta.url)),
    fileURLToPath(new URL('../../../../../../packages/workflow-apps-web/dist', import.meta.url)),
    path.resolve(process.cwd(), 'packages/workflow-apps-web/dist'),
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) return path.resolve(dir);
  }
  return null;
}

/**
 * Mounts the independently built `packages/workflow-apps-web` SPA directly inside
 * `workflow-apps-api` at `/workflow-apps-ui/*` so frontend UI changes deploy without
 * rebuilding `opengame-api`.
 */
export function mountSelfHostedUi(app: Hono, explicitDistDir?: string): { readonly enabled: boolean; readonly distDir: string | null } {
  const distDir = resolveWorkflowAppsWebDistDir(explicitDistDir);
  if (!distDir) {
    return { enabled: false, distDir: null };
  }

  const securityHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "frame-ancestors 'self'",
  };

  async function serveStatic(relPath: string): Promise<Response> {
    const cleanRel = relPath.replace(/^\/+/, '');
    const candidate = path.resolve(distDir!, cleanRel || 'index.html');
    const isInside = candidate === distDir! || candidate.startsWith(`${distDir!}${path.sep}`);

    if (isInside && cleanRel && !cleanRel.endsWith('/')) {
      try {
        const info = await stat(candidate);
        if (info.isFile()) {
          const ext = path.extname(candidate).toLowerCase();
          const bytes = await readFile(candidate);
          const isHashedAsset = cleanRel.startsWith('assets/');
          return new Response(bytes, {
            status: 200,
            headers: {
              'Content-Type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
              'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
              ...securityHeaders,
            },
          });
        }
      } catch {
        // fail-open: missing file falls through to SPA index.html for client-side routes.
      }
    }

    const html = await readFile(path.join(distDir!, 'index.html'), 'utf8');
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        ...securityHeaders,
      },
    });
  }

  app.get(WORKFLOW_APPS_UI_PREFIX, () => serveStatic('index.html'));
  app.get(`${WORKFLOW_APPS_UI_PREFIX}/*`, (c) => {
    const subpath = c.req.path.slice(WORKFLOW_APPS_UI_PREFIX.length);
    return serveStatic(subpath);
  });

  return { enabled: true, distDir };
}
