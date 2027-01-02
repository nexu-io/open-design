// Run with node studio/tests/e2e/auth-capture.mjs. All recipients are local.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'vite';
import { apiUrl } from '../../../shared/api-paths.ts';

const { output } = await build({
  configFile: 'studio/vite.config.ts', envDir: false, logLevel: 'error',
  plugins: [{
    name: 'local-sign-in-services',
    enforce: 'pre',
    resolveId(id, importer) {
      if (importer?.endsWith('/EmbeddedLoginModal.tsx') && ['./AccountSettings', './googleOneTap'].includes(id)) return '\0service:' + id;
    },
    load(id) {
      if (id === '\0service:./googleOneTap') return 'export const MotionGoogleOneTap = () => null';
      if (id === '\0service:./AccountSettings') return `
        export const useAccountSummary = () => ({ account: { state: 'signed-out' } });
        export const buildLoginUrl = () => '/auth/login';
        export const probeHostedAccountAfterSignIn = async () => ({ state: 'signed-out' });`;
    },
  }],
  build: {
    write: false, sourcemap: false,
    rollupOptions: { input: fileURLToPath(new URL('./auth-capture.tsx', import.meta.url)) },
  },
});
const entry = output.find(file => file.isEntry).fileName;
const styles = output.filter(file => file.fileName.endsWith('.css')).map(file => `<link rel="stylesheet" href="/${file.fileName}">`).join('');
const email = 'fixtureMailbox@example.invalid';
const password = 'fixtureVisiblePassword';
const otp = '847193';
const responseMarker = 'fixtureResponseValue';
const markers = [email, password, otp, responseMarker, 'privateExposure', 'privateControl', 'privateError', 'privateBreadcrumb', 'privateDialog'];
const requests = [];
const trackingPath = apiUrl('tracking');
const authPath = new URL('https://id.example.test/api/auth/').pathname;
const catalogPath = new URL('https://app.example.test/api/catalog').pathname;
const checks = [200, 400].map(status => {
  const path = new URL('api/catalog/' + status, 'https://app.example.test').pathname;
  const params = new URLSearchParams(['code', 'state', 'signature', 'X-Amz-Signature', 'preview_token', 'access_token', 'token']
    .map((key, index) => [key, 'fixtureQuery' + status + 'Field' + index]));
  return { path, status, url: path + '?next=/auth/session&' + params, markers: [...params.values()] };
});
let register = false;
const sink = createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  requests.push({ url: request.url, headers: request.headers, body });
  response.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('{}');
});
const server = createServer(async (request, response) => {
  const url = request.url;
  let body = '';
  for await (const chunk of request) body += chunk;
  requests.push({ url, headers: request.headers, body });
  const asset = output.find(file => '/' + file.fileName === url);
  if (asset) {
    response.setHeader('Content-Type', asset.type === 'chunk' ? 'application/javascript' : 'text/css');
    return response.end(asset.code ?? asset.source);
  }
  if (url === '/' || url === '/?register') {
    response.setHeader('Content-Type', 'text/html');
    const receiver = '127.0.0.1:' + sink.address().port;
    response.setHeader('Content-Security-Policy', `default-src 'self'; connect-src 'self' http://${receiver}; style-src 'self' 'unsafe-inline'; object-src 'none'`);
    return response.end(`<meta name="openmotion-auth" ${register ? 'data-hosted-popup-origin="https://id.example.test"' : 'data-embedded-auth="1"'}>${styles}
      <body data-sink="${receiver}">
      <div id="root"></div><button id="outside">Public control</button><script type="module" src="/${entry}"></script>`);
  }
  response.setHeader('Content-Type', 'application/json');
  const check = checks.find(item => item.url === url);
  if (check) return response.writeHead(check.status).end('{}');
  if (url === trackingPath) return response.end(JSON.stringify({
    enabled: true, posthogEnabled: true, tracert: { spmA: 42, environment: 'test', endpoint: '/t/events' },
  }));
  if (url === '/t/events') return response.end(JSON.stringify({
    schema_version: 1, request_id: 'fixture',
    results: JSON.parse(body).batch.map(({ id }, index) => ({ index, id, status: 'accepted' })),
  }));
  if (url === '/auth/embedded/begin') return response.end(JSON.stringify({
    providers: ['email'], turnstile: { enabled: false }, attemptId: 'test', embeddedEmailEnabled: true,
  }));
  if (url === '/auth/embedded/cancel') return response.writeHead(204).end();
  if (url.startsWith(authPath) || url === '/auth/session') {
    response.setHeader('x-request-id', responseMarker);
    if (url.endsWith('sign-in/email')) response.writeHead(401, responseMarker);
    return response.end(JSON.stringify({ kind: register ? 'register' : 'password', stage: 'profile',
      needsName: false, token: responseMarker }));
  }
  response.end('{}');
});

const correlated = request => Object.keys(request.headers).some(key =>
  /^(?:x-tracert-|x-tracking-context|sentry-trace|baggage|traceparent)/.test(key));
