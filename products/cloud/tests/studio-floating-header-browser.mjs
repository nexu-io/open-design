// Run with node --test tests/studio-floating-header-browser.mjs after npm run build:studio.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import gameManifest from '../packages/game/open-design.json' with { type: 'json' };
import { runtimeProductTag } from '../shared/product-identity.ts';

const studio = new URL('../studio/build/', import.meta.url);
const origin = 'http://127.0.0.1:15379';

async function openStudio(t, path, guest = false) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  await page.context().addCookies([{ name: 'od_bf_yearend_modal_seen_cloud', value: '1', url: origin }]);
  const html = (await readFile(new URL('index.html', studio), 'utf8')).replace('</head>',
    runtimeProductTag(gameManifest.od.tracking.product) + `
    <meta name="openmotion-runtime" content="cloud-diskless">
    <meta name="openmotion-auth" content="${guest ? 'guest' : 'session'}" data-one-tap="0">
    <meta name="cloud-features" content="gameStudio"></head>`);
  await page.route('**/*', async route => {
    const { origin: site, pathname } = new URL(route.request().url());
    if (pathname === '/motion-api/games/candy-match/play/index.html') {
      return route.fulfill({ contentType: 'text/html', body: '<button style="position:absolute;bottom:12px;right:12px">Sound</button>' });
    }
    if (site !== origin) return route.abort();
    if (pathname === '/motion-api/github-stars') return route.fulfill({ json: { stars: 113987 } });
    if (pathname === new URL(path, origin).pathname) return route.fulfill({ contentType: 'text/html', body: html });
    if (pathname.startsWith('/editor-assets/') || pathname.startsWith('/design-system/')) {
      const file = pathname.startsWith('/editor-assets/') ? new URL('.' + pathname, studio)
        : new URL('../packages' + pathname, import.meta.url);
      return route.fulfill({ path: fileURLToPath(file) });
    }
    if (pathname.endsWith('/games/candy-match/card')) {
      return route.fulfill({ json: {
        id: 'candy-match', title: 'Candy Match', genre: 'casual', source: 'template', status: 'ready',
        orientation: 'portrait', playUrl: '/motion-api/games/candy-match/play/index.html',
      } });
    }
    if (pathname.endsWith('/preview-url')) {
      return route.fulfill({ json: { url: 'http://localhost:15380/motion-api/games/candy-match/play/index.html' } });
    }
    if (pathname === '/auth/session' || pathname.endsWith('/account/summary')) {
      return route.fulfill({ json: guest ? { authenticated: false }
        : { authenticated: true, user: { id: 'test' }, activeWorkspace: { id: 'workspace' } } });
    }
    return route.fulfill({ json: { items: [], games: [], counts: {}, total: 0, projects: [], sessions: [], agents: [], conversations: [], runtimes: [] } });
  });
  await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
  return page;
}

test('Create shows GitHub stars on hover without moving the MCP shortcut', async t => {
  const page = await openStudio(t, '/agent', true);
  const bar = page.locator('.om-stage-top-right-bar');
  const github = bar.locator('.motion-github-link');
  const mcp = bar.getByRole('button', { name: 'MCP', exact: true });
  await mcp.waitFor();
  assert.equal(await page.locator('.om-app-sidebar').getByRole('button', { name: 'MCP', exact: true }).count(), 0);
  const count = github.locator('[data-milestone]');
  await count.waitFor({ state: 'attached' });
  assert.equal(await count.isVisible(), false);
  const token = bar.locator('[data-testid="topbar-router-link"]');
  const pricing = bar.locator('a[data-campaign]');
  const account = bar.getByRole('button', { name: 'Sign in', exact: true });
  await account.waitFor();
  const positions = () => Promise.all([github, token, mcp, pricing, account].map(el => el.boundingBox()));
  const before = await positions();
  for (const [index, rect] of before.slice(1).entries()) {
    assert.equal(rect.x - before[index].x - before[index].width, 8);
  }
  await github.hover();
  await count.waitFor();
  assert.equal(await github.innerText(), '113K+');
  assert.deepEqual((await positions()).slice(1), before.slice(1));
  await mcp.hover();
  await count.waitFor({ state: 'hidden' });
  await mcp.click();
  await page.waitForURL(url => url.pathname.startsWith('/mcp-setup'));
});

test('Create keeps the MCP shortcut in the header on small screens', async t => {
  const page = await openStudio(t, '/agent', true);
  await page.setViewportSize({ width: 390, height: 800 });
  const mcp = page.locator('.om-app-collapsed-bar').getByRole('button', { name: 'MCP', exact: true });
  await mcp.click();
  await page.waitForURL(url => url.pathname.startsWith('/mcp-setup'));
});

