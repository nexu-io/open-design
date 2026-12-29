// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { completeRedirect } from '../../tests/guestLoginTestHarness';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { buildLoginUrl } from './accountLogin';
import { beginGuestAction, claimGuestAction, revokeGuestAction } from './guestAction';
import { clearPrivateSwrCache } from './swrCache';
import {
  appendV2AuthHandoffParams,
  captureV2AttributionFromLocation,
  readV2FirstTouch,
  resetTrackingV2ForTests,
} from './trackingV2';

const campaign = {
  ref: 'invite_test_a', utm_source: 'youtube', utm_medium: 'creator',
  utm_campaign: 'synthetic', utm_content: 'example', utm_term: 'test',
};
const query = '?' + new URLSearchParams(campaign);
const login = () => new URL(buildLoginUrl('/agent', {
  hookId: 'studio_generate', entryId: 'test_entry',
}), location.origin);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  revokeGuestAction();
  clearPrivateSwrCache();
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  for (const cookie of document.cookie.split(';')) {
    document.cookie = cookie.split('=')[0].trim() + '=; Max-Age=0; Path=/';
  }
  resetTrackingV2ForTests();
});

it.each(['/agent', '/studio/agent'])('keeps a returning guest invitation through login and reload on %s', path => {
  if (path.startsWith('/studio')) {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: 'https://open-design.ai', pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game',
    }));
  }
  resetPublicBaseCache();
  const first = captureV2AttributionFromLocation('', '').firstTouch;
  expect(first?.referrer_kind).toBe('direct');
  history.replaceState(null, '', path + query);
  // A click can beat the initial page-view effect.
  expect(Object.fromEntries(login().searchParams)).toMatchObject(campaign);
  captureV2AttributionFromLocation();
  history.replaceState(null, '', path + '/next');
  resetTrackingV2ForTests();
  captureV2AttributionFromLocation();
  const url = login();
  expect(url.pathname).toBe(path === '/agent' ? '/auth/login' : '/studio/_api/game/auth/login');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    ...campaign, returnTo: '/agent', hook_id: 'onboarding_signin', entry_id: 'test_entry',
  });
  expect(readV2FirstTouch()).toEqual(first);
});

it.each([true, false])('keeps creator attribution separate from guest send permission (matching receipt: %s)', async matching => {
  history.replaceState(null, '', '/agent');
  const first = captureV2AttributionFromLocation().firstTouch;
  safeSessionStorage()?.clear();
  resetTrackingV2ForTests();
  history.replaceState(null, '', '/agent' + query);
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent');

  beginGuestAction('draft', 'test_entry');
  const url = login();
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ ...campaign, entry_id: 'test_entry', returnTo: '/agent' });
  expect(readV2FirstTouch()).toEqual(first);
  expect(url.hash).toBe('#' + readStorage('session', 'om:studio-login-start'));
  expect(claimGuestAction('draft')).toBe(false);
  await completeRedirect({ wrongId: !matching });
  expect(claimGuestAction('draft')).toBe(matching);
  expect(claimGuestAction('draft')).toBe(false);
});

it('keeps a new guest first touch but never combines fields from different invitations', () => {
  const first = captureV2AttributionFromLocation(query, '').firstTouch;
  expect(first).toMatchObject({ referral_code: campaign.ref, utm_source: campaign.utm_source });
  expect(Object.fromEntries(login().searchParams)).toMatchObject(campaign);
  history.replaceState(null, '', '/agent?ref=invite_test_b&utm_source=second');
  expect(login().searchParams.get('ref')).toBe('invite_test_b');
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent');
  const result = login().searchParams;
  expect(result.get('ref')).toBe('invite_test_b');
  expect(result.get('utm_source')).toBe('second');
  expect(result.has('utm_medium')).toBe(false);
  expect(readV2FirstTouch()).toEqual(first);
});

it('preserves ordinary first-touch campaigns, explicit handoff values and the visit boundary', () => {
  captureV2AttributionFromLocation('?utm_source=ordinary', '');
  expect(login().searchParams.get('utm_source')).toBe('ordinary');
  expect(login().searchParams.has('ref')).toBe(false);
  captureV2AttributionFromLocation(query, '');
  const params = new URLSearchParams('ref=explicit&utm_source=explicit');
  appendV2AuthHandoffParams(params);
  expect(params.get('ref')).toBe('explicit');
  expect(params.get('utm_source')).toBe('explicit');
  expect(params.has('utm_medium')).toBe(false);
  writeStorage('session', 'od_v2_visit_ts', '1');
  expect(login().searchParams.has('ref')).toBe(false);
  expect(login().searchParams.get('utm_source')).toBe('ordinary');
});

it('rejects invalid referral values and filters sensitive campaign data on storage and handoff', () => {
  captureV2AttributionFromLocation('', '');
  captureV2AttributionFromLocation('?ref=bad%40example.test&utm_medium=creator', '');
  expect(login().searchParams.has('ref')).toBe(false);
  captureV2AttributionFromLocation('?ref=invite_test_c&utm_content=private%40example.test&unrelated=value', '');
  expect(readStorage('session', 'od_v2_visit_utm')).not.toMatch(/private|unrelated/);
  expect(login().searchParams.has('utm_content')).toBe(false);
  expect(login().searchParams.get('ref')).toBe('invite_test_c');
});

