import { INTERACTIVE_PREVIEW_POLICY } from '../../shared/design-preview-runner.ts';

// The HTTP policy survives document.open(), including for markup without a head.
// Only a trusted parent can establish the private, single-document channel.
export function designPreviewRunner(studios: string[], head: boolean): Response {
  const allowed = studios.filter(origin => {
    const url = URL.parse(origin);
    return url && url.origin === origin && /^https?:$/.test(url.protocol) && !url.hostname.includes('*');
  });
  if (!allowed.length) return new Response(null, { status: 404 });
  return new Response(head ? null : `<!doctype html><meta charset="utf-8">
<script>
(() => {
  const allowed = ${JSON.stringify(allowed)};
  const id = location.hash.slice(1);
  function connect({ source, origin, data, ports }) {
    if (window === parent || source !== parent || !allowed.includes(origin)) return;
    if (data !== 'od:preview-connect' || ports.length !== 1) return;
    removeEventListener('message', connect);
    const port = ports[0];
    port.onmessage = ({ data: html }) => {
      port.onmessage = null;
      if (typeof html !== 'string') return;
      document.open();
      addEventListener('load', () => {
        port.postMessage('loaded');
        port.close();
      }, { once: true });
      document.write(html);
      document.close();
    };
    // Keep the runner identifier out of project routers and slide anchors.
    // Loading the project matters more than a clean address in a browser that
    // rejects history changes in an opaque origin.
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch {}
    port.postMessage(id);
  }
  addEventListener('message', connect);
  // A project that reloads itself lands here again, without its identifier.
  // frame-ancestors limits who can be the parent.
  if (window !== parent) parent.postMessage({ type: 'od:preview-runner', id }, '*');
})();
</script>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `sandbox allow-scripts; ${INTERACTIVE_PREVIEW_POLICY}; frame-ancestors ${allowed.join(' ')}`,
      'Cache-Control': 'no-store',
      'CDN-Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
