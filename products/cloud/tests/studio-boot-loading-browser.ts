// Run after build:studio with node --test tests/studio-boot-loading-browser.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import { createMergedSiteTestApp, MERGED_ORIGIN } from './cloud/merged-site-harness.ts';
import { fileURLToPath } from 'node:url';
import gameManifest from '../packages/game/open-design.json' with { type: 'json' };
import { RUNTIME_CONFIG_GLOBAL_KEY } from '../packages/observability/config.ts';
import { DESKTOP_BRIDGE_KEY } from '../studio/src/utils/legacyDesktopHost.ts';
import { presenterScript } from '../studio/src/design/presenterScript.ts';
import { videoEscapeScript } from '../studio/src/motion/xVideoEmbed.ts';
import { guideBridgeScript } from '../shared/template-motion-guide-document.ts';

const buildDir = new URL('../studio/build/', import.meta.url);

function launchBrowser() {
  return puppeteer.launch({
    executablePath: process.env.HYPERFRAMES_BROWSER_PATH || (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'),
    headless: true,
  });
}

test('the built startup shell shows only the centered brand mark before Studio loads', { timeout: 60_000 }, async () => {
  const app = createMergedSiteTestApp(fileURLToPath(new URL('../../', buildDir)), {
    STUDIO_CSP_ENFORCE: 'true', APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test', APP_PRODUCT: gameManifest.od.tracking.product,
    SENTRY_WEB_DSN: 'https://public@example.test/123', SENTRY_ENVIRONMENT: 'staging',
  });
  const headers = { 'x-od-public-origin': MERGED_ORIGIN, 'cf-ipcountry': 'US' };
  const response = await app.request('/agent', { headers });
  assert.equal(response.status, 200);
  const html = await response.text();
  const policy = response.headers.get('content-security-policy')!;
  const scripts = policy.split('; ').find(part => part.startsWith('script-src '))!;
  assert.ok(scripts && !scripts.includes("'unsafe-inline'"));
  assert.match(html, /od-public-base/);
  const standalone = await app.request('/agent');
  assert.equal(standalone.status, 200);
  const standaloneScripts = standalone.headers.get('content-security-policy')!.split('; ').find(part => part.startsWith('script-src '))!;
  assert.ok(standaloneScripts && !standaloneScripts.includes("'unsafe-inline'"));
  const cached = await app.request('/agent', { headers: { ...headers, 'if-none-match': response.headers.get('etag')! } });
  assert.equal(cached.status, 304);
  assert.equal(cached.headers.get('content-security-policy'), policy);
  for (const route of ['/agent?embed=1', '/not-a-studio-route']) {
    const variant = await app.request(route, { headers: { ...headers, 'cf-ipcountry': 'DE' } });
    assert.equal(variant.status, route.includes('embed') ? 200 : 404);
    assert.ok(variant.headers.get('content-security-policy')?.split('; ').includes(scripts));
  }
  const browser = await launchBrowser();
  try {
    const backgrounds: string[] = [];
    for (const theme of ['dark', 'light']) {
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: 1200, height: 800 });
        await page.evaluateOnNewDocument((preference, bridgeKey) => {
          Object.assign(window, { [bridgeKey]: { getChromeState() {}, initialChrome: {
            platform: 'win32', titleBarStyle: 'hiddenOverlay', insetLeft: 0, insetRight: 138, titleBarHeight: 46,
          } } });
          localStorage.setItem('hf-studio-ui-preferences', JSON.stringify({ theme: preference }));
        }, theme, DESKTOP_BRIDGE_KEY);
        // Exercise only the compiled HTML alone, without
        // any main JS/CSS chunks, remote hosts, account or project requests.
        await page.setRequestInterception(true);
        let requestError: unknown;
        const entry = Promise.withResolvers<void>();
        page.on('request', request => void (async () => {
          const url = new URL(request.url());
          if (url.origin !== 'http://studio.test') return void await request.abort();
          if (url.pathname === '/') {
            return void await request.respond({ status: 200, contentType: 'text/html', headers: { 'content-security-policy': policy }, body: html });
          }
          // Keep the entry pending while inspecting the pre-module shell.
          // Aborting it would exercise recovery instead of the loading state.
          if (url.pathname.includes('/editor-assets/index-')) {
            await entry.promise;
            return void await request.respond({ status: 200, contentType: 'text/javascript', body: '' });
          }
          await request.abort();
        })().catch(async error => {
          requestError = error;
          if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => undefined);
        }));
        const navigation = page.goto('http://studio.test/', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.motion-loading-mark canvas', { timeout: 5000 });
        entry.resolve();
        await navigation;
        assert.equal(requestError, undefined, 'startup HTML requests should succeed');
        const boot = await page.evaluate(() => Array.from(document.scripts)
          .filter(script => !script.src && script.type !== 'application/json')
          .map(script => script.text));
        assert.equal(boot.length, 3);
        const sources = [...boot, presenterScript, videoEscapeScript, guideBridgeScript(false), guideBridgeScript(true)];
        const expected = sources.map(source => `'sha256-${createHash('sha256').update(source).digest('base64')}'`);
        assert.deepEqual(scripts.split(' ').filter(source => source.startsWith("'sha")), expected);
        assert.deepEqual(standaloneScripts.split(' ').filter(source => source.startsWith("'sha")), expected);
        assert.deepEqual(await page.evaluate(observabilityKey => {
          const runtime = window as unknown as Record<string, unknown>;
          return [
            document.querySelectorAll('.motion-loading-mark canvas').length,
            document.documentElement.style.getPropertyValue('--om-desktop-inset-right'),
            runtime.__OM_IP_COUNTRY__, runtime.__OM_SOURCE_PRODUCT__,
            (runtime[observabilityKey] as { environment: string }).environment,
            Object.isFrozen(runtime[observabilityKey]),
          ];
        }, RUNTIME_CONFIG_GLOBAL_KEY), [1, '138px', 'US', gameManifest.od.tracking.product, 'staging', true]);
        const state = await page.$eval('#root > .motion-loading', element => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const mark = element.querySelector<HTMLElement>('.motion-loading-mark')!;
          const rect = mark.getBoundingClientRect();
          return {
            theme: document.documentElement.dataset.theme,
            bgToken: style.getPropertyValue('--motion-bg').trim(),
            background: style.backgroundColor,
            height: box.height,
            text: element.innerText.trim(),
            role: mark.getAttribute('role'),
            name: mark.getAttribute('aria-label'),
            centered: Math.abs(rect.left + rect.width / 2 - innerWidth / 2) < 1 &&
              Math.abs(rect.top + rect.height / 2 - innerHeight / 2) < 1,
            markHeight: rect.height,
          };
        });
        assert.equal(state.theme, theme === 'light' ? 'paper' : undefined);
        assert.ok(state.bgToken, `${theme}: startup stylesheet must define the shared background token`);
        assert.notEqual(state.background, 'rgba(0, 0, 0, 0)', theme);
        backgrounds.push(state.background);
        assert.ok(state.height > 780, `${theme}: startup shell must fill the viewport`);
        assert.equal(state.text, '', `${theme}: startup must not show a caption`);
        assert.equal(state.role, 'progressbar');
        assert.equal(state.name, 'OpenDesign');
        assert.ok(state.centered, `${theme}: the brand mark must be centered in the viewport`);
        assert.ok(state.markHeight > 0, `${theme}: loading brand mark must be visible`);
      } finally {
        await page.close();
      }
    }
    assert.notEqual(backgrounds[0], backgrounds[1], 'light and dark startup backgrounds must differ');
  } finally {
    await browser.close();
  }
});

