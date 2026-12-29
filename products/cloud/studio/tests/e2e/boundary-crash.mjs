// Run from the repository root with node studio/tests/e2e/boundary-crash.mjs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import { resolveChromeExecutable } from './chrome-executable.mjs';

const { output } = await build({
  configFile: 'studio/vite.config.ts', envDir: false, logLevel: 'error',
  build: {
    write: false, sourcemap: false,
    rollupOptions: { input: fileURLToPath(new URL('./boundary-crash.tsx', import.meta.url)) },
  },
});
const entry = output.find(file => file.isEntry).fileName;
const posts = [];
const assetPrefix = '/studio-assets/game/fixturePRIVATE';
let failDelivery = false;
const server = createServer(async (request, response) => {
  if (request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    posts.push({ url: request.url, headers: request.headers, body });
    response.writeHead(failDelivery && request.url.startsWith('/api/42/envelope/') ? 503 : 200).end('{}');
    return;
  }
  const asset = output.find(file => '/' + file.fileName === request.url?.replace(assetPrefix + '/', '/').replace(/^\/studio\//, '/'));
  if (asset) {
    response.setHeader('Content-Type', asset.type === 'chunk' ? 'application/javascript' : 'text/css');
    response.end(asset.code ?? asset.source);
    return;
  }
  response.setHeader('Content-Type', 'text/html');
  const prefix = request.url?.startsWith('/disabled') ? '/studio' : assetPrefix;
  response.end(`<meta name="od-public-base" content="/apps/studio" data-origin="http://${request.headers.host}"
    data-assets="${prefix}" data-api="/api" data-auth="/auth">
    <div id="root"></div><script type="module" src="${prefix}/${entry}"></script>`);
});
const browser = await chromium.launch({ executablePath: resolveChromeExecutable() });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const enabled of [false, true]) {
    const page = await browser.newPage(enabled
      ? { colorScheme: 'light', viewport: { width: 1280, height: 800 } }
      : { colorScheme: 'dark', viewport: { width: 390, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    // The SDK sends a release session once the page is idle, before any crash.
    const session = enabled && page.waitForResponse(response =>
      response.request().postData()?.includes('"type":"session"'), { timeout: 5000 });
    await page.goto(origin + (enabled ? '/apps/studio/agent' : '/disabled') + '?prompt=fixturePRIVATE');
    await page.evaluate(async () => (await window.fixture).flush());
    await session;
    assert.equal(posts.length, enabled ? 1 : 0);
    assert.ok(!JSON.stringify(posts).includes('fixturePRIVATE'));
    posts.length = 0;
    const diagnosticSites = new Map();
    let eventCount = 0;
    async function render(settings, site) {
      await page.evaluate(async ([settings, site]) => {
        const fixture = await window.fixture;
        fixture.render(settings, site);
        await fixture.flush();
      }, [settings, site]);
      if (site) {
        const prompt = settings ? 'Could not load settings' : 'This page ran into a problem';
        await page.getByRole('heading', { name: prompt }).waitFor({ timeout: 3000 });
        if (!settings) {
          if (site === 'chunk') {
            assert.equal(await page.getByRole('alert').textContent(),
              'Interface resources could not be loaded. Reload the editor to try again.');
          }
          await page.getByRole('button', { name: 'Error details' }).click();
          assert.ok(!(await page.locator('body').textContent()).includes('fixturePRIVATE'));
          assert.ok(await page.getByRole('button', { name: 'Reload Studio' }).isVisible());
        }
        await page.getByRole('button', { name: settings ? 'Retry' : 'Try again' }).click();
        await page.evaluate(async () => (await window.fixture).flush());
      }
      assert.equal(await page.locator('input').inputValue(), 'staged');
      assert.equal(await page.locator('p').textContent(), 'Healthy');
      const requests = posts.splice(0);
      const envelopes = requests.filter(post => post.url.startsWith('/api/42/envelope/'));
      const expected = enabled && site && site !== 'over-quota' ? 1 : 0;
      assert.equal(envelopes.length, expected, `envelopes for ${settings ? 'settings' : 'route'} / ${site || 'healthy'}`);
      eventCount += envelopes.length;
      assert.ok(!requests.some(post => /fixturePRIVATE|74185296|48123657|96385274/.test(post.body)),
        'no exception text or coordinates from the message in any payload');
      const kind = settings ? 'settings_error' : 'route_error';
      const diagnostic = requests.filter(post => post.url === '/motion-api/diagnostics/events')
        .flatMap(post => JSON.parse(post.body).errors).find(error => error.kind === kind);
      const cached = /^(cached|shortened)-/.test(site);
      if (site === 'repeat') assert.equal(diagnostic, undefined, 'same site is deduplicated locally');
      if (cached) assert.equal(diagnostic?.stack, 'unknown', 'cached text is never a source of coordinates');
      if (site === 'first' || site === 'second' || /^(inline|multiline)-/.test(site)) {
        assert.ok(diagnostic, 'the boundary diagnostic was delivered');
        assert.match(diagnostic.stack, /^studio-[\w-]{8}\.js:\d+:\d+$/);
        if (site === 'first') diagnosticSites.set(kind, diagnostic.stack);
        else if (site === 'second') assert.notEqual(diagnostic.stack, diagnosticSites.get(kind));
        else assert.equal(diagnostic.stack, diagnosticSites.get(kind));
      }
      if (!expected) return;
      assert.ok(!JSON.stringify(envelopes).includes('fixturePRIVATE'), 'no private input in the request or envelope');
      const items = envelopes[0].body.trim().split('\n');
      assert.equal(items.length, 3, 'one event item without attachments');
      assert.equal(JSON.parse(items[1]).type, 'event');
      const event = JSON.parse(items[2]);
      assert.equal(event.event_id, JSON.parse(items[0]).event_id);
      assert.match(event.event_id, /^[0-9a-f]{32}$/);
      assert.equal(event.level, 'error');
      assert.equal(event.exception.values[0].type, 'StudioRenderError');
      assert.equal(event.tags.error_boundary, settings ? 'SettingsSurfaceBoundary' : 'RouteErrorBoundary');
      assert.equal(event.tags.route_template, '/agent');
      assert.equal(event.tags.error_name, site === 'vendor' ? 'TypeError' : 'Error');
      assert.equal(event.tags.error_category, site === 'chunk' ? 'chunk_load' : 'render');
      if (cached || site === 'dynamic') {
        assert.ok(!event.exception.values[0].stacktrace);
        assert.deepEqual(event.fingerprint, ['StudioRenderError', event.tags.error_boundary, 'unknown']);
      } else {
        const [frame] = event.exception.values[0].stacktrace.frames;
        const hash = /-([\w-]{8})\.js$/.exec(entry)[1];
        assert.equal(event.exception.values[0].stacktrace.frames.length, 1);
        assert.equal(frame.filename, entry.split('/').at(-1));
        assert.ok(frame.lineno > 0 && frame.colno > 0);
        assert.deepEqual(event.fingerprint, ['StudioRenderError', event.tags.error_boundary,
          ['studio-' + hash + '.js', frame.lineno, frame.colno].join(':')]);
      }
      return event;
    }
    await render(false, '');
    // A preload can create a resource timing entry even for an arbitrary
    // filename. It must not turn a forged stack into a trusted Studio frame.
    await page.route('**/editor-assets/fixturePRIVATE-abcdefgh.js', route =>
      route.fulfill({ contentType: 'application/javascript', body: 'void 0;' }));
    await page.evaluate(() => {
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'script';
      link.href = '/editor-assets/fixturePRIVATE-abcdefgh.js';
      document.head.append(link);
    });
    await page.waitForFunction(() => performance.getEntriesByName(
      location.origin + '/editor-assets/fixturePRIVATE-abcdefgh.js', 'resource').length > 0);
    // Only the first verified application caller should survive a vendor throw.
    await page.route('**/editor-assets/vendor-test-abcdefgh.js', route =>
      route.fulfill({ contentType: 'application/javascript', body: 'window.vendorThrow = () => { throw new TypeError("fixturePRIVATE"); };' }));
    await page.evaluate(prefix => import(prefix + '/editor-assets/vendor-test-abcdefgh.js'), enabled ? assetPrefix : '/studio');
    await render(false, 'vendor');
    for (const settings of [false, true]) {
      const first = await render(settings, 'first');
      const repeated = await render(settings, 'repeat');
      const second = await render(settings, 'second');
      if (enabled) {
        assert.notEqual(first.event_id, repeated.event_id);
        assert.deepEqual(first.fingerprint, repeated.fingerprint);
        assert.notDeepEqual(first.fingerprint, second.fingerprint);
      }
      let cachedControl;
      for (const variant of ['inline-a', 'inline-b', 'multiline-a', 'multiline-b',
        'cached-a', 'shortened-a', 'cached-b', 'shortened-b']) {
        // Advance past diagnostic deduplication without replacing Resource Timing.
        await page.evaluate(() => {
          const now = Date.now;
          Date.now = () => now() + 31_000;
        });
        const changed = await render(settings, variant);
        if (enabled) {
          if (variant === 'cached-a') cachedControl = changed;
          const control = cachedControl ?? first;
          assert.deepEqual(changed.fingerprint, control.fingerprint);
          assert.deepEqual(changed.exception, control.exception);
        }
      }
      if (!settings) await render(false, 'chunk');
      await render(settings, 'dynamic');
      if (!enabled) continue;
      failDelivery = true;
      await render(settings, 'delivery-failure');
      failDelivery = false;
    }
    if (enabled) {
      // Exercise Lens's real session quota. A second beforeSend invocation
      // per crash would exhaust it early, and a bypass would send event 51.
      for (let i = eventCount; i < 50; i++) await render(false, 'quota');
      await render(false, 'over-quota');
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS both boundaries with monitoring ${enabled ? 'on' : 'off'}`);
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
