// Run with node --test tests/studio-design-fullscreen-browser.mjs after npm run build:studio.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LEGACY_STORAGE_NAMESPACE } from '../shared/product-identity.ts';

const studio = new URL('../studio/build/', import.meta.url);
const origin = 'https://studio.example.test';
const path = '/design/projects/project1';
const preview = '<!doctype html><html><body><input aria-label="Draft"></body></html>';
const project = {
  projectId: 'project1', workspaceId: 'workspace', ownerMemberId: 'member', title: 'Live preview',
  visibility: 'private', projectMode: 'editable', isOwner: true,
  entryPath: 'index.html', headRevision: '1', currentVersionId: 'v1',
  capabilities: { canWrite: true, canComment: true, canExport: true, canPublish: true, canManageProject: true },
  filesManifest: [{ path: 'index.html', sizeBytes: preview.length, blobSha256: 'a'.repeat(64), contentType: 'text/html' }],
};
const artifact = {
  id: 'design:project1', kind: 'design-project', projectId: project.projectId, title: project.title,
  entry: project.entryPath, createdAt: 1000, updatedAt: 1000, presentedAt: 1000,
};
const conversation = {
  id: 'chat1', title: project.title, intent: 'design', engine: 'pilot', state: 'idle', permissionMode: 'default',
  createdAt: 1000, updatedAt: 1000, approvals: [], messages: [], messageCount: 0,
  artifacts: [artifact], activeArtifactId: artifact.id, artifactCount: 1,
};

