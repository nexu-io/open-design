// Run against npm run dev:tv with node packages/opentv-studio/scripts/tv-links.mjs [port].
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:' + Number(process.argv[2] ?? 5173);
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ locale: 'en', permissions: ['clipboard-read', 'clipboard-write'] });
  const project = {
    id: 'demo', name: 'Demo', createdAt: '2026-12-22T00:00:00Z',
    adaptationMeta: { sourceAnalysisId: 'source', sourceTitle: 'Sample', runId: 'run-1' },
  };
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/motion-api/') || route.request().method() !== 'GET') {
      const json = url.pathname.endsWith('/features') ? { SingleMainShell: true }
        : { templates: [], items: [], projects: [project], data: [] };
      return route.fulfill({ json });
    }
    return route.continue();
  });
  const page = await context.newPage();
  const frame = page.frameLocator('iframe.om-tv-studio-frame');
  const host = origin + '/studios/tv';
  await page.goto(host + '/projects');
  const checkTab = async (selector, path, options) => {
    const link = frame.locator(selector).first();
    assert.equal(await link.getAttribute('href'), '/studios/tv' + path);
    const [tab] = await Promise.all([context.waitForEvent('page'), link.click(options)]);
    await tab.waitForURL(host + path);
    await tab.locator('body').waitFor();
    assert.equal(tab.url(), host + path);
    await tab.close();
    console.log('New tab', selector, path);
  };
  await checkTab('.otv-project-open', '/projects/demo/canvas', { button: 'middle' });
  await checkTab('[data-testid="project-adaptation-link"]', '/remake?session=source&run=run-1', { modifiers: ['Control'] });
  await frame.locator('a[href="/studios/tv"]').first().click();
  await page.waitForURL(host);
  await checkTab('.otv-recent-project', '/projects/demo/canvas', { modifiers: ['Control'] });
  await page.goto(host + '/featured');
  await frame.getByTestId('home-poster-case-neon-rain').first().click();
  const copy = frame.locator('[data-icon-tooltip="Copy template link"]');
  await copy.click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied, host + '/featured?template=case-neon-rain');
  await page.goto(copied);
  await copy.waitFor();
  await page.reload();
  await copy.waitFor();
  await page.goBack();
  await page.waitForURL(host + '/featured');
  await copy.waitFor({ state: 'hidden' });
  await page.goForward();
  await page.waitForURL(copied);
  await copy.waitFor();
  console.log('Template clipboard, reload and history', copied);
  await page.goto(origin + '/opentv-app/featured?template=case-neon-rain&workspaceId=other&embed=studio&pane=1');
  await page.waitForURL(copied);
  await copy.waitFor();
  const src = new URL(await page.locator('iframe.om-tv-studio-frame').getAttribute('src'), origin);
  assert.equal(src.pathname, '/opentv-app/featured');
  assert.equal(src.searchParams.get('embed'), 'studio');
  assert.notEqual(src.searchParams.get('workspaceId'), 'other');
  assert.equal(src.searchParams.has('pane'), false);
  console.log('Top-level legacy redirect and embedded load', page.url());
} finally {
  await browser.close();
}
