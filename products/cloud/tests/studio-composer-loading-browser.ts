// After npm run build:studio, run node --test tests/studio-composer-loading-browser.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LEGACY_STORAGE_NAMESPACE } from '../shared/product-identity.ts';
import { renderPublicBaseMeta } from '../shared/public-base.ts';

const build = new URL('../studio/build/', import.meta.url);
const origin = 'https://studio.example.test';
const assetPrefix = '/studio-assets/game/12345678';
const meta = renderPublicBaseMeta({
  origin, assetPrefix, pagePrefix: '/studio', apiPrefix: '/studio/_api/site', authPrefix: '/studio/_api/game',
});
const html = readFileSync(new URL('index.html', build), 'utf8')
  .replace('<head>', '<head>' + meta + '<meta name="cloud-features" content="designStudio"><meta name="' + LEGACY_STORAGE_NAMESPACE + '-runtime" content="cloud-diskless">')
  .replaceAll('"/editor-assets/', '"' + assetPrefix + '/editor-assets/');

for (const selectTail of [false, true]) {
  test('the delayed showcase preserves ' + (selectTail ? 'a selection' : 'continuous typing'), { timeout: 30000 }, async t => {
    const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: 'en', colorScheme: selectTail ? 'dark' : 'light' });
    page.setDefaultTimeout(10000);
    const gate = Promise.withResolvers<void>();
    let blocked = false;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/studio/agent') return route.fulfill({ contentType: 'text/html', body: html });
      const path = url.pathname.replace(assetPrefix, '');
      if (/^\/editor-assets\/ModeResourceShowcase-[\w-]+\.js$/.test(path)) {
        blocked = true;
        await gate.promise;
      }
      const file = new URL('.' + path, build);
      if (path.startsWith('/editor-assets/') && existsSync(file)) return route.fulfill({ path: fileURLToPath(file) });
      return route.fulfill({ json: {} });
    });
    await page.goto(origin + '/studio/agent?mode=design', { waitUntil: 'domcontentloaded' });
    const editor = page.locator('.om-sa-dock-editor [contenteditable=true]');
    const heading = page.locator('.om-sa-mode-hero h2');
    const dock = page.locator('.om-sa-dock-editor');
    const originalDock = await dock.elementHandle();
    try {
      await editor.click();
      await page.keyboard.type('before');
      if (selectTail) await page.keyboard.press('Shift+ArrowLeft');
      assert.equal(blocked, true);
      assert.equal(await heading.count(), 0);
      assert.equal(await editor.textContent(), 'before');
      assert.equal(await editor.evaluate(node => node === document.activeElement), true);
    } finally {
      gate.resolve();
    }
    await heading.waitFor();
    assert.equal(await originalDock.evaluate(node => node.isConnected), true);
    assert.equal(await editor.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), selectTail ? 'e' : '');
    await page.keyboard.type('after');
    assert.equal(await editor.textContent(), selectTail ? 'beforafter' : 'beforeafter');
  });
}
