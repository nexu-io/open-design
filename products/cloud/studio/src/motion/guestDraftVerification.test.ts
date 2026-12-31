// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { CARRY_GUEST_SEND_DRAFT_KEY as draftKey, STUDIO_DRAFT_OWNER_KEY, STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { claimGuestAction, revokeGuestAction, takeGuestLoginReturn, verifyGuestLoginReturn } from './guestAction';
import { startRedirect } from '../../tests/guestLoginTestHarness';
import { clearPrivateSwrCache, getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { buildLoginUrl } from './accountLogin';

const text = 'Only for the account that completed this login';
const a = { userId: 'A', workspaceId: 'team' };
const account = { state: 'signed-in', userId: 'A', activeWorkspace: { id: 'team' } };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  revokeGuestAction();
  clearPrivateSwrCache();
  safeSessionStorage()!.clear();
  safeLocalStorage()!.clear();
});

function deliverAccountStorageEvent(target: EventTarget) {
  target.dispatchEvent(new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, newValue: 'B:team' }));
}

function beginReturn(entry = 'send', receipt = true, otherTab = true, composer?: string, parked?: object[]) {
  history.replaceState(null, '', '/agent');
  const send = entry === 'send';
  if (send) startRedirect('operation');
  else {
    if (entry === 'header_signin' && receipt) vi.stubGlobal('navigator', { globalPrivacyControl: true });
    const url = new URL(buildLoginUrl('/agent', { hookId: entry, entryId: 'entry' }), location.origin);
    if (!receipt) {
      expect(url.hash).toBe('');
      expect(readStorage('session', 'om:studio-login-start')).toBeNull();
    }
    expect(readStorage('local', 'om:guest-action')).toBeNull();
  }
  const revision = readStorage('local', STUDIO_LOGOUT_REVISION);
  if (otherTab) {
    writeStorage('local', PRIVATE_SCOPE_STORAGE_KEY, 'B:team');
    deliverAccountStorageEvent(window);
    expect(getPrivateSwrIdentity()).toBe('B:team');
  }
  writeStorage('session', STUDIO_DRAFT_OWNER_KEY, JSON.stringify([null, null, revision]));
  writeStorage('session', draftKey, JSON.stringify({
    text, composer, parked, returnTo: '/agent', ...(send && { autoSend: true, idempotencyKey: 'operation' }),
  }));
  const id = readStorage('session', 'om:studio-login-start');
  if (receipt) {
    expect(id).toBeTruthy();
    const transaction = hash('fixture');
    writeStorage('session', 'om:studio-login-success', JSON.stringify({ id, transaction, owner: hash(transaction + ':A:team') }));
  }
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming]);
  takeGuestLoginReturn();
}

it.each(['temporary error', 'epoch change', 'reload after adoption'])('restores only text after %s during receipt verification', async reason => {
  beginReturn();
  if (reason === 'epoch change') {
    const verifying = verifyGuestLoginReturn(account);
    setPrivateSwrIdentity(a);
    await verifying;
  } else {
    await verifyGuestLoginReturn(null);
    setPrivateSwrIdentity(a);
  }
  expect(readStorage('session', draftKey)).toBeNull();
  if (reason === 'reload after adoption') {
    document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
    vi.mocked(performance.getEntriesByType).mockReturnValue([{ type: 'reload' } as PerformanceNavigationTiming]);
    takeGuestLoginReturn();
  }
  await verifyGuestLoginReturn(account);
  expect(JSON.parse(readStorage('session', draftKey)!)).toEqual({ text, returnTo: '/agent' });
  expect(claimGuestAction('operation')).toBe(false);
});