/** @param {import('playwright').Route} route @param {boolean} linked */
async function loadStudio(route, linked) {
  const { origin: site, pathname } = new URL(route.request().url());
  if (site !== origin) return route.fulfill({ status: 204 });
  if (pathname === path) {
    const html = await readFile(new URL('index.html', studio), 'utf8');
    return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', `
      <meta name="${LEGACY_STORAGE_NAMESPACE}-runtime" content="cloud-diskless">
      <meta name="${LEGACY_STORAGE_NAMESPACE}-auth" content="session" data-one-tap="0">
      <meta name="cloud-features" content="designStudio,opendesignCloud"></head>`) });
  }
  if (pathname.startsWith('/editor-assets/')) return route.fulfill({ path: fileURLToPath(new URL('.' + pathname, studio)) });
  if (pathname.endsWith('/features')) return route.fulfill({ json: { SingleMainShell: true, InteractiveStudio: true } });
  if (pathname === '/auth/session' || pathname.endsWith('/account/summary')) {
    return route.fulfill({ json: { authenticated: true, user: { id: 'tester' }, activeWorkspace: { id: 'workspace', role: 'owner' } } });
  }
  if (pathname === '/api/design/session') {
    return route.fulfill({ json: { authenticated: true, activeWorkspaceId: 'workspace',
      workspaces: [{ workspaceId: 'workspace', workspaceMemberId: 'member', role: 'owner',
        lifecycleState: 'active', effectiveWriteAccess: linked ? 'writable' : 'read_only' }] } });
  }
  if (pathname.endsWith('/super-agent/chats')) {
    // Without a linked chat, a read-only account stays on /design with the floating stage controls.
    if (route.request().method() === 'POST') return route.fulfill({ status: 403, json: { error: 'Read only' } });
    return route.fulfill({ json: { conversations: linked ? [conversation] : [], externalTasks: [] } });
  }
  if (pathname.endsWith('/super-agent/chats/chat1')) return route.fulfill({ json: { conversation } });
  if (pathname.endsWith('/events')) return route.fulfill({ status: 204 });
  if (pathname === '/api/design/projects/project1') return route.fulfill({ json: project });
  if (pathname.endsWith('/state')) return route.fulfill({ json: { ...project, activeViewers: [], openCommentCount: 0, versionCount: 1 } });
  if (pathname.endsWith('/file')) return route.fulfill({ contentType: 'text/html', body: preview });
  if (pathname.startsWith('/api/design/')) return route.fulfill({ json: [] });
  return route.fulfill({ json: { items: [], templates: [], projects: [], assets: [], agents: [], jobs: [], sessions: [], models: [], providers: [], total: 0 } });
}

/** @param {import('playwright').Locator} control */
async function hitPoint(control) {
  return control.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    if (!element.contains(document.elementFromPoint(x, y))) throw new Error('Expected a clickable shell control');
    return { x, y };
  });
}

/**
 * @param {import('playwright').Page} page
 * @param {number} width
 * @param {number} height
 * @param {'light' | 'dark'} theme
 * @param {boolean} linked
 */
async function checkPreview(page, width, height, theme, linked) {
  const editor = page.locator('.om-super-agent-host .od-cloud-surface section[data-embedded]');
  const toggle = editor.getByTestId('cloud-studio-fullscreen-toggle');
  const frame = editor.locator('iframe[data-preview-mode="interactive"]');
  const draft = frame.contentFrame().getByLabel('Draft');
  await draft.fill('unsaved');
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await editor.getAttribute('data-theme'), theme);
  assert.equal(new URL(page.url()).pathname, linked ? '/agent/chat1' : path);
  const live = await frame.elementHandle();
  const chat = page.locator('.om-super-agent-host .om-sa-center-slot');
  const sidebar = page.locator('.om-app-sidebar-nav .om-app-sidebar-item').first();
  const account = page.locator((linked ? '.om-session-actions' : '.om-stage-top-right-bar') + ' .om-account-trigger');
  const help = page.getByTestId('floating-help-widget').getByRole('button');
  const shellPoints = () => Promise.all([sidebar, account, help].map(hitPoint));
  const layout = () => Promise.all([chat, editor, frame].map(node => node.boundingBox()));
  for (const safeTop of [0, 46]) {
    await page.evaluate(top => {
      document.documentElement.style.setProperty('--om-desktop-safe-top', top + 'px');
      if (top) document.documentElement.dataset.desktop = 'true';
    }, safeTop);
    const controls = await shellPoints();
    const points = [...controls, { x: 1, y: safeTop + 1 }, { x: width - 1, y: safeTop + 1 },
      { x: 1, y: height - 1 }, { x: width - 1, y: height - 1 }];
    const before = await layout();
    const [pane, split] = before;
    assert.ok(pane && split && pane.width > 0 && pane.x + pane.width <= split.x);
    for (const exit of ['button', 'Escape']) {
      await toggle.click();
      await page.locator('[data-browser-fullscreen][data-request-denied]').waitFor();
      assert.deepEqual(await editor.boundingBox(), { x: 0, y: safeTop, width, height: height - safeTop });
      assert.ok(await editor.evaluate((root, coords) => coords.every(({ x, y }) =>
        root.contains(document.elementFromPoint(x, y))), points), 'Shell controls must be covered');
      if (safeTop) assert.ok(await editor.evaluate(root => !root.contains(document.elementFromPoint(innerWidth / 2, 1))),
        'The desktop title bar must stay reachable');
      const button = await toggle.boundingBox();
      assert.ok(button && button.y >= safeTop, 'Exit must clear the desktop title bar');
      assert.equal(await draft.inputValue(), 'unsaved');
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      if (exit === 'button') await toggle.click();
      else await draft.press('Escape');
      await page.locator('[data-browser-fullscreen]').waitFor({ state: 'detached' });
      await editor.evaluate(node => node.removeAttribute('data-request-denied'));
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.deepEqual(await layout(), before);
      assert.deepEqual(await shellPoints(), controls);
      assert.ok(await frame.evaluate((node, original) => node === original, live));
      assert.equal(await draft.inputValue(), 'unsaved');
    }
  }
}

test('Design preview fills the Studio window when native fullscreen is denied', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height] of [[1280, 800], [1440, 900]]) {
    for (const theme of /** @type {const} */ (['dark', 'light'])) {
      for (const linked of [false, true]) {
        await t.test(`${width} × ${height} ${theme} ${linked ? 'linked chat' : 'project page'}`, async scenario => {
          const page = await browser.newPage({
            viewport: { width, height }, locale: 'en-US', colorScheme: theme,
            storageState: { cookies: [], origins: [{ origin, localStorage: [
              { name: 'hf-studio-ui-preferences', value: JSON.stringify({ theme }) },
              { name: `${LEGACY_STORAGE_NAMESPACE}.app-sidebar.open`, value: '1' },
            ] }] },
          });
          scenario.after(() => page.close());
          /** @type {string[]} */
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.addInitScript(() => {
            Element.prototype.requestFullscreen = async function () {
              this.setAttribute('data-request-denied', 'true');
              throw new TypeError('Fullscreen denied');
            };
          });
          await page.route('**/*', route => loadStudio(route, linked));
          await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
          await checkPreview(page, width, height, theme, linked);
          assert.deepEqual(errors, []);
        });
      }
    }
  }
  await t.test('interactive srcdoc keeps fragment navigation and slide reporting local', async scenario => {
    const page = await browser.newPage({ locale: 'en-US' });
    scenario.after(() => page.close());
    const body = `<!doctype html><style>body{margin:0}.slide{height:100vh}</style>
      <section class="slide"><a href="#menu"><span>Menu</span></a></section>
      <section class="slide" id="menu">
        <a href="other.html">Other</a><a href="https://example.com">External</a>
      </section>
      <script>addEventListener('hashchange', () => document.body.dataset.hash = location.hash)</script>`;
    await page.route('**/*', route => {
      const request = route.request();
      if (request.isNavigationRequest() && request.url() !== origin + path) {
        return route.fulfill({ contentType: 'text/html', body: 'Left the preview' });
      }
      if (new URL(request.url()).pathname.endsWith('/file')) return route.fulfill({ contentType: 'text/html', body });
      return loadStudio(route, false);
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const frame = page.locator('iframe[data-preview-mode="interactive"]');
    const content = frame.contentFrame();
    await content.locator('a span').click();
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
    const menu = content.locator('body[data-hash="#menu"] #menu:target');
    await menu.waitFor();
    assert.equal(await menu.evaluate(el => scrollY > 0 && Math.abs(el.getBoundingClientRect().top) < 1), true);
    await page.getByTestId('cloud-slide-counter').filter({ hasText: '2 / 2' }).first().waitFor();
    await menu.evaluate(() => scrollTo(0, 0));
    assert.equal(await menu.evaluate(() => scrollY), 0);
    await content.locator('a span').click();
    assert.equal(await menu.evaluate(el => scrollY > 0 && Math.abs(el.getBoundingClientRect().top) < 1), true);
    for (const link of ['Other', 'External']) {
      await menu.getByText(link).click();
      assert.equal(await menu.evaluate(() => location.href), 'about:srcdoc#menu');
    }
  });
  await t.test('Escape inside a static Markdown preview', async scenario => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
    scenario.after(() => page.close());
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = async () => { throw new TypeError('Fullscreen denied'); };
    });
    const notes = { ...project, entryPath: 'README.md',
      filesManifest: [{ ...project.filesManifest[0], path: 'README.md', contentType: 'text/markdown' }] };
    await page.route('**/*', route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/design/projects/project1') return route.fulfill({ json: notes });
      if (pathname.endsWith('/state')) return route.fulfill({ json: { ...notes, activeViewers: [], openCommentCount: 0, versionCount: 1 } });
      if (pathname.endsWith('/file')) return route.fulfill({ contentType: 'text/markdown', body: '# Notes' });
      return loadStudio(route, false);
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const editor = page.locator('.om-super-agent-host .od-cloud-surface section[data-embedded]');
    const heading = editor.locator('iframe').contentFrame().getByRole('heading', { name: 'Notes' });
    await heading.waitFor();
    assert.equal(await editor.locator('iframe[data-preview-mode="interactive"]').count(), 0);
    await editor.getByTestId('cloud-studio-fullscreen-toggle').click();
    await page.locator('[data-browser-fullscreen]').waitFor();
    await heading.click();
    await page.keyboard.press('Escape');
    await page.locator('[data-browser-fullscreen]').waitFor({ state: 'detached' });
  });
});
