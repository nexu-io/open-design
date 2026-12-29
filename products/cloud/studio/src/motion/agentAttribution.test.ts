// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://apps.open-design.ai/agent"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TRACKING_RUNTIME_CONFIG_ELEMENT_ID } from '../../../shared/tracking-runtime-config.ts';
import { signInAttribution } from '../api/hostedPopup';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { buildLoginUrl } from './accountLogin';
import { captureV2AttributionFromLocation, resetTrackingV2ForTests, setTrackingV2Enabled } from './trackingV2';

const origin = 'https://apps.open-design.ai';
const day = 86_400_000;
const start = new Date('2026-12-15T04:00:00.000Z');
const campaign = {
  utm_source: 'youtube', utm_medium: 'creator', utm_campaign: 'winter', utm_content: 'clip 1', utm_term: 'demo',
};
const promotion = {
  utmSource: 'youtube', utmMedium: 'creator', utmCampaign: 'winter', utmContent: 'clip 1', utmTerm: 'demo',
};
const query = new URLSearchParams(campaign).toString();
const landing = '/agent?' + query + '&ref=invite_1&mode=design#compose';
const names = ['od_creator_attr', 'od_first_attribution', 'od_registration_utm'];
const jar = new Map<string, string>();
const writes: string[] = [];
const marketingWrites = () => writes.filter(line => names.includes(line.split('=')[0]));
const seed = (key: string, value: unknown) => jar.set(key, encodeURIComponent(JSON.stringify(value)));
const read = (key: string) => JSON.parse(decodeURIComponent(jar.get(key) ?? 'null'));
const login = (returnTo?: string) => new URL(buildLoginUrl(returnTo), origin).searchParams;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  history.replaceState(null, '', landing);
  vi.spyOn(document, 'cookie', 'get').mockImplementation(() => [...jar].map(([k, v]) => k + '=' + v).join('; '));
  vi.spyOn(document, 'cookie', 'set').mockImplementation(line => {
    writes.push(line);
    const [key, value] = line.split(';')[0].split('=');
    jar.set(key, value);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  resetTrackingV2ForTests();
  jar.clear();
  writes.length = 0;
});

it('writes AMR-compatible root cookies once, without ref, navigation fields or fragments in the creator link', () => {
  captureV2AttributionFromLocation();
  expect(read('od_creator_attr')).toEqual({
    creatorSource: 'youtube', creatorLink: origin + '/agent?' + query, creatorTouchedAt: start.toISOString(),
  });
  expect(read('od_first_attribution')).toEqual({
    v: 1, surface: 'cloud_web', landingHost: 'apps.open-design.ai', landingPath: '/agent',
    ...promotion, capturedAt: start.toISOString(),
  });
  expect(read('od_registration_utm')).toEqual(promotion);
  expect(marketingWrites()).toHaveLength(3);
  for (const line of marketingWrites()) {
    expect(line).toMatch(/=%7B.*; Path=\/; Max-Age=2592000; SameSite=Lax; Domain=\.?open-design\.ai; Secure$/);
  }
  vi.setSystemTime(start.getTime() + day);
  history.replaceState(null, '', '/agent');
  captureV2AttributionFromLocation();
  expect(Object.fromEntries(login())).toMatchObject({ ...campaign, returnTo: '/agent' });
  expect(login().has('ref')).toBe(false);
  expect(marketingWrites()).toHaveLength(3);
});

it('captures an immediate login before page view and forwards the same public fields to hosted sign-in', () => {
  const params = login();
  expect(Object.fromEntries(params)).toMatchObject({ ...campaign, ref: 'invite_1', returnTo: landing });
  expect(Object.fromEntries(signInAttribution(params))).toEqual({ surface: 'cloud_web', ...campaign, ref: 'invite_1' });
  expect(marketingWrites()).toHaveLength(3);
});