it.each(['A', 'B'])('recovers only the text of other editors after a delayed check, for the account that signed in (%s)', async userId => {
  const home = { composer: 'home', text: 'make a poster', returnTo: '/explore' };
  const preview = { skillKey: 'design-skill:frontend-design:', text: 'Only the preview has text' };
  const create = { composer: 'agent', text: '', modeId: null, returnTo: '/agent' };
  beginReturn('send', true, false, 'agent', [
    { ...home, attachments: [{ id: 'x' }] },
    { ...create, autoSend: true, skillPreviews: [
      { ...preview, autoSend: true, attachments: [{ id: 'x' }] },
      { skillKey: 'file:private:', text: 'private' }, { skillKey: 'workflow:test:', text: 17 }, null,
    ] },
  ]);
  await verifyGuestLoginReturn(null);
  document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
  takeGuestLoginReturn();
  setPrivateSwrIdentity({ ...a, userId });
  await verifyGuestLoginReturn({ ...account, userId });
  const saved = readStorage('session', draftKey);
  if (userId === 'B') expect(saved).toBeNull();
  else expect(JSON.parse(saved!)).toEqual({
    text, composer: 'agent', returnTo: '/agent', parked: [home, { ...create, skillPreviews: [preview] }],
  });
});

it.each(['logout', 'wrong account'])('discards a deferred draft on %s even if the original account returns later', async reason => {
  beginReturn();
  await verifyGuestLoginReturn(null);
  if (reason === 'logout') setPrivateSwrIdentity(null);
  else await verifyGuestLoginReturn({ ...account, userId: 'B' });
  setPrivateSwrIdentity(a);
  takeGuestLoginReturn();
  await verifyGuestLoginReturn(account);
  expect(readStorage('session', draftKey)).toBeNull();
  expect(claimGuestAction('operation')).toBe(false);
});

it('never re-arms an otherwise valid Send after a temporary account failure', async () => {
  beginReturn('send', true, false);
  await verifyGuestLoginReturn(null);
  const recovery = JSON.parse(readStorage('session', 'om:guest-draft-return')!);
  expect(Object.keys(recovery).sort()).toEqual(['at', 'owner', 'path', 'returnTo', 'revision', 'text', 'transaction']);
  setPrivateSwrIdentity(a);
  await verifyGuestLoginReturn(account);
  expect(JSON.parse(readStorage('session', draftKey)!)).toEqual({ text, returnTo: '/agent' });
  expect(readStorage('session', 'om:guest-draft-return')).toBeNull();
  expect(claimGuestAction('operation')).toBe(false);
});

it.each(['header_signin', 'other_hook', 'explore_grant_float_card'])('binds an unsent %s return without claiming send permission', async hook => {
  beginReturn(hook);
  setPrivateSwrIdentity(a);
  await verifyGuestLoginReturn(account);
  expect(JSON.parse(readStorage('session', draftKey)!)).toEqual({ text, returnTo: '/agent' });
  expect(readStorage('local', 'om:guest-action')).toBeNull();
  expect(claimGuestAction('entry')).toBe(false);
});

it('keeps an unproven header return out of an already cached account', () => {
  beginReturn('header_signin', false);
  expect(readStorage('session', draftKey)).toBeNull();
});

it.each(['/agent/', '/super-agent'])('restores text without authorizing a send after a canonical redirect to %s', async target => {
  beginReturn('send', true, false);
  history.replaceState(null, '', target);
  setPrivateSwrIdentity(a);
  await verifyGuestLoginReturn(account);
  expect(JSON.parse(readStorage('session', draftKey)!)).toEqual({ text, returnTo: '/agent' });
  expect(claimGuestAction('operation')).toBe(false);
});

it.each(['/agent?chat=another', '/agent#another', '/agent?auth_cancelled=1'])('rejects draft recovery on a different or cancelled return to %s', async target => {
  beginReturn('send', true, false);
  history.replaceState(null, '', target);
  setPrivateSwrIdentity(a);
  await verifyGuestLoginReturn(account);
  expect(readStorage('session', draftKey)).toBeNull();
  expect(claimGuestAction('operation')).toBe(false);
});

it('keeps the original composer on a text-only retry after navigation and reload', async () => {
  beginReturn('other_hook', true, false, 'design');
  await verifyGuestLoginReturn(null);
  document.body.dispatchEvent(new PageTransitionEvent('pagehide', { bubbles: true }));
  takeGuestLoginReturn();
  setPrivateSwrIdentity(a);
  await verifyGuestLoginReturn(account);
  expect(JSON.parse(readStorage('session', draftKey)!)).toEqual({ text, composer: 'design', returnTo: '/agent' });
});
