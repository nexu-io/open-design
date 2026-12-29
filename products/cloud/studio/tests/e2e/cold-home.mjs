// Run after npm run build:studio. Exercise the production import graph with local assets and stubbed APIs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LEGACY_STORAGE_NAMESPACE } from '../../../shared/product-identity.ts';
import { renderPublicBaseMeta } from '../../../shared/public-base.ts';
import { renderRoutePreloadHints, routePreloadKeyForPath } from '../../../src/entrypoints/route-preloads.ts';

const build = new URL('../../build/', import.meta.url);
const html = await readFile(new URL('index.html', build), 'utf8');
const manifest = JSON.parse(await readFile(new URL('route-preloads.json', build), 'utf8'));
const origin = 'https://studio.test';
const base = renderPublicBaseMeta({ origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site', authPrefix: '/studio/_api/game', assetPrefix: '/studio' });
const meta = `<meta name="${LEGACY_STORAGE_NAMESPACE}-runtime" content="cloud-diskless"><meta name="${LEGACY_STORAGE_NAMESPACE}-auth" content="guest">`;
const deferred = /\/(?:ModeResourceShowcase|gameCatalogRuntime|vendor-lexical|AccountSettingsPanel|AgentSettings|provider-registry|provider-presets)-/;

const browser = await chromium.launch();
try {
  for (const [locale, probe] of [['en-US', false], ['zh-CN', false], ['en-US', true]]) {
    const page = await browser.newPage({ locale, viewport: { width: 1280, height: 800 } });
    const options = { opendesignCloud: true, pathname: '/', acceptLanguage: locale };
    const routeKey = routePreloadKeyForPath('/', new URLSearchParams(), options);
    const hints = renderRoutePreloadHints(manifest, routeKey, html, options);
    const requests = [];
    const failures = [];
    const lexical = Promise.withResolvers();
    page.on('pageerror', error => failures.push(error.message));
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname.replace(/^\/studio\//, '/');
      if (path === '/') return route.fulfill({
        contentType: 'text/html',
        body: html.replace('</head>', base + hints + (probe ? '' : meta) + '</head>'),
      });
      if (path.endsWith('/__hyperframes_config')) {
        await new Promise(resolve => setTimeout(resolve, 300));
        return route.fulfill({ json: { mode: 'cloud-diskless' } });
      }
      if (path.startsWith('/editor-assets/')) {
        if (path.includes('/vendor-lexical-')) await lexical.promise;
        return route.fulfill({ path: fileURLToPath(new URL(path.slice(1), build)) });
      }
      return route.fulfill({ json: {} });
    });
    page.setDefaultTimeout(8000);
    await page.goto(origin + '/studio/');
    const editor = page.locator('.om-sa-composer-editor').first();
    await editor.waitFor();
    // Include late requests from the recommendations gallery, after first paint.
    await page.waitForTimeout(3000);
    assert.deepEqual(requests.filter(path => deferred.test(path)), []);
    const close = page.getByTestId('magi2-launch-modal-close');
    if (await close.isVisible()) await close.click();
    await editor.click();
    const bounds = await editor.boundingBox();
    await page.keyboard.type('hello');
    const sample = new Intl.DisplayNames(locale, { type: 'language' }).of('zh');
    await page.keyboard.insertText(sample);
    assert.equal(await editor.innerText(), 'hello' + sample);
    lexical.resolve();
    await page.locator('.om-sa-composer-editor[data-lexical-editor="true"]').first().waitFor();
    assert.equal(await editor.innerText(), 'hello' + sample);
    assert.equal(await editor.evaluate(el => document.activeElement === el), true);
    const after = await editor.boundingBox();
    assert.equal(after.width, bounds.width);
    assert.equal(after.height, bounds.height);
    assert.ok(requests.some(path => path.includes('/vendor-lexical-')));
    assert.ok(!requests.some(path => /\/(?:gameCatalogRuntime|ModeResourceShowcase)-/.test(path)));
    const runtime = page.waitForResponse(response => response.url().includes('/gameCatalogRuntime-'));
    await page.locator('.om-sa-game-feature').click();
    assert.ok((await runtime).ok());
    assert.ok(requests.some(path => path.includes('/ModeResourceShowcase-')));
    assert.deepEqual(failures, []);
    console.log(locale, probe ? 'legacy probe' : 'cloud shell', 'passed', bounds);
    await page.close();
  }
} finally {
  await browser.close();
}