test('Create lighting continues across the floating header', async t => {
  const page = await openStudio(t, '/agent', true);
  await page.locator('.om-home-template-tabs').waitFor();
  const { x, y, width, height } = await page.locator('.om-stage-top-right-bar').boundingBox();
  const scroller = await page.locator('.om-sa-messages').boundingBox();
  assert.equal(scroller.y, y);
  // Sample both sides of the header boundary, clear of the action buttons.
  const clip = { x: Math.round(x + width * 0.32), y: Math.round(y + height) - 1, width: 1, height: 2 };
  const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
  assert.ok(pixels.subarray(0, 3).every((value, i) => Math.abs(value - pixels[i + 3]) <= 3), 'Visible seam below the header');
});

test('Create pins the template filters and expandable search beside the header actions', async t => {
  const page = await openStudio(t, '/agent', true);
  const toolbar = page.locator('.om-home-template-toolbar');
  const trigger = toolbar.getByRole('button', { name: 'Search templates', exact: true });
  const input = toolbar.getByRole('textbox', { name: 'Search templates' });
  await trigger.waitFor();
  assert.equal(await input.count(), 0);
  const header = page.locator('.om-stage-top-right-bar');
  const github = header.locator('.motion-github-link');
  const scroller = page.locator('.om-sa-messages');
  // The search trigger should stay clickable even halfway through joining the header.
  await scroller.evaluate(el => {
    const row = el.querySelector('.om-home-template-toolbar').getBoundingClientRect();
    el.scrollTop += row.top - el.getBoundingClientRect().top - row.height / 2;
  });
  await page.locator('.om-home-template-toolbar[data-stage-pinned]').waitFor();
  await trigger.click({ trial: true });
  const entering = await trigger.boundingBox();
  assert.equal((await github.boundingBox()).x - entering.x - entering.width, 16);
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.locator('.om-sa-dock-slot[data-position="compact"]').waitFor();
  const bounds = await header.boundingBox();
  const heading = await page.locator('.om-home-template-heading').boundingBox();
  assert.ok(heading.y + heading.height <= bounds.y + 1);
  assert.match(await toolbar.evaluate(el => getComputedStyle(el, '::before').backdropFilter), /blur/);
  const checkRow = async el => {
    const rect = await el.boundingBox();
    assert.ok(rect.y >= bounds.y && rect.y + rect.height <= bounds.y + bounds.height);
    const gap = (await github.boundingBox()).x - rect.x - rect.width;
    assert.ok(gap >= 16);
    return gap;
  };
  await checkRow(toolbar.locator('.om-category-strip'));
  assert.equal(await checkRow(trigger), 16);
  await github.hover();
  await github.locator('[data-milestone]').waitFor();
  assert.equal(await checkRow(trigger), 16);
  await page.mouse.move(0, 0);
  await github.locator('[data-milestone]').waitFor({ state: 'hidden' });
  await trigger.click();
  assert.equal(await checkRow(toolbar.locator('.om-home-template-search-box')), 16);
  assert.ok(await input.evaluate(el => document.activeElement === el));
  await page.keyboard.type('game');
  assert.equal(await input.inputValue(), 'game');
  await page.keyboard.press('Escape');
  await trigger.waitFor();
  await trigger.click();
  const close = toolbar.getByRole('button', { name: 'Close', exact: true });
  await close.hover();
  await page.getByRole('tooltip').filter({ hasText: 'Close' }).waitFor();
  await close.click();
  await trigger.waitFor();
  await toolbar.getByRole('tab').nth(1).click();
  assert.equal(await checkRow(trigger), 16);
});

test('Scrolling Create dismisses the model menu before the trigger reaches the header', async t => {
  const page = await openStudio(t, '/agent');
  const picker = page.locator('.om-sa-home .om-sa-model-trigger');
  const menu = page.locator('.om-sa-model-popover');
  await picker.click();
  await menu.waitFor();
  await page.locator('.om-sa-messages').evaluate(el => { el.scrollTop += 24; });
  await menu.waitFor({ state: 'hidden', timeout: 3000 });
  assert.equal(await picker.getAttribute('aria-expanded'), 'false');
  await picker.click();
  await menu.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
});

test('Switching from a Game Studio trial to Motion removes the preview and split pane', async t => {
  const page = await openStudio(t, '/studios/game?game=candy-match');
  await page.locator('.om-sa-viewer[data-studio-mode="game"]').waitFor();
  await page.locator('.om-app-sidebar-item').filter({ hasText: 'Motion Studio' }).click();
  await page.locator('.om-sa-stream[data-mode="motion"] .om-sa-mode-showcase').waitFor();
  assert.equal(await page.locator('.om-sa-viewer, .om-sa-resizer, .om-gf-shell').count(), 0);
});

test('The GitHub prompt leaves the portrait game frame clickable to its bottom edge', async t => {
  const page = await openStudio(t, '/studios/game?game=candy-match');
  const frame = page.locator('.om-gf-frame-card[data-slot-state="active"]');
  await frame.waitFor();
  await page.locator('.om-gf-nudge-dot[aria-label*="GitHub"]').click();
  const promo = await page.locator('.om-gf-nudge-carousel[data-tone="github"]').boundingBox();
  const game = await frame.boundingBox();
  assert.ok(game.y + game.height <= promo.y, 'Game and promo must not overlap');
  await frame.frameLocator('iframe').getByText('Sound').click();
});
