// Run after build:studio with node --test tests/studio-signout-browser.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const origin = 'https://studio.test';
const build = new URL('../studio/build/', import.meta.url);
const html = await readFile(new URL('index.html', build), 'utf8');
const draft = 'PrivateDraft9602';
const editors = [
  ['/explore', '.om-home-agent-input'],
  ['/agent', '.om-sa-composer-editor'],
  ['/create/text-to-image', '.om-media-prompt'],
  ['/apps/drama-ad', '.od-wa-editor-body'],
];

async function mockStudio(context, session) {
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const { pathname } = url;
    const { user } = session;
    if (request.isNavigationRequest()) {
      const tags = '<meta name="openmotion-runtime" content="cloud-diskless">' +
        '<meta name="openmotion-auth" content="' + (user ? 'session' : 'guest') + '" data-one-tap="0">';
      return route.fulfill({ contentType: 'text/html', body: html.replace('</head>', tags + '</head>') });
    }
    if (pathname.startsWith('/editor-assets/')) {
      return route.fulfill({ path: fileURLToPath(new URL('.' + pathname, build)) });
    }
    if (pathname === '/auth/logout' && request.method() === 'POST') {
      session.user = null;
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === '/auth/session') return route.fulfill({ json: { authenticated: !!user } });
    if (pathname.endsWith('/account/summary')) {
      return route.fulfill(user ? { json: {
        authenticated: true, user: { id: user, name: user }, activeWorkspace: { id: 'workspace' }, billing: { plan: 'free' },
      } } : { status: 401, json: { code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false } });
    }
    return route.fulfill({ json: {
      assets: [], items: [], total: 0, counts: {}, projects: [], sessions: [], agents: [], runtimes: [],
      providers: [], models: [], defaults: {}, conversations: [], games: [], jobs: [], preferences: {},
    } });
  });
}

for (const desktop of [false, true]) {
  for (const [path, selector] of editors) {
    test((desktop ? 'desktop' : 'web') + ' sign-out protects drafts on ' + path, async t => {
      const browser = await chromium.launch({ executablePath: process.env.HYPERFRAMES_BROWSER_PATH });
      t.after(() => browser.close());
      const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
      const session = { user: 'Account A' };
      await mockStudio(context, session);
      if (desktop) await context.addInitScript(() => {
        window.__OPENMOTION_HOST__ = {
          info: async () => ({ hostKind: 'desktop', platform: 'linux' }),
          capabilities: async () => [],
          invoke: async () => ({ ok: false, error: { code: 'UNSUPPORTED' } }),
          subscribe: () => () => {},
        };
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      // Keep the standard Explore composer outside the seasonal takeover.
      await page.clock.setFixedTime(new Date('2027-02-01T12:00:00Z'));
      await page.goto(origin + path);
      const editor = page.locator(selector);
      const avatar = page.getByRole('button', { name: 'Account menu' });
      const dialog = page.getByRole('dialog', { name: 'Sign out with unsent content?' });
      const guest = page.getByRole('button', { name: 'Sign in', exact: true });
      const value = () => editor.evaluate(el => el.value ?? el.textContent);
      async function requestLogout() {
        await avatar.click();
        await page.getByRole('menuitem', { name: 'Sign out' }).click();
        await dialog.or(guest).waitFor();
        assert.ok(await dialog.isVisible(), 'sign-out must ask before ending the session');
        assert.equal(session.user, 'Account A');
      }
      await avatar.waitFor();
      await editor.fill(draft);
      await requestLogout();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await value(), draft);
      assert.equal(session.user, 'Account A');
      await requestLogout();
      const logout = page.waitForResponse(origin + '/auth/logout');
      await dialog.getByRole('button', { name: 'Sign out' }).click();
      assert.ok((await logout).ok());
      assert.equal(session.user, null);
      if (!desktop) await page.waitForURL(origin + '/');
      await guest.waitFor();

      const leaks = [];
      async function inspectStorage(phase) {
        for (const store of ['sessionStorage', 'localStorage']) {
          if (await page.evaluate(([key, text]) => JSON.stringify(window[key]).includes(text), [store, draft])) {
            leaks.push(phase + ' ' + store);
          }
        }
      }
      async function inspect(phase) {
        await editor.waitFor();
        if ((await value()).includes(draft)) leaks.push(phase + ' editor');
        await inspectStorage(phase);
      }
      if (!desktop) {
        await inspectStorage('logout landing');
        if (new URL(page.url()).pathname !== path) await page.goto(origin + path);
      }
      await guest.waitFor();
      await inspect('guest');
      // Desktop login refreshes the existing renderer. Reloading first would
      // hide drafts retained only in the mounted component's state.
      session.user = 'Account B';
      await page.evaluate(() => window.dispatchEvent(new Event('motion:account-changed')));
      for (const phase of ['account B', 'reload']) {
        if (phase === 'reload') await page.reload();
        await avatar.click();
        await page.getByText('Account B', { exact: true }).waitFor();
        await inspect(phase);
      }
      assert.deepEqual(leaks, []);
    });
  }
}
