// Run with node --test tests/studio-design-palette-browser.mjs after npm run build:studio.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LEGACY_STORAGE_NAMESPACE } from '../shared/product-identity.ts';

const studio = new URL('../studio/build/', import.meta.url);
const origin = 'https://studio.example.test';

test('the WebGL design palette stays inside the workspace and below desktop controls', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
  await page.route('**/*', async route => {
    const { origin: site, pathname } = new URL(route.request().url());
    if (site !== origin) return route.fulfill({ status: 204 });
    if (pathname === '/design/webgl') {
      const html = await readFile(new URL('index.html', studio), 'utf8');
      return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', `
        <meta name="${LEGACY_STORAGE_NAMESPACE}-runtime" content="cloud-diskless">
        <meta name="${LEGACY_STORAGE_NAMESPACE}-auth" content="session" data-one-tap="0">
        <meta name="cloud-features" content="designStudio,opendesignCloud,superAgent"></head>`) });
    }
    if (pathname.startsWith('/editor-assets/')) return route.fulfill({ path: fileURLToPath(new URL('.' + pathname, studio)) });
    if (pathname === '/auth/session' || pathname.endsWith('/account/summary')) {
      return route.fulfill({ json: { authenticated: true, user: { id: 'tester' }, activeWorkspace: { id: 'workspace', role: 'owner' } } });
    }
    if (pathname.endsWith('/catalog/systems')) {
      return route.fulfill({ json: { systems: [{
        id: 'ink', title: 'Ink', category: 'Editorial', description: 'A print design system',
        swatches: ['#111', '#222', '#333', '#444', '#555', '#666'],
      }] } });
    }
    if (pathname.startsWith('/api/design/') || pathname.endsWith('/agent-runtimes')) return route.fulfill({ json: [] });
    return route.fulfill({ json: { items: [], systems: [], chats: [], resources: [], projects: [], agents: [], models: [], providers: [] } });
  });
  await page.goto(origin + '/design/webgl', { waitUntil: 'domcontentloaded' });
  const trigger = page.getByRole('button', { name: '调色板 · 选择设计体系' });
  await trigger.waitFor();
  const popup = page.getByRole('dialog', { name: '选择设计体系' });
  for (const [width, height, safeTop] of [[1280, 800, 46], [780, 600, 72]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(top => document.documentElement.style.setProperty('--om-desktop-safe-top', top + 'px'), safeTop);
    await trigger.click();
    await popup.getByRole('searchbox').click();
    const action = popup.getByRole('button', { name: '使用此体系' });
    await action.waitFor();
    const bounds = await page.locator('.motion-workspace').boundingBox();
    const box = await popup.boundingBox();
    assert.ok(bounds && box && box.x >= bounds.x && box.y >= Math.max(safeTop, bounds.y)
      && box.x + box.width <= bounds.x + bounds.width && box.y + box.height <= bounds.y + bounds.height);
    assert.ok(await action.evaluate(button => {
      const { left, top, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(left + width / 2, top + height - 1));
    }), 'Preview actions must be reachable without scrolling');
    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'hidden' });
  }
});
