import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { normalizeHostForOrigin, resolveIncomingRequestHost } from '../../infra/request-host.ts';
import { reviewPath } from '../../services/html-community/reviewer-preview.ts';
import type { HtmlCommunityService } from '../../services/html-community/service.ts';
import { SnapshotFileTooLarge } from '../../services/motion-share-storage.ts';
import { getMimeType } from '../../studio/etag.ts';

const cookie = '__Secure-html-review';
// One cookie per preview, so that several tabs can open at once without replacing each other's verifier.
const verifierCookie = '__Secure-html-author-';
const fileLimit = 8 * 1024 * 1024;
const unavailable = 'This review link has expired or the submission is no longer available. Request a new link.';
const locked = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Only the trusted top-level page sees the fragment. Clear it before loading any submitted content.
function shell(nonce: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HTML review</title><body style="display:flex;flex-direction:column;height:100dvh;margin:0">
<header style="padding:.6em 1em"><strong>HTML review</strong> · Unverified content. Do not enter personal information.</header>
<p id="status" style="margin:1em">Opening review…</p>
<iframe hidden title="Submitted HTML" sandbox="allow-scripts" referrerpolicy="no-referrer"
 style="flex:1;border:0;width:100%;min-height:0"></iframe>
<script nonce="${nonce}">
(async () => {
  addEventListener('hashchange', () => location.reload());
  const status = document.getElementById('status');
  const frame = document.querySelector('iframe');
  function closeReview() {
    frame.remove();
    status.hidden = false;
    status.textContent = '${unavailable}';
  }
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  try {
    if (!token) throw Error();
    const response = await fetch('${reviewPath}/open', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', redirect: 'error'
    });
    if (!response.ok) throw Error();
    const { prefix, entry, remainingMs } = await response.json();
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = 'frame-src ' + location.origin + prefix;
    document.head.append(policy);
    addEventListener('pagehide', closeReview, { once: true });
    setTimeout(closeReview, remainingMs);
    frame.src = prefix + entry;
    frame.hidden = false;
    status.hidden = true;
  } catch {
    closeReview();
  }
})();
</script></body></html>`;
}

function sandbox(prefix: string) {
  return [
    'sandbox allow-scripts', "default-src 'none'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
    `script-src 'unsafe-inline' ${prefix}`, `style-src 'unsafe-inline' ${prefix}`,
    `img-src data: blob: ${prefix}`, `media-src data: blob: ${prefix}`, `font-src data: ${prefix}`,
    "connect-src 'none'", "frame-src 'none'", "worker-src 'none'",
  ].join('; ');
}

// Opaque frames request modules and crossorigin resources anonymously by default.
// Keep other source bytes intact, including the contents of inline scripts.
function resourceCredentials(bytes: Buffer) {
  const html = bytes.toString('utf8');
  if (!/module|crossorigin/i.test(html)) return bytes;
  const nodes: DefaultTreeAdapterTypes.Node[] = [parse(html, { sourceCodeLocationInfo: true })];
  const edits: Array<{ start: number; end: number }> = [];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) for (const child of node.childNodes) nodes.push(child);
    if (!('tagName' in node) || !['script', 'link', 'img', 'audio', 'video'].includes(node.tagName)) continue;
    const tag = node.sourceCodeLocation?.startTag;
    const existing = node.sourceCodeLocation?.attrs?.crossorigin;
    const module = node.tagName === 'script' && node.attrs.some(attr => attr.name === 'type' && attr.value.trim().toLowerCase() === 'module');
    if (!tag || (!existing && !module)) continue;
    const start = existing?.startOffset ?? tag.startOffset + '<script'.length;
    edits.push({ start, end: existing?.endOffset ?? start });
  }
  if (!edits.length) return bytes;
  const chunks: string[] = [];
  let cursor = 0;
  for (const { start, end } of edits.sort((a, b) => a.start - b.start)) {
    chunks.push(html.slice(cursor, start), ' crossorigin="use-credentials"');
    cursor = end;
  }
  return Buffer.from(chunks.join('') + html.slice(cursor));
}

export function reviewerPreviewRoutes(service: HtmlCommunityService, trustProxyHops: number) {
  const router = new Hono();
  const preview = service.isolatedPreview;
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('CDN-Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Origin-Agent-Cluster', '?1');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Content-Security-Policy', locked);
    const host = resolveIncomingRequestHost(c.req.raw, trustProxyHops);
    if (!preview || normalizeHostForOrigin(host, preview.origin) !== preview.origin.host
      || c.req.method !== 'GET') return c.text(unavailable, 404);
    await next();
  });
  if (!preview) return router;

  router.get('/', c => {
    const nonce = randomBytes(18).toString('base64');
    c.header('Content-Security-Policy', `${locked}; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'`);
    return c.html(shell(nonce));
  });
  router.get('/author', c => {
    const start = preview.beginAuthorPreview(c.req.query('state'));
    if (!start) return c.text(unavailable, 403);
    setCookie(c, verifierCookie + start.id, start.verifier, {
      httpOnly: true, secure: true, sameSite: 'Lax', path: reviewPath, maxAge: 2 * 60,
    });
    return c.redirect(start.url, 302);
  });
  router.get('/open', async c => {
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    const verifiers = Object.entries(getCookie(c)).filter(([name]) => name.startsWith(verifierCookie)).map(([, value]) => value);
    let access = await preview.exchange(token, verifiers.shift());
    for (const verifier of verifiers) access ??= await preview.exchange(token, verifier);
    if (!access) return c.text(unavailable, 403);
    const prefix = `${reviewPath}/files/${access.scope}/`;
    setCookie(c, cookie, access.grant, {
      httpOnly: true, secure: true, sameSite: 'None', path: prefix, expires: new Date(access.expires),
    });
    return c.json({ prefix, entry: access.entry, remainingMs: access.expires - Date.now() });
  });
  router.get('/files/:scope/*', async c => {
    const scope = c.req.param('scope');
    const prefix = `${reviewPath}/files/${scope}/`;
    c.header('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'self'");
    if (!c.req.path.startsWith(prefix) || c.req.header('sec-fetch-dest') === 'document') return c.text(unavailable, 403);
    let path: string;
    try { path = decodeURIComponent(c.req.path.slice(prefix.length)); }
    catch { return c.text('Invalid file path.', 404); }
    const grant = getCookie(c, cookie);
    const access = await preview.file(grant, scope, path);
    if (!access) return c.text(unavailable, 403);
    try {
      // Authors must be able to open everything the upload accepted.
      const limit = access.target.authorId ? service.maxUploadBytes : fileLimit;
      const bytes = await service.readSnapshotFile(access.revision, path, limit);
      if (bytes.byteLength > limit) throw new SnapshotFileTooLarge();
      const body = /\.html?$/i.test(path) ? resourceCredentials(bytes) : bytes;
      // A withdrawal or a replacement during a slow storage read must also revoke this response.
      if (!await preview.file(grant, scope, path)) return c.text(unavailable, 403);
      c.header('Content-Security-Policy', sandbox(preview.origin.origin + prefix));
      c.header('Content-Type', getMimeType(path));
      // Only browser resource loads need CORS. Never grant it to documents or fetch requests.
      const dest = c.req.header('sec-fetch-dest');
      if (c.req.header('origin') === 'null' && dest && ['script', 'style', 'image', 'audio', 'video'].includes(dest)) {
        c.header('Access-Control-Allow-Origin', 'null');
        c.header('Access-Control-Allow-Credentials', 'true');
      }
      return c.body(new Uint8Array(body));
    } catch (error) {
      const tooLarge = error instanceof SnapshotFileTooLarge;
      const message = tooLarge ? 'This file exceeds the 8 MiB review limit. Request a smaller file.'
        : 'This file could not be loaded. Ask the author to check the submission files.';
      return c.html(`<!doctype html><meta charset="utf-8"><title>Review unavailable</title><main><h1>Review unavailable</h1><p>${message}</p></main>`, tooLarge ? 413 : 404);
    }
  });
  router.all('*', c => c.text(unavailable, 404));
  return router;
}
