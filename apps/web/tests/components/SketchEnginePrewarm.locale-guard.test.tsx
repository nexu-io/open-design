// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../../src/i18n';

const capturedLangCodes: Array<string | undefined> = [];

vi.mock('@excalidraw/excalidraw', () => ({
  Excalidraw: ({ langCode }: { langCode?: string }) => {
    useEffect(() => {
      capturedLangCodes.push(langCode);
      // Reproduce @excalidraw/excalidraw's internal setLanguage() side effect:
      // it overwrites document.documentElement.dir and document.documentElement.lang
      // with its own resolved language code (defaulting to "en" when omitted).
      const resolved = langCode ?? 'en';
      document.documentElement.dir =
        resolved === 'ar-SA' || resolved === 'fa-IR' ? 'rtl' : 'ltr';
      document.documentElement.lang = resolved;
    }, [langCode]);
    return <div data-testid="mock-excalidraw" data-lang={langCode ?? ''} />;
  },
}));

import { SketchEnginePrewarm } from '../../src/components/SketchEnginePrewarm';

function LocaleController({ onReady }: { onReady: (setLocale: ReturnType<typeof useI18n>['setLocale']) => void }) {
  const { setLocale } = useI18n();
  useEffect(() => {
    onReady(setLocale);
  }, [onReady, setLocale]);
  return null;
}

describe('OPEND-6500 SketchEnginePrewarm and I18nProvider html[lang] guard', () => {
  afterEach(() => {
    cleanup();
    capturedLangCodes.length = 0;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('passes mapped Japanese langCode to SketchEnginePrewarm and restores <html lang="ja"> after Excalidraw mutates it', async () => {
    vi.useFakeTimers();
    render(
      <I18nProvider initial="ja">
        <SketchEnginePrewarm />
      </I18nProvider>,
    );

    expect(document.documentElement.lang).toBe('ja');

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(capturedLangCodes).toEqual(['ja-JP']);
    // Flush MutationObserver microtasks restoring canonical app locale.
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.documentElement.lang).toBe('ja');
    expect(document.documentElement.dir).toBe('ltr');

    // Even if an external library forcibly overwrites <html lang="en">, I18nProvider restores "ja".
    await act(async () => {
      document.documentElement.lang = 'en';
      await Promise.resolve();
    });
    expect(document.documentElement.lang).toBe('ja');
  });

  it('preserves authoritative <html lang> and <html dir> across live locale switches and RTL locales', async () => {
    let switchLocale: ReturnType<typeof useI18n>['setLocale'] | null = null;
    render(
      <I18nProvider initial="ar">
        <LocaleController onReady={(fn) => { switchLocale = fn; }} />
      </I18nProvider>,
    );

    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');

    // Simulate third-party canvas mutating both lang and dir to English LTR.
    await act(async () => {
      document.documentElement.setAttribute('lang', 'en');
      document.documentElement.setAttribute('dir', 'ltr');
      await Promise.resolve();
    });
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');

    // Hot-switch to zh-CN, then ja, verifying each locale owns <html lang> and <html dir>.
    await act(async () => {
      switchLocale?.('zh-CN');
      await Promise.resolve();
    });
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.documentElement.dir).toBe('ltr');

    await act(async () => {
      switchLocale?.('ja');
      document.documentElement.lang = 'en';
      await Promise.resolve();
    });
    expect(document.documentElement.lang).toBe('ja');
    expect(document.documentElement.dir).toBe('ltr');
  });
});