try {
  await new Promise(resolve => sink.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const allowed = [origin, 'http://127.0.0.1:' + sink.address().port];
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      for (register of [false, true]) {
        requests.length = 0;
        const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 800, height: 800 } });
        page.setDefaultTimeout(10000);
        const external = [];
        const errors = [];
        page.on('pageerror', error => errors.push(error.name));
        await page.route('**/*', route => {
          if (allowed.includes(new URL(route.request().url()).origin)) return route.continue();
          external.push(route.request().resourceType());
          return route.abort();
        });
        await page.goto(origin + (register ? '/?register' : '/'));
        const form = page.locator('form');
        await form.evaluate(node => {
          const exposure = document.createElement('span');
          exposure.setAttribute('data-tracert-expo', 'privateExposure');
          exposure.textContent = 'Fixture';
          node.append(exposure);
          node.querySelector('input').id = 'privateControl';
        });
        await page.locator('[type=email]').pressSequentially(email);
        await page.waitForTimeout(650); // Exercise the real 500 ms exposure threshold.
        const submit = form.locator('[type=submit]');
        await submit.click();
        if (register) {
          await page.locator('[autocomplete=one-time-code]').pressSequentially(otp);
          await submit.click();
        }
        await page.locator('[type=password]').pressSequentially(password);
        await page.getByRole('button', { name: 'Show password' }).click();
        const ready = register && page.waitForResponse(r => r.url().endsWith('/auth/session'));
        await submit.click();
        if (register) await ready;
        else await page.getByRole('alert').waitFor();
        await page.evaluate(async urls => {
          window.finishModalTest = await (await window.finishCaptureTest)(urls);
        }, checks.map(item => item.url));
        const dialog = page.locator('[data-slot="modal-panel"]:has(.om-embedded-auth)');
        const backdrop = page.locator('[data-slot="modal-backdrop"]');
        await dialog.locator('form').waitFor();
        await backdrop.evaluate(node => {
          window.__privateBackdropHit = '';
          node.setAttribute('data-tracert-click', 'privateDialog');
          node.addEventListener('click', event => { if (event.target === node) window.__privateBackdropHit = 'yes'; });
        });
        const bounds = await dialog.boundingBox();
        assert.ok(bounds && (bounds.x > 2 || bounds.y > 2));
        await page.mouse.click(2, 2);
        assert.equal(await page.evaluate(() => window.__privateBackdropHit), 'yes');
        await page.evaluate(() => window.finishModalTest());
        // The auth root in a query must keep ordinary correlation, even with no trailing slash.
        const catalogReturn = catalogPath + '?next=/auth';
        await page.goto('about:blank');
        await page.close();
        assert.ok(requests.some(r => r.url === catalogReturn && correlated(r)));
        const auth = requests.filter(r => r.url.startsWith(authPath) || r.url.startsWith('/auth/'));
        const other = requests.filter(r => !auth.includes(r) && !checks.some(item => item.url === r.url));
        const envelopes = other.filter(r => r.url.includes('/envelope/'));
        const spans = envelopes.flatMap(r => r.body.split('\n').filter(Boolean)
          .flatMap(line => JSON.parse(line).items ?? []));
        const envelopeText = JSON.stringify(envelopes);
        assert.ok(!envelopeText.includes('excluded-check'));
        assert.ok(envelopeText.includes('HttpClientError'));
        for (const { url, markers, path } of checks) {
          assert.ok(requests.some(r => r.url === url && correlated(r)));
          const span = spans.find(item => item.attributes?.['url.full']?.value?.includes(path));
          assert.ok(span, 'Missing request span for ' + path);
          assert.ok(markers.every(value => !envelopeText.includes(value)), path);
          assert.equal(span.attributes['url.query'], undefined);
          assert.equal(span.attributes['url.full'].value, path);
        }
        const sent = JSON.stringify(other);
        assert.ok(auth.some(r => r.body.includes(password)) && auth.some(r => r.body.includes(email)));
        assert.equal(auth.some(r => r.body.includes(otp)), register);
        assert.ok(other.some(r => r.url === trackingPath && r.body.includes('new_creation')));
        const clicks = other.filter(r => r.url === '/t/events').flatMap(r => JSON.parse(r.body).batch)
          .filter(item => item.event === 'element_click');
        assert.equal(clicks.length, 1);
        assert.ok(other.some(r => r.url.includes('/envelope/') && r.body.includes('outside-form-check')));
        assert.ok(other.some(r => r.url === catalogPath && correlated(r)));
        assert.deepEqual({ external, errors }, { external: [], errors: [] });
        const failures = {
          correlated: auth.filter(correlated).length,
          captured: markers.map((m, i) => sent.includes(m) ? i : -1).filter(i => i >= 0),
          authUrls: /\/auth\//.test(sent),
          formEvents: /element_(?:submit|change)|ui\.input|om-auth-/.test(sent),
        };
        console.log(engine.name(), register ? 'register' : 'password', auth.length, other.length, failures);
        assert.deepEqual(failures, { correlated: 0, captured: [], authUrls: false, formEvents: false });
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  sink.close();
  sink.closeAllConnections();
  server.close();
  server.closeAllConnections();
}
