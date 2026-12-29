import assert from 'node:assert/strict';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { createServer, get, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { healthPaths } from '../../gateway/health-paths.ts';
import { after, before, it } from 'node:test';
import { Hono } from 'hono';
import { installStudioShell, isStudioShellPage, stripBridgeDeclarations } from '../../src/entrypoints/studio-shell.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime, MERGED_ORIGIN } from './merged-site-harness.ts';

const shell = 'x-od-studio-shell';
const privilege = 'x-od-desktop-privilege';
const forged = { [shell]: 'v1', [privilege]: 'studio-v1' };
const enabled = { APP_PRODUCT: 'opengame', APP_STUDIO_SHELL_DECLARATION: '1' };
const gateway = 'gateway.example.test';
const merged = { APP_MERGED_SITE_GATEWAY_HOST: gateway, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, APP_MERGED_SITE_PASSTHROUGH: 'true' };
const via = { 'x-forwarded-host': gateway, 'x-od-public-origin': MERGED_ORIGIN };
const images = ['text-to-image', 'image-edit', 'remove-background', 'image-blend', 'relight'];
const videos = ['text-to-video', 'image-to-video', 'video-camera-control', 'video-multi-shot'];
const paths = ['/', ...[...images, ...videos].map(id => '/create/' + id)];
const moved = [...images.map(id => '/design/' + id), ...videos.map(id => '/cinema/' + id)];
const excluded = ['/editor/a', '/game', '/studios/game/play/a', '/studios/game', '/share/a', '/preview/a', '/404',
  '/?page=game', '/?project=a', '/?session=a', '/?embed=1', '/?hostChrome=1', '/?templates=1', '/?tab=library',
  '/?utm_source=x&utm_source=y', '/?unknown=1', '/?page=404', '/?template=a', '/?community=a',
  '/create/text-to-image?tab=library&project=a', '/create/text-to-image?embed=1', '/create/text-to-image?%74ab=library',
  '/create/text-to-image/', '/create/music', '/create/%74ext-to-image', '/design/text-to-video', '/cinema/image-edit',
  '/editor-assets/index-fixture.js', '/index.html', '/auth/login', healthPaths.live];
let root: string;
before(async () => { root = await createMergedSiteTestRuntime(); });
after(() => rm(root, { recursive: true, force: true }));

it('classifies only the ordinary home and the nine media routes', () => {
  for (const path of [...paths, '/?utm_source=web&utm_medium=ref', '/create/relight?tab=library']) {
    assert.equal(isStudioShellPage(new URL(path, MERGED_ORIGIN)), true, path);
  }
  for (const path of [...excluded, ...moved]) assert.equal(isStudioShellPage(new URL(path, MERGED_ORIGIN)), false, path);
});

it('direct and mounted HTML retain their negotiated bytes and only declare successful documents', async () => {
  const legacy = createMergedSiteTestApp(root, { ...merged, APP_PRODUCT: 'opengame' });
  const app = createMergedSiteTestApp(root, { ...merged, ...enabled });
  for (const prefix of ['', '/studio']) {
    const headers = prefix ? via : {};
    for (const path of paths) {
      const reply = await app.request(prefix + path, { headers });
      assert.equal(reply.status, 200, prefix + path);
      assert.equal(reply.headers.get(shell), 'v1', prefix + path);
      assert.equal(reply.headers.has(privilege), false);
    }
    for (const path of moved) {
      const reply = await app.request(prefix + path, { headers });
      assert.ok([301, 302].includes(reply.status), prefix + path);
      assert.equal(reply.headers.get('location'), prefix + path.replace(/^\/(?:design|cinema)\//, '/create/'), prefix + path);
      assert.equal(reply.headers.has(shell) || reply.headers.has(privilege), false, prefix + path);
    }
    for (const path of excluded) {
      const reply = await app.request(prefix + path, { headers });
      assert.equal(reply.headers.has(shell) || reply.headers.has(privilege), false, path);
    }
    for (const language of ['en-US', 'zh-CN']) {
      const request = { headers: { ...headers, 'accept-language': language, 'accept-encoding': 'gzip' } };
      const url = prefix + '/create/text-to-image?tab=library';
      const before = await legacy.request(url, request);
      const reply = await app.request(url, request);
      assert.equal(before.headers.has(shell), false);
      assert.equal(reply.headers.get(shell), 'v1');
      assert.equal(reply.headers.has(privilege), false);
      for (const key of ['content-encoding', 'content-length', 'cache-control', 'etag', 'vary']) {
        assert.equal(reply.headers.get(key), before.headers.get(key));
      }
      assert.deepEqual(await reply.arrayBuffer(), await before.arrayBuffer());
      const cached = await app.request(url, { headers: { ...request.headers, 'if-none-match': reply.headers.get('etag')! } });
      assert.equal(cached.status, 304);
      assert.equal(cached.headers.has(shell), false);
    }
  }
  assert.equal((await app.request('/studio', { headers: via })).headers.has(shell), false);
  for (const init of [{ method: 'HEAD' }, { headers: forged }]) {
    const reply = await app.request('/', init);
    assert.equal(reply.headers.has(shell) || reply.headers.has(privilege), false);
  }
});

it('declares an authenticated development shell without granting any direct caller a desktop marker', async () => {
  const app = createMergedSiteTestApp(root, { ...enabled, AUTH_MODE: 'dev' });
  const response = await app.request('/');
  assert.match(await response.text(), /name="openmotion-auth" content="dev"/);
  assert.equal(response.headers.get(shell), 'v1');
  assert.equal(response.headers.has(privilege), false);
});

it('removes untrusted markers even from an unrelated successful HTML handler on an eligible path', async () => {
  const app = new Hono();
  installStudioShell(app);
  app.get('/', () => new Response('fixture', { headers: { ...forged, 'content-type': 'text/html' } }));
  const res = await app.request('/');
  assert.equal(res.headers.has(shell) || res.headers.has(privilege), false);
  assert.equal(await res.text(), 'fixture');
});

it('strips both fields from streaming bridge responses including explicit writeHead fields', async t => {
  const server = createServer((req, res) => {
    stripBridgeDeclarations(res);
    res.setHeader(privilege, 'studio-v1');
    if (req.url === '/') res.writeHead(200, { ...forged, 'x-test': 'ok' });
    else res.writeHead(200, 'OK', [shell, 'v1', 'X-OD-Desktop-Privilege', 'studio-v1', 'x-test', 'ok']);
    res.end('fixture');
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  for (const path of ['/', '/array']) {
    const [reply] = await once(get({ hostname: '127.0.0.1', port: address.port, path }), 'response') as [IncomingMessage];
    assert.equal(reply.headers[shell] ?? reply.headers[privilege], undefined);
    assert.equal(reply.headers['x-test'], 'ok');
    assert.equal(await text(reply), 'fixture');
  }
});
