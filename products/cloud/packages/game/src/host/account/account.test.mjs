import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountGatewayRequest, currentReturnToPath, matchesAuthReturnPath, reportAuthFailure } from './index.ts';
import { getCloudAuthHint, isKnownCloudGuest, readHostedAccountSummary } from './runtime.ts';
import { requestInteractionSignIn, resumeGameInteraction } from './prompt.ts';
import { openEntitlementModal } from '../billing/upgrade.ts';
import { mount, ok, settle, signedIn, unsupported } from './fixture.mjs';

test('the shell session cannot establish the hosted landing draft owner', async t => {
  const { host, state } = await mount(t, signedIn());
  const reads = host.session.getAccount.mock.callCount();
  for (const guest of [false, true]) {
    assert.deepEqual(await readHostedAccountSummary(false, false, guest), {
      state: 'unavailable', consoleUrl: host.basePath,
    });
  }
  assert.equal(host.session.getAccount.mock.callCount(), reads);
  assert.deepEqual(state.calls, []);
});

test('gateway reads, sign-in, cancellation and auth failure stay inside the shell', async t => {
  const { state, account } = await mount(t);
  assert.equal(account.diskless(), true);
  assert.equal(account.owner(), null);
  assert.ok(isKnownCloudGuest());
  assert.equal((await accountGatewayRequest('settings/account')).state, 'signed-out');
  const attribution = { hookId: 'game_publish_signin', entryId: 'entry' };
  const started = await accountGatewayRequest('settings/account/login', 'POST', attribution);
  assert.equal(started.state, 'authorizing');
  assert.equal(account.read().state, 'authorizing');
  const returnTo = '/studios/game/play?game=a#details';
  assert.equal(currentReturnToPath(), returnTo);
  assert.ok(matchesAuthReturnPath('/studios/game/play?game=a&auth_cancelled=1#details'));
  assert.ok(!matchesAuthReturnPath('https://other.invalid' + returnTo));
  assert.deepEqual(state.calls, [['login', { ...attribution, mode: 'account', returnTo }]]);
  await accountGatewayRequest('settings/account/cancel', 'POST');
  assert.equal(account.read().state, 'signed-out');
  assert.equal(await reportAuthFailure({ status: 401, code: 'auth_required' }), true);
  assert.deepEqual(state.calls.at(-1), ['failure', { status: 401, code: 'auth_required', returnTo }]);
  await assert.rejects(accountGatewayRequest('settings/account/logout', 'POST'), /Unsupported/);
});

