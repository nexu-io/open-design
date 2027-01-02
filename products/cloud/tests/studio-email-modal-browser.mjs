// Run with node --test tests/studio-email-modal-browser.mjs after installing the Playwright browsers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { buildStudioDocumentSecurityHeaders } from '../src/entrypoints/studio-document-headers.ts';
import { STUDIO_CSP_REPORT_PATH } from '../src/routes/csp-report.ts';
import { chromium, firefox, webkit } from 'playwright';

const studio = 'https://studio.example.test';
const api = 'https://accounts.example.test';
const email = 'visitor@example.test';
const otherEmail = 'second@example.test';
const privateValues = /private-flow|fixture-password|527183|unused-response-field|private-challenge/;
const unknownResults = ['accepted-password', 'accepted-register', 'lost-password', 'lost-set', 'lost-none', 'lost-complete', 'lost-mismatch'];
const recoveryCases = ['script-error', 'script-hang', 'widget-timeout', 'offline', 'lost-start',
  ...unknownResults, 'providers-offline', 'providers-restart', 'pending-send', 'late-code', 'last-resend', 'profile-timeout'];
const badOrigins = { off: '', insecure: 'http://accounts.example.test', unlisted: 'https://other.example.test', same: studio };
const storage = await build({
  entryPoints: ['studio/src/utils/safeStorage.ts'], write: false, format: 'iife', globalName: 'probe',
});
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client';
      import { autoChange, autoClick, autoSubmit } from '@powerformer/tracert/plugins';
      import { EntitlementPromoModal } from './studio/src/motion/EntitlementPromoModal';
      import { saveAuthPendingDraft, readAuthPendingDraft } from './studio/src/motion/authRecoveryStore';
      import { setPrivateSwrIdentity } from './studio/src/motion/swrCache';
      import { gameApi } from './studio/src/motion/game/gameCatalogRuntime';
      import { requestInteractionSignIn } from './studio/src/motion/game/gameAuthPrompt';
      import { startAccountLogin } from './studio/src/motion/accountLogin';
      import { subscribeEntitlementModal } from './studio/src/motion/entitlementModalBus';
      import { getHostedAccountState } from './studio/src/motion/AccountSettings';
      import { setCachedCloudDisklessMode } from './studio/src/utils/cloudRuntime';
      // Exercise the installed DOM plugins without sending any events to a collector.
      let captures = 0;
      const sink = {
        getSpmA: () => '1', getPageContext: () => ({}), recordClickSpm() {},
        capture() { captures++; return { status: 'accepted' }; },
      };
      for (const plugin of [autoClick(), autoSubmit(), autoChange()]) plugin.setup(sink);
      const probe = document.createElement('form');
      const field = document.createElement('input');
      probe.addEventListener('submit', event => event.preventDefault());
      probe.append(field);
      document.body.append(probe);
      field.click();
      field.dispatchEvent(new Event('change', { bubbles: true }));
      probe.requestSubmit();
      probe.remove();
      if (captures !== 3) throw Error('Capture probe not active');
      sink.capture = () => { throw Error('Unexpected login capture'); };

      setCachedCloudDisklessMode(true);
      const root = createRoot(document.querySelector('main'));
      subscribeEntitlementModal(request => root.render(<EntitlementPromoModal {...request} open
        onClose={() => { root.render(null); window.cancelled = true; }}
        onBeforeAuthRedirect={window.homeBrief ? () => {
          window.saves++;
          saveAuthPendingDraft({ action: 'create_brief', instruction: 'my draft', autoResume: false });
        } : undefined}
        pendingRedirectDraft={window.homeBrief ? undefined : request.pendingRedirectDraft ?? { action: 'create_game', instruction: 'my draft' }}
        onAuthSuccess={request.onAuthSuccess ?? (() => { window.replayed = true; })}
        onCompleted={() => { window.completed = getHostedAccountState(); root.render(null); }} />));
      window.saves = 0;
      window.readDraft = readAuthPendingDraft;
      window.actions = [];
      const favorite = () => gameApi.favorite('fixture-game', true, 'community');
      if (window.interaction?.favoriteValue) {
        const manual = document.body.appendChild(document.createElement('button'));
        // This fixture control is outside the sign-in capture probe.
        manual.dataset.tracertIgnore = '';
        manual.textContent = 'Favorite';
        manual.onclick = async () => {
          if (getHostedAccountState() === 'signed-in' && (await favorite()).favorite) manual.textContent = 'Saved';
        };
      }
      window.login = () => window.interaction
        ? requestInteractionSignIn({ ...window.interaction, gameId: 'fixture-game', gameSource: 'community',
            onAuthSuccess: async () => {
              window.recordAction();
              window.actions.push(getHostedAccountState());
              if (window.interaction.favoriteValue) await favorite();
              else await gameApi.react('fixture-game', window.interaction.reactionValue, 'community');
            } })
        : startAccountLogin({ hookId: 'header_signin', entryId: 'fixture', studioId: 'game', workType: 'game' });
      if (window.changeOwner) window.addEventListener('motion:account-changed', () => {
        setPrivateSwrIdentity({ userId: 'different', workspaceId: 'other' });
      }, { once: true });
      window.login();
    `,
  },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', banner: { js: 'const emptyGlob = () => ({});' }, outfile: 'application.js', loader: { '.css': 'empty', '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': 'emptyGlob' },
  plugins: [{
    name: 'english-only',
    setup(plugin) {
      plugin.onResolve({ filter: /^virtual:openmotion-i18n/ }, args => ({ path: args.path, namespace: 'english' }));
      // Vite emits this chunk URL; the sign-in scenarios never load the catalog.
      plugin.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'asset-url' }));
      plugin.onLoad({ filter: /.*/, namespace: 'asset-url' }, () => ({ contents: 'export default "/asset.js"' }));
      plugin.onLoad({ filter: /.*/, namespace: 'english' }, () => ({
        contents: 'export const knownMessageDeltas = [], legacyZhReverse = {}; export default {}',
      }));
    },
  }],
});

async function run(browser, scenario, mobile, t) {
  const context = await browser.newContext({ hasTouch: mobile, isMobile: mobile && browser.browserType() !== firefox, viewport: mobile ? { width: 390, height: 844 } : { width: 820, height: 900 } });
  await context.addInitScript({ content: storage.outputFiles[0].text + '\nglobalThis.storageProbe = probe;' });
  await context.addInitScript(({ pattern, api }) => {
    // The network is entirely simulated, including the browser's connectivity hint.
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    const send = window.fetch;
    window.fetch = (url, init) => {
      if (String(url).startsWith(api + '/') && init?.redirect !== 'error') console.error('Unexpected redirect mode');
      return send(url, init);
    };
    const sensitive = new RegExp(pattern);
    const inspect = value => {
      if (sensitive.test(JSON.stringify(value))) console.error('Private fixture detected');
    };
    for (const method of ['debug', 'log', 'info', 'warn', 'error']) {
      const original = console[method].bind(console);
      console[method] = (...args) => {
        inspect(args);
        original(...args);
      };
    }
    navigator.sendBeacon = (...args) => { inspect(args); return true; };
  }, { pattern: privateValues.source, api });
  const rejectedStart = ['start-failed', 'edit-after-error'].includes(scenario);
  const switching = scenario === 'switch-after-loss' || scenario === 'change-email';
  const interaction = {
    favorite: { action: 'game_favorite', favoriteValue: true },
    'missing-id': { action: 'game_favorite', favoriteValue: true },
    'accepted-password': { action: 'game_favorite', favoriteValue: true },
    'accepted-register': { action: 'game_favorite', favoriteValue: true },
    'lost-password': { action: 'game_favorite', favoriteValue: true },
    'favorite-miss': { action: 'game_favorite', favoriteValue: true },
    'switch-after-loss': { action: 'game_favorite', favoriteValue: true },
    'change-email': { action: 'game_favorite', favoriteValue: true },
    'summary-email': { action: 'game_favorite', favoriteValue: true },
    'summary-missing': { action: 'game_favorite', favoriteValue: true },
    'owner-changed': { action: 'game_favorite', favoriteValue: true },
    'edit-after-error': { action: 'game_favorite', favoriteValue: true },
    register: { action: 'game_favorite', favoriteValue: true },
    set_password: { action: 'game_favorite', favoriteValue: true },
    'wrong-email': { action: 'game_favorite', favoriteValue: true },
    'resolve-error': { action: 'game_favorite', favoriteValue: true },
    changed: { action: 'game_reaction', reactionValue: 1 },
    mismatch: { action: 'game_reaction', reactionValue: -1 },
    like: { action: 'game_reaction', reactionValue: 1 },
    dislike: { action: 'game_reaction', reactionValue: -1 },
  }[scenario];
  if (scenario === 'owner-changed') await context.addInitScript(() => { window.changeOwner = true; });
  if (scenario === 'home-brief') await context.addInitScript(() => { window.homeBrief = true; });
  if (scenario === 'dnt') await context.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
  if (interaction) await context.addInitScript(value => { window.interaction = value; }, interaction);
  let callbacks = 0;
  await context.exposeFunction('recordAction', () => { callbacks++; });
  const page = await context.newPage();
  const checkOwners = async () => {
    const storedEmails = await page.evaluate(addresses => {
      const local = window.storageProbe.safeLocalStorage();
      const session = window.storageProbe.safeSessionStorage();
      if (!local || !session) throw new Error('Missing storage fixture');
      const owners = [local.getItem('om:swr:v1:private-scope'), session.getItem('om:studio-draft-owner')];
      return owners.map(value => addresses.some(address => value?.includes(address) || value?.includes(encodeURIComponent(address))));
    }, [email, otherEmail]);
    assert.deepEqual(storedEmails, [false, false]);
  };
  page.setDefaultTimeout(12000);
  const expires = ['pending-send', 'providers-restart', 'late-code', 'last-resend', 'profile-timeout'].includes(scenario);
  if (expires || scenario === 'script-hang' || scenario === 'lost-start') await page.clock.install();
  const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';
  const inject = '<script src="' + beacon + '"></script>';
  const policy = directEmail => buildStudioDocumentSecurityHeaders({ appOrigin: studio, enforce: true, directEmail });
  if (scenario === 'beacon') await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.violations.push([event.disposition, event.effectiveDirective, new URL(event.blockedURI).hostname]);
    });
  });
  const errors = [], posts = [], challenges = new Set();
  let entryId, attemptId;
  function checkAttribution(params) {
    if (scenario === 'dnt') {
      if (params.has('entry_id') || params.has('studio') || params.has('work_type') || params.has('attempt_id')) errors.push('Tracking disabled');
    } else if (interaction) {
      entryId ??= params.get('entry_id');
      if (!entryId || params.get('entry_id') !== entryId || params.get('studio') !== 'game' ||
          params.get('hook_id') !== 'onboarding_signin') errors.push('Missing interaction attribution');
    } else if (params.get('entry_id') !== 'fixture' || params.get('studio') !== 'game' ||
        params.get('work_type') !== 'game' || params.get('hook_id') !== 'header_signin') errors.push('Missing sign-in attribution');
  }
  const uncertain = unknownResults.includes(scenario);
  let activeEmail = email, favorites = 0, reactions = 0;
  let providerLoads = 0, exchanges = 0, applied = false;
  let session = ['lost-none', 'lost-complete'].includes(scenario) ? null : {
    appUserId: 'account-id', email: scenario === 'lost-mismatch' ? 'other@example.test' : email, sessionId: 'existing',
  };
  let redirects = 0, resolutions = 0, starts = 0, submissions = 0, release;
  page.on('pageerror', () => errors.push('uncaught'));
  page.on('console', event => {
    if (event.text() === 'Unexpected redirect mode') errors.push('Unexpected redirect mode');
    if (event.text() === 'Private fixture detected' || privateValues.test(event.text())) errors.push('Private console output');
  });
  const disabled = Object.hasOwn(badOrigins, scenario);
  const origin = disabled ? badOrigins[scenario] : api;
  const register = expires || ['accepted-register', 'lost-set', 'lost-complete', 'lost-start', 'register', 'expired', 'set_password', 'redirect-code'].includes(scenario);
  let redirected = false, scripts = 0;
  page.on('request', request => { if (request.redirectedFrom()) redirected = true; });
  const kind = ['set_password', 'lost-set'].includes(scenario) ? 'set_password' : 'register';
  const flowId = 'private-flow'.padEnd(43, 'x');
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/studio\//, '/');
    const html = (body, headers) => route.fulfill({ contentType: 'text/html', body, headers });
    if (url.href === beacon) return route.fulfill({ contentType: 'text/javascript', body: 'window.beaconExecuted = true;' });
    if (privateValues.test(url.href) || (url.origin !== api && privateValues.test(request.postData() ?? ''))) errors.push('Unexpected destination');
    if (url.origin === studio) {
      if (path === STUDIO_CSP_REPORT_PATH) return route.fulfill({ status: 204 });
      if (path.endsWith('/tracking') && request.method() === 'GET') return route.fulfill({ json: {} });
      if (path === '/control') return html(inject, policy(false));
      if (path === '/agent') return html(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="od-public-base" content="/studio" data-origin="${studio}" data-api="/studio" data-auth="/studio" data-assets="/studio">
        <meta name="auth-fixture" data-hosted-popup-issuer="${api}" ${origin ? 'data-hosted-popup-origin="' + origin + '"' : ''}>
        <link rel="stylesheet" href="/modal.css">
        ${scenario === 'beacon' ? inject : ''}<textarea>my draft</textarea><main></main><script type="module" src="/app.js"></script>`,
        scenario === 'beacon' ? policy(true) : undefined);
      if (path === '/modal.css') return route.fulfill({ contentType: 'text/css', body: '[data-slot="modal-panel"]{position:fixed;inset:0;z-index:50;overflow:auto;}' });
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
      if (path === '/auth/login') {
        if (url.searchParams.get('prompt') === 'none') {
          exchanges++;
          const landing = '/studio/auth/silent-complete' + (['silent-miss', 'favorite-miss'].includes(scenario) ? '?od_sso=miss' : '');
          return html(`<script>history.replaceState(null, '', ${JSON.stringify(landing)})</script>`);
        }
        if (!disabled && scenario !== 'providers-hosted' && url.searchParams.get('prompt') !== 'login') errors.push('Expected interactive recovery');
        checkAttribution(url.searchParams);
        redirects++;
        return html('Hosted login');
      }
      if (path === '/auth/session') return route.fulfill({ json: { authenticated: true } });
      if (path.endsWith('/games/fixture-game/favorite') && request.method() === 'POST') {
        if (request.postDataJSON().favorite !== true) errors.push('Wrong favorite');
        favorites++;
        return route.fulfill({ json: { favorite: true } });
      }
      if (path.endsWith('/games/fixture-game/reaction') && request.method() === 'POST') {
        if (request.postDataJSON().value !== interaction.reactionValue) errors.push('Wrong reaction');
        reactions++;
        return route.fulfill({ json: { reaction: interaction.reactionValue } });
      }
      if (path.endsWith('/account/summary')) return route.fulfill({ json: {
        authenticated: true, user: { id: scenario === 'missing-id' ? undefined : 'studio-id', appUserId: scenario === 'mismatch' ? 'other' : 'account-id',
          email: scenario === 'summary-email' ? otherEmail : scenario === 'summary-missing' ? undefined : activeEmail },
      } });
    }
    if (url.origin === 'https://challenges.cloudflare.com') {
      scripts++;
      // The form asks for a failed script once more by itself.
      if (scripts <= 2 && scenario === 'script-error') return route.abort();
      if (scripts <= 2 && scenario === 'script-hang') {
        await new Promise(resolve => { release = resolve; });
        return route.abort();
      }
      return route.fulfill({ contentType: 'text/javascript', body: `
        let count = 0;
        window.turnstile = { render(el, options) {
          if (options.action) throw Error('Unexpected action');
          const id = 'private-challenge-' + (++count);
          if (${scenario === 'widget-timeout'} && count === 2) {
            options['timeout-callback']();
          }
          options.callback(id);
          return id;
        }, remove() {} };
      ` });
    }
    if (url.origin === api) {
      const [, prefix, ...segments] = url.pathname.split('/');
      const allowed = ['surface', 'entry_id', 'hook_id', 'attempt_id', 'studio', 'work_type'];
      if (prefix !== 'api' || [...url.searchParams.keys()].some(key => !allowed.includes(key))) errors.push('Unexpected API path');
      const endpoint = segments.join('/');
      const headers = { 'access-control-allow-origin': studio, 'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      // WebKit rejects synthetic 3xx responses. Assert Fetch's redirect mode above and
      // simulate the network error there. Chromium and Firefox receive the actual 307.
      const redirect = location => browser.browserType() === webkit ? route.abort('failed')
        : route.fulfill({ status: 307, headers: { ...headers, location } });
      const json = (data, status = 200) => route.fulfill({ headers, json: data, status });
      if (endpoint === 'v1/auth/providers') {
        providerLoads++;
        if ((['providers-offline', 'providers-hosted'].includes(scenario) && providerLoads === 1) ||
            (scenario === 'providers-restart' && providerLoads === 2)) return route.abort('internetdisconnected');
        return json({ apiUrl: 'https://other.example.test', providers: scenario === 'email-only' ? ['email'] : ['email', 'google'], turnstile: { enabled: true, siteKey: 'test' } });
      }
      if (endpoint === 'auth/account/resolve') {
        resolutions++;
        if (scenario === 'resolve-error') return route.abort();
        if (uncertain) return json({ current: session });
        return json({ current: { appUserId: 'account-id', email: scenario === 'wrong-email' ? 'other@example.test' : activeEmail,
          sessionId: scenario === 'changed' ? String(resolutions) : 'same' } });
      }
      if (request.method() === 'POST') {
        if (request.redirectedFrom()) errors.push('Credential request followed a redirect');
        checkAttribution(url.searchParams);
        if (url.searchParams.get('surface') !== 'cloud_web') errors.push('Missing cloud surface');
        if (scenario === 'dnt' && url.searchParams.size !== 1) errors.push('Unexpected attribution');
        if (scenario !== 'dnt') {
          const retry = (submissions > 0 && !switching) || (scenario === 'lost-start' && starts === 1) || (rejectedStart && starts === 1 && path.endsWith('/start'));
          const id = url.searchParams.get('attempt_id');
          if (!id || (attemptId && (id === attemptId) === retry)) {
            errors.push('Unexpected attribution ID');
          }
          attemptId = id;
        }
        posts.push(path);
        const body = request.postDataJSON();
        if (path.endsWith('/start') || path.endsWith('/sign-in/email')) {
          if (body.email !== activeEmail || !body.turnstileToken || challenges.has(body.turnstileToken)) errors.push('Invalid challenge or email');
          challenges.add(body.turnstileToken);
        }
        if (endpoint === 'auth/email-flow/start') {
          if (rejectedStart && starts === 0) {
            starts++;
            return json({ code: 'TURNSTILE_FAILED' }, 403);
          }
          if (scenario === 'lost-start' && !starts) { starts++; return route.abort(); }
          if (++starts > 1 && scenario === 'register' && body.flowId !== flowId) errors.push('Wrong resend');
          if (scenario === 'pending-send' && starts === 1) {
            await new Promise(resolve => { release = resolve; });
          }
          return json(register ? { kind, stage: 'verify', email, flowId } : { kind: 'password' });
        }
        if (endpoint === 'auth/email-flow/verify') {
          if (body.flowId !== flowId || body.otp !== '527183') errors.push('Wrong verification');
          if (scenario === 'redirect-code') return redirect(api + '/unexpected');
          if (scenario === 'expired') return json({ code: 'EMAIL_FLOW_EXPIRED' }, 400);
          return json({ stage: 'profile', kind, needsName: kind === 'register', email });
        }
        if (endpoint === (register ? 'auth/email-flow/complete' : 'auth/sign-in/email')) {
          if (body.password !== 'fixture-password' || (register && (body.flowId !== flowId || Boolean(body.name) !== (kind === 'register')))) errors.push('Wrong completion');
          if (++submissions === 1) {
            if (scenario === 'switch-after-loss') return route.abort();
            if (scenario.startsWith('accepted-')) return json({ pending: true }, 202);
            if (uncertain) {
              if (scenario === 'lost-complete') {
                applied = true;
                session = { appUserId: 'account-id', email, sessionId: 'new' };
              }
              return route.abort();
            }
            if (scenario === 'redirect-password') return redirect('https://other.example.test/unexpected');
            if (scenario === 'unavailable') return json({ code: 'TURNSTILE_UNAVAILABLE' }, 503);
            if (scenario === 'wrong') return json({ code: 'INVALID_EMAIL_OR_PASSWORD', message: 'unused-response-field' }, 401);
            if (scenario === 'challenge') return json({ code: 'TURNSTILE_FAILED' }, 403);
            if (scenario === 'limited') return json({ retryAfterSeconds: 2 }, 429);
            if (scenario === 'close') await new Promise(resolve => { release = resolve; });
          }
          return json({ token: 'unused-response-field' });
        }
      }
    }
    errors.push('Unexpected request');
    return route.abort();
  });
  try {
    if (scenario === 'beacon') {
      await page.goto(studio + '/control');
      assert.equal(await page.evaluate(() => window.beaconExecuted), true);
      assert.deepEqual(await page.evaluate(() => window.violations), []);
    }
    await page.goto(studio + '/studio/agent');
    if (scenario === 'providers-hosted') {
      await page.getByRole('alert').waitFor();
      assert.equal(redirects, 0);
      await page.getByRole('button', { name: 'Go to sign-in page' }).click();
      await page.waitForURL('**/auth/login?*');
      assert.equal(redirects, 1);
      assert.equal(providerLoads, 1);
      assert.equal(posts.length, 0);
      assert.deepEqual(errors, []);
      return;
    }
    if (!disabled) {
      const submit = page.locator('button[type=submit]');
      const password = page.locator('input[type=password]');
      const address = page.locator('input[type=email]');
      const retryProviders = async () => {
        await page.getByRole('alert').waitFor();
        assert.match(await page.getByRole('alert').innerText(), /connection/);
        assert.equal(redirects, 0);
        assert.equal(await page.locator('input').count(), 0);
        assert.equal(await page.getByText('Go to sign-in page').isEnabled(), true);
        await page.getByRole('button', { name: 'Retry' }).press('Enter');
      };
      if (scenario === 'providers-offline') await retryProviders();
      await address.waitFor();
      if (scenario === 'providers-offline') assert.equal(providerLoads, 2);
      if (!scenario.startsWith('script-')) await address.fill(email);
      if (scenario === 'email-only') assert.equal(await page.locator('[data-auth-provider]').count(), 0);
      const protectedDialog = page.locator('[role="dialog"] [data-studio-auth-private][data-tracert-ignore][data-tracert-mask]' +
        '[data-ph-no-capture][data-clarity-mask="true"][data-sentry-block][data-sentry-mask]');
      assert.equal(await protectedDialog.locator('input[type=email]').count(), 1);
      const retry = page.getByRole('button', { name: 'Retry', exact: true });
      const alert = page.getByRole('alert');
      const ready = () => page.waitForFunction(() => !!document.querySelector('button[type=submit]:enabled'));
      const twice = async button => button.evaluate(node => { node.click(); node.click(); });
      if (scenario.startsWith('script-')) {
        if (scenario === 'script-hang') {
          await page.waitForFunction(() => document.querySelector('script[src*="challenges"]'));
          // The script is requested once more before the form reports a failure.
          await page.clock.fastForward(15_000);
          await page.waitForFunction(() => document.querySelectorAll('script[src*="challenges"]').length === 2);
          await page.clock.fastForward(15_000);
        }
        await alert.waitFor();
        assert.equal(await page.locator('[data-auth-provider=google]').isEnabled(), true);
        assert.equal(await page.getByText('Go to sign-in page').isEnabled(), true);
        assert.equal(posts.length + redirects, 0);
        release?.();
        await retry.press('Enter');
        await address.fill(email);
      }
      await ready();
      if (scenario === 'pending-send') await page.clock.fastForward(597_000);
      if (scenario === 'late-code') await page.clock.fastForward(590_000);
      if (scenario === 'offline') {
        await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
        await address.press('Enter');
        await alert.waitFor();
        assert.match(await alert.innerText(), /connection/);
        assert.equal(await address.inputValue(), email);
        assert.equal(posts.length + redirects, 0);
        await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { value: true }));
        await ready();
        await twice(submit);
      } else await address.press('Enter');
      if (switching) {
        await password.waitFor();
        if (scenario === 'switch-after-loss') {
          await password.fill('fixture-password');
          await submit.click();
          await page.getByRole('button', { name: 'Start again' }).click();
        } else await page.getByRole('button', { name: 'Start again', exact: true }).click();
        await address.waitFor();
        assert.equal(resolutions + exchanges + favorites, 0);
        activeEmail = otherEmail;
        attemptId = undefined;
        await address.fill(activeEmail);
        await ready();
        await address.press('Enter');
      }
      if (scenario === 'lost-start') {
        await alert.waitFor();
        assert.equal(await submit.isDisabled(), true);
        await page.clock.fastForward(61_000);
        await ready();
        await twice(submit);
        await page.locator('[autocomplete=one-time-code]').waitFor();
        assert.equal(starts, 2);
      }
      if (scenario === 'widget-timeout') {
        await alert.waitFor();
        assert.equal(await password.isDisabled(), true);
        assert.equal(await page.locator('[data-auth-provider=google]').isEnabled(), true);
        assert.equal(submissions + redirects, 0);
        await retry.click();
        await ready();
      }
      if (expires) {
        const otp = protectedDialog.locator('[autocomplete=one-time-code]');
        if (scenario === 'pending-send') {
          await t.waitFor(() => typeof release === 'function', { timeout: 12_000 });
          assert.equal(starts, 1);
          await page.clock.fastForward(4000);
        } else {
          await otp.waitFor();
          if (scenario === 'last-resend') {
            await page.clock.fastForward(590_000);
            await twice(page.getByRole('button', { name: 'Resend', exact: true }));
            await page.getByText(/^Resend in/).waitFor();
            assert.equal(starts, 2);
          }
          await otp.fill('527183');
          if (scenario === 'profile-timeout') {
            await submit.click();
            await password.fill('fixture-password');
            await page.clock.fastForward(601_000);
          } else await page.clock.fastForward(scenario === 'providers-restart' ? 601_000 : 11_000);
        }
        await alert.waitFor();
        assert.match(await alert.innerText(), /expired/);
        assert.equal(await otp.count(), 0);
        assert.equal(await page.evaluate(() => !!window.cancelled || !!window.completed), false);
        await page.getByRole('button', { name: 'Start again' }).click();
        if (scenario === 'providers-restart') await retryProviders();
        await ready();
        if (scenario === 'providers-restart') assert.equal(providerLoads, 3);
        assert.equal(await address.inputValue(), email);
        assert.equal(await password.count(), 0);
        assert.equal(posts.length, starts + Number(scenario === 'profile-timeout'));
        if (scenario === 'pending-send' || scenario === 'last-resend') {
          await twice(submit);
          await alert.waitFor();
          assert.equal(starts, scenario === 'pending-send' ? 1 : 2);
          assert.equal(await submit.isDisabled(), true);
          release?.();
        }
        assert.equal(redirects, 0);
      }
      if (rejectedStart) {
        await page.getByRole('alert').waitFor();
        await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled);
        assert.equal(starts, 1);
        if (scenario === 'edit-after-error') {
          activeEmail = otherEmail;
          await address.fill(activeEmail);
        }
        await address.press('Enter');
      }
      if (register && !expires && scenario !== 'lost-start') {
        if (scenario === 'register') {
          const resend = page.getByRole('button', { name: /^Resend/ });
          assert.equal(await resend.isDisabled(), true);
          await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
          await resend.click();
          await page.getByText(/^Resend in/).waitFor();
          assert.equal(starts, 2);
        }
        await protectedDialog.locator('[autocomplete=one-time-code]').fill('527183');
        await submit.click();
        if (scenario === 'expired') {
          await page.getByText('Start again', { exact: true }).click();
          await page.locator('input[type=email]').waitFor();
          assert.equal(submissions, 0);
        } else if (kind === 'register' && scenario !== 'redirect-code') await page.locator('[autocomplete=nickname]').fill('Visitor');
      }
      if (!expires && !['expired', 'redirect-code', 'lost-start'].includes(scenario)) {
        await protectedDialog.locator('input[type=password]').fill('fixture-password');
        if (scenario === 'favorite') await twice(submit);
        else await submit.click();
        if (uncertain) {
          await page.waitForFunction(() => window.completed || document.querySelector('[role=alert]'));
          assert.deepEqual([callbacks, favorites, resolutions], [0, 0, 0]);
          await alert.waitFor();
          assert.equal(await password.count(), 0);
          assert.equal(await address.isDisabled(), true);
          assert.equal(await submit.isDisabled(), true);
          assert.match(await alert.innerText(), /couldn’t confirm the result/);
          assert.equal(await retry.count(), 0);
          await page.getByRole('button', { name: 'Start again' }).click();
          await ready();
          assert.equal(await address.inputValue(), email);
          assert.equal(applied, scenario === 'lost-complete');
          assert.equal(submissions, 1);
          assert.equal(starts, 1);
          assert.equal(resolutions + exchanges + redirects, 0);
          assert.equal(await page.evaluate(() => !!(window.completed || window.replayed || window.actions.length)), false);
        }
        if (['wrong', 'challenge', 'limited'].includes(scenario)) {
          await page.getByRole('alert').waitFor();
          assert.equal(await password.inputValue(), '');
          if (scenario === 'limited') {
            assert.equal(await submit.isDisabled(), true);
            await page.waitForFunction(() => !document.querySelector('button[type=submit]').disabled);
          }
          assert.equal(submissions, 1);
          await password.fill('fixture-password');
          await password.press('Enter');
        }
        if (scenario === 'close') {
          await page.waitForFunction(() => document.querySelector('button[type=submit]').disabled);
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => window.cancelled);
          assert.equal(typeof release, 'function');
          release();
          await page.evaluate(() => window.login());
          await page.locator('input[type=email]').waitFor();
          assert.equal(resolutions, 0);
          assert.equal(await page.evaluate(() => !!window.completed), false);
        }
      }
    }
    if (['redirect-password', 'redirect-code', 'unavailable'].includes(scenario)) {
      await page.getByRole('alert').waitFor();
      assert.equal(redirects, 0);
      assert.equal(resolutions, 0);
      if (scenario === 'unavailable') await page.getByText('Go to sign-in page').click();
    }
    if (scenario === 'missing-id') {
      await page.waitForFunction(() => window.completed || location.pathname.endsWith('/auth/login'));
      await checkOwners();
      assert.deepEqual([callbacks, favorites, redirects], [0, 0, 1]);
    }
    if (disabled || ['missing-id', 'favorite-miss', 'unavailable', 'silent-miss', 'wrong-email', 'resolve-error', 'mismatch', 'changed'].includes(scenario)) {
      await page.waitForURL('**/auth/login?*');
      assert.equal(redirects, 1);
      if (!disabled) assert.equal(submissions, scenario === 'redirect-code' ? 0 : 1);
      if (disabled) {
        assert.equal(posts.length, 0);
        assert.equal(await page.locator('input[type=password]').count(), 0);
      } else if (interaction) {
        const draft = await page.evaluate(() => {
          const stored = window.storageProbe.safeSessionStorage();
          const key = Object.keys(stored).find(key => key.endsWith('.auth.pending-draft.v1'));
          return key ? JSON.parse(stored.getItem(key)) : null;
        });
        assert.equal(Boolean(draft?.autoResume), false);
        assert.equal(favorites, 0);
      } else assert.ok(await page.evaluate(() => JSON.stringify(window.storageProbe.safeSessionStorage()).includes('my draft')));
    } else if (!expires && !uncertain && !['expired', 'close', 'lost-start', 'redirect-password', 'redirect-code'].includes(scenario)) {
      await page.waitForFunction(() => window.completed === 'signed-in');
      assert.equal(await page.locator('textarea').inputValue(), 'my draft');
      assert.equal(await page.evaluate(() => !!window.replayed), false);
      const replay = ['favorite', 'like', 'dislike', 'register', 'set_password'].includes(scenario);
      assert.deepEqual(await page.evaluate(() => window.actions), replay ? ['signed-in'] : []);
      assert.equal(favorites, Number(replay && interaction?.favoriteValue === true));
      assert.equal(reactions, Number(replay && interaction?.action === 'game_reaction'));
      if (switching) {
        assert.equal(starts, 2);
        assert.equal(submissions, scenario === 'switch-after-loss' ? 2 : 1);
      }
      if (scenario === 'switch-after-loss') {
        await page.getByRole('button', { name: 'Favorite', exact: true }).click();
        await page.getByText('Saved', { exact: true }).waitFor();
        assert.equal(favorites, 1);
      }
      if (scenario === 'home-brief') {
        assert.deepEqual(await page.evaluate(() => {
          const draft = window.readDraft();
          return [window.saves, draft?.action, draft?.instruction === 'my draft', !!draft?.autoResume];
        }), [1, 'create_brief', true, false]);
      }
      if (interaction) assert.equal(await page.evaluate(() => !!window.readDraft()), false);
      assert.equal(redirects, 0);
      assert.equal(resolutions, 2);
    }
    if (recoveryCases.includes(scenario)) {
      assert.equal(await page.locator('textarea').inputValue(), 'my draft');
      assert.equal(redirects, 0);
    }
    await checkOwners();
    const leaked = await page.evaluate(pattern => new RegExp(pattern).test(JSON.stringify([
      window.storageProbe.safeSessionStorage(), window.storageProbe.safeLocalStorage(),
    ])), privateValues.source);
    if (scenario === 'beacon') {
      assert.equal(await page.evaluate(() => !!window.beaconExecuted), false);
      assert.deepEqual(await page.evaluate(() => window.violations), [['enforce', 'script-src-elem', 'static.cloudflareinsights.com']]);
    }
    assert.equal(leaked, false);
    assert.equal(redirected, false);
    if (scenario.startsWith('redirect-')) assert.equal(posts.length, 2);
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error(JSON.stringify({ scenario, posts, errors, redirects, resolutions, submissions }), { cause: error });
  } finally {
    release?.();
    await context.close();
  }
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name(), async t => {
    const browser = await engine.launch();
    try {
      for (const scenario of [...recoveryCases, 'missing-id', 'switch-after-loss', 'change-email', 'summary-email', 'summary-missing', 'owner-changed', 'edit-after-error', 'providers-hosted', 'beacon', 'password', 'home-brief', 'start-failed', 'email-only', 'dnt', 'favorite', 'favorite-miss', 'like', 'dislike', 'register', 'set_password', 'expired', 'wrong', 'challenge', 'limited', 'close',
        'unavailable', 'silent-miss', 'wrong-email', 'resolve-error', 'mismatch', 'changed', 'redirect-password', 'redirect-code', ...Object.keys(badOrigins)]) {
        await t.test(scenario, child => run(browser, scenario, ['register', 'wrong', 'limited'].includes(scenario), child));
      }
    } finally {
      await browser.close();
    }
  });
}
