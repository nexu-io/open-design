// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import {
  appendV2AuthHandoffParams,
  captureV2AttributionFromLocation,
  readV2FirstTouch,
  resetTrackingV2ForTests,
} from './trackingV2';

function clearAllCookies() {
  for (const raw of document.cookie.split(';')) {
    const name = raw.split('=')[0]?.trim();
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  }
}

describe('Tracking v2 legacy root-cookie first-touch recovery (od_attr / od_registration_utm / od_creator_attr)', () => {
  beforeEach(() => {
    resetTrackingV2ForTests();
    clearAllCookies();
    safeLocalStorage()?.clear();
    safeSessionStorage()?.clear();
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
  });

  afterEach(() => {
    resetTrackingV2ForTests();
    clearAllCookies();
    safeLocalStorage()?.clear();
    safeSessionStorage()?.clear();
  });

  it('recovers external search referrer and UTM from od_attr when hopping from open-design.ai into /studio without polluting od_first_touch as internal', () => {
    const landedAt = Date.parse('2026-12-28T08:00:00.000Z');
    document.cookie = `od_attr=${encodeURIComponent(
      JSON.stringify({
        s: 'google',
        m: 'cpc',
        c: 'kimi_eco',
        ref: 'www.google.com',
        lp: '/pricing',
        t: landedAt,
      }),
    )}; Path=/`;

    const result = captureV2AttributionFromLocation('', 'https://open-design.ai/pricing', new Date('2026-12-28T08:05:00.000Z'));

    // od_first_touch preserves the true external acquisition instead of locking in internal.
    const firstTouch = readV2FirstTouch();
    expect(firstTouch).toMatchObject({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'kimi_eco',
      referrer_kind: 'search',
      at: '2026-12-28T08:00:00.000Z',
    });
    // od_attr.ref is a hostname and must NEVER leak into referral_code.
    expect(firstTouch?.referral_code).toBeUndefined();
    // Same-visit handoff also seeds page_viewed UTM when current URL has no query params.
    expect(result.utmSource).toBe('google');
    expect(result.utmCampaign).toBe('kimi_eco');
  });

  it('does not let od_landing home_composer fallback UTM overwrite external od_registration_utm in od_first_touch', () => {
    document.cookie = `od_registration_utm=${encodeURIComponent(
      JSON.stringify({
        utmSource: 'x_official',
        utmMedium: 'social',
        utmCampaign: 'od_cloud_launch',
      }),
    )}; Path=/`;

    const result = captureV2AttributionFromLocation(
      '?utm_source=od_landing&utm_medium=home_composer&utm_campaign=signed_in&utm_content=motion',
      'https://open-design.ai/',
      new Date('2026-12-29T04:00:00.000Z'),
    );

    // First-touch acquisition retains the true external X campaign.
    expect(readV2FirstTouch()).toMatchObject({
      utm_source: 'x_official',
      utm_medium: 'social',
      utm_campaign: 'od_cloud_launch',
    });
    // Visit-scoped page_viewed still observes the internal entry hop parameter.
    expect(result.utmSource).toBe('od_landing');
    expect(result.utmMedium).toBe('home_composer');
  });

  it('heals a previously polluted internal-only od_first_touch cookie when external od_attr is present', () => {
    document.cookie = `od_first_touch=${encodeURIComponent(
      JSON.stringify({
        utm_source: 'od_landing',
        utm_medium: 'home_composer',
        referrer_kind: 'internal',
        at: '2026-12-28T15:00:00.000Z',
      }),
    )}; Path=/`;
    document.cookie = `od_attr=${encodeURIComponent(
      JSON.stringify({
        ref: 't.co',
        lp: '/',
        t: Date.parse('2026-12-28T14:58:00.000Z'),
      }),
    )}; Path=/`;

    captureV2AttributionFromLocation('', 'https://open-design.ai/', new Date('2026-12-29T05:00:00.000Z'));

    expect(readV2FirstTouch()).toMatchObject({
      referrer_kind: 'x',
      at: '2026-12-28T14:58:00.000Z',
    });
    expect(readV2FirstTouch()?.utm_source).toBeUndefined();
  });

  it('forwards recovered creator attribution to AMR auth handoff params even before captureV2AttributionFromLocation runs', () => {
    document.cookie = `od_creator_attr=${encodeURIComponent(
      JSON.stringify({
        creatorSource: 'creator_taro',
        creatorLink: 'https://open-design.ai/?utm_source=creator_taro&utm_medium=creator&utm_campaign=jp_kol',
        creatorTouchedAt: '2026-12-28T09:00:00.000Z',
      }),
    )}; Path=/`;

    const params = new URLSearchParams();
    appendV2AuthHandoffParams(params, { hookId: 'header_signin', studio: 'motion' });

    expect(params.get('utm_source')).toBe('creator_taro');
    expect(params.get('utm_medium')).toBe('creator');
    expect(params.get('utm_campaign')).toBe('jp_kol');
  });

  it('ignores internal od_landing UTM fields inside od_attr so they never leak into od_first_touch', () => {
    document.cookie = `od_attr=${encodeURIComponent(
      JSON.stringify({
        s: 'od_landing',
        m: 'home_composer',
        c: 'signed_in',
        ct: 'motion',
        tm: 'hero',
      }),
    )}; Path=/`;

    captureV2AttributionFromLocation('', 'https://open-design.ai/', new Date('2026-12-29T06:10:00.000Z'));

    const firstTouch = readV2FirstTouch();
    expect(firstTouch?.referrer_kind).toBe('internal');
    expect(firstTouch?.utm_campaign).toBeUndefined();
    expect(firstTouch?.utm_content).toBeUndefined();
    expect(firstTouch?.utm_term).toBeUndefined();
  });

  it('heals a polluted internal-only od_first_touch when the current capture carries an explicit external UTM', () => {
    document.cookie = `od_first_touch=${encodeURIComponent(
      JSON.stringify({
        utm_source: 'od_landing',
        utm_medium: 'home_composer',
        referrer_kind: 'internal',
        at: '2026-12-28T15:00:00.000Z',
      }),
    )}; Path=/`;

    captureV2AttributionFromLocation(
      '?utm_source=google&utm_medium=cpc&utm_campaign=launch_q4',
      'https://www.google.com/',
      new Date('2026-12-29T06:15:00.000Z'),
    );

    expect(readV2FirstTouch()).toMatchObject({
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'launch_q4',
      referrer_kind: 'search',
      at: '2026-12-29T06:15:00.000Z',
    });
  });

  it('strips internal od_landing UTMs from fresh od_first_touch and AMR handoff when no legacy cookie exists, while keeping them visit-scoped', () => {
    const result = captureV2AttributionFromLocation(
      '?utm_source=od_landing&utm_medium=home_composer&utm_campaign=signed_in&utm_content=motion',
      'https://open-design.ai/',
      new Date('2026-12-29T06:20:00.000Z'),
    );

    // Visit-scoped page_viewed keeps the internal entry hop parameters.
    expect(result.utmSource).toBe('od_landing');
    expect(result.utmMedium).toBe('home_composer');
    expect(result.utmCampaign).toBe('signed_in');

    // Persisted od_first_touch must NOT store internal od_landing UTMs.
    const firstTouch = readV2FirstTouch();
    expect(firstTouch).toMatchObject({
      referrer_kind: 'internal',
      at: '2026-12-29T06:20:00.000Z',
    });
    expect(firstTouch?.utm_source).toBeUndefined();
    expect(firstTouch?.utm_medium).toBeUndefined();
    expect(firstTouch?.utm_campaign).toBeUndefined();
    expect(firstTouch?.utm_content).toBeUndefined();

    // Even if an older polluted internal od_first_touch cookie exists without legacy cookies,
    // AMR auth handoff must not forward internal od_landing UTMs.
    document.cookie = `od_first_touch=${encodeURIComponent(
      JSON.stringify({
        utm_source: 'od_landing',
        utm_medium: 'home_composer',
        utm_campaign: 'signed_in',
        referrer_kind: 'internal',
        at: '2026-12-28T15:00:00.000Z',
      }),
    )}; Path=/`;

    const params = new URLSearchParams();
    appendV2AuthHandoffParams(params, { hookId: 'header_signin', studio: 'motion' });
    expect(params.get('utm_source')).toBeNull();
    expect(params.get('utm_medium')).toBeNull();
    expect(params.get('utm_campaign')).toBeNull();
  });

  it('never writes od_first_touch when DNT=1 even if legacy root cookies exist', () => {
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    document.cookie = `od_registration_utm=${encodeURIComponent(
      JSON.stringify({ utmSource: 'x_official', utmCampaign: 'dnt_test' }),
    )}; Path=/`;

    captureV2AttributionFromLocation('', 'https://open-design.ai/', new Date('2026-12-29T06:00:00.000Z'));

    expect(document.cookie).not.toMatch(/od_first_touch=[^;]+/);
  });
});
