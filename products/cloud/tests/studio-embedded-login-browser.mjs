// Run after build:studio with node --test tests/studio-embedded-login-browser.mjs.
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
import { PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';
import { studioScriptHashes } from '../src/entrypoints/studio-script-hashes.ts';
import { fileURLToPath } from 'node:url';
import { buildStudioDocumentSecurityHeaders } from '../src/entrypoints/api.ts';

const build = new URL('../studio/build/', import.meta.url);
const designSystem = new URL('../packages/design-system/', import.meta.url);
const prompt = 'Build a canyon glider race.';
const agent = { id: 'pilot', label: 'Pilot', installed: true, auth: 'signed-in', models: [{ id: 'cloud-model', label: 'Cloud model', default: true }] };
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.json': 'application/json' };

function rgba(color) {
  const match = /^rgba?\(([\d.,\s]+)\)$/.exec(color);
  assert.ok(match, `Expected a computed RGB color, received ${color}`);
  const [r, g, b, a = 1] = match[1].split(',').map(Number);
  return [r, g, b, a];
}

function composite(foreground, background) {
  return foreground.slice(0, 3).map((channel, i) => channel * foreground[3] + background[i] * (1 - foreground[3]));
}

function luminance(rgb) {
  return rgb.reduce((total, channel, i) => {
    const c = channel / 255;
    return total + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
}

test('Embedded email sign-in and registration preserve the document and auto-send explicit Sign in to send drafts once', { timeout: 120_000 }, async () => {
  const html = await readFile(new URL('index.html', build), 'utf8');
  const scriptHashes = studioScriptHashes(fileURLToPath(new URL('../', import.meta.url)));
  const browser = await chromium.launch({ executablePath: process.env.HYPERFRAMES_BROWSER_PATH || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), headless: true });
  try {
    for (const [method, routePath, theme, viewport] of [
      ['password', '/agent', 'dark', { width: 1366, height: 768 }],
      ['switch', '/studios/game', 'light', { width: 390, height: 844 }],
      ['register', '/studios/game', 'light', { width: 390, height: 844 }],
      ['github', '/studios/game', 'dark', { width: 1366, height: 768 }],
      ['header', '/explore', 'light', { width: 1366, height: 768 }],
      ['github', '/agent', 'light', { width: 959, height: 800 }],
      ['github', '/agent', 'light', { width: 960, height: 800 }],
      ['apple', '/agent', 'light', { width: 1366, height: 768 }],
      ['google', '/agent', 'light', { width: 1366, height: 768 }],
      ['google', '/agent', 'dark', { width: 390, height: 844 }],
      ['restart', '/agent', 'dark', { width: 1366, height: 960 }],
      ['begin-failed', '/agent', 'light', { width: 1366, height: 768 }],
      ['begin-failed', '/agent', 'dark', { width: 390, height: 844 }],
      ['turnstile-missing', '/studios/game', 'light', { width: 390, height: 844 }],
      ['turnstile-password', '/studios/game', 'light', { width: 390, height: 844 }],
      ['turnstile-password', '/agent', 'dark', { width: 1366, height: 960 }],
      ['turnstile-register', '/agent', 'dark', { width: 1366, height: 960 }],
    ]) {
      const context = await browser.newContext({ viewport, locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce' });
      const slow = method === 'password';
      const saveData = method === 'apple';
      const requests = [];
      const posters = Promise.withResolvers();
      const protectedEmail = method === 'turnstile-password' || method === 'turnstile-register';
      const registration = method === 'register' || method === 'turnstile-register';
      const seenChallenges = new Set();
      let signedIn = false;
      const writes = [];
      let passwordAttempts = 0, otpAttempts = 0, beginAttempts = 0, startAttempts = 0;
      const cancelledAttempts = [];
      const returnTo = routePath + '?draft=login-test';
      let origin, idp;
      const product = createServer((req, res) => {
        void (async () => {
          const url = new URL(req.url, origin);
          const pathname = url.pathname;
          const send = (body, type = 'text/plain', status = 200, headers = {}) => {
            res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
            res.end(body);
          };
          const json = (value, status = 200) => send(JSON.stringify(value), 'application/json', status);
          const redirect = async (location, scope) => {
            const response = redirectWithAccountSwitch(new Headers(), location, studioLoginScript('studio.fixture', scope));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(await response.text());
          };
          if (pathname === '/explore' || pathname === '/agent' || pathname === '/studios/game' || pathname === '/') {
            return send(html.replace('</head>',
              runtimeProductTag(gameManifest.od.tracking.product) + '<meta name="openmotion-runtime" content="cloud-diskless"><meta name="openmotion-auth" content="' + (signedIn ? 'session' : 'guest') + '" data-one-tap="0" data-embedded-auth="1"><meta name="cloud-features" content="gameStudio"></head>'),
              'text/html', 200, buildStudioDocumentSecurityHeaders({ enforce: true, appOrigin: origin, embeddedAuth: true, scriptHashes }));
          }
          if (pathname.startsWith('/editor-assets/') || pathname.startsWith('/design-system/')) {
            try {
              const dir = pathname.startsWith('/editor-assets/') ? build : designSystem;
              const relative = pathname.startsWith('/editor-assets/') ? '.' + pathname : pathname.slice('/design-system/'.length);
              return send(await readFile(new URL(relative, dir)), types[path.extname(pathname)] || 'application/octet-stream');
            } catch { return send('', 'text/plain', 404); }
          }
          if (pathname === '/auth/embedded/begin' && method === 'begin-failed') return json({ code: 'AUTH_UNAVAILABLE' }, 503);
          if (pathname === '/auth/embedded/begin') return json({
            providers: method === 'apple' ? ['email', 'github', 'apple'] : ['github', 'email', 'google'], attemptId: 'fixture-' + ++beginAttempts,
            forgotPasswordUrl: idp + '/cloud/forgot-password',
            embeddedEmailEnabled: method !== 'turnstile-missing', turnstile: { enabled: protectedEmail || method === 'turnstile-missing', ...(protectedEmail ? { siteKey: 'fixture-site' } : {}) },
          });
          if (protectedEmail && ['/auth/embedded/start', '/auth/embedded/password'].includes(pathname)) {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const { turnstileToken } = JSON.parse(Buffer.concat(chunks).toString());
            if (typeof turnstileToken !== 'string' || !turnstileToken.startsWith('fixture-challenge-') || seenChallenges.has(turnstileToken)) {
              return json({ code: 'TURNSTILE_FAILED' }, 403);
            }
            seenChallenges.add(turnstileToken);
          }
          if (pathname === '/auth/embedded/start') {
            startAttempts++;
            if (method === 'restart' && startAttempts === 1) return json({ code: 'EMAIL_FLOW_EXPIRED' }, 400);
            return json({ kind: registration ? 'register' : 'password' });
          }
          if (pathname === '/auth/embedded/resend') return json({ code: 'OTP_RATE_LIMITED', retryAfterSeconds: 60 }, 429);
          if (pathname === '/auth/embedded/verify') return ++otpAttempts === 1 ? json({ code: 'INVALID_OTP' }, 400) : json({ stage: 'profile', needsName: true });
          if (pathname === '/auth/embedded/password' && ++passwordAttempts === 1) return json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, 401);
          if (pathname === '/auth/embedded/password' || pathname === '/auth/embedded/complete') {
            signedIn = true;
            return json({ authenticated: true });
          }
          if (pathname === '/auth/embedded/cancel') cancelledAttempts.push(req.headers['x-embedded-attempt']);
          if (['/auth/embedded/cancel', '/auth/embedded/finish', '/auth/one-tap/cancel', '/api/security/csp-report'].includes(pathname)) return send('', 'text/plain', 204);
          if (pathname === '/auth/login') {
            assert.equal(url.searchParams.get('returnTo'), returnTo);
            assert.equal(url.searchParams.has('popup'), false);
            return redirect(idp + '/login');
          }
          if (pathname === '/auth/callback') { signedIn = true; return redirect(origin + returnTo, 'fixture-user:fixture-workspace'); }
          if (pathname === '/auth/session') return json({ authenticated: signedIn });
          if (pathname.includes('/template-catalog')) return json({ items: [], total: 0, next: null, catalogVersion: 'fixture' });
          if (req.method === 'POST' && /\/(?:games|super-agent\/chats)(?:\/.*)?$/.test(pathname)) {
            writes.push([req.headers['x-studio-draft-state'], req.headers['x-studio-draft-user-id'], req.headers['x-studio-draft-workspace-id']]);
            return json({ error: 'Unexpected generation request' }, 409);
          }
          if (pathname.endsWith('/games') || pathname.includes('/games/')) return json({ games: [], items: [], counts: {}, total: 0, nextOffset: null });
          if (!signedIn) return json({ code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' }, 401);
          if (pathname.endsWith('/account/summary')) return json({ authenticated: true, user: { id: 'fixture-user' }, activeWorkspace: { id: 'fixture-workspace' }, billing: { plan: 'free' } });
          if (pathname.endsWith('/settings/agents')) return json({ agents: [agent] });
          if (pathname.endsWith('/agent-runtimes')) return json({ deploymentMode: 'cloud', defaultRuntimeId: PILOT_RUNTIME_ID, localDirectAvailable: false, runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'remote-service', name: 'Cloud', status: 'online', agents: [agent], runnableAgentIds: ['pilot'] }] });
          if (pathname.endsWith('/projects')) return json({ projects: [], sessions: [] });
          if (pathname.endsWith('/super-agent/chats')) return json({ conversations: [] });
          return json({});
        })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
      });
      const identity = createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<a href="' + origin + '/auth/callback">Complete fixture login</a>');
      });
      try {
        product.listen(0, '127.0.0.1'); identity.listen(0, '127.0.0.1');
        await Promise.all([once(product, 'listening'), once(identity, 'listening')]);
        origin = 'http://127.0.0.1:' + product.address().port;
        idp = 'http://127.0.0.1:' + identity.address().port;
        await context.route('**/*', route => [origin, idp].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
        if (saveData) await context.addInitScript(() => {
          Object.defineProperty(navigator, 'connection', { value: Object.assign(new EventTarget(), { saveData: true }) });
        });
        await context.route('https://releases.open-design.ai/open-game/media/sha256/*', async route => {
          const url = route.request().url();
          requests.push(url);
          if (!slow || !url.endsWith('.webp')) return route.fulfill({ status: 404 });
          await posters.promise;
          await route.fulfill({ path: fileURLToPath(new URL('editor-assets/epm-card-media.webp', build)), contentType: 'image/webp' });
        });
        if (protectedEmail) {
          // Completely synthetic provider script; no real Turnstile traffic or token.
          await context.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', route => route.fulfill({
            contentType: 'application/javascript',
            body: `let count = 0;
              const widgets = new Map();
              window.turnstile = {
                render(node, options) {
                  if (options.sitekey !== 'fixture-site' || options.action !== 'embedded_email') throw Error('Wrong widget contract');
                  const id = String(++count);
                  const button = document.createElement('button');
                  button.type = 'button';
                  button.textContent = 'Complete fixture security check';
                  button.dataset.fixtureTheme = options.theme;
                  button.style.width = '100%';
                  button.style.height = '65px';
                  button.onclick = () => { button.disabled = true; options.callback('fixture-challenge-' + id); };
                  node.append(button);
                  widgets.set(id, button);
                  return id;
                },
                remove(id) { widgets.get(id)?.remove(); widgets.delete(id); }
              };`,
          }));
        }
        await context.addCookies([{ name: 'od_bf_yearend_modal_seen_cloud', value: '1', url: origin }]);
        await context.addInitScript(preference => {
          window.__documentMarker = crypto.randomUUID();
          window.__cspViolations = [];
          document.addEventListener('securitypolicyviolation', event => window.__cspViolations.push(event.effectiveDirective));
          localStorage.setItem('hf-studio-ui-preferences', JSON.stringify({ theme: preference }));
        }, theme);
        const page = await context.newPage();
        await page.goto(origin + returnTo);
        if (method === 'header') {
          // Explore has no composer. Its header goes directly to hosted sign-in.
          await page.getByRole('button', { name: 'Sign in', exact: true }).click();
          await page.waitForURL(idp + '/login');
          await page.getByRole('link', { name: 'Complete fixture login' }).click();
          await page.waitForURL(origin + returnTo);
          await page.locator('[data-home-landing]').waitFor();
          assert.equal(page.url(), origin + returnTo);
          assert.equal(context.pages().length, 1);
          assert.equal(writes.length, 0);
          assert.deepEqual(await page.evaluate(() => window.__cspViolations), []);
          continue;
        }
        await page.locator('.om-sa-composer-editor').fill(prompt);
        const originalDocument = await page.evaluate(() => window.__documentMarker);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Page.enable');
        let navigations = 0;
        cdp.on('Page.frameNavigated', event => { if (!event.frame.parentId) navigations++; });
        await page.getByRole('button', { name: 'Sign in to send', exact: true }).first().click();
        const modal = page.locator('dialog.om-embedded-auth');
        await modal.waitFor();
        await modal.locator('.om-auth-surface').waitFor();
        if (protectedEmail) await modal.getByRole('button', { name: 'Complete fixture security check' }).waitFor();
        await page.waitForFunction(() => getComputedStyle(document.querySelector('dialog.om-embedded-auth')).opacity === '1');
        const geometry = await modal.evaluate(node => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return { x, y, width, height, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, background: getComputedStyle(node).backgroundColor };
        });
        assert.ok(Math.abs(geometry.x + geometry.width / 2 - geometry.viewportWidth / 2) < 2, 'modal is horizontally centered');
        assert.ok(Math.abs(geometry.y + geometry.height / 2 - geometry.viewportHeight / 2) < 2, 'modal is vertically centered');
        assert.match(geometry.background, /^rgb\(/, 'modal uses a solid theme surface');
        if (method === 'begin-failed') {
          const alert = modal.getByRole('alert');
          await alert.getByText('Sign-in failed. Please try again or choose another sign-in method.').waitFor();
          const colors = await alert.evaluate(node => {
            const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
            while (text.nextNode() && !text.currentNode.data.trim());
            let surface = text.currentNode.parentElement;
            while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
            return [getComputedStyle(text.currentNode.parentElement).color, getComputedStyle(surface).backgroundColor].map(color => {
              const context = document.createElement('canvas').getContext('2d');
              context.fillStyle = color;
              context.fillRect(0, 0, 1, 1);
              const [red, green, blue] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
                .map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
              return red * 0.2126 + green * 0.7152 + blue * 0.0722;
            });
          });
          const contrast = (Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05);
          assert.ok(contrast > 3, `the failure notice is readable (contrast ${contrast.toFixed(2)})`);
          await modal.getByRole('button', { name: 'Continue on OpenDesign' }).click();
          await page.waitForURL(idp + '/login');
          continue;
        }
        const wide = viewport.width >= 960;
        const showcase = modal.locator('.om-embedded-auth-showcase');
        assert.equal(await showcase.count(), wide ? 1 : 0, 'showcase only mounts on wide screens');
        assert.equal(await modal.locator('.om-auth-heading h1').textContent(), 'Welcome to OpenDesign');
        assert.equal(await modal.locator('.om-auth-heading p').count(), 0);
        assert.equal(await modal.getByText("After signing in you'll return to the page you came from.").count(), 0, 'no return banner');
        const closeButton = modal.getByRole('button', { name: 'Close', exact: true });
        const closeBox = await closeButton.boundingBox();
        assert.ok(closeBox && Math.abs(closeBox.x + closeBox.width - (geometry.x + geometry.width)) < 32 && closeBox.y <= geometry.y + 40, 'close button sits in the top-right corner of the entire dialog');
        assert.equal(await closeButton.evaluate(node => getComputedStyle(node).transitionDuration), '0s', 'close feedback respects reduced motion');
        if (!wide || saveData) assert.equal(requests.length, 0, 'no showcase requests on narrow or data-saving connections');
        if (wide) {
          await showcase.getByRole('heading', { name: 'OpenDesign' }).waitFor();
          const art = await showcase.boundingBox();
          const formBox = await modal.locator('.om-embedded-auth-form-pane').boundingBox();
          assert.ok(art.width > 400 && art.height > 500, 'showcase reserves a full-height pane');
          assert.ok(Math.abs(art.x + art.width - formBox.x) < 1, 'showcase sits immediately left of the form');
          assert.equal(await showcase.locator('button, [data-slide], .om-auth-slide').count(), 0, 'single collage without carousel');
          assert.equal(await showcase.locator('.om-auth-tile').count(), 8);
          assert.equal(await showcase.locator('.om-auth-tile span').count(), 7);
          const fallback = showcase.locator('.om-auth-tile img:first-child');
          await fallback.evaluateAll(images => Promise.all(images.map(image => image.decode())));
          assert.equal(await fallback.count(), 8, 'each tile has local artwork while posters load or fail');
          await page.waitForFunction(() => document.querySelectorAll('.om-auth-models img[src^="/design-system/"]').length === 22);
          const models = showcase.locator('.om-auth-models img');
          await models.evaluateAll(images => Promise.all(images.map(image => image.decode())));
          assert.equal(await models.count(), 22, 'both model strips retain local marks on CDN failure');
          if (slow) {
            posters.resolve();
            await showcase.locator('img[src^="https:"]').evaluateAll(images => Promise.all(images.map(image => image.decode())));
            await page.waitForFunction(() => document.querySelectorAll('.om-auth-tile img').length === 8);
            assert.equal(await showcase.locator('.om-auth-tile img[src^="https:"]:visible').count(), 8);
            assert.equal(await showcase.locator('video').count(), 0, 'reduced motion keeps still posters');
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            await closeButton.hover();
            await closeButton.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            assert.equal(await closeButton.evaluate(node => {
              const css = getComputedStyle(node);
              return css.backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(css.borderRadius) >= node.clientWidth / 2;
            }), true, 'close gets a round hover surface');
            await page.mouse.down();
            await closeButton.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            assert.equal(await closeButton.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a), 0.95);
            await page.mouse.move(0, 0);
            await page.mouse.up();
            await page.waitForFunction(() => document.querySelectorAll('.om-auth-tile video').length === 3);
            assert.ok(await showcase.locator('video').evaluateAll(items => items.every(video => video.muted && video.playsInline && video.loop)));
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await showcase.locator('video').first().waitFor({ state: 'detached' });
          } else {
            await showcase.locator('img[src^="https:"]').first().waitFor({ state: 'detached' });
          }
          assert.deepEqual(await showcase.boundingBox(), art, 'decoding never resizes the pane');
        }
        const overflow = await modal.evaluate(node => {
          const pane = node.querySelector('.om-embedded-auth-form-pane');
          return node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1
            || pane.scrollWidth > pane.clientWidth + 1 || pane.scrollHeight > pane.clientHeight + 1;
        });
        assert.equal(overflow, false, 'initial layout has no clipped or scrolling content');
        const providerLayout = await modal.locator('.om-auth-surface').evaluate(surface => {
          const bounds = surface.getBoundingClientRect();
          return Array.from(surface.querySelectorAll('.om-auth-provider')).map(button => {
            const rect = button.getBoundingClientRect();
            const text = button.querySelector('span');
            return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
              && text.scrollWidth <= text.clientWidth + 1
              && text.getBoundingClientRect().height <= Number.parseFloat(getComputedStyle(text).lineHeight) + 1;
          });
        });
        assert.ok(providerLayout.every(Boolean), 'provider buttons and hosted redirect notices fit the form');
        assert.deepEqual(await modal.locator('[data-auth-provider]').evaluateAll(buttons => buttons.map(button => button.dataset.authProvider)),
          method === 'apple' ? ['github', 'apple'] : ['google', 'github']);
        if (method !== 'turnstile-missing') {
          const email = modal.getByLabel('Email address', { exact: true });
          if (!wide) assert.equal(await email.getAttribute('placeholder'), 'Enter your email address');
          if (theme === 'dark') {
            const colors = await email.evaluate(node => ({
              text: getComputedStyle(node, '::placeholder').color,
              opacity: Number(getComputedStyle(node, '::placeholder').opacity),
              field: getComputedStyle(node).backgroundColor,
            }));
            const background = composite(rgba(colors.field), rgba(geometry.background));
            const placeholder = rgba(colors.text);
            placeholder[3] *= colors.opacity;
            const text = luminance(composite(placeholder, background));
            const field = luminance(background);
            const contrast = (Math.max(text, field) + 0.05) / (Math.min(text, field) + 0.05);
            assert.ok(contrast >= 4.5, `Dark email placeholder contrast is ${contrast.toFixed(2)}:1 (minimum 4.5:1)`);
          }
          const inputHeight = await email.evaluate(node => node.getBoundingClientRect().height);
          const actionHeight = await modal.getByRole('button', { name: 'Continue', exact: true }).evaluate(node => node.getBoundingClientRect().height);
          assert.equal(inputHeight, actionHeight, 'authentication input and primary action share the auth density');
          assert.equal(actionHeight, viewport.height <= 860 ? 44 : 48);
          const submit = modal.getByRole('button', { name: 'Continue', exact: true });
          if (!protectedEmail) {
            await submit.hover();
            await submit.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            assert.equal(await submit.evaluate(node => getComputedStyle(node).backgroundColor),
              theme === 'dark' ? 'rgb(250, 250, 250)' : 'rgb(53, 53, 53)', 'Studio auth hover keeps its primary fill');
            await page.mouse.move(0, 0);
          }
        }
        const themeInk = await modal.locator('.om-auth-surface').evaluate(node => getComputedStyle(node).color);
        assert.equal(themeInk, theme === 'dark' ? 'rgb(242, 244, 240)' : 'rgb(32, 32, 32)');

        if (process.env.EMBEDDED_AUTH_SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.EMBEDDED_AUTH_SCREENSHOT_DIR, `embedded-auth-${method}-${theme}-${viewport.width}.png`) });
        }

        if (method === 'github' || method === 'apple' || method === 'google' || method === 'turnstile-missing') {
          const provider = { github: 'GitHub', apple: 'Apple', google: 'Google' }[method];
          assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'initial document has no CSP violation');
          if (method === 'turnstile-missing') {
            assert.equal(await modal.getByLabel('Email address', { exact: true }).count(), 0);
            const headingBeforeNotice = await modal.locator('.om-auth-surface').evaluate(surface => {
              const heading = surface.querySelector('h1');
              const notice = surface.querySelector('.om-auth-notice');
              return Boolean(heading && notice && heading.getBoundingClientRect().bottom <= notice.getBoundingClientRect().top);
            });
            assert.equal(headingBeforeNotice, true, 'hosted-only guidance follows the heading');
            await modal.getByRole('button', { name: 'Continue on OpenDesign', exact: true }).click();
          } else {
            const button = modal.getByRole('button', { name: 'Continue with ' + provider, exact: true });
            const description = await button.evaluate(node => {
              const describedBy = node.getAttribute('aria-describedby');
              return (describedBy ? document.getElementById(describedBy)?.textContent : null)
                ?? node.getAttribute('aria-description')
                ?? '';
            });
            assert.match(description, /opens hosted sign-in/);
            await button.click();
          }
          assert.equal(startAttempts, 0);
          await page.waitForURL(idp + '/login');
          await page.getByRole('link', { name: 'Complete fixture login' }).click();
          await page.waitForURL(origin + returnTo);
          assert.equal(navigations, 4, 'start, identity provider, callback and Studio');
        } else {
          await modal.getByLabel('Email address', { exact: true }).fill('fixture@example.test');
          const challenge = modal.getByRole('button', { name: 'Complete fixture security check' });
          if (protectedEmail) {
            await challenge.waitFor();
            assert.equal(await challenge.getAttribute('data-fixture-theme'), theme);
            assert.equal(await modal.getByRole('button', { name: 'Continue', exact: true }).isDisabled(), true);
            assert.equal(startAttempts, 0);
            await challenge.click();
            const submit = modal.getByRole('button', { name: 'Continue', exact: true });
            await submit.hover();
            await submit.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            assert.equal(await submit.evaluate(node => getComputedStyle(node).backgroundColor),
              theme === 'dark' ? 'rgb(250, 250, 250)' : 'rgb(53, 53, 53)', 'challenge enables the same primary hover fill');
          }
          await modal.getByRole('button', { name: 'Continue', exact: true }).click();
          if (method === 'restart') {
            await modal.getByRole('alert').getByText('This code has expired. Send a new code.').waitFor();
            assert.equal(await modal.getByRole('button', { name: 'Continue', exact: true }).isDisabled(), true);
            await modal.getByRole('button', { name: 'Start again', exact: true }).click();
            await modal.getByLabel('Email address', { exact: true }).fill('fixture@example.test');
            assert.equal(beginAttempts, 2);
            assert.ok(cancelledAttempts.includes('fixture-1'));
            await modal.getByRole('button', { name: 'Continue', exact: true }).click();
          }
          if (registration) {
            assert.equal(await modal.getByRole('button', { name: /Resend in \d+s/ }).isDisabled(), true, 'registration starts with a resend cooldown');
            await modal.getByLabel('Verification code').fill('000000');
            await modal.getByRole('button', { name: 'Verify email', exact: true }).click();
            await modal.getByRole('alert').getByText('Incorrect verification code. Check the code and try again.').waitFor();
            await modal.getByLabel('Verification code').fill('123456');
            await modal.getByRole('button', { name: 'Verify email', exact: true }).click();
            await modal.getByLabel('Nickname', { exact: true }).fill('Fixture');
            await modal.getByLabel('Password', { exact: true }).fill('fixture-password');
            await modal.getByRole('button', { name: 'Create your account' }).click();
          } else {
            await modal.getByText('Enter your password to continue.', { exact: true }).waitFor();
            const password = modal.getByLabel('Password', { exact: true });
            await password.fill('fixture-password');
            if (protectedEmail) {
              await challenge.waitFor();
              assert.equal(await modal.getByRole('button', { name: 'Log in', exact: true }).isDisabled(), true);
              await challenge.click();
            }
            await modal.getByRole('button', { name: 'Log in', exact: true }).click();
            await modal.getByRole('alert').getByText('Incorrect password.', { exact: true }).waitFor();
            assert.equal(await password.getAttribute('aria-invalid'), 'true');
            assert.equal(await password.inputValue(), '');
            const forgot = modal.getByRole('link', { name: 'Forgot password?' });
            const another = modal.getByRole('button', { name: 'Continue on OpenDesign' });
            await forgot.waitFor();
            await another.waitFor();
            assert.equal(await modal.getByRole('button', { name: 'Try another way' }).count(), 0);
            assert.equal(passwordAttempts, 1);
            if (process.env.EMBEDDED_AUTH_SCREENSHOT_DIR) {
              await page.screenshot({ path: path.join(process.env.EMBEDDED_AUTH_SCREENSHOT_DIR, `recovery-${method}-${theme}-${viewport.width}.png`) });
            }
            if (protectedEmail) {
              await challenge.click();
              await forgot.focus();
              const opened = context.waitForEvent('page');
              await page.keyboard.press('Enter');
              const reset = await opened;
              await reset.waitForURL(idp + '/cloud/forgot-password');
              assert.equal(await reset.evaluate(() => document.referrer), '');
              assert.equal(await reset.evaluate(() => window.opener === null), true);
              await reset.close();
              assert.equal(await modal.getByRole('button', { name: 'Log in', exact: true }).isDisabled(), true);
              assert.equal(startAttempts, 1);
            }
            if (theme === 'dark') {
              const errorColor = await modal.getByRole('alert').getByText('Incorrect password.', { exact: true }).evaluate(node => getComputedStyle(node).color);
              assert.equal(errorColor, 'rgb(248, 113, 113)', 'dark auth error uses the approved sign-in error color');
              const border = () => password.evaluate(node => getComputedStyle(node.closest('[data-slot="input"]') ?? node).borderTopColor);
              await closeButton.focus();
              await page.mouse.move(0, 0);
              assert.equal(await border(), errorColor, 'invalid password keeps its error border at rest');
              await password.hover();
              assert.equal(await border(), errorColor, 'invalid password keeps its error border on hover');
              await password.focus();
              assert.equal(await border(), errorColor, 'invalid password keeps its error border on focus');
              const shadow = await password.evaluate(node => getComputedStyle(node.closest('[data-slot="input"]') ?? node).boxShadow);
              assert.notEqual(shadow, 'none', 'focused invalid input has a focus ring');
              assert.notEqual(shadow, 'rgba(74, 222, 128, 0.14) 0px 0px 0px 2px', 'focused invalid input does not show the success-colored focus ring');
            }
            if (method === 'switch') {
              await another.focus();
              await page.keyboard.press('Enter');
              await page.waitForURL(idp + '/login');
              await page.getByRole('link', { name: 'Complete fixture login' }).click();
              await page.waitForURL(origin + returnTo);
            } else {
              await password.fill('fixture-password-retry');
              assert.notEqual(await password.getAttribute('aria-invalid'), 'true', 'editing clears the password error');
              if (protectedEmail) {
                assert.equal(await modal.getByRole('button', { name: 'Log in', exact: true }).isDisabled(), true);
                await challenge.click();
              }
              await modal.getByRole('button', { name: 'Log in', exact: true }).click();
            }
          }
          await modal.waitFor({ state: 'hidden' });
          if (protectedEmail) assert.equal(seenChallenges.size, registration ? 1 : 3);
          if (method === 'switch') assert.equal(navigations, 4, 'start, identity provider, callback and Studio');
          else {
            assert.equal(await page.evaluate(() => window.__documentMarker), originalDocument);
            assert.equal(navigations, 0);
          }
        }
        await page.waitForFunction(expected => document.querySelector('.om-sa-composer-editor')?.textContent === expected, prompt);
        const sendDeadline = Date.now() + 5_000;
        while (writes.length === 0 && Date.now() < sendDeadline) {
          await page.waitForTimeout(50);
        }
        assert.equal(page.url(), origin + returnTo);
        assert.equal(context.pages().length, 1);
        assert.equal(writes.length, 1, `${method}: explicit Sign in to send auto-submits once after sign-in`);
        assert.deepEqual(writes[0], ['owned', 'fixture-user', 'fixture-workspace']);
        assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'main fixture document has no CSP violation');
      } finally {
        await context.close();
        product.closeAllConnections(); identity.closeAllConnections();
        product.close(); identity.close();
      }
    }
  } finally { await browser.close(); }
});