it('backfills an old v2 touch with its original timestamp and only whole seconds remaining', () => {
  history.replaceState(null, '', '/agent');
  seed('od_first_touch', { ...campaign, at: start.toISOString(), referral_code: 'invite_1' });
  vi.setSystemTime(start.getTime() + 29 * day + 123);
  captureV2AttributionFromLocation();
  expect(marketingWrites()).toHaveLength(2);
  for (const line of marketingWrites()) expect(line).toContain('Max-Age=86399;');
  expect(read('od_creator_attr')).toBeNull();
  expect(read('od_first_attribution').capturedAt).toBe(start.toISOString());
  expect(read('od_registration_utm')).toEqual(promotion);
});

it('uses a dated v1 snapshot on a direct return without resetting its clock or inventing an invitation', () => {
  history.replaceState(null, '', '/agent');
  seed('od_first_attribution', { v: 1, ...promotion, landingHost: 'go.open-design.ai', landingPath: '/offer', capturedAt: start.toISOString() });
  vi.setSystemTime(start.getTime() + 9 * day);
  captureV2AttributionFromLocation();
  expect(marketingWrites()).toHaveLength(2);
  for (const line of marketingWrites()) expect(line).toContain('Max-Age=1814400;');
  expect(read('od_creator_attr').creatorTouchedAt).toBe(start.toISOString());
  expect(read('od_creator_attr').creatorLink).toBe('https://go.open-design.ai/offer?' + query);
  expect(Object.fromEntries(login())).toMatchObject(campaign);
  expect(login().has('ref')).toBe(false);
});

it.each([undefined, 'invalid', '2026-11-31T04:00:00Z', '2026-12-16T04:00:00Z', '2026-11-15T04:00:00Z'])(
  'never re-dates or forwards an untimed, invalid, future or expired touch (%s)', at => {
    history.replaceState(null, '', '/agent');
    seed('od_first_touch', { ...campaign, at, referral_code: 'old' });
    captureV2AttributionFromLocation();
    const result = login();
    expect(result.has('utm_source')).toBe(false);
    expect(result.has('ref')).toBe(false);
    expect(marketingWrites()).toEqual([]);
  },
);

it('keeps existing website first touches intact when a new invitation reaches an old visitor', () => {
  const earlier = new Date(start.getTime() - day).toISOString();
  seed('od_creator_attr', {
    creatorSource: 'creator_first', creatorLink: 'https://go.open-design.ai/?utm_source=creator_first', creatorTouchedAt: earlier,
  });
  seed('od_first_attribution', { v: 1, utmSource: 'first', capturedAt: earlier });
  seed('od_registration_utm', { utmSource: 'first' });
  seed('od_first_touch', { at: earlier, utm_source: 'first', referral_code: 'other' });
  captureV2AttributionFromLocation();
  expect(Object.fromEntries(login())).toMatchObject({ ...campaign, ref: 'invite_1' });
  expect(marketingWrites()).toEqual([]);
});

it('starts creator acquisition separately from an earlier organic promotion', () => {
  const at = new Date(start.getTime() - day).toISOString();
  seed('od_first_touch', { at, utm_source: 'organic' });
  captureV2AttributionFromLocation();
  expect(read('od_registration_utm')).toEqual({ utmSource: 'organic' });
  expect(read('od_first_attribution').capturedAt).toBe(at);
  expect(read('od_creator_attr').creatorTouchedAt).toBe(start.toISOString());
  expect(read('od_creator_attr').creatorLink).toBe(origin + '/agent?' + query);
});

it('drops unsafe and duplicate fields from cookies, the login handoff and the return path', () => {
  history.replaceState(null, '', '/agent?utm_source=creator_demo&utm_content=bad%40value&utm_term=a&utm_term=b&utm_medium=%0Ainvalid&ref=..%2Fbad');
  captureV2AttributionFromLocation();
  const params = login();
  expect(params.get('returnTo')).toBe('/agent?utm_source=creator_demo');
  expect(read('od_registration_utm')).toEqual({ utmSource: 'creator_demo' });
  expect(read('od_creator_attr').creatorLink).toBe(origin + '/agent?utm_source=creator_demo');
  for (const key of ['ref', 'utm_content', 'utm_term', 'utm_medium']) expect(params.has(key)).toBe(false);
});

it.each(['https://other.test', '//other.test', '/\\other.test', '/foo/..//other.test'])('rejects unsafe return paths (%s)', path => {
  expect(login(path).get('returnTo')).toBe('/');
});

