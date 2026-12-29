// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALE_STORAGE_KEY, readLocaleChoice } from '../../i18n/I18n';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './platforms';
import {
  chinaPublishPlatformIds,
  FEATURED_PUBLISH_TARGETS,
  readWindowIpCountry,
  resolvePublishMarket,
  visiblePublishPlatformIds,
} from './publishAudience';

describe('publishAudience', () => {
  const origLanguages = navigator.languages;
  const origLanguage = navigator.language;

  afterEach(() => {
    delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    Object.defineProperty(navigator, 'languages', { value: origLanguages, configurable: true });
    Object.defineProperty(navigator, 'language', { value: origLanguage, configurable: true });
  });

  it('always resolves explicit Simplified Chinese UI to cn even with an overseas IP or timezone', () => {
    expect(resolvePublishMarket('zh-CN', { localeExplicit: true, ipCountry: 'US', timeZone: 'America/New_York', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('zh', { localeExplicit: true, ipCountry: 'JP', timeZone: 'Asia/Tokyo', languages: ['ja-JP'] })).toBe('cn');
    expect(resolvePublishMarket('zh-Hans', { localeExplicit: true, ipCountry: 'DE', timeZone: 'Europe/Berlin', languages: ['de-DE'] })).toBe('cn');
  });

  it('falls back to English without treating unsupported browser languages as an explicit choice (OPEND-8526)', () => {
    Object.defineProperty(navigator, 'languages', { value: ['nl-NL', 'nl'], configurable: true });
    Object.defineProperty(navigator, 'language', { value: 'nl-NL', configurable: true });
    const choice = readLocaleChoice();
    expect(choice).toEqual({ locale: 'en', explicit: false });

    // Overseas visitors whose browser language falls back to English still resolve via IP / timezone / languages.
    expect(resolvePublishMarket(choice.locale, { localeExplicit: choice.explicit, ipCountry: 'NL', timeZone: 'Europe/Amsterdam', languages: ['nl-NL'] })).toBe('global');
    expect(resolvePublishMarket(choice.locale, { localeExplicit: choice.explicit, ipCountry: null, timeZone: 'Europe/Warsaw', languages: ['pl-PL'] })).toBe('global');
    expect(resolvePublishMarket(choice.locale, { localeExplicit: choice.explicit, ipCountry: null, timeZone: 'UTC', languages: ['vi-VN'] })).toBe('global');

    // Once the user explicitly saves zh-CN, it overrides overseas IP/timezone.
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
    const saved = readLocaleChoice();
    expect(saved).toEqual({ locale: 'zh-CN', explicit: true });
    expect(resolvePublishMarket(saved.locale, { localeExplicit: saved.explicit, ipCountry: 'US', timeZone: 'America/New_York', languages: ['nl-NL'] })).toBe('cn');
  });

  it('uses server-injected IP country header first for non-Chinese UI', () => {
    expect(resolvePublishMarket('en', { ipCountry: 'US', timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: 'JP', timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: 'CN', timeZone: 'America/Los_Angeles', languages: ['en-US'] })).toBe('cn');

    // Cloudflare unknown/Tor sentinel codes are ignored and fall through to timezone.
    expect(resolvePublishMarket('en', { ipCountry: 'XX', timeZone: 'Asia/Shanghai', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: 'T1', timeZone: 'Europe/London', languages: ['en-GB'] })).toBe('global');
  });

  it('reads window.__OM_IP_COUNTRY__ when env.ipCountry is omitted', () => {
    (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'DE';
    expect(readWindowIpCountry()).toBe('DE');
    expect(resolvePublishMarket('en', { timeZone: 'Asia/Shanghai', languages: ['zh-CN'] })).toBe('global');

    (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'cn';
    expect(readWindowIpCountry()).toBe('CN');
    expect(resolvePublishMarket('en', { timeZone: 'America/New_York', languages: ['en-US'] })).toBe('cn');
  });

  it('uses browser IANA timezone when no IP country is provided', () => {
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'Asia/Shanghai', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'Asia/Chongqing', languages: ['en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'America/New_York', languages: ['en-US'] })).toBe('global');
    expect(resolvePublishMarket('ja', { ipCountry: null, timeZone: 'Asia/Tokyo', languages: ['ja-JP'] })).toBe('global');
    expect(resolvePublishMarket('ko', { ipCountry: null, timeZone: 'Asia/Seoul', languages: ['ko-KR'] })).toBe('global');
    expect(resolvePublishMarket('de', { ipCountry: null, timeZone: 'Europe/Berlin', languages: ['de-DE'] })).toBe('global');
  });

  it('falls back to browser languages and defaults to global when timezone is UTC/unavailable', () => {
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['zh-CN', 'en-US'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['en-CN'] })).toBe('cn');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: 'UTC', languages: ['en-US'] })).toBe('global');
    expect(resolvePublishMarket('en', { ipCountry: null, timeZone: null, languages: [] })).toBe('global');
  });

  it('hides China store platforms for global market and exposes them separately for recovery', () => {
    const cnIds = visiblePublishPlatformIds('cn');
    expect(cnIds).toEqual([...ENABLED_PUBLISH_PLATFORMS]);

    const globalIds = visiblePublishPlatformIds('global');
    expect(globalIds).toEqual(['playgama', 'crazygames', 'itch', 'telegram', 'openpaas']);
    for (const id of globalIds) {
      expect(gamePublishPlatform(id)?.group).not.toBe('China');
    }

    const chinaIds = chinaPublishPlatformIds();
    expect(chinaIds).toEqual(['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu', 'douyin']);

    expect(FEATURED_PUBLISH_TARGETS.cn).toEqual(['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu']);
    expect(FEATURED_PUBLISH_TARGETS.global).toEqual(['itch', 'telegram', 'google', 'meta', 'tiktok']);
  });
});
