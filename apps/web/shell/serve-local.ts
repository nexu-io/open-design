/**
 * Loopback-only integration fixture. The production OD service remains
 * responsible for its existing authorization and for publishing frame files.
 * This fixture is NOT a public reverse proxy or a shared Test service.
 */
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { productApiPrefix } from '@opendesignai/contracts';

const { values } = parseArgs({ options: {
  port: { type: 'string' },
  'daemon-origin': { type: 'string' },
  'shell-origin': { type: 'string' },
} });

function localOrigin(value: string | undefined): URL {
  if (!value) throw new Error('Specify the loopback daemon and shell origins');
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.origin !== value) {
    throw new Error('Expected a loopback HTTP origin with an explicit port');
  }
  return url;
}

const daemon = localOrigin(values['daemon-origin']);
const shell = localOrigin(values['shell-origin']);
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Specify a local fixture port');

const output = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.tmp/od-platform-shell');
const framesRoot = await realpath(resolve(output, 'frames'));
const api = productApiPrefix('design');
const assets = api + '/__od_frame/';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.otf': 'font/otf', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

createServer(async (request, response) => {
  const abort = new AbortController();
  response.once('close', () => abort.abort());
  const reject = (status: number) => {
    response.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  };
  try {
    // Route only traffic from the separately running local gateway. Do not
    // forward shared shell cookies or credentials to the local daemon.
    if (request.headers.host !== `127.0.0.1:${port}`
      || request.headers['x-forwarded-host'] !== shell.host) return reject(403);
    const url = new URL(request.url ?? '/', shell.origin);
    if (url.origin !== shell.origin) return reject(400);
    const pathname = url.pathname.startsWith(api + '/') ? url.pathname.slice(api.length) : '';
    // Existing daemon preview capabilities grant bounded asset reads to
    // sandboxed documents; their opaque origin is not a general API session.
    const previewRead = /^(?:GET|HEAD|OPTIONS)$/.test(request.method ?? '')
      && /^\/api\/projects\/[^/]+\/preview\/[A-Za-z0-9_-]{8,128}\/.+/.test(pathname);
    const opaquePreview = previewRead && (!request.headers.origin || request.headers.origin === 'null');
    if ((request.headers.origin && request.headers.origin !== shell.origin && !opaquePreview)
      || (request.headers['sec-fetch-site'] === 'cross-site' && !opaquePreview)) return reject(403);
    if (url.pathname.startsWith(assets)) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return reject(405);
      const [revision, ...segments] = url.pathname.slice(assets.length).split('/');
      if (!revision || !/^[a-f0-9]{64}$/.test(revision) || !segments.length) return reject(404);
      const root = await realpath(resolve(framesRoot, revision)).catch(() => null);
      if (!root || root !== resolve(framesRoot, revision)) return reject(404);
      const relative = decodeURIComponent(segments.join('/'));
      const file = await realpath(resolve(root, relative)).catch(() => null);
      if (!file || !file.startsWith(root + sep) || !(await stat(file)).isFile()) return reject(404);
      const mime = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
      response.writeHead(200, {
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Frame-Options': 'SAMEORIGIN',
        'Cache-Control': 'no-store',
      });
      if (request.method === 'HEAD') return response.end();
      await pipeline(createReadStream(file), response);
      return;
    }
    if (!/^\/(?:api|artifacts|frames)(?:\/|$)/.test(pathname)) return reject(404);
    const method = request.method ?? 'GET';
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined || /^(?:cookie|authorization|host|connection|transfer-encoding|content-length|accept-encoding|x-forwarded-.*)$/i.test(name)) continue;
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(request);
    const upstream = await fetch(daemon.origin + pathname + url.search, {
      method, headers, body, ...(body ? { duplex: 'half' } : {}),
      signal: abort.signal, redirect: 'manual',
    } as RequestInit);
    const outputHeaders = new Headers(upstream.headers);
    for (const header of ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection']) outputHeaders.delete(header);
    outputHeaders.set('Cache-Control', 'no-store');
    outputHeaders.set('X-Content-Type-Options', 'nosniff');
    // The shared origin is trusted only for the frame graph served above.
    // A navigable daemon response can contain user-authored active content.
    // Keep it opaque even when a user opens the raw URL directly, not only
    // when FileViewer embeds it inside its existing sandbox.
    if (/^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml)(?:;|$)/i.test(outputHeaders.get('Content-Type') ?? '')) {
      outputHeaders.append('Content-Security-Policy', "sandbox allow-scripts allow-forms allow-downloads; connect-src 'none'; object-src 'none'");
    }
    response.writeHead(upstream.status, Object.fromEntries(outputHeaders));
    if (upstream.body) await pipeline(Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream), response);
    else response.end();
  } catch {
    if (!response.headersSent) reject(502);
    else response.destroy();
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`OpenDesign local shell fixture listening on 127.0.0.1:${port}`);
});
