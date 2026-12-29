import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeGuestPrompt, readGuestPrompt, subscribeGuestPrompt } from './guestPrompt.ts';
import { writeDraft } from './draft.ts';
import { offersPopupSignIn } from './popup.ts';
import { requestInteractionSignIn } from './prompt.ts';
import { openEntitlementModal } from '../billing/upgrade.ts';
import { mount, ok, settle, signedIn } from './fixture.mjs';

const failure = code => ({ ok: false, error: { code, message: code } });

// Mounting the dialog layer subscribes to prompts. Return a handle to "click" through it.
function dialog(host) {
  const off = subscribeGuestPrompt(host, () => {});
  return {
    off,
    current: () => readGuestPrompt(host),
    accept(signal = new AbortController().signal) {
      const prompt = readGuestPrompt(host);
      assert.ok(prompt, 'the dialog is open');
      const seen = [];
      const outcome = prompt.start({ signal, redirecting: () => seen.push('redirecting') });
      return { outcome, seen, prompt };
    },
    dismiss() {
      const prompt = readGuestPrompt(host);
      prompt.cancel();
      closeGuestPrompt(host, prompt.id);
    },
  };
}

test('only chrome@1 1.1 or a later 1.x minor offers window sign-in', () => {
  const chrome = (version, status = 'available') => [{ name: 'chrome', version, status }];
  assert.equal(offersPopupSignIn(chrome('1.0.0')), false);
  assert.equal(offersPopupSignIn(chrome('1.1.0')), true);
  assert.equal(offersPopupSignIn(chrome('1.12.3')), true);
  assert.equal(offersPopupSignIn(chrome('2.1.0')), false);
  assert.equal(offersPopupSignIn(chrome('1.1.0', 'unavailable')), false);
  assert.equal(offersPopupSignIn([{ name: 'session', version: '1.1.0', status: 'available' }]), false);
});

test('a guest send asks first and captures the draft only when the guest signs in', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  const seen = [];
  openEntitlementModal({
    mode: 'guest', hookId: 'studio_generate', entryId: 'entry', attribution: { studioId: 'game' },
    onBeforeAuthRedirect: () => seen.push('save'), onAuthCancel: () => seen.push('cancel'),
  });
  await settle();
  assert.deepEqual(state.calls, []);
  assert.deepEqual(seen, []);
  const prompt = view.current();
  assert.equal(prompt.hookId, 'studio_generate');
  assert.equal(prompt.entryId, 'entry');
  const click = view.accept();
  assert.deepEqual(click.seen, ['redirecting']);
  assert.equal(await click.outcome, 'redirect');
  assert.deepEqual(seen, ['save']);
  assert.deepEqual(state.calls.map(([method, params]) => [method, params.hookId, params.entryId, params.mode]),
    [['login', 'studio_generate', 'entry', 'guest']]);
  view.off();
});

test('dismissing the dialog cancels the guest request without signing in', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  const seen = [];
  openEntitlementModal({ mode: 'guest', hookId: 'studio_generate', onAuthCancel: () => seen.push('cancel') });
  view.dismiss();
  assert.equal(view.current(), null);
  requestInteractionSignIn({ action: 'game_reaction', gameId: 'g', reactionValue: 1, onAuthSuccess: () => assert.fail(), onAuthCancel: () => seen.push('like') });
  // A newer request replaces the open dialog and cancels it, as production does.
  openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
  await settle();
  assert.deepEqual(seen, ['cancel', 'like']);
  assert.deepEqual(state.calls, []);
  view.off();
});

test('an older shell signs a like in through the full page with the saved intent', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  assert.ok(requestInteractionSignIn({ action: 'game_reaction', gameId: 'abc', reactionValue: 1, gameSource: 'community', onAuthSuccess: () => {} }));
  await settle();
  assert.deepEqual(state.calls, []);
  assert.equal(view.current().hookId, 'community_signin');
  const click = view.accept();
  assert.deepEqual(click.seen, ['redirecting']);
  assert.equal(await click.outcome, 'redirect');
  assert.equal(state.calls[0][1].hookId, 'community_signin');
  assert.equal(state.intent.action, 'game_reaction');
  assert.equal(state.intent.data.reactionValue, 1);
  view.off();
});

