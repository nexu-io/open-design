import assert from 'node:assert/strict';
import http from 'node:http';
import { renderLegacyHandoffPage } from '../../../src/auth/legacy-host-handoff.ts';
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const BACKEND = new URL(arg('--backend', 'http://127.0.0.1:4190'));
const OLD_PORT = 4191;
const NEW_PORT = 4192;
const OLD_ORIGIN = `http://old.localhost:${OLD_PORT}`;
const NEW_ORIGIN = `http://new.localhost:${NEW_PORT}`;
const AUTH_PREFIX = '/studio/_api/game';
function forward(req, res, path, extraHeaders = {}) {
  const headers = { ...req.headers, ...extraHeaders, host: BACKEND.host };
  const upstream = http.request({ hostname: BACKEND.hostname, port: BACKEND.port, method: req.method, path, headers }, response => {
    res.writeHead(response.statusCode ?? 502, response.headers);
    response.pipe(res);
  });
  upstream.on('error', error => { res.writeHead(502); res.end(String(error)); });
  req.pipe(upstream);
}

let pageHooks;
const oldHost = http.createServer(async (req, res) => {
  const url = new URL(req.url, OLD_ORIGIN);
  if (url.pathname === '/auth/legacy-handoff') {
    if (req.method !== 'GET' || req.headers['sec-fetch-dest'] !== 'document') { res.writeHead(400); res.end(); return; }
    const returnTo = url.searchParams.get('returnTo') ?? '/studio/';
    const page = renderLegacyHandoffPage(`${NEW_ORIGIN}${AUTH_PREFIX}/auth/legacy-handoff/complete?code=stub&returnTo=${encodeURIComponent(returnTo)}`, pageHooks);
    res.writeHead(200, Object.fromEntries(page.headers));
    res.end(await page.text());
    return;
  }
  forward(req, res, req.url);
});

let buildSegment = '';
const newHost = http.createServer((req, res) => {
  const url = new URL(req.url, NEW_ORIGIN);
  const path = url.pathname;
  if (path === `${AUTH_PREFIX}/auth/legacy-handoff/start`) {
    const returnTo = url.searchParams.get('returnTo') ?? '/studio/';
    res.writeHead(302, { location: `${OLD_ORIGIN}/auth/legacy-handoff?sh=stub&returnTo=${encodeURIComponent(returnTo)}` });
    res.end();
    return;
  }
  if (path === `${AUTH_PREFIX}/auth/legacy-handoff/complete`) {
    const returnTo = url.searchParams.get('returnTo') ?? '/studio/';
    assert.ok(returnTo.startsWith('/studio/'), 'returnTo stays under /studio/');
    res.writeHead(302, { location: returnTo, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    res.end();
    return;
  }
  const strip = [
    '/studio/_api/site',
    AUTH_PREFIX,
    ...(buildSegment ? [`/studio-assets/game/${buildSegment}`] : []),
    '/studio',
  ].find(prefix => path === prefix || path.startsWith(`${prefix}/`));
  // The document's own build references stay unprefixed until the document rewrite from #1233 is in this stack.
  if (!strip && /^\/(?:editor-assets|guide-assets|design-system)\//.test(path)) { forward(req, res, req.url); return; }
  if (!strip) { res.writeHead(404); res.end(); return; }
  forward(req, res, (path.slice(strip.length) || '/') + url.search, {
    'x-od-public-origin': NEW_ORIGIN,
    'x-forwarded-host': `new.localhost:${NEW_PORT}`,
    'x-forwarded-proto': 'http',
  });
});

export async function startHosts(hooks) {
  pageHooks = hooks;
  const meta = await getText(new URL('/explore', BACKEND), { 'x-od-public-origin': NEW_ORIGIN });
  buildSegment = /data-assets="\/studio-assets\/game\/([^"]+)"/.exec(meta)?.[1] ?? '';
  assert.ok(buildSegment, 'backend serves the od-public-base meta for the merged host (APP_MERGED_SITE_ORIGIN set)');
  await new Promise(resolve => oldHost.listen(OLD_PORT, '127.0.0.1', resolve));
  await new Promise(resolve => newHost.listen(NEW_PORT, '127.0.0.1', resolve));
}

export function stopHosts() {
  oldHost.close();
  newHost.close();
}

/** Storage access through the DevTools protocol, so the harness never touches page storage APIs itself. */
async function storageProbe(context, page, keys) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOMStorage.enable');
  const id = (origin, isLocalStorage) => ({ securityOrigin: origin, isLocalStorage });
  return {
    async read(origin) {
      const out = {};
      for (const isLocal of [false, true]) {
        const { entries } = await cdp.send('DOMStorage.getDOMStorageItems', { storageId: id(origin, isLocal) });
        for (const [key, value] of entries) if (keys.includes(key)) out[key] = value;
      }
      return out;
    },
    async write(origin, isLocal, key, value) {
      await cdp.send('DOMStorage.setDOMStorageItem', { storageId: id(origin, isLocal), key, value });
    },
  };
}

async function until(check, message, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out: ${message}`);
}

function getText(url, headers) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

export { arg, OLD_ORIGIN, NEW_ORIGIN, AUTH_PREFIX, storageProbe, until };
