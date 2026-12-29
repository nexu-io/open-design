// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://apps.open-design.ai/agent"}
import { afterEach, expect, it, vi } from 'vitest';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { parseTrackingRuntimeConfigResponse } from '../../../shared/tracking-runtime-config';
import { captureV2AttributionFromLocation, configureTrackingV2, resetTrackingV2ForTests, setTrackingV2Enabled } from './trackingV2';
import { collectOneTapAttribution, persistOneTapLandingAttribution } from './googleOneTap';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { subscribeEntitlementModal } from './entitlementModalBus';
import { buildLoginUrl, startAccountLogin } from './accountLogin';
import { beginStudioLogin } from './hostedPopupLogin';
import { directEmail } from '../api/directEmail';
import { signInAttribution, hostedPopupClient } from '../api/hostedPopup';

vi.mock('../utils/hostedPopup', async original => ({
  ...await original<typeof import('../utils/hostedPopup')>(), hostedPopupApi: 'https://accounts.example.test',
}));

afterEach(() => {
  history.replaceState(null, '', '/agent');
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setCachedCloudDisklessMode(null);
  for (const cookie of document.cookie.split(';')) {
    const key = cookie.split('=')[0].trim();
    document.cookie = key + '=; Max-Age=0; Path=/';
    document.cookie = key + '=; Max-Age=0; Domain=.open-design.ai; Path=/';
  }
});

const utm = { utm_source: 'stream', utm_medium: 'creator', utm_campaign: 'launch', utm_content: 'clip', utm_term: 'test' };
const campaign = { ref: 'invite_b', shareId: 'post.1', channel: 'social', ...utm };

async function clickSignIn() {
  setCachedCloudDisklessMode(true);
  const modal = vi.fn();
  const unsubscribe = subscribeEntitlementModal(modal);
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  const onStart = vi.fn();
  try {
    await startAccountLogin({ hookId: 'studio_generate', entryId: 'trigger' }, onStart);
    return { assign, modal, onStart };
  } finally {
    unsubscribe();
  }
}

it.each([false, true])('redirects invited guests without contacting AMR from Studio (URL cleaned=%s)', async cleaned => {
  history.replaceState(null, '', '/agent?' + new URLSearchParams(campaign));
  if (cleaned) {
    captureV2AttributionFromLocation();
    history.replaceState(null, '', '/agent');
  }
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  const { assign, modal, onStart } = await clickSignIn();
  expect(onStart).toHaveBeenCalledExactlyOnceWith(false);
  expect(modal).not.toHaveBeenCalled();
  expect(assign).toHaveBeenCalledOnce();
  const login = new URL(String(assign.mock.calls[0][0]), location.origin);
  expect(login.pathname).toBe('/auth/login');
  expect(login.searchParams.has('popup')).toBe(false);
  expect(Object.fromEntries(login.searchParams)).toMatchObject({ ...campaign, entry_id: 'trigger' });
  expect(login.searchParams.get('returnTo')).toBe(location.pathname + location.search);
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['', 'utm_source=organic', 'ref=bad%2Fvalue', 'ref=a&ref=b', 'shareId=post&channel=qr'])(
  'keeps hosted sign-in without a valid invitation (%s)', async query => {
    history.replaceState(null, '', '/agent?' + query);
    const { assign, modal, onStart } = await clickSignIn();
    expect(onStart).toHaveBeenCalledExactlyOnceWith(true);
    expect(modal).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  },
);

it.each(['expired', 'replaced'])('keeps hosted sign-in when the invitation is %s', async reason => {
  captureV2AttributionFromLocation('?ref=previous', '');
  if (reason === 'expired') safeSessionStorage()?.setItem('od_v2_visit_ts', '1');
  else history.replaceState(null, '', '/agent?utm_source=organic');
  const { assign, modal } = await clickSignIn();
  expect(modal).toHaveBeenCalledOnce();
  expect(assign).not.toHaveBeenCalled();
});

it.each(['/agent', '/studio/agent'])('keeps UTM fields on hosted email and social requests without an invitation at %s', async path => {
  history.replaceState(null, '', path + '?' + new URLSearchParams(utm));
  captureV2AttributionFromLocation();
  history.replaceState(null, '', path);
  const attempt = beginStudioLogin({
    returnTo: path, hookId: 'studio_generate', entryId: 'trigger',
    complete: vi.fn(), cancel: vi.fn(), disconnect: vi.fn(), beforeRedirect: vi.fn(),
  });
  const queries: URLSearchParams[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    queries.push(url.searchParams);
    return Response.json({ kind: 'password', url: 'https://github.com/' });
  };
  try {
    const login = new URL(buildLoginUrl(path, { hookId: 'studio_generate', entryId: 'trigger', popup: true }), location.origin);
    await hostedPopupClient(new AbortController().signal, fetcher).authorization('github', login, 'attempt');
    const { transport } = directEmail(attempt, fetcher);
    const address = { email: 'fixture', turnstileToken: 'fixture' };
    await transport.start({ ...address, locale: 'en', resend: false });
    await transport.password({ ...address, password: 'fixture' });
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(Object.fromEntries(query)).toEqual({
        surface: 'cloud_web', ...utm, entry_id: 'trigger', hook_id: 'onboarding_signin', attempt_id: expect.any(String),
      });
    }
    expect(queries[1].get('attempt_id')).toBe(queries[2].get('attempt_id'));
    expect(collectOneTapAttribution()).toMatchObject({
      attribution: {
        utmSource: campaign.utm_source, utmMedium: campaign.utm_medium, utmCampaign: campaign.utm_campaign,
        utmContent: campaign.utm_content, utmTerm: campaign.utm_term,
      },
    });
  } finally {
    attempt.abort();
  }
});

