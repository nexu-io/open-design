import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Sandbox } from './runtime.ts';
import { resolvePublicUrl } from './url.ts';

export { resolvePublicUrl };

// Connect to the validated literal. Keep the original authority only for Host and TLS.
export function pinnedOptions(url: URL, address: string) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return {
    hostname: address, port: url.port || undefined, path: url.pathname + url.search,
    headers: { Host: url.host }, servername: isIP(host) ? undefined : host, agent: false as const,
  };
}

function request(url: URL, address: string, signal: AbortSignal) {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise<IncomingMessage>((resolve, reject) => {
    client.get({ ...pinnedOptions(url, address), signal }, resolve).once('error', reject);
  });
}

export async function download(sandbox: Sandbox, raw: string, name: string, video: boolean,
  transport = request, lookup?: Parameters<typeof resolvePublicUrl>[1]) {
  const { signal, save } = sandbox;
  for (let hop = 0; hop <= 5; hop++) {
    signal.throwIfAborted();
    const { url, address } = await resolvePublicUrl(raw, lookup);
    const response = await transport(url, address, signal);
    try {
      const { statusCode, headers } = response;
      if (headers.location && [301, 302, 303, 307, 308].includes(statusCode ?? 0)) {
        const next = URL.parse(headers.location, url);
        if (!next) throw new Error('Invalid media redirect');
        raw = next.href;
        continue;
      }
      if (statusCode !== 200) throw new Error('Media download failed');
      const mime = headers['content-type']?.split(';')[0].trim().toLowerCase();
      if (video && !['video/mp4', 'video/quicktime', 'video/webm'].includes(mime ?? '') &&
          !((!mime || mime === 'application/octet-stream') && /\.(mp4|mov|webm)$/i.test(url.pathname))) {
        throw new Error('EXTERNAL_SITE_UNSUPPORTED');
      }
      return await save(name, response, headers['content-length'] ? Number(headers['content-length']) : undefined);
    } finally {
      response.destroy();
    }
  }
  throw new Error('Too many media redirects');
}
