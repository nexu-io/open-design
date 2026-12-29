// Run after npm run build:studio. All browser requests stay inside the fixture.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { createCloudHtmlCatalog } from '../src/services/html-community/curated-catalog.ts';
import { DEFAULT_CLOUD_SHELL_TAGS } from '../studio/remoteDevProxy.ts';

const build = new URL('../studio/build/', import.meta.url);
const app = 'https://studio.example.test';

async function openDetail(browser, item, viewport, theme, preview) {
  const page = await browser.newPage({ viewport, colorScheme: theme });
  const html = await readFile(new URL('index.html', build), 'utf8');
  await page.addInitScript(value => {
    if (window === top) localStorage.setItem('hf-studio-ui-preferences', JSON.stringify({ theme: value }));
  }, theme);
  const viewer = { liked: false, bookmarked: false, reactions: [] };
  const url = app + '/zh/html-explore/' + item.slug;
  await page.route('**/*', route => {
    const { href, pathname, origin } = new URL(route.request().url());
    if (href === url) return route.fulfill({
      contentType: 'text/html', body: html.replace('<head>', '<head>' + DEFAULT_CLOUD_SHELL_TAGS.join('')),
    });
    if (href === item.previewUrl) return route.fulfill({ contentType: 'text/html', body: preview });
    if (origin !== app) return route.abort();
    if (pathname.startsWith('/editor-assets/')) {
      return route.fulfill({ path: new URL(pathname.slice(1), build).pathname });
    }
    if (pathname.includes('/html-community/items/')) {
      return route.fulfill({ json: { item, viewer, related: [], comments: [] } });
    }
    if (pathname.endsWith('/html-community/feed')) {
      return route.fulfill({ json: { items: [], categoryCounts: { all: 0 }, hotItems7d: [], hotItems30d: [],
        hotTopics: [], suggestedAuthors: [], total: 0, nextCursor: null, pendingModerationCount: 0,
        viewer: { likedIds: [], bookmarkedIds: [], reactions: {}, follows: { categories: [], topics: [], authors: [] } } } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto(url);
  await page.locator('.om-html-detail-iframe[data-ready]').waitFor();
  return page;
}

test('pin review has an opaque banner and a separate keyboard-accessible cancel button', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const [seed] = await createCloudHtmlCatalog().loadCuratedItems();
  const item = { ...seed, sourceKind: 'user-published', previewUrl: app + '/preview.html', coverUrl: null };
  for (const theme of ['dark', 'light']) {
    const page = await openDetail(browser, item, { width: 492, height: 861 }, theme, '<body style="background:white">');
    await page.getByText('打点评审', { exact: true }).click();
    const banner = page.locator('.om-html-pin-banner');
    const metrics = await banner.evaluate(el => {
      const button = el.querySelector('button');
      return {
        background: getComputedStyle(el).backgroundColor,
        fill: getComputedStyle(button).backgroundColor,
        gap: button.getBoundingClientRect().left - el.querySelector('span').getBoundingClientRect().right,
        fits: el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth,
      };
    });
    assert.match(metrics.background, /^rgb\(/);
    assert.notEqual(metrics.fill, 'rgba(0, 0, 0, 0)');
    assert.ok(metrics.gap > 0 && metrics.fits);
    await banner.locator('button').press('Enter');
    assert.equal(await banner.count(), 0);
    assert.equal(await page.locator('.om-html-detail-aside').count(), 0);
    await page.close();
  }
});
