// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, LOCALE_STORAGE_KEY, languages, readLocale, readLocaleChoice, useI18n, type Locale } from './I18n';
import {
  LANDING_LOCALE_STORAGE_KEY,
  landingLocaleToStudioLocale,
  readInitialLocaleChoice,
  studioLocaleToLandingLocale,
} from './initialLocale';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const EXPECTED_LOCALE_PAIRS: ReadonlyArray<readonly [string, Locale]> = [
  ['en', 'en'],
  ['zh', 'zh-CN'],
  ['ja', 'ja'],
  ['ko', 'ko'],
  ['de', 'de'],
  ['fr', 'fr'],
  ['ru', 'ru'],
  ['es', 'es'],
  ['pt-br', 'pt-BR'],
  ['it', 'it'],
  ['tr', 'tr'],
];

let root: Root;
let host: HTMLDivElement;

function LocaleProbe() {
  const { locale, localeExplicit, setLocale } = useI18n();
  return (
    <div>
      <output data-testid="locale">{locale}</output>
      <output data-testid="explicit">{String(localeExplicit)}</output>
      {languages.map(language => (
        <button key={language.locale} data-locale={language.locale} onClick={() => setLocale(language.locale)}>
          {language.label}
        </button>
      ))}
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['unsupported']);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('unsupported');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  history.replaceState(null, '', '/');
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

describe('landing <-> studio 11-locale mapping', () => {
  it('maps all 11 locales bijectively between od-landing and Studio', () => {
    expect(EXPECTED_LOCALE_PAIRS).toHaveLength(languages.length);
    for (const [landing, studio] of EXPECTED_LOCALE_PAIRS) {
      expect(studioLocaleToLandingLocale(studio)).toBe(landing);
      expect(landingLocaleToStudioLocale(landing)).toBe(studio);
      expect(landingLocaleToStudioLocale(studioLocaleToLandingLocale(studio))).toBe(studio);
    }
  });

  it('normalizes casing, underscores, and BCP-47 region/script variants', () => {
    expect(landingLocaleToStudioLocale('ZH')).toBe('zh-CN');
    expect(landingLocaleToStudioLocale('zh-CN')).toBe('zh-CN');
    expect(landingLocaleToStudioLocale('zh_CN')).toBe('zh-CN');
    expect(landingLocaleToStudioLocale('zh-Hans-SG')).toBe('zh-CN');
    expect(landingLocaleToStudioLocale('zh-TW')).toBe('zh-CN');
    expect(landingLocaleToStudioLocale('pt-BR')).toBe('pt-BR');
    expect(landingLocaleToStudioLocale('PT_br')).toBe('pt-BR');
    expect(landingLocaleToStudioLocale('pt')).toBe('pt-BR');
    expect(landingLocaleToStudioLocale('ja-JP')).toBe('ja');
    expect(landingLocaleToStudioLocale('en-US')).toBe('en');
    expect(landingLocaleToStudioLocale(' ko ')).toBe('ko');
  });

  it('rejects unsupported, empty, and prototype-property strings', () => {
    for (const invalid of [null, undefined, '', '   ', 'invalid', 'ar', 'nl', 'vi', 'pl', 'th', 'constructor', '__proto__', 'toString']) {
      expect(landingLocaleToStudioLocale(invalid)).toBeUndefined();
    }
  });
});

describe('bidirectional locale preference sync (OPEND-8213)', () => {
  it('adopts od.preferredLocale on first Studio visit and aligns motion.studio.locale', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'ja');

    expect(readInitialLocaleChoice(true)).toEqual({ locale: 'ja', explicit: true });
    expect(readLocaleChoice()).toEqual({ locale: 'ja', explicit: true });

    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(host.querySelector('[data-testid="explicit"]')?.textContent).toBe('true');
    expect(document.documentElement.lang).toBe('ja');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe('ja');
  });

  it('prefers newer landing od.preferredLocale over stale motion.studio.locale and aligns both', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'ja');

    expect(readLocale()).toBe('ja');
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe('ja');
  });

  it('writes back mapped landing code to od.preferredLocale for every Studio language switch', () => {
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    for (const [landing, studio] of EXPECTED_LOCALE_PAIRS) {
      act(() => host.querySelector<HTMLButtonElement>(`[data-locale="${studio}"]`)!.click());
      expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe(studio);
      expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe(studio);
      expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe(landing);
      expect(readLocale()).toBe(studio);
    }
  });

  it('honors explicit ?od_locale= handoff over stored preferences, persists both keys, and strips od_locale from URL', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'fr');
    history.replaceState({ from: 'landing' }, '', '/studio/explore?tab=templates&od_locale=pt-br#featured');

    expect(readInitialLocaleChoice(true)).toEqual({ locale: 'pt-BR', explicit: true });
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));

    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('pt-BR');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('pt-BR');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe('pt-br');
    expect(location.pathname).toBe('/studio/explore');
    expect(location.search).toBe('?tab=templates');
    expect(location.hash).toBe('#featured');
    expect(history.state).toEqual({ from: 'landing' });

    // A later manual Studio switch must not be overridden by the consumed handoff param.
    act(() => host.querySelector<HTMLButtonElement>('[data-locale="ko"]')!.click());
    expect(readLocale()).toBe('ko');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ko');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe('ko');
  });

  it('honors legacy ?locale= query parameter, strips it from URL, and prefers ?od_locale= when both are present (OPEND-8731)', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'zh');
    history.replaceState({ from: 'direct' }, '', '/odi?view=chat&locale=en#top');

    expect(readInitialLocaleChoice(true)).toEqual({ locale: 'en', explicit: true });
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));

    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBe('en');
    expect(location.pathname).toBe('/odi');
    expect(location.search).toBe('?view=chat');
    expect(location.hash).toBe('#top');
    expect(history.state).toEqual({ from: 'direct' });

    // ?od_locale= takes precedence over ?locale= when both are supplied, and both are stripped.
    act(() => root.unmount());
    root = createRoot(host);
    history.replaceState(null, '', '/odi?od_locale=ja&locale=en');
    expect(readInitialLocaleChoice(true)).toEqual({ locale: 'ja', explicit: true });
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(location.search).toBe('');
  });

  it('updates live on cross-tab od.preferredLocale storage events without writing back into storage', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'en');
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('en');

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: LANDING_LOCALE_STORAGE_KEY, newValue: 'zh' }));
    });
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(setItemSpy).not.toHaveBeenCalled();

    // Removing od.preferredLocale in another tab falls back to motion.studio.locale if still valid.
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: LANDING_LOCALE_STORAGE_KEY, newValue: null }));
    });
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('en');
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('keeps an existing motion.studio.locale untouched when od.preferredLocale is absent', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));

    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('zh-CN');
    expect(localStorage.getItem(LANDING_LOCALE_STORAGE_KEY)).toBeNull();
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('respects an active route locale override while recording cross-tab od.preferredLocale updates for route exit', () => {
    let clearRouteLocale!: () => void;
    function RouteProbe() {
      clearRouteLocale = useI18n().clearRouteLocale;
      return <LocaleProbe />;
    }
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    act(() => root.render(<I18nProvider initialRouteLocale="de"><RouteProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('de');

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: LANDING_LOCALE_STORAGE_KEY, newValue: 'ko' }));
    });
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('de');

    act(() => clearRouteLocale());
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ko');
  });

  it('falls back cleanly on invalid od.preferredLocale and private-mode storage errors', () => {
    setCachedCloudDisklessMode(true);
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'unsupported-code');
    localStorage.setItem(LOCALE_STORAGE_KEY, 'de');
    expect(readLocale()).toBe('de');

    localStorage.clear();
    localStorage.setItem(LANDING_LOCALE_STORAGE_KEY, 'invalid');
    history.replaceState(null, '', '/?od_locale=not-a-locale');
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr-FR']);
    expect(readLocale()).toBe('fr');

    // Private browsing denies getItem and setItem: switching still works in memory without throwing.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(readLocale()).toBe('fr');
    act(() => root.render(<I18nProvider><LocaleProbe /></I18nProvider>));
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('fr');
    act(() => host.querySelector<HTMLButtonElement>('[data-locale="ko"]')!.click());
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ko');
    expect(document.documentElement.lang).toBe('ko');
  });
});
