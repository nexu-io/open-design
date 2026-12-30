// Run after build:studio with node --test tests/studio-login-redirect-browser.mjs.
import assert from 'node:assert/strict';
import { redirectWithAccountSwitch, studioLoginScript } from '../src/auth/browser-handoff.ts';
import gameManifest from '../packages/game/open-design.json' with { type: 'json' };
import { runtimeProductTag } from '../shared/product-identity.ts';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';

const build = new URL('../studio/build/', import.meta.url);
const designSystem = new URL('../packages/design-system/', import.meta.url);
const prompt = 'Race gliders through a canyon.';
const agent = {
  id: 'pilot', label: 'Pilot', installed: true, auth: 'signed-in',
  models: [{ id: 'cloud-model', label: 'Cloud model', default: true }],
};
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function capture(cdp) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  return sharp(Buffer.from(data, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

function pixelAt({ data, info }, x, y) {
  const offset = (Math.floor(y) * info.width + Math.floor(x)) * info.channels;
  return Array.from(data.subarray(offset, offset + 3));
}

function contrast(a, b) {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i])));
}

function assertNotBlankFrame(frame, phase) {
  const colors = new Map();
  // Sample the original pixels so a small but visible loading label isn't
  // averaged away, and count uniform backgrounds of every shade.
  for (let y = 0; y < frame.info.height; y += 2) {
    for (let x = 0; x < frame.info.width; x += 2) {
      const key = pixelAt(frame, x, y).map(v => Math.round(v / 8)).join(',');
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
  }
  const count = Math.ceil(frame.info.width / 2) * Math.ceil(frame.info.height / 2);
  assert.ok(Math.max(...colors.values()) / count < 0.9998, phase + ': no uniform blank frame');
}

function visiblePixels(frame, rect, background) {
  let count = 0;
  for (let y = Math.ceil(rect.y); y < Math.floor(rect.y + rect.height); y++) {
    for (let x = Math.ceil(rect.x); x < Math.floor(rect.x + rect.width); x++) {
      if (contrast(pixelAt(frame, x, y), background) > 24) count++;
    }
  }
  return count;
}

async function assertNotBlank(cdp, phase) {
  assertNotBlankFrame(await capture(cdp), phase);
}

async function assertDepartingLoading(cdp, phase) {
  // Chromium suspends Runtime.evaluate on the outgoing document once a
  // navigation is pending, but the compositor can still capture that page.
  // The full-page mark and label occupy the two centered regions of the
  // shared loading surface. Require the surrounding surface to be uniform.
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const frame = await capture(cdp);
    const { width, height } = frame.info;
    const background = pixelAt(frame, 24, 24);
    const mark = { x: width / 2 - 100, y: height / 2 - 50, width: 200, height: 50 };
    const label = { x: width / 2 - 100, y: height / 2, width: 200, height: 50 };
    const shell = [[width - 24, 24], [24, height - 24], [width - 24, height - 24], [width / 2, 24]];
    if (shell.every(([x, y]) => contrast(pixelAt(frame, x, y), background) < 8) &&
        visiblePixels(frame, mark, background) >= 20 && visiblePixels(frame, label, background) >= 20) {
      assertNotBlankFrame(frame, phase);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(phase + ': centered loading mark and label are visible while the login response waits');
}

async function assertLoading(cdp, selector, phase) {
  // CDP can inspect the new document while its external module graph waits.
  const deadline = Date.now() + 8_000;
  let loading, markPixels = 0;
  while (Date.now() < deadline) {
    const response = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const mark = el?.querySelector('.motion-loading-mark');
        if (!el || !mark) return null;
        const box = node => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
            visible: style.visibility === 'visible' && style.display !== 'none' && Number(style.opacity) > 0 };
        };
        return { surface: box(el), mark: box(mark), text: el.innerText.trim(),
          background: getComputedStyle(el).backgroundColor };
      })()`,
      returnByValue: true,
    }).catch(() => null);
    loading = response?.result?.value;
    if (loading && loading.surface.visible &&
        loading.mark.visible && loading.mark.width > 0 && loading.mark.height > 0 &&
        loading.background !== 'rgba(0, 0, 0, 0)') {
      const frame = await capture(cdp);
      const background = pixelAt(frame, loading.surface.x + 24, loading.surface.y + 24);
      markPixels = visiblePixels(frame, loading.mark, background);
      // Wait for the scan to paint enough of the wordmark to verify the same frame.
      if (markPixels >= 300) {
        assertNotBlankFrame(frame, phase);
        break;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(loading && loading.surface.width > 1300 && loading.surface.height > 700, phase + ': full loading surface');
  assert.ok(markPixels >= 300, phase + ': loading mark has visible pixels');
  assert.equal(loading.text, '', phase + ': only the brand mark appears on return');
}

// Both entries and themes, with no actual identity provider or billable API.
for (const [routePath, theme, otherLogin] of [
  ['/agent', 'dark', 'before notice'], ['/studios/game', 'light', 'before notice'],
  ['/agent', 'dark', 'revisit'], ['/agent', 'light', 'back'],
  ['/studios/game', 'dark', 'back'],
  ['/agent', 'dark', 'missed logout'], ['/agent', 'light', 'different owner'],
  ['/agent', 'light', 'original login'], ['/studios/game', 'dark', 'original login'],
  ['/agent', 'light', 'second send'], ['/studios/game', 'dark', 'wrong account after second send'],
  ['/agent', 'dark', 'slow account'], ['/studios/game', 'light', 'reload during verification'],
  ['/agent', 'light', 'temporary summary error'],
  ['/agent', 'dark', 'header login'], ['/studios/game', 'light', 'wrong header account'],
  ['/agent', 'light', 'header without receipt'],
  ['/agent', 'dark'], ['/studios/game', 'light'],
]) {
  const secondSend = otherLogin?.endsWith('second send');
  const header = otherLogin?.includes('header');
  const noReceipt = otherLogin === 'header without receipt';
  const verifyReturn = secondSend || header || ['original login', 'slow account', 'reload during verification', 'temporary summary error'].includes(otherLogin);
  const differentOwner = ['missed logout', 'different owner', 'wrong account after second send', 'wrong header account'].includes(otherLogin);
  const scenario = differentOwner || noReceipt ? 'hides the previous draft and does not send (' + otherLogin + ')' : otherLogin
    ? 'restores text without submitting after login in another tab (' + otherLogin + ')'
    : 'submits once on login return and does not repeat on refresh';
  test(routePath + ' ' + scenario, { timeout: 60_000 }, async () => {
    const html = await readFile(new URL('index.html', build), 'utf8');
    const browser = await chromium.launch({ executablePath: process.env.HYPERFRAMES_BROWSER_PATH || (process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'en-US', serviceWorkers: 'block' });
      const returnAssets = deferred();
      const returning = deferred();
      const loginResponse = deferred();
      const loginStarted = deferred();
      const releaseAccount = deferred();
      let originalReturned = false;
      let originalSummarySent = false;
      let lateWorkspace = false;
      let failedSummary = false;
      let signedIn = false;
      let userId = 'test-user';
      let loginRequested = false;
      let invalidLogin = false;
      const writes = [];
      const returnTo = routePath + '?draft=login-test';
      let origin, idp;
      const product = createServer((req, res) => {
        void (async () => {
          const url = new URL(req.url, origin);
          const pathname = url.pathname;
          const send = (body, type = 'text/plain', status = 200) => {
            res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
            res.end(body);
          };
          const json = (value, status = 200) => send(JSON.stringify(value), 'application/json', status);
          const redirect = async (location, scope) => {
            const response = redirectWithAccountSwitch(new Headers(), location, studioLoginScript('studio.fixture', scope));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(await response.text());
          };
          if (pathname === '/agent' || pathname === '/studios/game' || pathname === '/settings/account' || pathname === '/') {
            if (otherLogin === 'different owner' && signedIn) {
              returning.resolve();
              await returnAssets.promise;
            }
            return send(html.replace('</head>',
              runtimeProductTag(gameManifest.od.tracking.product) + '<meta name="openmotion-runtime" content="cloud-diskless"><meta name="openmotion-auth" content="' + (signedIn ? 'session' : 'guest') + '" data-one-tap="0"><meta name="cloud-features" content="gameStudio"></head>'), 'text/html');
          }
          if (pathname.startsWith('/editor-assets/')) {
            // The real HTTP redirect must be followed by the browser, not a
            // synthetic route handler that skips intercepted redirect targets.
            if (signedIn && /\.(js|css)$/.test(pathname)) await returnAssets.promise;
            if (header && originalReturned && /SuperAgentWorkspace-.*\.js$/.test(pathname)) {
              await new Promise(resolve => setTimeout(resolve, 1100));
              lateWorkspace = originalSummarySent;
            }
            try {
              return send(await readFile(new URL('.' + pathname, build)), types[path.extname(pathname)] || 'application/octet-stream');
            } catch { return send('', 'text/plain', 404); }
          }
          if (pathname.startsWith('/design-system/')) {
            try {
              return send(await readFile(new URL(pathname.slice('/design-system/'.length), designSystem)),
                types[path.extname(pathname)] || 'application/octet-stream');
            } catch { return send('', 'text/plain', 404); }
          }
          if (pathname === '/auth/login') {
            loginRequested = true;
            loginStarted.resolve();
            invalidLogin = req.headers['sec-fetch-site'] !== 'same-origin' || url.searchParams.get('surface') !== 'cloud_web'
              || (header ? (noReceipt ? url.searchParams.get('hook_id') !== 'header_signin' : url.searchParams.get('tracking') !== 'off')
                : url.searchParams.get('hook_id') !== 'onboarding_signin' && url.searchParams.get('tracking') !== 'off')
              || url.searchParams.has('popup') || url.searchParams.has('popup_id') || url.searchParams.get('returnTo') !== returnTo;
            await loginResponse.promise;
            if (noReceipt) { res.writeHead(302, { location: idp + '/login' }); return res.end(); }
            return invalidLogin ? send('Incorrect return path', 'text/plain', 400) : redirect(idp + '/login');
          }
          if (pathname === '/other-login') {
            signedIn = true;
            userId = url.searchParams.has('first') ? 'account-A' : 'account-B';
            return send('<title>Signed in</title>', 'text/html');
          }
          if (pathname === '/auth/callback') {
            signedIn = true;
            originalReturned = true;
            if (verifyReturn && !differentOwner) userId = 'test-user';
            if (noReceipt) { res.writeHead(302, { location: origin + returnTo }); return res.end(); }
            return redirect(origin + returnTo, 'test-user:test-workspace');
          }
          if (pathname === '/auth/logout' && req.method === 'POST') {
            signedIn = false;
            return json({ ok: true });
          }
          if (pathname === '/auth/session') return json({ authenticated: signedIn });
          if (pathname.includes('/template-catalog')) return json({ items: [], total: 0, next: null, catalogVersion: 'test' });
          if (req.method === 'POST' && /\/(?:games|super-agent\/chats)(?:\/.*)?$/.test(pathname)) {
            writes.push([req.headers['x-studio-draft-state'], req.headers['x-studio-draft-user-id'], req.headers['x-studio-draft-workspace-id']]);
            return json({ error: 'Unexpected generation request' }, 409);
          }
          if (pathname.endsWith('/games') || pathname.includes('/games/')) return json({ games: [], items: [], counts: {}, total: 0, nextOffset: null });
          if (!signedIn) return json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' }, 401);
          if (pathname.endsWith('/account/summary')) {
            if (originalReturned && ['slow account', 'reload during verification'].includes(otherLogin)) await releaseAccount.promise;
            if (originalReturned && otherLogin === 'temporary summary error' && !failedSummary) {
              failedSummary = true;
              return json({ error: 'Try again' }, 503);
            }
            if (originalReturned) originalSummarySent = true;
            return json({ authenticated: true, user: { id: userId }, activeWorkspace: { id: 'test-workspace' }, billing: { plan: 'free' } });
          }
          if (pathname.endsWith('/settings/agents')) return json({ agents: [agent] });
          if (pathname.endsWith('/agent-runtimes')) return json({ deploymentMode: 'cloud', defaultRuntimeId: PILOT_RUNTIME_ID, localDirectAvailable: false, runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'remote-service', name: 'Cloud', status: 'online', agents: [agent], runnableAgentIds: ['pilot'] }] });
          if (pathname.endsWith('/projects')) return json({ projects: [], sessions: [] });
          if (pathname.endsWith('/super-agent/chats')) return json({ conversations: [] });
          return json({});
        })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
      });
      const identity = createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<a href="' + origin + '/auth/callback">Complete test login</a><a href="' + origin + '/other-login">Sign in as B</a>');
      });
      try {
        product.listen(0, '127.0.0.1');
        identity.listen(0, '127.0.0.1');
        await Promise.all([once(product, 'listening'), once(identity, 'listening')]);
        origin = 'http://127.0.0.1:' + product.address().port;
        idp = 'http://127.0.0.1:' + identity.address().port;
        await context.route('**/*', route => [origin, idp].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
        await context.addCookies([{ name: 'od_bf_yearend_modal_seen_cloud', value: '1', url: origin }]);
        await context.addInitScript(preference => {
          window.__documentMarker = crypto.randomUUID();
          window.addEventListener('storage', event => {
            if (event.key === 'om:account-change' || event.key === 'om:swr:v1:private-scope') {
              window.__accountNotice = event.key;
            }
          });
          localStorage.setItem('hf-studio-ui-preferences', JSON.stringify({ theme: preference }));
        }, theme);
        const page = await context.newPage();
        if (header && !noReceipt) await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }));
        await page.goto(origin + returnTo);
        const home = routePath === '/agent';
        const input = page.locator('.om-sa-composer-editor');
        await input.fill(prompt);
        const documentMarker = await page.evaluate(() => window.__documentMarker);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Page.enable');
        let fullNavigations = 0;
        let mainNavigations = 0;
        cdp.on('Page.frameNavigated', event => { if (!event.frame.parentId) fullNavigations++; });
        page.on('framenavigated', frame => { if (frame === page.mainFrame()) mainNavigations++; });
        await page.getByRole('button', { name: header ? 'Sign in' : 'Sign in to send', exact: true }).first().click({ noWaitAfter: true });
        assert.equal(writes.length, 0);
        await loginStarted.promise;
        if (!header) await assertDepartingLoading(cdp, routePath + ' departing');
        assert.equal(loginRequested, true);
        assert.equal(invalidLogin, false);
        assert.equal(context.pages().length, 1);
        if (otherLogin !== 'before notice') {
          loginResponse.resolve();
          await page.waitForURL(idp + '/login');
          assert.equal(fullNavigations, noReceipt ? 1 : 2, 'same-origin handoff then identity provider');
        }

        if (otherLogin) {
          const second = await context.newPage();
          if (otherLogin === 'missed logout') {
            await second.goto(origin + '/other-login?first');
            returnAssets.resolve();
            await second.goto(origin + '/settings/account');
            await second.getByRole('button', { name: 'Sign out', exact: true }).click();
            await second.waitForURL(origin + '/');
            assert.equal(signedIn, false);
          }
          if (otherLogin === 'different owner') {
            await page.getByRole('link', { name: 'Complete test login' }).click({ noWaitAfter: true });
            await returning.promise;
          }
          if (secondSend) {
            await second.goto(origin + returnTo);
            await second.locator('.om-sa-composer-editor').fill('Second tab draft');
            await second.getByRole('button', { name: 'Sign in to send', exact: true }).first().click();
            await second.waitForURL(idp + '/login');
          } else await second.goto(idp + '/login');
          await second.getByRole('link', { name: 'Sign in as B' }).click();
          await second.waitForURL(origin + '/other-login');
          if (verifyReturn) {
            returnAssets.resolve();
            const summary = tab => tab.waitForResponse(result => new URL(result.url()).pathname.endsWith('/account/summary')
              && (otherLogin !== 'temporary summary error' || result.ok()));
            const [other] = await Promise.all([summary(second), second.goto(origin + returnTo)]);
            assert.equal((await other.json()).user.id, 'account-B');
            const otherInput = second.locator('.om-sa-composer-editor');
            await otherInput.waitFor({ state: 'visible' });
            assert.equal(await otherInput.textContent(), secondSend ? 'Second tab draft' : '');
            const accountReady = summary(page);
            const accountRequest = page.waitForRequest(req => new URL(req.url()).pathname.endsWith('/account/summary'));
            await page.getByRole('link', { name: 'Complete test login' }).click();
            await accountRequest;
            if (otherLogin === 'slow account') {
              await page.waitForTimeout(10_800);
              assert.equal(await input.textContent(), '', 'a timed-out account read must not reveal the held prompt');
            }
            if (otherLogin === 'reload during verification') await page.reload({ waitUntil: 'commit' });
            releaseAccount.resolve();
            const original = await accountReady;
            if (otherLogin === 'temporary summary error') assert.ok(failedSummary);
            assert.equal((await original.json()).user.id, differentOwner ? 'account-B' : 'test-user');
            await page.waitForURL(origin + returnTo);
            await input.waitFor({ state: 'visible' });
            await page.waitForTimeout(500);
            if (header) assert.ok(lateWorkspace, 'the account responded before the delayed workspace script arrived');
            assert.equal(await input.textContent(), differentOwner || noReceipt ? '' : prompt);
            assert.deepEqual(writes, [], 'the intervening account change disarms automatic submission');
            await page.reload();
            await input.waitFor({ state: 'visible' });
            // The editor keeps guest text through a refresh. After a slow or failed account check the text
            // was restored into an editor that never saw the guest, so that copy is not kept.
            const restoredLate = ['slow account', 'temporary summary error'].includes(otherLogin);
            assert.equal(await input.textContent(), differentOwner || noReceipt || restoredLate ? '' : prompt);
            assert.deepEqual(writes, []);
            return;
          }
          const returnAsB = async () => {
            returnAssets.resolve();
            if (otherLogin === 'different owner') return;
            if (otherLogin === 'back') return page.goBack();
            if (otherLogin === 'revisit' || otherLogin === 'missed logout') return page.goto(origin + returnTo);
            // Stop the pending HTTP request without completing or dismissing the login.
            await cdp.send('Page.stopLoading');
            assert.equal(await page.evaluate(() => window.__documentMarker), documentMarker);
            assert.equal(await page.evaluate(() => window.__accountNotice), undefined);
            await page.reload();
            assert.equal(await page.evaluate(() => performance.getEntriesByType('navigation')[0].type), 'reload');
          };
          const [response] = await Promise.all([
            page.waitForResponse(result => new URL(result.url()).pathname.endsWith('/account/summary')),
            returnAsB(),
          ]);
          assert.equal((await response.json()).user.id, 'account-B');
          await input.waitFor({ state: 'visible' });
          assert.notEqual(await page.evaluate(() => window.__documentMarker), documentMarker);
          if (!differentOwner) {
            await page.waitForFunction(expected => document.querySelector('.om-sa-composer-editor')?.textContent === expected, prompt);
            await page.waitForFunction(() => document.querySelector('.om-sa-send-btn')?.disabled === false);
          }
          await page.waitForTimeout(500);
          if (differentOwner) assert.equal(await input.textContent(), '');
          assert.deepEqual(writes, [], 'a different tab completed login, scenario ' + otherLogin);
          await page.reload();
          await input.waitFor({ state: 'visible' });
          await page.waitForTimeout(500);
          assert.deepEqual(writes, [], 'reload cannot authorize the draft');
          return;
        }
        await page.getByRole('link', { name: 'Complete test login' }).click({ noWaitAfter: true });
        await page.waitForURL(origin + returnTo, { waitUntil: 'commit' });
        await assertLoading(cdp, '#root > .motion-loading', routePath + ' returning');
        returnAssets.resolve();
        await input.waitFor({ state: 'visible' });
        await page.waitForFunction(expected => document.querySelector('.om-sa-composer-editor')?.textContent === expected, prompt);
        // Wait briefly for the one-shot post-sign-in auto-send to fire and settle.
        const sendDeadline = Date.now() + 5_000;
        while (writes.length === 0 && Date.now() < sendDeadline) {
          await page.waitForTimeout(50);
        }
        await assertNotBlank(cdp, routePath + ' restored');
        assert.notEqual(await page.evaluate(() => window.__documentMarker), documentMarker);
        assert.equal(page.url(), origin + returnTo);
        assert.equal(fullNavigations, 4, 'start, identity provider, callback and Studio');
        assert.ok(mainNavigations - fullNavigations <= 1, 'no additional navigation except initial router history bookkeeping');
        assert.equal(writes.length, 1, 'explicit Sign in to send auto-submits once after sign-in return');
        assert.deepEqual(writes[0], ['owned', 'test-user', 'test-workspace']);
        await page.reload();
        await input.waitFor({ state: 'visible' });
        await page.waitForTimeout(500);
        assert.equal(writes.length, 1, 'a reload cannot reuse the completed login');
        if (home) {
          await page.goto(origin + '/settings/account');
          const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
          await signOut.waitFor();
          const otherTab = await context.newPage();
          await otherTab.goto(origin + '/settings/account');
          await otherTab.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
          await page.evaluate(() => {
            localStorage.setItem('motion.super-agent.read-result.fixture-chat', '{}');
            localStorage.setItem('om:multipart:v1:fixture-project:asset', '{}');
          });
          const loggedOut = Promise.all([page, otherTab].map(tab => tab.waitForURL(origin + '/', { waitUntil: 'commit' })));
          const logoutResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/auth/logout');
          await signOut.click();
          assert.equal((await logoutResponse).status(), 200);
          await loggedOut;
          assert.equal(await page.evaluate(() => localStorage.getItem('motion.super-agent.read-result.fixture-chat')), null);
          assert.equal(await page.evaluate(() => localStorage.getItem('om:multipart:v1:fixture-project:asset')), null);
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hf-studio-ui-preferences')).theme), theme);
          assert.equal(await otherTab.evaluate(() => localStorage.getItem('motion.super-agent.read-result.fixture-chat')), null);
          await otherTab.close();
        }
      } finally {
        releaseAccount.resolve();
        loginResponse.resolve();
        returnAssets.resolve();
        await context.close();
        product.closeAllConnections(); identity.closeAllConnections();
        product.close(); identity.close();
      }
    } finally {
      await browser.close();
    }
  });
}
