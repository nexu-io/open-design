// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { CARRY_GUEST_SEND_DRAFT_KEY } from '../../../shared/draft-carry';
import { completeRedirect } from '../../tests/guestLoginTestHarness';
import { consumeGuestSendDraft } from '../super-agent/useGuestSendDraft';
import { writeStorage } from '../gameHostBoundary/storage';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { buildLoginUrl } from './accountLogin';
import { currentReturnToPath, matchesAuthReturnPath } from './authRecoveryStore';
import { beginGuestAction, claimGuestAction, revokeGuestAction } from './guestAction';
import { clearPrivateSwrCache } from './swrCache';
import { resetTrackingV2ForTests } from './trackingV2';

const initial = location.href;
const open = (path: string) => window.happyDOM.setURL('https://apps.open-design.ai' + path);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.happyDOM.setURL(initial);
  revokeGuestAction();
  clearPrivateSwrCache();
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  resetTrackingV2ForTests();
});

// Sign-in keeps a valid campaign and removes the rest of it from the return address.
it.each([
  ['a creator campaign', '/agent?mode=image&utm_source=creator_a&utm_campaign=Black%20Friday', '/agent?mode=image&utm_source=creator_a&utm_campaign=Black%20Friday'],
  ['an invalid invitation', '/agent?note=a%20b&ref=product%20hunt', '/agent?note=a+b'],
  ['a repeated value', '/agent?utm_source=a&utm_source=b', '/agent'],
  ['an oversized value', `/agent?utm_source=creator_a&utm_content=${'x'.repeat(180)}`, '/agent?utm_source=creator_a'],
  ['a channel without an invitation', '/agent?channel=social', '/agent'],
  ['Do Not Track', '/agent?mode=image&utm_source=creator_a&gclid=1', '/agent?mode=image'],
])('restores and sends a guest message once after sign-in with %s', async (name, landing, expected) => {
  open(landing);
  if (name === 'Do Not Track') vi.spyOn(navigator, 'doNotTrack', 'get').mockReturnValue('1');
  const text = 'Make a poster';
  writeStorage('session', CARRY_GUEST_SEND_DRAFT_KEY, JSON.stringify({
    text, composer: 'agent', returnTo: currentReturnToPath(), savedAt: Date.now(), autoSend: true, idempotencyKey: 'draft',
  }));
  beginGuestAction('draft', 'entry');
  const login = new URL(buildLoginUrl(undefined, { hookId: 'studio_generate', entryId: 'entry' }), location.origin);
  expect(login.searchParams.get('returnTo')).toBe(expected);
  open(expected);
  await completeRedirect();
  expect(consumeGuestSendDraft()).toMatchObject({ text, autoSend: true });
  expect(claimGuestAction('draft')).toBe(true);
  expect(claimGuestAction('draft')).toBe(false);
});

it('still separates pages that differ in more than their campaign', () => {
  open('/agent?mode=image&utm_source=a');
  expect(matchesAuthReturnPath('/agent?mode=image')).toBe(true);
  expect(matchesAuthReturnPath('/agent?mode=image&utm_source=b')).toBe(true);
  expect(matchesAuthReturnPath('/agent?mode=video&utm_source=a')).toBe(false);
  expect(matchesAuthReturnPath('/agent?utm_source=a')).toBe(false);
  expect(matchesAuthReturnPath('/agent/chat-1?mode=image&utm_source=a')).toBe(false);
});

it('keeps projects in the fragment separate when it also carries a campaign', () => {
  open('/agent#project/alpha?file=one&utm_source=a');
  expect(matchesAuthReturnPath('/agent#project/alpha?file=one&utm_source=b')).toBe(true);
  expect(matchesAuthReturnPath('/agent#project/alpha?file=one')).toBe(true);
  expect(matchesAuthReturnPath('/agent#project/beta?file=one&utm_source=a')).toBe(false);
  expect(matchesAuthReturnPath('/agent#project/alpha?file=two&utm_source=a')).toBe(false);
  open('/agent#utm_source=a');
  expect(matchesAuthReturnPath('/agent')).toBe(true);
});