test('window sign-in replays the in-memory like once after the new owner is published', async t => {
  const requests = [];
  let respond;
  const popupSignIn = (request, signal) => {
    requests.push({ request, signal });
    return new Promise(resolve => { respond = resolve; });
  };
  const { host, state, account } = await mount(t, { state: 'signed-out' }, { popupSignIn });
  const view = dialog(host);
  const replays = [];
  requestInteractionSignIn({
    action: 'game_reaction', gameId: 'abc', reactionValue: -1,
    onAuthSuccess: () => replays.push(account.owner()),
  });
  const click = view.accept();
  // The request runs synchronously from the click to keep the user gesture.
  assert.equal(requests.length, 1);
  assert.deepEqual(click.seen, []);
  assert.equal(requests[0].request.hookId, 'community_signin');
  assert.equal(requests[0].request.returnTo, '/studios/game/play?game=a#details');
  state.account = signedIn();
  respond(ok({ started: true }));
  assert.equal(await click.outcome, 'success');
  assert.deepEqual(replays, [account.owner()]);
  assert.ok(account.owner());
  // The shell replays nothing and Game saves no intent for the window flow.
  assert.equal(state.intent, null);
  assert.deepEqual(state.calls, []);
  view.off();
});

test('window sign-in failures keep the dialog, fall back when blocked and never replay', async t => {
  for (const [code, expected] of [
    ['USER_DENIED', 'retry'], ['ABORTED', 'retry'], ['BUSY', 'retry'],
    ['TIMEOUT', 'failed'], ['VERIFICATION_FAILED', 'failed'],
    ['POLICY_DENIED', 'redirect'], ['UNSUPPORTED', 'redirect'],
  ]) {
    const { host, state, abort } = await mount(t, { state: 'signed-out' }, { popupSignIn: async () => failure(code) });
    const view = dialog(host);
    requestInteractionSignIn({ action: 'game_reaction', gameId: 'abc', reactionValue: 1, onAuthSuccess: () => assert.fail(code) });
    const click = view.accept();
    assert.equal(await click.outcome, expected, code);
    if (expected === 'redirect') {
      // Production falls back to the full-page sign-in when the window cannot open.
      assert.deepEqual(click.seen, ['redirecting']);
      assert.equal(state.calls[0][0], 'login');
      assert.equal(state.intent.action, 'game_reaction');
    } else {
      assert.deepEqual(state.calls, [], code);
      assert.equal(state.intent, null, code);
    }
    view.off();
    abort();
  }
});

test('without the dialog layer, guests sign in directly as before', async t => {
  const { state } = await mount(t);
  openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
  requestInteractionSignIn({ action: 'game_reaction', gameId: 'abc', reactionValue: 1, onAuthSuccess: () => {} });
  await settle();
  assert.deepEqual(state.calls.map(([method, params]) => [method, params.hookId]), [['login', 'studio_generate']]);
});

function reaction(host) {
  const view = dialog(host);
  const replay = [];
  requestInteractionSignIn({
    action: 'game_reaction', gameId: 'abc', reactionValue: 1,
    onAuthSuccess: () => replay.push(host.account.owner()),
  });
  const controller = new AbortController();
  return { ...view.accept(controller.signal), replay, controller };
}

test('accountChanged can confirm the popup while an older refresh is in flight', async t => {
  const { host, state } = await mount(t, undefined, { popupSignIn: async () => ok({ started: true }) });
  const read = Promise.withResolvers();
  host.session.getAccount = () => read.promise;
  const click = reaction(host);
  await settle();
  state.change(signedIn());
  read.resolve(ok({ state: 'signed-out' }));
  assert.equal(await click.outcome, 'success');
  assert.ok(host.account.owner());
  assert.deepEqual(click.replay, [host.account.owner()]);
});

test('a transport rejection is retryable and an aborted window never refreshes or replays', async t => {
  const popup = Promise.withResolvers();
  let first = true;
  const { host } = await mount(t, undefined, { popupSignIn: async () => {
    if (!first) return popup.promise;
    first = false;
    throw new Error('Unavailable');
  } });
  host.session.getAccount = t.mock.fn(async () => ok(signedIn()));
  assert.equal(await reaction(host).outcome, 'failed');
  const click = reaction(host);
  click.controller.abort();
  popup.resolve(ok({ started: true }));
  assert.equal(await click.outcome, 'retry');
  assert.equal(host.session.getAccount.mock.callCount(), 0);
  assert.deepEqual(click.replay, []);
});