it.each(['doNotTrack', 'globalPrivacyControl'])('respects %s before reading or writing referral data', key => {
  captureV2AttributionFromLocation('', '');
  captureV2AttributionFromLocation(query, '');
  const stored = readStorage('session', 'od_v2_visit_utm');
  vi.stubGlobal('navigator', { [key]: key === 'doNotTrack' ? '1' : true });
  history.replaceState(null, '', '/agent?ref=another&utm_source=alternate');
  captureV2AttributionFromLocation();
  expect(readStorage('session', 'od_v2_visit_utm')).toBe(stored);
  const params = login().searchParams;
  expect(params.get('tracking')).toBe('off');
  expect(params.has('ref')).toBe(false);
  expect(params.has('utm_source')).toBe(false);
});

it('reads legacy visit UTM without treating it as an invitation', () => {
  captureV2AttributionFromLocation('', '');
  const visitId = readStorage('session', 'od_v2_visit_id');
  writeStorage('session', 'od_v2_visit_utm', JSON.stringify({ visitId, utmSource: 'legacy' }));
  resetTrackingV2ForTests();
  expect(captureV2AttributionFromLocation('', '').utmSource).toBe('legacy');
  expect(login().searchParams.has('ref')).toBe(false);
  expect(login().searchParams.has('utm_source')).toBe(false);
});

it.each(['', '&ref=', '&ref=bad%40value', '&ref=../bad', '&ref=one&ref=two'])(
  'replaces an invitation with a new campaign before capture and after cleanup (%s)', ref => {
    const first = captureV2AttributionFromLocation(query, '').firstTouch;
    history.replaceState(null, '', '/agent?utm_source=organic' + ref);
    const check = () => {
      const params = login().searchParams;
      expect(params.get('utm_source')).toBe('organic');
      for (const key of ['ref', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) expect(params.has(key)).toBe(false);
    };
    check();
    captureV2AttributionFromLocation();
    history.replaceState(null, '', '/agent');
    resetTrackingV2ForTests();
    expect(captureV2AttributionFromLocation().utmSource).toBe('organic');
    check();
    expect(readV2FirstTouch()).toEqual(first);
  },
);

it.each(['ref=', 'ref=bad%40value', 'utm_source=', 'utm_source=x&utm_source=y'])(
  'clears a previous campaign even when the new landing has no valid fields (%s)', search => {
    captureV2AttributionFromLocation(query, '');
    history.replaceState(null, '', '/agent?' + search);
    expect(login().searchParams.has('ref')).toBe(false);
    expect(captureV2AttributionFromLocation().utmSource).toBeUndefined();
    history.replaceState(null, '', '/agent');
    expect(login().searchParams.has('ref')).toBe(false);
    expect(login().searchParams.has('utm_source')).toBe(false);
  },
);

it('never revives a first-touch invitation after visit expiry or in a new tab', () => {
  captureV2AttributionFromLocation(query, '');
  writeStorage('session', 'od_v2_visit_ts', '1');
  expect(login().searchParams.has('ref')).toBe(false);
  safeSessionStorage()?.clear();
  resetTrackingV2ForTests();
  expect(login().searchParams.has('ref')).toBe(false);
});

it('never fills a partial explicit handoff from a different landing', () => {
  captureV2AttributionFromLocation(query, '');
  const params = new URLSearchParams('utm_medium=direct');
  appendV2AuthHandoffParams(params);
  expect(params.has('ref')).toBe(false);
  expect(params.has('utm_source')).toBe(false);
  expect(params.get('utm_medium')).toBe('direct');
});

it('replaces the page and login campaign with a bare invitation', () => {
  captureV2AttributionFromLocation(query, '');
  captureV2AttributionFromLocation('?ref=invite_test_b', '');
  resetTrackingV2ForTests();
  expect(captureV2AttributionFromLocation('', '').utmSource).toBeUndefined();
  expect(login().searchParams.get('ref')).toBe('invite_test_b');
  expect(login().searchParams.has('utm_source')).toBe(false);
});

it('drops corrupt visit data and revalidates stored invitation fields', () => {
  captureV2AttributionFromLocation('', '');
  writeStorage('session', 'od_v2_visit_utm', '{');
  expect(login().searchParams.has('ref')).toBe(false);
  expect(readStorage('session', 'od_v2_visit_utm')).toBeNull();
  const visitId = readStorage('session', 'od_v2_visit_id');
  const landing = { referral_code: '../bad', utm_source: 'bad?value' };
  writeStorage('session', 'od_v2_visit_utm', JSON.stringify({ visitId, landing }));
  expect(login().searchParams.has('ref')).toBe(false);
  expect(login().searchParams.has('utm_source')).toBe(false);
});

it('uses the current invitation and retains it in memory when browser storage is unavailable', () => {
  captureV2AttributionFromLocation('', '');
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Blocked'); });
  history.replaceState(null, '', '/agent' + query);
  expect(Object.fromEntries(login().searchParams)).toMatchObject(campaign);
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent');
  expect(Object.fromEntries(login().searchParams)).toMatchObject(campaign);
});

it.each(['copy', 'social', 'qr', 'unknown'])('validates the complete invitation with channel %s', channel => {
  const shareId = '_'.repeat(128);
  history.replaceState(null, '', '/agent?ref=-alice&shareId=' + shareId + '&channel=' + channel);
  const params = login().searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ ref: '-alice', shareId, channel });
  history.replaceState(null, '', '/agent?ref=bob&shareId=' + shareId + 'a&channel=qr&channel=social');
  expect(login().searchParams.get('ref')).toBe('bob');
  expect(login().searchParams.has('shareId')).toBe(false);
  expect(login().searchParams.has('channel')).toBe(false);
  history.replaceState(null, '', '/agent?ref=bad%2Fvalue&shareId=valid&channel=qr');
  for (const key of ['ref', 'shareId', 'channel']) expect(login().searchParams.has(key)).toBe(false);
});
