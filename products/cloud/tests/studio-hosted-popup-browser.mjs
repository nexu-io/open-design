// Run with node --test tests/studio-hosted-popup-browser.mjs after installing the Playwright browsers.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { rm } from 'node:fs/promises';
import { GITHUB_EMAIL_UNVERIFIED_MESSAGE } from '../shared/auth-popup.ts';
import { githubEmailFixture } from './studio-github-email-fixture.mjs';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';
import { createMergedSiteTestApp, createMergedSiteTestRuntime } from './cloud/merged-site-harness.ts';

const studio = 'https://studio.example.test';
const api = 'https://accounts.example.test';
const gateway = 'gateway.example.test';
const runtime = await createMergedSiteTestRuntime();
after(() => rm(runtime, { recursive: true, force: true }));
const config = {
  APP_MERGED_SITE_ORIGIN: studio, APP_MERGED_SITE_GATEWAY_HOST: gateway, TRUST_PROXY_HOPS: '1',
  APP_MERGED_SITE_PASSTHROUGH: 'true', PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
  STUDIO_HOSTED_POPUP_ORIGIN: studio, STUDIO_CSP_ENFORCE_ORIGIN: studio, OPENDESIGN_API_URL: api, OIDC_ISSUER: api + '/oauth',
};
const app = createMergedSiteTestApp(runtime, config);
const email = 'visitor@example.test';
const privateValues = /unused-response-field/;
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client';
      import { EntitlementPromoModal } from './studio/src/motion/EntitlementPromoModal';
      import { requestInteractionSignIn } from './studio/src/motion/game/gameAuthPrompt';
      import { readStorage } from './studio/src/gameHostBoundary/storage';
      import { SA_GUEST_SEND_DRAFT_KEY, saveAuthPendingDraft } from './studio/src/motion/authRecoveryStore';
      import { startAccountLogin } from './studio/src/motion/accountLogin';
      import { clearMatchingGuestSendDraft, saveGuestSendDraft } from './studio/src/super-agent/useGuestSendDraft';
      import { openEntitlementModal, subscribeEntitlementModal } from './studio/src/motion/entitlementModalBus';
      import { startOdSilentSignInIfEligible } from './studio/src/motion/odSilentSignIn';
      import { getHostedAccountState } from './studio/src/motion/AccountSettings';
      import { setCachedCloudDisklessMode } from './studio/src/utils/cloudRuntime';
      setCachedCloudDisklessMode(true);
      const root = createRoot(document.querySelector('main'));
      const interaction = window.interaction;
      window.replays = [];
      const send = document.querySelector('#send');
      subscribeEntitlementModal(request => root.render(<EntitlementPromoModal entryId="fixture" {...request} open
        onClose={() => { root.render(null); window.cancelled = true; }}
        onBeforeAuthRedirect={request.onBeforeAuthRedirect ?? (() => sessionStorage.setItem('saved', 'once'))}
        pendingRedirectDraft={send ? undefined : request.pendingRedirectDraft ?? { action: 'create_game', instruction: 'my draft' }}
        onAuthSuccess={request.onAuthSuccess ?? (() => { window.replayed = true; })}
        onCompleted={() => { window.completed = getHostedAccountState(); root.render(null); }} />));
      window.auto = startOdSilentSignInIfEligible;
      if (send) {
        window.sent = [];
        window.savedDraft = () => JSON.parse(readStorage('session', SA_GUEST_SEND_DRAFT_KEY));
        send.onclick = () => {
          const text = document.querySelector('textarea').value;
          const snapshot = JSON.stringify({ text, autoSend: true, savedAt: Date.now(), idempotencyKey: 'fixture' });
          const save = () => saveGuestSendDraft(true, snapshot);
          save();
          openEntitlementModal({
            mode: 'guest', hookId: 'studio_generate', entryId: 'fixture',
            attribution: { studioId: 'design', workType: 'design' }, onBeforeAuthRedirect: save,
            onAuthSuccess: () => {
              window.sent.push([text, getHostedAccountState()]);
              clearMatchingGuestSendDraft(snapshot);
            },
          });
        };
      } else if (interaction) {
        if (interaction === 'favorite-draft') saveAuthPendingDraft({ action: 'create_game', instruction: 'existing text', autoResume: true });
        requestInteractionSignIn({
          gameId: 'sample', ...(interaction.startsWith('favorite') ? { action: 'game_favorite', favoriteValue: true }
            : { action: 'game_reaction', reactionValue: interaction === 'like' ? 1 : -1 }),
          onAuthSuccess: () => window.replays.push([interaction, getHostedAccountState()]),
        });
      } else startAccountLogin({ hookId: 'studio_generate', entryId: 'fixture', studioId: 'design', workType: 'design' });
    `,
  },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', banner: { js: 'const emptyGlob = () => ({});' }, outfile: 'application.js', loader: { '.css': 'empty', '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': 'emptyGlob' },
  plugins: [{
    name: 'english-only',
    setup(plugin) {
      plugin.onResolve({ filter: /^virtual:openmotion-i18n/ }, args => ({ path: args.path, namespace: 'english' }));
      plugin.onLoad({ filter: /.*/, namespace: 'english' }, () => ({
        contents: 'export const knownMessageDeltas = [], legacyZhReverse = {}; export default {}',
      }));
      // Vite resolves the game catalog URL. This fixture never opens a game.
      plugin.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'asset-url' }));
      plugin.onLoad({ filter: /.*/, namespace: 'asset-url' }, () => ({ contents: 'export default ""' }));
    },
  }],
});

const providerOrigins = { google: 'https://accounts.google.com', github: 'https://github.com', apple: 'https://appleid.apple.com' };
async function run(browser, scenario) {
  const recovery = scenario.startsWith('github-unverified') ? githubEmailFixture(runtime, config, email) : null;
  const sendDraft = scenario.startsWith('github-unverified-send');
  const changeEmail = scenario === 'github-unverified-send-change-email';
  const flowId = 'fixture'.padEnd(43, 'x');
  let verified = false, registered = false;
  const mobile = scenario === 'mobile';
  const interaction = ['favorite', 'like', 'dislike', 'favorite-blocked', 'favorite-draft'].includes(scenario);
  const blocked = ['blocked', 'favorite-blocked', 'favorite-draft'].includes(scenario);
  const release = Promise.withResolvers();
  const context = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browser.browserType() !== firefox }
    : { viewport: { width: 720, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  // WebKit's interception API rejects synthetic 302s. Model Fetch's redirect rejection
  // only when the client explicitly requested it, otherwise the normal stub succeeds.
  if (interaction) await page.addInitScript(value => { window.interaction = value; }, scenario);
  const simulateRedirect = scenario.endsWith('-redirect') && browser.browserType() === webkit;
  let redirectMode;
  if (scenario.endsWith('-redirect')) await page.exposeFunction('observeRedirect', mode => { redirectMode = mode; });
  if (scenario.endsWith('-redirect')) await page.addInitScript(({ endpoint, simulateRedirect }) => {
    const send = window.fetch;
    window.fetch = async (url, init) => {
      if (String(url).split('?')[0].endsWith(endpoint)) {
        const mode = new Request(url, init).redirect;
        await window.observeRedirect(mode);
        if (simulateRedirect && mode === 'error') return Promise.reject(new TypeError('Redirect refused'));
      }
      return send(url, init);
    };
  }, { endpoint: scenario === 'summary-redirect' ? '/account/summary' : '/sign-in/social', simulateRedirect });
  const errors = [], requests = [];
  if (scenario === 'dnt') await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
  let decline = { cancel: 'access_denied', 'provider-failure': 'failed', 'cancel-old': 'user_cancelled_authorize' }[scenario];
  let provider = recovery ? 'github' : { 'provider-failure': 'github', 'cancel-old': 'apple' }[scenario] ??
    (Object.hasOwn(providerOrigins, scenario) ? scenario : 'google');
  let redirects = 0, callback, errorCallback, ready = false, resolutions = 0, exchanges = 0, dismissals = 0;
  page.on('pageerror', error => errors.push(error.name));
  page.on('console', event => { if (privateValues.test(event.text())) errors.push('Private console output'); });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/studio\//, '/');
    const html = body => route.fulfill({ contentType: 'text/html', body });
    if (privateValues.test(url.href + request.postData())) errors.push('Unexpected data');
    if (url.origin === studio) {
      if (path === '/agent') return html(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="od-public-base" content="/studio" data-origin="${studio}" data-api="/studio" data-auth="/studio" data-assets="/studio">
        <meta name="auth-fixture" data-hosted-popup-issuer="${api}" ${scenario === 'off' ? '' : 'data-hosted-popup-origin="' + api + '"'}>
        <textarea>my draft</textarea>${sendDraft ? '<button id="send">Send</button>' : ''}<main></main><script type="module" src="/app.js"></script>`);
      if (path.endsWith('/tracking')) return route.fulfill({ json: {} });
      if (path === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
      if (recovery && path.startsWith('/auth/')) {
        if (path === '/auth/login' && !url.searchParams.has('popup')) {
          if (url.searchParams.get('prompt') !== 'none') {
            redirects++;
            return html('Hosted login');
          }
          exchanges++;
        }
        return recovery.respond(route, url, context);
      }
      if (path.startsWith('/auth/popup-error/')) {
        dismissals++;
        const response = await app.request(url.pathname + url.search, { headers: { host: gateway, 'x-od-public-origin': studio } });
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
      }
      if (path === '/auth/login') {
        if (url.searchParams.has('popup')) {
          ready = true;
          return html(`<script>
            const result = { type: 'om:auth-popup-result', attemptId: ${JSON.stringify(url.searchParams.get('popup_id'))}, status: 'success', ts: Date.now() };
            if (${scenario === 'github'}) {
              window.opener = null;
              localStorage.setItem('om_auth_popup_signal_v1', JSON.stringify(result));
            } else if (${scenario === 'apple'}) {
              window.opener = null;
              new BroadcastChannel('om_auth_popup_v1').postMessage(result);
            } else if (${scenario !== 'refocus'}) opener?.postMessage(result, location.origin);
            window.close();
          </script>`);
        }
        if (url.searchParams.get('prompt') === 'none') {
          exchanges++;
          const landing = '/studio' + url.searchParams.get('returnTo') + (scenario === 'silent-miss' ? '&od_sso=miss' : '');
          return html(`<script>history.replaceState(null, '', ${JSON.stringify(landing)})</script>`);
        }
        if (!interaction && (url.searchParams.get('studio') !== 'design' || url.searchParams.get('work_type') !== 'design' ||
            url.searchParams.get('entry_id') !== 'fixture')) errors.push('Lost fallback attribution');
        redirects++;
        return html('Hosted login');
      }
      if (path === '/auth/session') return route.fulfill({ json: {
        authenticated: scenario === 'cancel-old', popupReady: ready && request.headers()['x-studio-popup-id'] === callback?.searchParams.get('popup_id'),
      } });
      if (path.endsWith('/account/summary') && scenario === 'summary-redirect' && !simulateRedirect) {
        return route.fulfill({ status: 302, headers: { location: studio + '/unexpected-summary' } });
      }
      if (path.endsWith('/account/summary')) return route.fulfill({ json: {
        authenticated: true, user: { id: 'studio-id', appUserId: scenario === 'mismatch' ? 'other' : 'account-id', email },
      } });
    }
    if (recovery && url.origin === 'https://challenges.cloudflare.com') {
      return route.fulfill({ contentType: 'text/javascript', body: `
        window.turnstile = { render(el, options) { options.callback('fixture'); return 'widget'; }, remove() {} };` });
    }
    if (scenario === 'challenge-offline' && url.origin === 'https://challenges.cloudflare.com') return route.abort();
    if (url.origin === providerOrigins[provider]) {
      if (scenario === 'closed' || scenario === 'refocus') return html('<script>window.close()</script>');
      if (scenario === 'slow' || scenario === 'another-tab') return html('Waiting');
      if (decline && !errorCallback) return html('Provider sign-in ended');
      const target = decline ? errorCallback : callback;
      if (decline) target.searchParams.set('error', decline);
      return route.fulfill({
        contentType: 'text/html',
        headers: provider === 'apple' ? { 'cross-origin-opener-policy': 'same-origin' } : {},
        body: `<script>location.replace(${JSON.stringify(target.href)})</script>`,
      });
    }
    if (url.origin === api) {
      if (recovery && path === '/oauth/authorize' && registered) {
        return html(`<script>location.replace(${JSON.stringify(recovery.authorize(url))})</script>`);
      }
      const headers = { 'access-control-allow-origin': studio, 'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const json = (data, status = 200) => route.fulfill({ headers, json: data, status });
      requests.push(path);
      if (path.endsWith('/providers')) return json({
        providers: ['email','google','github','apple'],
        turnstile: recovery || scenario === 'challenge-offline' ? { enabled: true, siteKey: 'test' } : undefined,
      });
      if (path.endsWith('/sign-in/social')) {
        const input = request.postDataJSON();
        callback = new URL(input.callbackURL);
        errorCallback = input.errorCallbackURL && new URL(input.errorCallbackURL);
        if (errorCallback?.href !== studio + '/studio/auth/popup-error/' + callback.searchParams.get('popup_id')) errors.push('Invalid error target');
        if (scenario === 'dnt') {
          if (url.search !== '?surface=cloud_web' || callback.searchParams.get('tracking') !== 'off') errors.push('Unexpected attribution');
        } else if (url.searchParams.get('surface') !== 'cloud_web' ||
          url.searchParams.get('hook_id') !== 'onboarding_signin' || url.searchParams.get('entry_id') !== 'fixture' ||
          url.searchParams.get('studio') !== (interaction ? 'game' : 'design') ||
          (!interaction && [url, callback].some(target => target.searchParams.get('work_type') !== 'design' ||
            target.searchParams.get('studio') !== 'design' || target.searchParams.get('entry_id') !== 'fixture')) || !/^[a-f0-9-]{36}$/.test(url.searchParams.get('attempt_id') ?? '')) {
          errors.push('Missing attribution');
        }
        if (['popup_id', 'returnTo', 'prompt', 'popup'].some(key => url.searchParams.has(key))) errors.push('Unexpected navigation fields');
        if (input.provider !== provider || callback.origin !== studio || callback.pathname !== '/studio/auth/login' ||
            callback.searchParams.get('prompt') !== 'none' || !callback.searchParams.get('popup_id')) errors.push('Invalid handoff');
        if (scenario === 'unavailable') return json({}, 503);
        if (scenario === 'service-redirect' && !simulateRedirect) return route.fulfill({
          status: 302, headers: { ...headers, location: 'https://untrusted.example.test/redirect' },
        });
        return json({ url: (scenario === 'wrong-origin' ? 'https://untrusted.example.test' : providerOrigins[provider]) + '/authorize',
          token: 'unused-response-field' });
      }
      if (recovery && path.includes('/auth/email-flow/')) {
        const body = request.postDataJSON();
        if (changeEmail && path.endsWith('/start') && body.email === 'first@example.test') {
          return json({ kind: 'password' });
        }
        if (path.endsWith('/start') && body.email === email) {
          if (scenario === 'github-unverified-after-error') return json({ code: 'EMAIL_DELIVERY_REJECTED' }, 400);
          return json({ kind: 'register', stage: 'verify', email, flowId });
        }
        if (path.endsWith('/verify') && body.flowId === flowId && body.otp === '527183') {
          verified = true;
          return json({ stage: 'profile', kind: 'register', needsName: true, email });
        }
        if (path.endsWith('/complete') && verified && body.flowId === flowId && body.name === 'Visitor' && body.password) {
          registered = true;
          return json({});
        }
        return json({}, 400);
      }
      if (path.endsWith('/account/resolve')) {
        if (recovery && !registered) return json({ current: null, signInHint: 'github_email_unverified' });
        resolutions++;
        if (scenario === 'refocus' && resolutions === 1) await release.promise;
        if (decline && scenario !== 'cancel-old') return json({ current: null });
        return json({ current: { appUserId: 'account-id', email, sessionId: scenario === 'changed' ? String(resolutions) : 'same' } });
      }
    }
    errors.push('Unexpected request ' + path);
    return route.abort();
  });
  try {
    if (scenario === 'slow') await page.clock.install();
    await page.goto(studio + '/studio/agent');
    if (sendDraft) await page.getByRole('button', { name: 'Send' }).click();
    if (scenario !== 'off') {
      const button = page.locator('[data-auth-provider=' + provider + ']');
      await button.waitFor();
      if (scenario === 'challenge-offline') {
        await page.getByRole('alert').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Retry' }).isEnabled(), true);
        assert.equal(redirects, 0);
      }
      assert.equal(await page.locator('input[type=password]').count(), 0);
      assert.equal(await page.evaluate(() => window.auto()), null);
      if (blocked) await page.evaluate(() => { window.open = () => null; });
      const address = page.locator('input[type=email]');
      const submit = page.locator('button[type=submit]');
      const alert = page.getByRole('alert');
      if (scenario === 'github-unverified-after-error') {
        await address.fill(email);
        await submit.click();
        await alert.waitFor();
        assert.equal(await alert.innerText(), 'Could not send the verification email. Try another address.');
      }
      const popupOpened = scenario === 'another-tab' || decline ? page.waitForEvent('popup') : null;
      if (mobile) await button.tap();
      else await button.click();
      if (recovery) {
        await alert.filter({ hasText: GITHUB_EMAIL_UNVERIFIED_MESSAGE }).waitFor();
        assert.equal(await alert.innerText(), GITHUB_EMAIL_UNVERIFIED_MESSAGE);
        const session = async () => {
          const probe = await context.newPage();
          const response = await probe.goto(studio + '/studio/auth/session');
          assert.equal(response.status(), 200);
          const { authenticated } = await response.json();
          await probe.close();
          return authenticated;
        };
        assert.equal(await session(), false);
        assert.equal((await context.cookies()).some(cookie => cookie.name === 'om_oidc_tx'), false);
        assert.deepEqual(errors, []);
        if (scenario === 'github-unverified-after-error') return;
        if (sendDraft) {
          assert.deepEqual(await page.evaluate(() => window.sent), []);
          const draft = await page.evaluate(() => window.savedDraft());
          assert.equal(draft.text, 'my draft');
          assert.equal(draft.autoSend, true);
        }
        if (changeEmail) {
          await address.fill('first@example.test');
          await submit.click();
          await page.getByRole('button', { name: 'Start again', exact: true }).click();
        }
        await address.fill(email);
        await submit.click();
        await page.locator('[autocomplete=one-time-code]').fill('527183');
        await submit.click();
        await page.locator('[autocomplete=nickname]').fill('Visitor');
        await page.locator('input[type=password]').fill('fixture-password');
        await submit.click();
        await page.waitForFunction(() => window.completed || location.pathname.endsWith('/auth/login'));
        assert.equal(redirects, 0);
        assert.equal(await session(), true);
        assert.equal(page.url(), studio + '/studio/agent');
        assert.equal(await page.locator('dialog[open]').count(), 0);
        if (sendDraft) {
          assert.deepEqual(await page.evaluate(() => window.sent), changeEmail ? [] : [['my draft', 'signed-in']]);
          const draft = await page.evaluate(() => window.savedDraft());
          if (changeEmail) {
            assert.equal(draft.text, 'my draft');
            assert.equal(draft.autoSend, false);
          } else assert.equal(draft, null);
        }
      }
      if (decline) {
        const popup = await popupOpened;
        if (!popup.isClosed()) await popup.waitForEvent('close', { timeout: 6000 });
        await button.waitFor();
        assert.equal(dismissals, 1);
        assert.equal(await button.isEnabled(), true);
        assert.equal(await page.locator('textarea').inputValue(), 'my draft');
        assert.equal(await page.evaluate(() => !!(window.completed || window.replayed)), false);
        assert.deepEqual([ready, redirects, resolutions, exchanges], [false, 0, 0, 0]);
        assert.deepEqual(errors, []);
        const alert = page.getByRole('alert');
        if (scenario !== 'provider-failure') {
          assert.equal(await alert.count(), 0);
          return;
        }
        await alert.waitFor();
        assert.equal(await alert.innerText(), 'Sign-in failed. Choose another sign-in method or try again.');
        decline = undefined;
        provider = 'google';
        await page.locator('[data-auth-provider=google]').click();
        await alert.waitFor({ state: 'detached' });
      }
      if (scenario === 'another-tab') {
        const popup = await popupOpened;
        assert.ok(popup);
        await popup.waitForURL('**/authorize');
        const next = await context.newPage();
        await next.goto(studio + '/studio/agent');
        await next.locator('[data-auth-provider=google]').waitFor();
        await page.waitForFunction(() => window.cancelled);
        assert.equal(await page.locator('textarea').inputValue(), 'my draft');
        assert.equal(redirects, 0);
        assert.equal(exchanges, 0);
        assert.deepEqual(errors, []);
        return;
      }
      if (scenario === 'slow') {
        await page.clock.fastForward(9 * 60_000);
      } else if (scenario === 'closed' || scenario === 'refocus') {
        await button.waitFor();
        assert.equal(redirects, 0);
        assert.equal(exchanges, 0);
        if (scenario === 'closed') {
          assert.equal(await page.getByRole('alert').count(), 0);
          assert.equal(await page.locator('textarea').inputValue(), 'my draft');
          assert.deepEqual(errors, []);
          return;
        }
        ready = true;
        const resolving = page.waitForRequest('**/account/resolve');
        await page.dispatchEvent('body', 'focus', { bubbles: true });
        await resolving;
        await page.locator('dialog [role=status]').waitFor({ timeout: 2000 });
        assert.equal(await page.locator('[data-auth-provider]').count(), 0);
        release.resolve();
      }
    }
    if (blocked || ['off', 'summary-redirect', 'unavailable', 'silent-miss', 'mismatch', 'changed', 'wrong-origin', 'service-redirect', 'slow'].includes(scenario)) {
      await page.waitForURL('**/auth/login?*');
      assert.equal(redirects, 1);
      const stored = await page.evaluate('JSON.stringify(sessionStorage)');
      if (scenario.endsWith('-redirect')) assert.equal(redirectMode, 'error');
      if (scenario === 'off') assert.deepEqual(requests, []);
      else if (interaction) {
        const pending = Object.entries(JSON.parse(stored)).find(([key]) => key.endsWith('.auth.pending-draft.v1'));
        const draft = JSON.parse(pending?.[1] ?? 'null');
        if (scenario === 'favorite-draft') {
          assert.equal(draft?.instruction, 'existing text');
          assert.equal(draft.autoResume, false);
        } else {
          assert.equal(draft?.action, 'game_favorite');
          assert.equal(draft.favoriteValue, true);
          assert.equal(draft.gameId, 'sample');
          assert.equal(draft.autoResume, true);
        }
      } else {
        assert.match(stored, /my draft/);
        assert.match(stored, /saved/);
        assert.doesNotMatch(stored, /autoResume\\":true/);
      }
    } else {
      await page.waitForFunction(() => window.completed === 'signed-in');
      assert.equal(await page.locator('textarea').inputValue(), 'my draft');
      assert.equal(await page.evaluate(() => !!window.replayed), false);
      assert.deepEqual(await page.evaluate(() => window.replays), interaction ? [[scenario, 'signed-in']] : []);
      assert.equal(redirects, 0);
      assert.equal(resolutions, 2);
      assert.equal(exchanges, 1);
    }
    assert.doesNotMatch(await page.evaluate('JSON.stringify([sessionStorage, localStorage])'), privateValues);
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error(JSON.stringify({ scenario, requests, errors, redirects, exchanges }), { cause: error });
  } finally {
    release.resolve();
    await context.close();
  }
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name(), async t => {
    const browser = await engine.launch();
    try {
      for (const scenario of ['github-unverified-after-error', 'github-unverified-email-code',
        'github-unverified-send', 'github-unverified-send-change-email', 'challenge-offline', 'favorite', 'like', 'dislike', 'favorite-blocked', 'favorite-draft', 'summary-redirect',
        'cancel', 'provider-failure', 'cancel-old', 'dnt', 'google', 'github', 'apple', 'mobile', 'blocked', 'closed', 'refocus', 'slow',
        'silent-miss', 'unavailable', 'mismatch', 'changed', 'wrong-origin', 'service-redirect', 'another-tab', 'off']) {
        await t.test(scenario, () => run(browser, scenario));
      }
    } finally {
      await browser.close();
    }
  });
}