test('aborting during refresh or switching signed-in owners never replays', async t => {
  for (const switchOwner of [false, true]) {
    const { host, state, abort } = await mount(t, undefined, { popupSignIn: async () => ok({ started: true }) });
    const read = Promise.withResolvers();
    host.session.getAccount = () => read.promise;
    const click = reaction(host);
    await settle();
    if (switchOwner) {
      state.change(signedIn());
      state.change(signedIn('other'));
    } else click.controller.abort();
    read.resolve(ok(signedIn()));
    assert.equal(await click.outcome, 'retry');
    assert.deepEqual(click.replay, []);
    abort();
  }
});

test('a failed attempt retains the composer intent for retry and only dismissal cancels it', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  let cancelled = 0;
  openEntitlementModal({
    mode: 'guest', hookId: 'studio_generate',
    onBeforeAuthRedirect() { if (!cancelled) writeDraft('saved'); },
    onAuthCancel() { cancelled++; },
  });
  host.chrome.requestSignIn = async () => failure('TIMEOUT');
  assert.equal(await view.accept().outcome, 'failed');
  assert.equal(cancelled, 0);
  assert.equal(state.intent, null);
  host.chrome.requestSignIn = async () => ok({ started: true });
  assert.equal(await view.accept().outcome, 'redirect');
  assert.equal(state.intent.data.draft, 'saved');
  view.dismiss();
  assert.equal(cancelled, 1);
});

test('Escape during a full-page login cancels before shell navigation and allows retry', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  const flush = Promise.withResolvers();
  host.storage.flush = () => flush.promise;
  openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
  const controller = new AbortController();
  const click = view.accept(controller.signal);
  controller.abort();
  flush.resolve();
  assert.equal(await click.outcome, 'retry');
  assert.deepEqual(state.calls, []);
  assert.equal(await view.accept().outcome, 'redirect');
  assert.equal(state.calls.length, 1);
});

test('replacing a prompt invalidates its popup before React unmounts the old dialog', async t => {
  const popup = Promise.withResolvers();
  const { host, state } = await mount(t, undefined, { popupSignIn: () => popup.promise });
  const click = reaction(host);
  openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
  state.account = signedIn();
  popup.resolve(ok({ started: true }));
  assert.equal(await click.outcome, 'retry');
  assert.deepEqual(click.replay, []);
});

test('redirect cancellation waits for a late save and discards the saved interaction', async t => {
  const { host, state } = await mount(t);
  const view = dialog(host);
  const saved = Promise.withResolvers();
  const save = host.session.savePendingIntent;
  host.session.savePendingIntent = async request => { await saved.promise; return save(request); };
  requestInteractionSignIn({ action: 'game_reaction', gameId: 'abc', reactionValue: 1, onAuthSuccess: assert.fail });
  let cancelled;
  const controller = new AbortController();
  const outcome = view.current().start({
    signal: controller.signal, redirecting: callback => { cancelled = callback; },
  });
  await settle();
  controller.abort();
  let ready = false;
  const done = cancelled().then(() => { ready = true; });
  await settle();
  assert.equal(ready, false);
  saved.resolve();
  await done;
  assert.equal(await outcome, 'retry');
  assert.equal(state.intent, null);
  assert.deepEqual(state.calls, []);
});

test('a settled popup drops its cancellation listeners even when the dialog stays open', async t => {
  const { host } = await mount(t, { state: 'signed-out' }, { popupSignIn: async () => failure('USER_DENIED') });
  const view = dialog(host);
  requestInteractionSignIn({ action: 'game_reaction', gameId: 'abc', reactionValue: 1, onAuthSuccess: () => assert.fail() });
  const click = new AbortController();
  const remove = t.mock.method(click.signal, 'removeEventListener');
  assert.equal(await view.accept(click.signal).outcome, 'retry');
  assert.equal(remove.mock.calls.filter(call => call.arguments[0] === 'abort').length, 1);
  view.off();
});
