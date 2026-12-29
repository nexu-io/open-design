import guideMessages from '../../shared/template-guide-messages.json' with { type: 'json' };
import { guideBridgeScript, prepareMotionGuide, prismGuideFiles } from '../../shared/template-motion-guide-document.ts';
import { jsonForHtml } from '../../shared/template-guide.ts';

/** Only the isolated preview host serves this document. Never proxy a caller-supplied URL. */
export function motionGuidePreview(appOrigin: string, file: string | undefined, head: boolean): Response {
  if (!file || !/^[a-f0-9]{64}$/.test(file)) return new Response(null, { status: 400 });
  const html = `<!doctype html><meta charset="utf-8"><script>{
    const prepare = ${prepareMotionGuide.toString()};
    const bridge = ${guideBridgeScript.toString()};
    const url = ${jsonForHtml(prismGuideFiles + file)};
    const messages = ${jsonForHtml(guideMessages)};
    window.addEventListener('message', async function receive(event) {
      if (parent === window || event.source !== parent || event.origin !== ${jsonForHtml(appOrigin)} ||
          event.data?.type !== messages.appearance) return;
      window.removeEventListener('message', receive);
      const { appearance, locale, expanded } = event.data;
      try {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error('Guide unavailable');
        const guide = prepare(await response.text(), response.url, appearance, locale, expanded, bridge(expanded, messages));
        document.open();
        document.write(guide);
        document.close();
      } catch {
        // A direct sandboxed navigation can still work when the file disallows CORS.
        location.replace(url);
      }
    });
  }</script>`;
  return new Response(head ? null : html, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': [
      'sandbox allow-scripts',
      'base-uri https://r.open-design.ai',
      "script-src 'unsafe-inline' https://r.open-design.ai",
      "style-src 'unsafe-inline' https://r.open-design.ai https://fonts.googleapis.com",
      'frame-src https://r.open-design.ai blob:',
      "object-src 'none'",
      "form-action 'none'",
    ].join('; '),
    'Cache-Control': 'no-store',
  } });
}
