// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Outlet, RouterProvider, useMatches } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { MODEL_HUB_LOCALES } from '../../../shared/localized-model-hub';
import { I18nProvider, LOCALE_STORAGE_KEY, useI18n, type Locale } from '../i18n/I18n';
import { matchesAuthReturnPath, readAuthPendingDraft, saveAuthPendingDraft } from '../motion/authRecoveryStore';
import { createAppRouter, type AppRouteHandle } from './createAppRouter';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

function Probe() {
  const { locale } = useI18n();
  const id = (useMatches().at(-1)?.handle as AppRouteHandle | undefined)?.id;
  return <><output>{locale}:{id}</output><Outlet /></>;
}

it('applies each NB3 URL locale on navigation and removes route-specific SEO links when leaving', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
  const router = createAppRouter(<Probe />, { memory: true, initialEntries: ['/explore'] });
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><RouterProvider router={router} /></I18nProvider>));
    for (const locale of MODEL_HUB_LOCALES) {
      await act(async () => { await router.navigate(`/${locale}/models/nano-banana-3`); });
      expect(container.textContent).toBe(`${locale}:model-hub`);
      expect(document.documentElement.lang).toBe(locale);
      expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
      expect(document.head.querySelector('link[data-localized-model-hub][rel=canonical]')?.getAttribute('href')).toContain(`/${locale}/models/nano-banana-3`);
      expect(document.head.querySelectorAll('link[data-localized-model-hub][rel=alternate]')).toHaveLength(MODEL_HUB_LOCALES.length + 1);
    }
    await act(async () => { await router.navigate('/models/nano-banana-3'); });
    expect(container.textContent).toBe('en:model-overview');
    expect(document.head.querySelector('[data-localized-model-hub]')).toBeNull();
    await act(async () => { await router.navigate('/en/models/happywan'); });
    expect(container.textContent).toBe('en:not-found');
  } finally {
    await act(async () => root.unmount());
    router.dispose();
  }
});

it('replaces old and aliased NB3 URLs without losing query, hash, history state or a pending sign-in draft', async () => {
  const search = '?prompt=hello%20world&ref=a&ref=b&tracking_context=old';
  const hash = '#draft';
  const old = '/model-hub/nano-banana-3' + search + hash;
  const draft = saveAuthPendingDraft({ action: 'generic', instruction: 'saved draft', returnTo: old, autoResume: true });
  const container = document.createElement('div');
  const root = createRoot(container);
  const router = createAppRouter(<Probe />, { memory: true, initialEntries: ['/explore'] });
  const state = { source: 'explore', draft: 'in-memory' };
  try {
    await act(async () => root.render(<I18nProvider initialLocale="ja"><RouterProvider router={router} /></I18nProvider>));
    await act(async () => { await router.navigate(old, { state }); });
    expect(router.state.location).toMatchObject({ pathname: '/ja/models/nano-banana-3', search, hash, state });
    expect(router.state.historyAction).toBe('REPLACE');
    history.replaceState(null, '', router.state.location.pathname + search + hash);
    expect(readAuthPendingDraft()).toEqual(draft);
    expect(matchesAuthReturnPath(draft.returnTo)).toBe(true);
    expect(matchesAuthReturnPath('/models/hub/nano-banana-3' + search + hash)).toBe(true);
    expect(matchesAuthReturnPath('/model-hub/happywan' + search + hash)).toBe(false);
    expect(matchesAuthReturnPath('/en/models/nano-banana-3' + search + hash)).toBe(false);
    expect(matchesAuthReturnPath('/model-hub/nano-banana-3?different=1' + hash)).toBe(false);
    expect(matchesAuthReturnPath('/model-hub/nano-banana-3' + search + '#other')).toBe(false);
    await act(async () => { await router.navigate(-1); });
    expect(router.state.location.pathname).toBe('/explore');
    await act(async () => { await router.navigate('/zh/models/nano-banana-3' + search + hash, { state }); });
    expect(router.state.location).toMatchObject({ pathname: '/zh-CN/models/nano-banana-3', search, hash, state });
    expect(router.state.historyAction).toBe('REPLACE');
    expect(container.textContent).toBe('zh-CN:model-hub');
  } finally {
    await act(async () => root.unmount());
    router.dispose();
  }
});

it('keeps a URL locale temporary, restores the preference on exit, and replaces the URL for an explicit language switch', async () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
  const search = '?prompt=hello%20world&ref=a&ref=b';
  const hash = '#draft';
  const state = { draft: 'preserve' };
  let chooseLanguage!: (locale: Locale) => void;
  function LanguageProbe() {
    chooseLanguage = useI18n().setLocale;
    return <Probe />;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  const router = createAppRouter(<LanguageProbe />, { memory: true, initialEntries: ['/ja/models/nano-banana-3' + search + hash] });
  try {
    // The same initial route prop used by the production bootstrap selects the first frame.
    await act(async () => root.render(<I18nProvider initialRouteLocale="ja"><RouterProvider router={router} /></I18nProvider>));
    expect(container.textContent).toBe('ja:model-hub');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');

    await act(async () => {
      localStorage.setItem(LOCALE_STORAGE_KEY, 'fr');
      window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'fr' }));
    });
    expect(container.textContent).toBe('ja:model-hub');
    expect(router.state.location.pathname).toBe('/ja/models/nano-banana-3');
    await act(async () => { await router.navigate('/explore'); });
    expect(container.textContent).toBe('fr:explore');

    await act(async () => { await router.navigate('/ja/models/nano-banana-3' + search + hash, { state }); });
    expect(container.textContent).toBe('ja:model-hub');
    await act(async () => chooseLanguage('de'));
    expect(container.textContent).toBe('de:model-hub');
    expect(router.state.location).toMatchObject({ pathname: '/de/models/nano-banana-3', search, hash, state });
    expect(router.state.historyAction).toBe('REPLACE');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de');
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toContain('/de/models/nano-banana-3');
    await act(async () => { await router.navigate(-1); });
    expect(router.state.location.pathname).toBe('/explore');
    expect(container.textContent).toBe('de:explore');
  } finally {
    await act(async () => root.unmount());
    router.dispose();
  }
});
