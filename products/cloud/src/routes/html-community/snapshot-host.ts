import { Hono } from 'hono';
import { getMimeType } from '../../studio/etag.ts';
import { HtmlCommunityError, type HtmlCommunityService } from '../../services/html-community/service.ts';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHtmlSnapshotCsp(assetsPrefix: string, appOrigin: string): string {
  return [
    // Strictly omit `allow-same-origin` so user HTML runs in an opaque sandboxed origin.
    'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads',
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: data: https: ${assetsPrefix}`,
    `style-src 'unsafe-inline' blob: data: https: ${assetsPrefix}`,
    `img-src data: blob: https: ${assetsPrefix}`,
    `media-src blob: data: https: ${assetsPrefix}`,
    `font-src data: blob: https: ${assetsPrefix}`,
    `connect-src blob: data: https: ${assetsPrefix}`,
    'frame-src about: blob: data:',
    `worker-src blob: ${assetsPrefix}`,
    "base-uri 'none'",
    `frame-ancestors 'self' ${appOrigin}`,
  ].join('; ');
}

function buildReviewShellHtml(params: {
  title: string;
  iframeSrc: string;
  exploreDetailUrl: string | null;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeSrc = escapeHtml(params.iframeSrc);
  const safeExplore = params.exploreDetailUrl ? escapeHtml(params.exploreDetailUrl) : null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${safeTitle} — OpenDesign Share</title>
<style>
  html,body{margin:0;height:100%;background:#0c0d0e;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column}
  header{height:44px;padding:0 16px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgba(255,255,255,.1);font-size:13px}
  a{color:#93c5fd;text-decoration:none;font-weight:500}
  a:hover{text-decoration:underline}
  iframe{flex:1;border:0;width:100%;background:#fff}
</style>
</head>
<body>
  <header>
    <span>${safeTitle}</span>
    ${safeExplore ? `<a href="${safeExplore}" target="_blank" rel="noopener noreferrer">Open in OpenDesign Explore &amp; Pin Comments</a>` : ''}
  </header>
  <iframe src="${safeSrc}" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads" referrerpolicy="no-referrer"></iframe>
</body>
</html>`;
}

function buildReviewShellResponse(params: {
  title: string;
  iframeSrc: string;
  exploreDetailUrl: string | null;
  appOrigin: string;
}): Response {
  const shellHtml = buildReviewShellHtml({
    title: params.title,
    iframeSrc: params.iframeSrc,
    exploreDetailUrl: params.exploreDetailUrl,
  });
  return new Response(shellHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'CDN-Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; frame-ancestors 'self' ${params.appOrigin}`,
      'Origin-Agent-Cluster': '?1',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function unavailableHtmlResponse(status: 404 | 410, message: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>${status}</title></head><body style="font-family:system-ui,sans-serif;background:#0c0d0e;color:#e5e7eb;display:grid;place-items:center;min-height:100vh;margin:0"><main><h1>${status}</h1><p>${escapeHtml(message)}</p></main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

/**
 * Cookie-less snapshot host mounted at `/share/html` on `WEB_PUBLISH_PUBLIC_ORIGIN`.
 * Enforces opaque CSP sandboxing, instant 410 takedown propagation, and backend `showShareShell` toggle.
 */
export function createHtmlSnapshotHostRoutes(deps: {
  service: HtmlCommunityService;
  shareOrigin: string;
  appOrigin: string;
}) {
  const router = new Hono();
  const cleanShareOrigin = deps.shareOrigin.replace(/\/+$/, '');
  const cleanAppOrigin = deps.appOrigin.replace(/\/+$/, '');

  router.use('*', async (c, next) => {
    c.header('Origin-Agent-Cluster', '?1');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    await next();
    // Both browser and shared caches must consult current access on every request.
    c.header('Cache-Control', 'no-store');
    c.header('CDN-Cache-Control', 'no-store');
  });

  router.get('/:slug', async (c) => {
    const slug = c.req.param('slug');
    try {
      const access = await deps.service.getSnapshotAccess(slug);
      if (!access) return unavailableHtmlResponse(404, 'This HTML publication could not be found.');

      const entryPath = access.item.entryPath || 'index.html';
      const encodedEntry = entryPath.split('/').map(encodeURIComponent).join('/');
      const directTarget = `/share/html/${encodeURIComponent(slug)}/${encodedEntry}`;
      const wantsRaw = c.req.query('embed') === '1' || c.req.query('raw') === '1';

      if (access.item.showShareShell && !wantsRaw) {
        return buildReviewShellResponse({
          title: access.item.title,
          iframeSrc: `${directTarget}?embed=1`,
          exploreDetailUrl: access.item.moderationStatus === 'pending' ? null : `${cleanAppOrigin}/html-explore/${encodeURIComponent(access.item.slug || access.item.id)}`,
          appOrigin: cleanAppOrigin,
        });
      }

      return c.redirect(directTarget, 302);
    } catch (err) {
      if (err instanceof HtmlCommunityError && err.status === 410) {
        return unavailableHtmlResponse(410, err.message);
      }
      return unavailableHtmlResponse(404, 'This HTML publication is unavailable.');
    }
  });

  router.get('/:slug/*', async (c) => {
    const slug = c.req.param('slug');
    const prefix = `/share/html/${slug}/`;
    let relative: string;
    try {
      relative = decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length));
    } catch {
      return unavailableHtmlResponse(404, 'Invalid asset path.');
    }
    if (
      relative
      && relative.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.') || /[\\:\x00-\x1f]/.test(part))
    ) {
      return unavailableHtmlResponse(404, 'Invalid asset path.');
    }

    try {
      const access = await deps.service.getSnapshotAccess(slug);
      if (!access || !access.item.snapshotRevision) {
        return unavailableHtmlResponse(404, 'This HTML publication could not be found.');
      }

      const entryPath = access.item.entryPath || 'index.html';
      const wantsRaw = c.req.query('embed') === '1' || c.req.query('raw') === '1';
      if (!relative && access.item.showShareShell && !wantsRaw) {
        const encodedEntry = entryPath.split('/').map(encodeURIComponent).join('/');
        return buildReviewShellResponse({
          title: access.item.title,
          iframeSrc: `/share/html/${encodeURIComponent(slug)}/${encodedEntry}?embed=1`,
          exploreDetailUrl: access.item.moderationStatus === 'pending' ? null : `${cleanAppOrigin}/html-explore/${encodeURIComponent(access.item.slug || access.item.id)}`,
          appOrigin: cleanAppOrigin,
        });
      }

      const fileName = relative || entryPath;
      const bytes = await deps.service.readSnapshotFile(access.item.snapshotRevision, fileName);
      const assetsPrefix = `${cleanShareOrigin}/share/html/${encodeURIComponent(slug)}/`;
      const headers: Record<string, string> = {
        'Content-Type': getMimeType(fileName),
        'Content-Security-Policy': buildHtmlSnapshotCsp(assetsPrefix, cleanAppOrigin),
        'Access-Control-Allow-Origin': '*',
        'Origin-Agent-Cluster': '?1',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        ...(!access.allowIndex && { 'X-Robots-Tag': 'noindex, nofollow' }),
      };

      return new Response(new Uint8Array(bytes), { status: 200, headers });
    } catch (err) {
      if (err instanceof HtmlCommunityError && err.status === 410) {
        return unavailableHtmlResponse(410, err.message);
      }
      return unavailableHtmlResponse(404, 'Requested file could not be found.');
    }
  });

  router.all('*', (c) => c.notFound());
  return router;
}
