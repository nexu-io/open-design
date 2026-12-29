import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGameApi } from '../api/index.ts';
import { apiUrl } from '../api/paths.ts';
import { readStorage, writeStorage } from '../storage/boundary.ts';
import { openEntitlementModal } from '../billing/upgrade.ts';
import { canAccessGuestDraft, draftKey, hasWorkspaceIntent, restoreDraft, useGuestSendPermission } from './draft.ts';
import { currentReturnToPath, reportAuthFailure } from './index.ts';
import { requestInteractionSignIn, resumeGameInteraction } from './prompt.ts';
import { SIGN_IN_TIMEOUT_MS } from './signIn.ts';
import { mount, ok, settle, signedIn, unsupported } from './fixture.mjs';

function send() {
  const value = JSON.stringify({ text: 'Build a game', savedAt: Date.now(), returnTo: currentReturnToPath() });
  openEntitlementModal({
    mode: 'guest', hookId: 'studio_generate', entryId: 'entry',
    onBeforeAuthRedirect: () => writeStorage('session', draftKey, value),
  });
  return value;
}

test('only a live session intent restores a composer draft on redirect or guest refresh', async t => {
  const guest = await mount(t);
  const value = send();
  await settle();
  assert.equal(guest.state.intent.data.draft, value);
  assert.equal(guest.state.calls[0][1].returnTo, currentReturnToPath());
  guest.abort();
  for (const variant of ['refresh', 'redirect', 'expired', 'future', 'route', 'cancel', 'foreign', 'clear', 'workspace']) {
    const { host, state, abort } = await mount(t, variant === 'refresh' ? undefined : signedIn());
    host.storage.read = () => 'unbound legacy text';
    state.intent = structuredClone(guest.state.intent);
    if (variant === 'expired') state.intent.data.savedAt -= SIGN_IN_TIMEOUT_MS;
    if (variant === 'future') state.intent.data.savedAt += 60000;
    if (variant === 'route') state.intent.returnTo = '/studios/game?chat=other';
    if (variant === 'cancel') host.route.current = () => new URL('https://app.invalid/studios/game/play?game=a&auth_cancelled=1#details');
    if (variant === 'foreign') state.intent.action = 'another_product';
    if (variant === 'clear') host.session.clearPendingIntent = async () => unsupported;
    if (variant === 'workspace') state.intent.data.owner = '["user","elsewhere"]';
    await restoreDraft();
    assert.equal(readStorage('session', draftKey), ['refresh', 'redirect'].includes(variant) ? value : null, variant);
    assert.equal(Boolean(state.intent), ['foreign', 'clear'].includes(variant));
    state.change(signedIn('other'));
    assert.equal(readStorage('session', draftKey), null);
    abort();
  }
});

test('a shell draft can restore text but cannot grant a Studio auto-send', async t => {
  const guest = await mount(t);
  send();
  await settle();
  const intent = guest.state.intent;
  intent.data.draft = JSON.stringify({ text: 'Build a game', autoSend: true, idempotencyKey: 'entry' });
  guest.abort();
  const { state } = await mount(t, signedIn());
  state.intent = intent;
  await restoreDraft();
  assert.equal(canAccessGuestDraft(), true);
  assert.equal(readStorage('session', draftKey), intent.data.draft);
  assert.equal(useGuestSendPermission(), null);
});

test('a late community intent wakes the home composer only for its current session', async t => {
  const { host, state } = await mount(t, { state: 'unavailable' });
  state.intent = { action: 'game_favorite', idempotencyKey: 'game:redirect', returnTo: currentReturnToPath() };
  await restoreDraft();
  assert.equal(hasWorkspaceIntent(), false);
  state.change(signedIn());
  await settle();
  assert.equal(hasWorkspaceIntent(), true);
  assert.equal(host.storage.notify.mock.callCount(), 1);
  assert.equal(state.intent.action, 'game_favorite');
  state.change(signedIn('other'));
  assert.equal(hasWorkspaceIntent(), false);
});

test('deferred restoration stays with the live mount and rechecks expiry on recovery', async t => {
  const guest = await mount(t);
  send();
  await settle();
  guest.abort();
  const waiting = await mount(t, { state: 'unavailable' });
  waiting.state.intent = guest.state.intent;
  await restoreDraft();
  waiting.abort();
  const next = await mount(t, { state: 'unavailable' });
  next.state.intent = waiting.state.intent;
  assert.ok(next.state.intent);
  await restoreDraft();
  next.state.intent.data.savedAt -= SIGN_IN_TIMEOUT_MS;
  next.state.change(signedIn());
  await settle();
  assert.equal(next.state.intent, null);
  assert.equal(readStorage('session', draftKey), null);
  assert.equal(waiting.host.storage.notify.mock.callCount(), 0);
  assert.equal(next.host.storage.notify.mock.callCount(), 0);
});