test('sign-in allows the full device window and expiry does not cancel the shell intent', async t => {
  const { account, state } = await mount(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const intent = { action: 'game_favorite', idempotencyKey: 'game:expiry', returnTo: currentReturnToPath() };
  const cancelled = t.mock.fn();
  const resumed = t.mock.fn();
  await account.login({ hookId: 'header_signin', intent, onAuthCancel: cancelled, onAuthSuccess: resumed });
  t.mock.timers.tick(16 * 60_000 - 1);
  assert.equal(account.read().state, 'authorizing');
  t.mock.timers.tick(1);
  await settle();
  assert.equal(account.read().state, 'signed-out');
  assert.equal(cancelled.mock.callCount(), 0);
  assert.deepEqual(state.intent, intent);
  await account.login({ hookId: 'header_signin', onAuthSuccess: resumed });
  state.change(signedIn());
  await settle();
  assert.equal(resumed.mock.callCount(), 1);
});

test('failed or declined login cancels the draft, and unavailable sessions never grant access', async t => {
  const { host, state, account } = await mount(t);
  const seen = [];
  for (const response of [unsupported, ok({ started: false })]) {
    host.chrome.requestSignIn = async () => response;
    openEntitlementModal({
      hookId: 'studio_generate', mode: 'guest',
      onBeforeAuthRedirect: () => seen.push('save'),
      onAuthCancel: () => seen.push('cancel'),
      onAuthSuccess: () => assert.fail(),
    });
    await settle();
    assert.equal(account.read().state, 'signed-out');
  }
  assert.deepEqual(seen, ['save', 'cancel', 'save', 'cancel']);
  assert.deepEqual(state.problems, ['sign-in', 'sign-in']);
  host.session.getAccount = async () => unsupported;
  assert.equal((await account.refresh()).state, 'unavailable');
  state.change({ state: 'future-state' });
  assert.equal(getCloudAuthHint(), 'unknown');
  assert.equal(account.owner(), null);
});

test('a reaction resumes once after the new owner is visible, and preserves unrelated intents', async t => {
  const { state, account } = await mount(t);
  const seen = [];
  const off = account.subscribe(() => seen.push('change'));
  const interaction = {
    action: 'game_reaction', gameId: 'abc', reactionValue: 0, gameSource: 'community',
    onAuthSuccess: () => seen.push(getCloudAuthHint()),
  };
  assert.ok(requestInteractionSignIn(interaction));
  await settle();
  const { savedAt, ...data } = state.intent.data;
  assert.ok(Number.isFinite(savedAt));
  assert.deepEqual(data, { gameId: 'abc', reactionValue: 0, gameSource: 'community' });
  state.change(signedIn());
  state.change(signedIn());
  await settle();
  assert.equal(state.intent, null);
  assert.equal(seen[0], 'change');
  assert.equal(seen.filter(item => item === 'authenticated').length, 1);
  off();
  state.change({ state: 'signed-out' });
  assert.ok(requestInteractionSignIn(interaction));
  await settle();
  state.intent = { action: 'another-product', returnTo: '/', idempotencyKey: 'unrelated' };
  await account.cancel();
  assert.equal(state.intent.action, 'another-product');
});

test('workspace rotation invalidates old account reads and subscriptions, including on remount', async t => {
  const { host, account, state, abort } = await mount(t, signedIn());
  const before = account.owner();
  const stale = Promise.withResolvers();
  host.session.getAccount = () => stale.promise;
  const read = account.refresh(true);
  const oldListener = state.listeners.get('accountChanged');
  state.change(signedIn('second'));
  assert.notEqual(before, account.owner());
  stale.resolve(ok({ state: 'signed-out' }));
  await assert.rejects(read, /changed/);
  abort();
  abort();
  assert.equal(state.listeners.size, 0);
  const next = await mount(t);
  oldListener(signedIn('third'));
  assert.equal(account.owner(), null);
  assert.equal(account.read().user, undefined);
  assert.equal(next.account.owner(), null);
});

test('a sign-in event overtaking the login result cannot also complete via the POST result', async t => {
  const { host, account, state } = await mount(t);
  host.chrome.requestSignIn = async () => {
    state.change(signedIn());
    return ok({ started: true });
  };
  const next = await accountGatewayRequest('settings/account/login', 'POST');
  assert.equal(next.state, 'authorizing');
  assert.equal(account.read().state, 'signed-in');
});

test('the handoff lifetime survives guest sign-in and expires on account rotation and disposal', async t => {
  const { account, state, abort } = await mount(t);
  const first = account.lifetime();
  await account.login({ hookId: 'studio_generate' });
  state.change(signedIn());
  await settle();
  assert.equal(account.lifetime(), first);
  assert.ok(!first.aborted);
  state.change(signedIn('second'));
  assert.ok(first.aborted);
  const second = account.lifetime();
  assert.ok(!second.aborted);
  abort();
  assert.ok(second.aborted);
});

test('legacy refresh notifications do not invalidate account-scoped storage', async t => {
  const { subscribeAccountChanged, notifyAccountChanged } = await import('./boundary.ts');
  const { account, state } = await mount(t, signedIn());
  let changes = 0;
  let invalidations = 0;
  const off = subscribeAccountChanged(() => changes++);
  account.subscribe(() => invalidations++);
  notifyAccountChanged();
  assert.equal(changes, 1);
  assert.equal(invalidations, 0);
  off();
  state.change(signedIn('second'));
  assert.equal(changes, 1);
  assert.equal(invalidations, 1);
});

test('redirect replay is single-use and rejects foreign, stale, mismatched and cancelled intents', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const guest = await mount(t);
  requestInteractionSignIn({ action: 'game_favorite', gameId: 'game', favoriteValue: false, onAuthSuccess: () => assert.fail() });
  await settle();
  const intent = guest.state.intent;
  guest.abort();
  const calls = [];
  const api = { favorite: (...args) => calls.push(args), react: () => assert.fail() };
  for (const variant of ['foreign', 'expired', 'route', 'cancelled', 'valid']) {
    const { host, state, abort } = await mount(t, signedIn());
    state.intent = structuredClone(intent);
    if (variant === 'foreign') state.intent.idempotencyKey = 'other:1';
    if (variant === 'expired') state.intent.data.savedAt = Date.now() - 16 * 60_000 - 1;
    if (variant === 'valid') state.intent.data.savedAt = Date.now() - 16 * 60_000;
    if (variant === 'route') state.intent.returnTo = '/studios/game/different';
    if (variant === 'cancelled') host.route.current = () => new URL('https://app.invalid/studios/game/play?game=a&auth_cancelled=1#details');
    assert.deepEqual(await Promise.all([resumeGameInteraction(api), resumeGameInteraction(api)]), [variant === 'valid', false]);
    assert.equal(state.intent !== null, variant === 'foreign');
    abort();
  }
  assert.deepEqual(calls, [['game', false, undefined, { suppressAuthRecovery: true }]]);
});

