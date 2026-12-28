import { createHash } from 'node:crypto';
import { endpoints } from '../../../packages/opentv-shared/api-environment.ts';
import { DEFAULT_DSH_PORT } from '../../../packages/opentv-shared/ports.ts';

// DSH may reuse a running Studio. Never derive allowed ancestors from the requesting page.
function dshFrameAncestors(): string {
  const port = Number(process.env.OPENTV_DSH_PORT?.trim() || DEFAULT_DSH_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "'none'";
  return `http://127.0.0.1:${port} http://localhost:${port}`;
}

// Hash only the build's theme bootstrap, before inserting runtime data or rewriting URLs.
export function rendererPolicy(template: string, collector?: string | null, dshEmbed = false, asrWsUrl?: string): string {
  const boot = /<script data-otv-theme-boot>([\s\S]*?)<\/script>/.exec(template)?.[1];
  const hash = boot && createHash('sha256').update(boot.replace(/\r\n?/g, '\n')).digest('base64');
  const assets = [endpoints.prism, endpoints.releases, 'https://images.unsplash.com'].filter(Boolean).join(' ');
  const connections = new Set([assets, 'https://api.github.com']);
  if (collector && URL.canParse(collector)) {
    const url = new URL(collector);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
      connections.add(url.origin);
    }
  }
  const asr = asrWsUrl && URL.parse(asrWsUrl);
  if (asr && asr.protocol === 'ws:' && ['127.0.0.1', 'localhost'].includes(asr.hostname)) {
    connections.add(asr.origin);
  }
  return [
    "default-src 'self'",
    "script-src 'self'" + (hash ? " 'sha256-" + hash + "'" : ''),
    "style-src 'self' 'unsafe-inline'", // React layout and theme styles
    "font-src 'self' data:",
    // Templates and user media can reference arbitrary HTTPS hosts via native media elements.
    "img-src 'self' blob: data: https:",
    "media-src 'self' blob: data: https:",
    "connect-src 'self' blob: data: " + [...connections].join(' '),
    "worker-src 'self' blob:",
    "object-src 'none'", "frame-src 'none'", "frame-ancestors " + (dshEmbed ? dshFrameAncestors() : "'none'"),
    "base-uri 'none'", "form-action 'self'",
  ].join('; ');
}