test('cancellation and intent persistence failure leave no replayable draft', async t => {
  const { host, state, account } = await mount(t);
  send();
  await settle();
  await account.cancel();
  assert.equal(state.intent, null);
  host.session.savePendingIntent = async () => unsupported;
  send();
  await settle();
  assert.equal(state.calls.length, 1);
  assert.equal(readStorage('session', draftKey), null);
  assert.deepEqual(state.problems, ['sign-in']);
});

test('conflicting early account or workspace confirmations invalidate the handoff', async t => {
  for (const next of [signedIn('second'), { ...signedIn(), user: { id: 'other' } }]) {
    const { host, state, account, abort } = await mount(t);
    const decision = Promise.withResolvers();
    host.chrome.requestSignIn = () => decision.promise;
    const resumed = t.mock.fn();
    const login = account.login({ onAuthSuccess: resumed, onAuthCancel: () => state.calls.push('cancel') });
    await settle();
    state.change(signedIn());
    state.change(next);
    decision.resolve(ok({ started: true }));
    await assert.rejects(login, { name: 'AbortError' });
    assert.deepEqual(state.calls, ['cancel']);
    assert.equal(resumed.mock.callCount(), 0);
    assert.equal(account.owner(), JSON.stringify([next.user.id, next.workspace.id]));
    abort();
  }
});

test('a signed-in reaction cannot cross workspaces after a redirect', async t => {
  const first = await mount(t, signedIn());
  requestInteractionSignIn({ action: 'game_favorite', gameId: 'g', favoriteValue: true });
  await settle();
  first.abort();
  const { state } = await mount(t, signedIn('next'));
  state.intent = first.state.intent;
  assert.equal(await resumeGameInteraction({ favorite: assert.fail }), false);
  assert.equal(state.intent, null);
});

test('session expiry clears private state only for the owner that received the denial', async t => {
  const { host, account, state } = await mount(t, signedIn());
  const decision = Promise.withResolvers();
  host.session.reportAuthFailure = () => decision.promise;
  const denial = { status: 403, code: 'FORBIDDEN' };
  const stale = reportAuthFailure(denial);
  state.change(signedIn('next'));
  decision.resolve(ok({ handled: true, sessionExpired: true }));
  assert.equal(await stale, false);
  assert.ok(account.owner());
  assert.equal(await reportAuthFailure(denial), true);
  assert.equal(account.owner(), null);
  assert.equal(account.read().state, 'reauth-required');
  assert.equal(account.read().balance, undefined);
});

test('chat refusals distinguish owner mismatches from ordinary permission failures', async t => {
  const { gameFetch } = await import('../api/boundary.ts');
  for (const code of ['account_mismatch', 'workspace_mismatch', 'plan_required']) {
    const { host, state, account, abort } = await mount(t, signedIn());
    host.storage.generation = account.epoch;
    host.api = { request: async () => Response.json({ code }, { status: 403 }) };
    const response = await gameFetch(apiUrl('/super-agent/chats'));
    assert.equal((await response.json()).code, code);
    assert.deepEqual(state.calls, [['failure', { code, status: 403, returnTo: currentReturnToPath() }]]);
    assert.equal(Boolean(account.owner()), code === 'plan_required');
    abort();
  }
});

test('a cancelled guest redirect consumes its interaction before a later login', async t => {
  const guest = await mount(t);
  requestInteractionSignIn({ action: 'game_favorite', gameId: 'g', favoriteValue: true });
  await settle();
  guest.abort();
  const { host, state, account } = await mount(t);
  state.intent = guest.state.intent;
  host.route.current = () => new URL('https://app.invalid/studios/game/play?game=a&auth_cancelled=1#details');
  assert.equal(await resumeGameInteraction({ favorite: assert.fail }), false);
  assert.equal(state.intent, null);
  const version = account.workspaceVersion();
  state.change(signedIn());
  assert.equal(account.workspaceVersion(), version);
  state.change(signedIn('other'));
  assert.notEqual(account.workspaceVersion(), version);
});

test('a failed session read blocks private writes until an account is confirmed', async t => {
  const { host, account } = await mount(t);
  let sends = 0;
  const api = createGameApi({
    account, signal: host.signal, origin: 'https://app.invalid',
    sdk: { fetch: async () => { sends++; return new Response(); } },
  });
  host.session.getAccount = async () => { throw new Error('Disconnected'); };
  assert.equal((await account.refresh(true)).state, 'unavailable');
  const submit = () => api.request(apiUrl('/super-agent/chats'), { method: 'POST' });
  await assert.rejects(submit(), /Game account required/);
  assert.equal(sends, 0);
  host.session.getAccount = async () => ok(signedIn());
  await account.refresh(true);
  await submit();
  assert.equal(sends, 1);
});