it.each(['bad/source', 'a'.repeat(151), 'creator_' + 'z'.repeat(142) + '&utm_content=' + '汉'.repeat(80)])(
  'rejects invalid sources and oversized canonical creator links', source => {
    captureV2AttributionFromLocation('?utm_medium=creator&utm_source=' + source);
    expect(jar.has('od_creator_attr')).toBe(false);
  },
);

it.each(['doNotTrack', 'globalPrivacyControl', 'optOut'])('honors %s on landing and login', signal => {
  if (signal === 'optOut') setTrackingV2Enabled(false);
  else vi.stubGlobal('navigator', { [signal]: signal === 'doNotTrack' ? '1' : true });
  captureV2AttributionFromLocation();
  const params = login();
  expect(params.get('tracking')).toBe('off');
  expect(params.get('returnTo')).toBe('/agent?mode=design#compose');
  expect(login('/agent?mode=design&gclid=click#compose?ref=old').get('returnTo')).toBe('/agent?mode=design');
  expect(params.has('ref')).toBe(false);
  expect(params.has('utm_source')).toBe(false);
  expect(marketingWrites()).toEqual([]);
});

it.each([
  { enabled: false, env: 'production' },
  { enabled: true, env: 'test' },
])('skips marketing cookies on immediate sign-in and page view with $env tracking enabled=$enabled', config => {
  const element = document.createElement('script');
  element.type = 'application/json';
  element.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
  element.textContent = JSON.stringify({ ...config, tracert: { spmA: 3 } });
  document.head.append(element);
  try {
    login();
    captureV2AttributionFromLocation();
    expect(marketingWrites()).toEqual([]);
  } finally {
    element.remove();
  }
});

it.each(['http://localhost:5173/agent', 'https://apps.open-design.cn/agent', 'https://preview.open-design.ai/agent',
  'https://apps.open-design.ai.example.test/agent', 'http://apps.open-design.ai/agent', origin + '/explore',
  origin + '/studio/agent', 'https://open-design.ai/agent', 'https://open-design.ai/studio/agent/chat', 'https://open-design.ai/studio/explore'])(
  'leaves non-production or unrelated landings alone (%s)', url => {
    vi.stubGlobal('window', { location: new URL(url + '?' + query) });
    captureV2AttributionFromLocation();
    expect(marketingWrites()).toEqual([]);
  },
);

it('does not use an undated website promotion or a referrer hostname as evidence for a new acquisition', () => {
  history.replaceState(null, '', '/agent');
  seed('od_registration_utm', promotion);
  seed('od_first_attribution', { v: 1, ...promotion });
  seed('od_attr', { s: 'youtube', m: 'creator', ref: 'origin.test' });
  captureV2AttributionFromLocation();
  const params = login();
  expect(params.has('ref')).toBe(false);
  expect(params.has('utm_source')).toBe(false);
  expect(marketingWrites()).toEqual([]);
});

it('skips a touch with less than one second remaining without rounding expiry up', () => {
  history.replaceState(null, '', '/agent');
  seed('od_first_touch', { ...campaign, at: start.toISOString() });
  seed('od_first_attribution', { v: 1, utmSource: 'creator_later', capturedAt: new Date(start.getTime() + day).toISOString() });
  vi.setSystemTime(start.getTime() + 30 * day - 500);
  captureV2AttributionFromLocation();
  expect(read('od_registration_utm')).toEqual({ utmSource: 'creator_later' });
  expect(marketingWrites()).toHaveLength(1);
  expect(marketingWrites()[0]).toContain('Max-Age=86400;');
});

it('recovers from a malformed creator cookie and preserves the full AMR source length across days', () => {
  const source = 'creator_' + 'a'.repeat(142);
  history.replaceState(null, '', '/agent?utm_source=' + source + '&ref=invite_2');
  jar.set('od_creator_attr', '%ZZ');
  captureV2AttributionFromLocation();
  expect(read('od_creator_attr').creatorSource).toBe(source);
  history.replaceState(null, '', '/agent');
  vi.setSystemTime(start.getTime() + day);
  expect(login().get('utm_source')).toBe(source);
  expect(login().has('ref')).toBe(false);
});