test('the CSP-protected Studio entry recovers from a 404 exactly once', { timeout: 60_000 }, async () => {
  const app = createMergedSiteTestApp(fileURLToPath(new URL('../../', buildDir)), {
    STUDIO_CSP_ENFORCE: 'true', APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
  });
  const response = await app.request('/agent', { headers: { 'x-od-public-origin': MERGED_ORIGIN } });
  const html = await response.text();
  const policy = response.headers.get('content-security-policy')!;
  assert.ok(policy);
  const browser = await launchBrowser();
  try {
    for (const scenario of ['once', 'always', 'static import']) {
      const page = await browser.newPage();
      const violations: string[] = [];
      let documents = 0;
      const failedDocuments = new Set<number>();
      await page.exposeFunction('recordViolation', (directive: string) => violations.push(directive));
      await page.evaluateOnNewDocument(() => {
        document.addEventListener('securitypolicyviolation', event => {
          (window as unknown as { recordViolation: (value: string) => void }).recordViolation(event.effectiveDirective);
        });
      });
      await page.setRequestInterception(true);
      page.on('request', async request => {
        const url = new URL(request.url());
        if (url.origin !== MERGED_ORIGIN) return request.abort();
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
          documents++;
          return request.respond({ status: 200, contentType: 'text/html', headers: { 'content-security-policy': policy }, body: html });
        }
        const asset = url.pathname.match(/\/editor-assets\/([\w.-]+\.(js|css))$/);
        if (!asset) return request.abort();
        const target = scenario === 'static import' ? 'studio-bootstrap-' : 'index-';
        if (asset[1]!.startsWith(target) && (scenario !== 'once' || documents === 1)) {
          // Module preloads can request the same failed dependency again.
          failedDocuments.add(documents);
          return request.respond({ status: 404 });
        }
        return request.respond({
          status: 200, contentType: asset[2] === 'js' ? 'text/javascript' : 'text/css',
          body: await readFile(new URL('editor-assets/' + asset[1], buildDir)),
        });
      });
      await page.goto(MERGED_ORIGIN + '/studio/agent', { waitUntil: 'domcontentloaded' });
      if (scenario === 'once') {
        await page.waitForSelector('#root > .om-application', { visible: true, timeout: 10000 });
      } else {
        const button = await page.waitForSelector('#root > .motion-loading button', { visible: true, timeout: 5000 });
        assert.equal(await button!.evaluate(element => element.textContent), 'Failed to load · Click to reload');
      }
      assert.equal(documents, 2, scenario);
      assert.deepEqual([...failedDocuments], scenario === 'once' ? [1] : [1, 2], scenario);
      assert.deepEqual(violations, [], scenario);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
