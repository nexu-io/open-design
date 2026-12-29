// Run after build:studio with node --test tests/studio-optional-chunks-browser.mjs.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { LEGACY_STORAGE_NAMESPACE } from '../shared/product-identity.ts';

const build = new URL('../studio/build/', import.meta.url);
const origin = 'https://studio.test';

const assets = new URL('editor-assets/', build);
const files = await readdir(assets);
async function integrationChunk() {
  for (const file of files.filter(name => name.endsWith('.js.map'))) {
    const map = JSON.parse(await readFile(new URL(file, assets), 'utf8'));
    if (map.sources.some(source => source.endsWith('/shared/integration.ts'))) {
      assert.ok(files.includes(map.file));
      return '/editor-assets/' + map.file;
    }
  }
  assert.fail('No built chunk contains shared/integration.ts');
}
const guide = await integrationChunk();

for (const scenario of ['motion', 'templates', 'game']) {
  const motion = scenario === 'motion';
  const cloud = scenario !== 'game';
  test(cloud ? `${scenario} does not fetch the full integration guide over an active draft` : 'Game retries the offline catalog without losing the Agent draft', async () => {
    const browser = await chromium.launch({ headless: true });
    const gate = Promise.withResolvers();
    try {
      const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(10_000);
      const runtime = cloud ? `<meta name="${LEGACY_STORAGE_NAMESPACE}-runtime" content="cloud-diskless"><meta name="${LEGACY_STORAGE_NAMESPACE}-auth" content="guest">` : '';
      const html = (await readFile(new URL('index.html', build), 'utf8')).replace('<head>',
        '<head><meta name="cloud-features" content="gameStudio,designStudio">' + runtime);
      const blocked = path => cloud ? path === guide : /\/gameBundledCatalog-.*\.js$/.test(path);
      const requests = [];
      let documents = 0;
      let armed = false;
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.includes('/auth/login')) return route.abort();
        if (route.request().isNavigationRequest()) {
          documents++;
          return route.fulfill({ contentType: 'text/html', body: html });
        }
        if ((armed || cloud) && blocked(url.pathname)) {
          requests.push(url.href);
          if (!cloud && requests.length === 1) {
            await gate.promise;
            return route.fulfill({ status: 404, body: 'gone' });
          }
        }
        if (/^\/(editor-assets|design-system|icons)\//.test(url.pathname)) {
          const root = url.pathname.startsWith('/design-system/') ? new URL('../packages/', import.meta.url) : build;
          return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), root)) });
        }
        return route.fulfill({ json: { authenticated: false, mode: cloud ? 'cloud-diskless' : 'local', diskless: cloud,
          projects: [], games: [], agents: [], runtimes: [], tokens: [], preferences: {}, conversations: [], counts: {}, items: [], total: 0 } });
      });
      await page.goto(origin + '/agent', { waitUntil: 'commit' });
      const editor = page.locator('.om-sa-composer-editor:visible').first();
      await editor.waitFor();
      await page.waitForLoadState('networkidle');
      const close = page.getByLabel('Close Year-End Sale popup');
      if (await close.isVisible()) await close.click();
      await page.keyboard.press('Escape');
      const draft = motion ? 'new-motion-draft' : 'draft-game';
      if (!motion) await editor.fill(draft);
      armed = true;
      if (motion) {
        await page.getByText('Motion Studio', { exact: true }).first().click();
        await page.getByText('Direct an editable Motion film', { exact: true }).first().waitFor();
        await editor.fill(draft);
      } else if (cloud) {
        gate.resolve();
        await page.evaluate(() => {
          history.pushState(null, '', '/agent?templates=1');
          history.pushState(null, '', '/agent');
          history.back();
        });
        await page.getByText('No templates available yet.', { exact: true }).first().waitFor();
        assert.equal(documents, 1);
        assert.equal(requests.length, 0);
        return;
      } else {
        await page.locator('[data-tab-id=game]').first().click();
      }
      assert.equal(await editor.innerText(), draft);
      gate.resolve();
      // Allow a late preload rejection and the deferred reload handler to settle.
      await page.waitForTimeout(1000);
      await page.waitForLoadState('networkidle');
      assert.equal(documents, 1);
      assert.equal(await editor.innerText(), draft);
      if (cloud) assert.equal(requests.length, 0);
      else assert.equal(new Set(requests).size, 2, 'retry must bypass the failed module URL');
    } finally {
      gate.resolve();
      await browser.close();
    }
  });
}