it('does not mix an old creator campaign into a new bare invitation', () => {
  seed('od_first_touch', { ...campaign, at: start.toISOString(), referral_code: 'invite_1' });
  history.replaceState(null, '', '/agent?ref=invite_2');
  captureV2AttributionFromLocation();
  const params = login();
  expect(params.get('ref')).toBe('invite_2');
  expect(params.has('utm_source')).toBe(false);
});

it('keeps sign-in usable if cookies are blocked', () => {
  vi.spyOn(document, 'cookie', 'get').mockImplementation(() => { throw new DOMException('blocked'); });
  vi.spyOn(document, 'cookie', 'set').mockImplementation(() => { throw new DOMException('blocked'); });
  expect(Object.fromEntries(login())).toMatchObject({ ...campaign, ref: 'invite_1', returnTo: landing });
});

it('uses one first-touch record even when different sources share a timestamp', () => {
  history.replaceState(null, '', '/agent');
  seed('od_first_touch', { utm_source: 'early', utm_content: 'old', at: start.toISOString(), referral_code: 'old' });
  seed('od_first_attribution', { v: 1, utmSource: 'web', capturedAt: start.toISOString() });
  const result = login();
  expect(result.get('utm_source')).toBe('web');
  expect(result.has('utm_content')).toBe(false);
  expect(result.has('ref')).toBe(false);
});

it('replaces the visit before the page effect and never restores the old invitation after cleanup', () => {
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent?utm_source=next');
  expect(login().has('ref')).toBe(false);
  history.replaceState(null, '', '/agent');
  expect(login().get('utm_source')).toBe('next');
  expect(login().has('ref')).toBe(false);
});

it('captures the exact merged Agent entry and preserves long UTM values without creator cookies', () => {
  const source = 'a'.repeat(150);
  vi.stubGlobal('window', { location: new URL('https://open-design.ai/studio/agent?utm_source=' + source) });
  captureV2AttributionFromLocation();
  expect(read('od_first_attribution')).toMatchObject({ landingHost: 'open-design.ai', landingPath: '/studio/agent', utmSource: source });
  expect(read('od_first_touch').utm_source).toBe(source);
  vi.stubGlobal('window', { location: new URL('https://open-design.ai/studio/agent/?utm_source=creator_demo&ref=abc') });
  expect(login('/agent').get('ref')).toBe('abc');
  expect(read('od_creator_attr').creatorLink).toBe('https://open-design.ai/studio/agent/?utm_source=creator_demo');
});

it('keeps a 150-character content-only touch across visits', () => {
  const content = 'b'.repeat(150);
  history.replaceState(null, '', '/agent?utm_content=' + content);
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent');
  vi.setSystemTime(start.getTime() + day);
  expect(login().get('utm_content')).toBe(content);
});

it('does not invent a landing for a historical touch', () => {
  history.replaceState(null, '', '/agent');
  seed('od_first_touch', { ...campaign, at: start.toISOString() });
  captureV2AttributionFromLocation();
  expect(read('od_first_attribution')).not.toHaveProperty('landingHost');
  expect(read('od_first_attribution')).not.toHaveProperty('landingPath');
  expect(read('od_creator_attr')).toBeNull();
});

it('keeps referral metadata only with its original invitation', () => {
  history.replaceState(null, '', '/agent?ref=_old&shareId=.first-1&channel=qr');
  captureV2AttributionFromLocation();
  history.replaceState(null, '', '/agent');
  expect(Object.fromEntries(login())).toMatchObject({ ref: '_old', shareId: '.first-1', channel: 'qr' });
  history.replaceState(null, '', '/agent?ref=next&shareId=bad%2Fid&channel=other');
  captureV2AttributionFromLocation();
  expect(login().get('returnTo')).toBe('/agent?ref=next');
  history.replaceState(null, '', '/agent');
  const next = login();
  expect(next.get('ref')).toBe('next');
  expect(next.has('shareId')).toBe(false);
  expect(next.has('channel')).toBe(false);
});