test('a reaction survives a redirect beyond five minutes within the sign-in window', async t => {
  const { state } = await mount(t, signedIn());
  state.intent = {
    action: 'game_reaction', idempotencyKey: 'game:reaction', returnTo: currentReturnToPath(),
    data: { gameId: 'game', reactionValue: 1, savedAt: Date.now() - 15 * 60_000 },
  };
  const react = t.mock.fn();
  assert.equal(await resumeGameInteraction({ react, favorite: () => assert.fail() }), true);
  assert.deepEqual(react.mock.calls[0].arguments, ['game', 1, undefined, { suppressAuthRecovery: true }]);
  assert.equal(state.intent, null);
});

test('a cancelled or denied sign-in cannot resume a reaction from an early account event', async t => {
  for (const cancel of [true, false]) {
    const { host, account, state, abort } = await mount(t);
    const decision = Promise.withResolvers();
    host.chrome.requestSignIn = () => decision.promise;
    let resumed = 0;
    let cancelled = 0;
    const scope = account.lifetime();
    const request = account.login({
      hookId: 'header_signin', onAuthSuccess: () => resumed++, onAuthCancel: () => cancelled++,
    });
    state.change(signedIn());
    await settle();
    assert.equal(account.read().state, 'authorizing');
    if (cancel) await account.cancel();
    decision.resolve(ok({ started: cancel }));
    await assert.rejects(request, cancel ? /cancelled/ : /start sign-in/);
    assert.equal(resumed, 0);
    assert.equal(cancelled, 1);
    assert.equal(scope.aborted, true);
    assert.equal(account.read().state, 'signed-in');
    abort();
  }
});

test('redirect waits for a queued guest draft and the next mount can restore it', async t => {
  const { host, state, abort } = await mount(t);
  const writes = Promise.withResolvers();
  const persisted = new Map();
  let queued;
  host.storage.write = (area, key, value) => { queued = [area, key, value]; };
  host.storage.flush = async () => {
    const [area, key, value] = queued;
    await writes.promise;
    persisted.set(area + ':' + key, value);
  };
  openEntitlementModal({
    mode: 'guest', hookId: 'studio_generate',
    onBeforeAuthRedirect: () => host.storage.write('session', 'draft', 'game prompt'),
  });
  await settle();
  assert.deepEqual(state.calls, []);
  writes.resolve();
  await settle();
  assert.equal(state.calls[0][0], 'login');
  abort();
  const returned = await mount(t, signedIn());
  returned.host.storage.read = (area, key) => persisted.get(area + ':' + key);
  assert.equal(returned.host.storage.read('session', 'draft'), 'game prompt');
});

