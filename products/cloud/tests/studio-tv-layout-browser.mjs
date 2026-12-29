// Run with node --test tests/studio-tv-layout-browser.mjs after npm run build:studio
// and OPENTV_WEB_BASE=/opentv-app/ npm --prefix packages/opentv-studio run build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createStoryFromTemplate } from '../packages/opentv-shared/interactive-templates.ts';
import { LEGACY_STORAGE_NAMESPACE } from '../shared/product-identity.ts';

const studio = new URL('../studio/build/', import.meta.url);
const tv = new URL('../packages/opentv-studio/web/dist/', import.meta.url);
const origin = 'https://studio.example.test';

/** @param {import('playwright').Route} route */
async function loadStudio(route) {
  const { origin: site, pathname } = new URL(route.request().url());
  if (site !== origin) return route.fulfill({ status: 204 });
  if (pathname === '/studios/tv') {
    const html = await readFile(new URL('index.html', studio), 'utf8');
    return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', `
      <meta name="${LEGACY_STORAGE_NAMESPACE}-runtime" content="cloud-diskless">
      <meta name="${LEGACY_STORAGE_NAMESPACE}-auth" content="session" data-one-tap="0">
      <meta name="cloud-features" content="opentvCloud"></head>`) });
  }
  if (pathname === '/opentv-app/') return route.fulfill({ path: fileURLToPath(new URL('index.html', tv)) });
  if (pathname.startsWith('/opentv-app/assets/') || pathname.startsWith('/editor-assets/')) {
    const file = pathname.startsWith('/opentv-app/') ? new URL(pathname.slice('/opentv-app/'.length), tv) : new URL('.' + pathname, studio);
    return route.fulfill({ path: fileURLToPath(file) });
  }
  if (pathname.endsWith('/features')) return route.fulfill({ json: { SingleMainShell: true, InteractiveStudio: true } });
  if (pathname === '/auth/session' || pathname.endsWith('/account/summary')) {
    return route.fulfill({ json: { authenticated: true, user: { id: 'tester' }, activeWorkspace: { id: 'workspace', role: 'owner' } } });
  }
  return route.fulfill({ json: { items: [], templates: [], presets: [], stories: [], projects: [], assets: [], agents: [], jobs: [], sessions: [], models: [], providers: [], total: 0 } });
}

test('TV switcher and Help stay clear of the signed-in host controls', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  /** @type {Array<[number, number, 'dark' | 'light', boolean]>} */
  const scenarios = [
    [1280, 800, 'dark', false],
    [1280, 800, 'light', true],
    [390, 844, 'light', true],
    [390, 844, 'dark', true],
  ];
  for (const [width, height, theme, collapsed] of scenarios) {
    await t.test(`${width} × ${height} ${theme}`, async scenario => {
      const page = await browser.newPage({
        viewport: { width, height }, locale: 'zh-CN', colorScheme: theme,
        storageState: { cookies: [], origins: [{ origin, localStorage: [
          { name: 'hf-studio-ui-preferences', value: JSON.stringify({ theme }) },
          { name: `${LEGACY_STORAGE_NAMESPACE}.app-sidebar.open`, value: collapsed ? '0' : '1' },
        ] }] },
      });
      scenario.after(() => page.close());
      /** @type {string[]} */
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', loadStudio);
      await page.goto(origin + '/studios/tv', { waitUntil: 'domcontentloaded' });
      const frame = page.frameLocator('.om-tv-studio-frame');
      const mode = frame.getByTestId('nav-interactive');
      const help = frame.locator('.otv-home-help-fab');
      await mode.click({ trial: true });
      await page.evaluate(() => document.fonts.ready);

      // Playwright reports iframe descendants in the host viewport's coordinates.
      const bar = await page.locator(collapsed ? '.om-app-collapsed-bar' : '.om-stage-top-right-bar').boundingBox();
      const tab = await mode.boundingBox();
      assert.ok(bar && tab && bar.y + bar.height <= tab.y, 'TV switcher must clear the host header');
      if (width === 1280) {
        const token = await page.getByTestId('topbar-router-link').boundingBox();
        assert.ok(token && token.y + token.height <= tab.y, 'Enterprise Token must clear the switcher');
      }
      assert.equal(await page.getByTestId('floating-help-widget').count(), 0);
      await help.click({ trial: true });
      await mode.click({ position: { x: tab.width - 4, y: tab.height / 2 } });
      await page.waitForURL('**/studios/tv/interactive');
      await help.click();
      await frame.locator('.otv-modal-title').waitFor();
      assert.deepEqual(errors, []);
    });
  }
});

test('interactive story controls remain separate in the embedded editor', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'zh-CN' });
  const project = { id: 'qa', name: '午夜末班车', activeCanvasId: 'canvas', canvases: [{ id: 'canvas', name: 'Canvas' }] };
  const canvas = { id: 'canvas', projectId: project.id, nodes: [], edges: [], groups: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const story = createStoryFromTemplate('midnight-station', { projectId: project.id, storyId: 'story', sourceCanvasId: canvas.id });
  await page.route('**/*', route => {
    const { origin: site, pathname } = new URL(route.request().url());
    if (site !== origin) return route.fulfill({ status: 204 });
    if (pathname === '/host') return route.fulfill({ contentType: 'text/html', body: `
      <iframe width="800" height="760" src="/opentv-app/projects/qa/interactive/canvas?embed=studio&pane=1&locale=zh-CN&workspaceId=workspace&story=story"></iframe>` });
    if (pathname.startsWith('/opentv-app/projects/')) return route.fulfill({ path: fileURLToPath(new URL('index.html', tv)) });
    if (pathname.endsWith('/qa/interactive')) return route.fulfill({ json: { stories: [story] } });
    if (pathname.endsWith('/qa/interactive/story')) return route.fulfill({ json: { story } });
    if (pathname.startsWith('/api/opentv/projects')) {
      return route.fulfill({ json: { projects: [project], project, canvases: [canvas], canvas, assets: [], templates: [] } });
    }
    return loadStudio(route);
  });
  await page.goto(origin + '/host');
  const frame = page.frameLocator('iframe');
  await frame.getByTestId('studio-validation').waitFor();
  for (const width of [800, 960, 380]) {
    await page.locator('iframe').evaluate((el, width) => el.setAttribute('width', String(width)), width);
    const bar = frame.locator('.otv-ig-topbar');
    const buttons = await bar.locator('button').evaluateAll(nodes => nodes.map(button => {
      const { left, top, right, bottom } = button.getBoundingClientRect();
      return { left, top, right, bottom, clipped: button.scrollWidth > button.clientWidth + 1 };
    }));
    for (const [index, a] of buttons.entries()) {
      assert.ok(!a.clipped && a.left >= 0 && a.right <= width, `Toolbar button clipped at ${width}px`);
      for (const b of buttons.slice(index + 1)) {
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
          `Toolbar buttons overlap at ${width}px`);
      }
    }
    await frame.getByTestId('studio-mode-play').click({ trial: true });
    await frame.getByTestId('studio-batch-produce').click({ trial: true });
  }
});
