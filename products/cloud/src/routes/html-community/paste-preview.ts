import { HTML_PASTE_PREVIEW_BYTES, pastePreviewOrigin } from '../../../shared/html-paste-preview.ts';

// Only the fixed relay has a tuple origin so Studio can address it exactly. The
// inner srcdoc inherits this network policy and drops allow-same-origin. Its
// opaque ("null") origin is never a trusted sender on either side of the relay.
export function htmlPastePreview(preview: string, studioOrigins: string[], head: boolean): Response {
  const allowed = studioOrigins.filter(origin => pastePreviewOrigin(preview, origin));
  if (!allowed.length || allowed.length !== studioOrigins.length) return new Response(null, { status: 404 });
  const csp = [
    'sandbox allow-scripts allow-same-origin',
    "default-src 'none'", "base-uri 'none'", "form-action 'none'",
    "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
    'img-src data: blob:', 'media-src data: blob:', 'font-src data: blob:',
    "connect-src 'none'", "frame-src 'none'", "worker-src 'none'",
    'frame-ancestors ' + allowed.join(' '),
  ].join('; ');
  return new Response(head ? null : `<!doctype html>
<meta charset="utf-8"><title>HTML preview</title>
<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>
<iframe title="Pasted HTML" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
<script>
(() => {
  const allowed = ${JSON.stringify(allowed)};
  const limit = ${HTML_PASTE_PREVIEW_BYTES};
  let challenge;
  let sender;
  function receive({ source, origin, data }) {
    if (parent === window || source !== parent || !allowed.includes(origin)) return;
    if (!challenge && data?.type === 'html-paste:init') {
      sender = origin;
      challenge = crypto.randomUUID();
      parent.postMessage({ type: 'html-paste:ready', challenge }, sender);
      return;
    }
    if (!challenge || origin !== sender || data?.type !== 'html-paste:render' || data.challenge !== challenge) return;
    removeEventListener('message', receive);
    if (typeof data.html !== 'string' || data.html.length > limit || new TextEncoder().encode(data.html).length > limit) return;
    document.querySelector('iframe').srcdoc = data.html;
  }
  addEventListener('message', receive);
})();
</script>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': csp,
      'Cache-Control': 'no-store',
      'CDN-Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