test('a failed flush, cancellation or disposal while flushing prevents sign-in', async t => {
  for (const stop of ['failure', 'cancel', 'unmount']) {
    const { host, state, account, abort } = await mount(t);
    const writes = Promise.withResolvers();
    host.storage.flush = () => writes.promise;
    const start = accountGatewayRequest('settings/account/login', 'POST');
    if (stop === 'cancel') await account.cancel();
    if (stop === 'unmount') abort();
    if (stop === 'failure') writes.reject(new Error('Quota exceeded'));
    else writes.resolve();
    await assert.rejects(start, /Quota exceeded|cancelled|aborted/);
    assert.deepEqual(state.calls, []);
    abort();
  }
});

test('hosted web publishing and embedded auth renewal send sign-in through chrome and report refusal', async t => {
  const { startHostedAuthRenewal, startPublishSignIn } = await import('./boundary.ts');
  const { isCloudWebMode } = await import('../billing/upgrade.ts');
  const { host, state, account } = await mount(t);
  assert.ok(isCloudWebMode());
  const source = { hookId: 'game_publish_signin', entryId: 'entry', studio: 'game', workType: 'game' };
  startPublishSignIn(source);
  await settle();
  assert.deepEqual(state.calls, [['login', {
    mode: 'account', hookId: source.hookId, entryId: source.entryId, returnTo: currentReturnToPath(),
  }]]);
  await account.cancel();
  state.calls.length = 0;
  startHostedAuthRenewal({ entryType: 'tv' });
  await settle();
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0][0], 'login');
  assert.equal(state.calls[0][1].mode, 'account');
  assert.equal(state.calls[0][1].hookId, 'session_expired_401');
  assert.equal(state.calls[0][1].returnTo, currentReturnToPath());
  await account.cancel();
  host.chrome.requestSignIn = async () => ok({ started: false });
  startPublishSignIn(source);
  await settle();
  assert.deepEqual(state.problems, ['sign-in']);
  assert.equal(account.read().state, 'signed-out');
});

test('polls and upgrade clicks wait for initial billing even if the intent or continuation fails', async t => {
  for (const failure of ['intent', 'continuation']) {
    const { host, account, state, abort } = await mount(t);
    const billing = Promise.withResolvers();
    let reads = 0;
    host.billing.getSummary = () => { reads++; return billing.promise; };
    if (failure === 'intent') host.session.clearPendingIntent = async () => unsupported;
    await account.login({
      intent: { action: 'game_reaction', returnTo: currentReturnToPath(), idempotencyKey: 'game:key' },
      onAuthSuccess() {
        if (failure === 'continuation') throw new Error('Could not resume');
      },
    });
    state.change(signedIn());
    assert.equal(account.read().billingUnavailable, undefined);
    let polled = false;
    const poll = account.refresh().then(snapshot => { polled = true; return snapshot; });
    const open = account.billing.open({ mode: 'upgrade', hookId: 'studio_free_gate' });
    await settle();
    assert.equal(polled, false);
    assert.equal(reads, 1);
    assert.equal(state.calls.filter(([name]) => name === 'upgrade').length, 0);
    billing.resolve(ok({ available: true, plan: 'free' }));
    assert.equal((await poll).plan, 'free');
    await open;
    assert.equal(account.read().billingUnavailable, false);
    assert.deepEqual(state.problems, []);
    abort();
  }
});