it('rejects duplicate and malformed hosted fields and honors suppression', () => {
  const params = new URLSearchParams('ref=a&ref=b&utm_source=ok&utm_term=x&utm_term=y&utm_content=bad%40value&returnTo=/agent');
  expect(Object.fromEntries(signInAttribution(params))).toEqual({ surface: 'cloud_web', utm_source: 'ok' });
  params.set('tracking', 'off');
  expect(Object.fromEntries(signInAttribution(params))).toEqual({ surface: 'cloud_web' });
});

it('uses only the current FedCM campaign before capture and after URL cleanup', () => {
  safeLocalStorage()?.setItem('od_attr', JSON.stringify({ ref: 'old', utm_medium: 'creator' }));
  history.replaceState(null, '', '/agent?utm_source=next&utm_term=bad%40value');
  for (const cleaned of [false, true]) {
    if (cleaned) {
      persistOneTapLandingAttribution();
      history.replaceState(null, '', '/agent');
    }
    const result = collectOneTapAttribution();
    expect(result.referralCode).toBeUndefined();
    expect(result.attribution).toEqual({ utmSource: 'next', landingPath: '/agent' });
  }
});

it('keeps FedCM invitations tab-local and expires them with the visit', () => {
  history.replaceState(null, '', '/agent?' + new URLSearchParams(campaign));
  persistOneTapLandingAttribution();
  history.replaceState(null, '', '/agent');
  expect(collectOneTapAttribution().referralCode).toBe(campaign.ref);
  expect(safeLocalStorage()?.getItem('om_onetap_attribution_v1') ?? '').not.toContain(campaign.ref);
  safeSessionStorage()?.setItem('od_v2_visit_ts', '1');
  expect(collectOneTapAttribution().referralCode).toBeUndefined();
});

it('skips One Tap storage and login handoff when the runtime disables tracking', () => {
  configureTrackingV2(parseTrackingRuntimeConfigResponse({ protocol: 'v2', enabled: false })!);
  history.replaceState(null, '', '/agent?' + new URLSearchParams(campaign));
  persistOneTapLandingAttribution();
  expect(safeSessionStorage()?.getItem('od_v2_visit_utm')).toBeNull();
  expect(safeLocalStorage()?.getItem('om_onetap_attribution_v1')).toBeNull();
  expect(collectOneTapAttribution().referralCode).toBeUndefined();
  const params = new URL(buildLoginUrl('/agent'), location.origin).searchParams;
  expect(params.get('tracking')).toBe('off');
  expect(params.has('ref')).toBe(false);
});

it('suppresses FedCM campaign fields when the browser opts out', () => {
  vi.stubGlobal('navigator', { globalPrivacyControl: true });
  history.replaceState(null, '', '/agent?' + new URLSearchParams(campaign));
  persistOneTapLandingAttribution();
  const result = collectOneTapAttribution();
  expect(result.referralCode).toBeUndefined();
  expect(result.attribution.utmSource).toBeUndefined();
});

it.each(['doNotTrack', 'globalPrivacyControl', 'optOut'])('removes nested attribution before social sign-in under %s', async privacy => {
  history.replaceState(null, '', '/agent?mode=design&ref=inv&shareId=id&channel=qr&utm_source=creator_x&od_ref_share=old#compose');
  if (privacy === 'optOut') setTrackingV2Enabled(false);
  else vi.stubGlobal('navigator', { [privacy]: privacy === 'doNotTrack' ? '1' : true });
  const { assign, modal, onStart } = await clickSignIn();
  expect(onStart).toHaveBeenCalledExactlyOnceWith(true);
  expect(assign).not.toHaveBeenCalled();
  expect(modal).toHaveBeenCalledOnce();
  for (const key of ['shareId', 'channel']) {
    const login = new URL(buildLoginUrl('/agent?mode=design#compose?' + key + '=private'), location.origin);
    expect(login.searchParams.get('returnTo')).toBe('/agent?mode=design');
  }
  const callback = new URL(buildLoginUrl(undefined, { popup: true }), location.origin);
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ url: 'https://github.com/' }));
  await hostedPopupClient(new AbortController().signal, fetcher).authorization('github', callback, 'attempt');
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(String(url)).search).toBe('?surface=cloud_web');
  const sent = new URL(JSON.parse(String(init?.body)).callbackURL);
  expect(sent.searchParams.get('returnTo')).toBe('/agent?mode=design#compose');
  expect(sent.searchParams.get('tracking')).toBe('off');
});