test('late sign-in failures after scope changes never reach the next account', async t => {
  const { startHostedAuthRenewal, startPublishSignIn } = await import('./boundary.ts');
  for (const start of [
    () => startPublishSignIn({ hookId: 'game_publish_signin', entryId: 'entry' }),
    () => startHostedAuthRenewal({ entryType: 'tv' }),
    () => openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' }),
    () => requestInteractionSignIn({ action: 'game_favorite', gameId: 'g', favoriteValue: true }),
  ]) {
    const { host, state, abort } = await mount(t, signedIn());
    const login = Promise.withResolvers();
    host.chrome.requestSignIn = () => login.promise;
    start();
    await settle();
    state.change(signedIn('second'));
    login.reject(new Error('Old sign-in failed'));
    await settle();
    assert.deepEqual(state.problems, []);
    abort();
  }
});

test('redirect replay stops on disposal during intent read and account changes during clear', async t => {
  const intent = { action: 'game_reaction', idempotencyKey: 'game:key', returnTo: '/studios/game/play?game=a#details',
    data: { gameId: 'g', reactionValue: 1, savedAt: Date.now() } };
  for (const step of ['read', 'clear']) {
    const { host, state, abort } = await mount(t, signedIn());
    state.intent = intent;
    const paused = Promise.withResolvers();
    if (step === 'read') host.session.readPendingIntent = () => paused.promise;
    else host.session.clearPendingIntent = () => paused.promise;
    const replay = resumeGameInteraction({ react: () => assert.fail(), favorite: () => assert.fail() });
    await settle();
    if (step === 'read') abort();
    else state.change(signedIn('second'));
    paused.resolve(ok(step === 'read' ? { intent } : null));
    assert.equal(await replay, false);
    assert.equal(state.intent, intent);
    abort();
  }
});

test('same-page publish sign-in invalidates expired status without replaying a mutation', async t => {
  const { startPublishSignIn } = await import('./boundary.ts');
  for (const initial of [{ state: 'signed-out' }, signedIn()]) {
    const { state, account, abort } = await mount(t, initial);
    let scope = account.publishSession();
    const expired = scope;
    let refreshes = 0;
    account.subscribeView(() => {
      if (scope === account.publishSession()) return;
      assert.equal(scope.aborted, true);
      scope = account.publishSession();
      refreshes++;
    });
    startPublishSignIn({ hookId: 'game_publish_signin', entryId: 'entry' });
    await settle();
    await account.refresh();
    assert.equal(refreshes, 0);
    state.change(signedIn());
    await settle();
    assert.equal(expired.aborted, true);
    assert.equal(refreshes, 1);
    assert.deepEqual(state.calls.map(([name]) => name), ['login']);
    state.change(signedIn('second'));
    assert.equal(refreshes, 2);
    assert.equal(scope.aborted, false);
    abort();
    assert.equal(scope.aborted, true);
  }
});

test('a prompt from a previous workspace cannot resume work or retain a replayable intent', async t => {
  const { host, account, state } = await mount(t, signedIn());
  const decision = Promise.withResolvers();
  host.chrome.requestSignIn = () => decision.promise;
  let resumed = 0;
  const login = account.login({
    hookId: 'header_signin', onAuthSuccess: () => resumed++,
    intent: { action: 'game_reaction', idempotencyKey: 'game:stale', returnTo: currentReturnToPath() },
  });
  await settle();
  assert.ok(state.intent);
  state.change(signedIn('next'));
  decision.resolve(ok({ started: true }));
  await assert.rejects(login, { name: 'AbortError' });
  await settle();
  assert.equal(resumed, 0);
  assert.equal(state.intent, null);
});

test('a billing return forces both first reads without starting checkout', async t => {
  const { host, state } = await mount(t, signedIn(), { billingReturn: true });
  for (const read of [host.session.getAccount, host.billing.getSummary]) {
    assert.deepEqual(read.mock.calls.map(call => call.arguments), [[{ refresh: true }]]);
  }
  assert.deepEqual(state.calls, []);
});
