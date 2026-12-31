// @vitest-environment jsdom
//
// The app ships six palettes. `data-theme` stays the resolved TONE so every
// existing light/dark CSS rule and JS reader keeps working, while the new
// `data-theme-id` attribute selects the named palette. These specs pin the
// registry contract, the coerce-on-read rule for legacy/unknown persisted
// ids, and the pre-hydration inline script that paints before React mounts.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyAppearanceToDocument } from '../../src/state/appearance';
import { DEFAULT_CONFIG, loadConfig } from '../../src/state/config';
import {
  APP_THEMES,
  DEFAULT_APP_THEME,
  resolveAppTheme,
} from '../../src/state/theme-registry';
import type { AppConfig } from '../../src/types';

const STORAGE_KEY = 'open-design:config';
const store = new Map<string, string>();

const EXPECTED_THEME_TONES = {
  light: 'light',
  dark: 'dark',
  midnight: 'dark',
  nord: 'dark',
  sepia: 'light',
  contrast: 'dark',
} as const;

vi.stubGlobal('localStorage', {
  getItem: vi.fn((key: string) => store.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => {
    store.set(key, value);
  }),
  removeItem: vi.fn((key: string) => {
    store.delete(key);
  }),
  clear: vi.fn(() => {
    store.clear();
  }),
});

function persist(config: Record<string, unknown>): void {
  store.set(STORAGE_KEY, JSON.stringify(config));
}

function stubSystemPrefersDark(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-color-scheme: dark'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

function clearDocumentAppearance(): void {
  const root = document.documentElement;
  root.removeAttribute('data-theme');
  root.removeAttribute('data-theme-id');
  for (const name of [
    '--accent',
    '--accent-strong',
    '--accent-soft',
    '--accent-tint',
    '--accent-hover',
  ]) {
    root.style.removeProperty(name);
  }
}

describe('theme registry', () => {
  it('ships exactly the six picker themes in order', () => {
    expect(APP_THEMES.map((theme) => theme.id)).toEqual([
      'light',
      'dark',
      'midnight',
      'nord',
      'sepia',
      'contrast',
    ]);
    expect(DEFAULT_APP_THEME).toBe('light');
  });

  it('maps every id to its tone', () => {
    expect(
      Object.fromEntries(APP_THEMES.map((theme) => [theme.id, theme.tone])),
    ).toEqual(EXPECTED_THEME_TONES);
  });

  it('ships a distinct readable accent per theme', () => {
    expect(new Set(APP_THEMES.map((theme) => theme.accent)).size).toBe(
      APP_THEMES.length,
    );
    for (const theme of APP_THEMES) {
      expect(theme.accent).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('resolves legacy system and unknown values to light', () => {
    expect(resolveAppTheme(undefined)).toBe('light');
    expect(resolveAppTheme(null)).toBe('light');
    expect(resolveAppTheme('system')).toBe('light');
    expect(resolveAppTheme('solarized')).toBe('light');
    expect(resolveAppTheme(42)).toBe('light');
  });

  it('preserves every valid theme id, including legacy dark', () => {
    for (const theme of APP_THEMES) {
      expect(resolveAppTheme(theme.id)).toBe(theme.id);
    }
    expect(resolveAppTheme('dark')).toBe('dark');
  });
});

describe('theme preference — persisted config', () => {
  beforeEach(() => {
    store.clear();
  });

  it('defaults a fresh install to the light theme', () => {
    expect(DEFAULT_CONFIG.theme).toBe('light');
    expect(loadConfig().theme).toBe('light');
  });

  it('preserves every valid saved theme id', () => {
    for (const theme of APP_THEMES) {
      persist({ theme: theme.id, accentColor: '#4F46E5' });
      const config = loadConfig();
      expect(config.theme).toBe(theme.id);
      expect(config.accentColor).toBe('#4f46e5');
    }
  });

  it('keeps a legacy dark preference as dark', () => {
    persist({ theme: 'dark' });

    expect(loadConfig().theme).toBe('dark');
  });

  it('coerces a persisted system theme to light even when the OS prefers dark', () => {
    stubSystemPrefersDark();
    persist({ theme: 'system' });

    const config = loadConfig();

    expect(config.theme).toBe('light');
    const written = JSON.parse(store.get(STORAGE_KEY) ?? '{}') as Partial<AppConfig>;
    expect(written.theme).toBe('light');
  });

  it('coerces an unknown persisted theme to light and rewrites it', () => {
    persist({ theme: 'solarized' });

    expect(loadConfig().theme).toBe('light');

    const written = JSON.parse(store.get(STORAGE_KEY) ?? '{}') as Partial<AppConfig>;
    expect(written.theme).toBe('light');
  });
});

describe('theme preference — document', () => {
  afterEach(clearDocumentAppearance);

  it('stamps the tone and id for a light-tone palette', () => {
    applyAppearanceToDocument({ theme: 'sepia', accentColor: '#059669' });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('sepia');
  });

  it('stamps the tone and id for a dark-tone palette', () => {
    applyAppearanceToDocument({ theme: 'midnight', accentColor: '#4F46E5' });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('midnight');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#4f46e5');
  });

  it('uses the theme accent when a non-light theme still has the light default accent', () => {
    applyAppearanceToDocument({ theme: 'midnight', accentColor: '#353535' });
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#1a74ff',
    );

    applyAppearanceToDocument({ theme: 'sepia', accentColor: '#353535' });
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#8a5a2b',
    );
  });

  it('falls back to light for missing or unknown themes', () => {
    applyAppearanceToDocument({ accentColor: '#059669' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('light');

    applyAppearanceToDocument({
      theme: 'system' as unknown as AppConfig['theme'],
      accentColor: '#059669',
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('light');
  });

  it('overwrites stale attributes left on the root element', () => {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.setAttribute('data-theme-id', 'sepia');

    applyAppearanceToDocument({ theme: 'contrast', accentColor: '#10B981' });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('contrast');
  });
});

describe('theme preference — pre-hydration script', () => {
  const layoutPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../app/layout.tsx',
  );

  function layoutSource(): string {
    return readFileSync(layoutPath, 'utf8');
  }

  function runThemeInitScript(): void {
    const match = /const themeInitScript = `([^`]*)`;/.exec(layoutSource());
    if (!match?.[1]) throw new Error('themeInitScript not found in app/layout.tsx');
    // eslint-disable-next-line no-new-func
    new Function(match[1])();
  }

  afterEach(() => {
    clearDocumentAppearance();
    store.clear();
  });

  it('keeps its inline id-to-tone map in sync with the registry', () => {
    const match = /var themeMap=(\{[^}]*\});/.exec(layoutSource());
    if (!match?.[1]) throw new Error('themeMap not found in app/layout.tsx');
    // eslint-disable-next-line no-new-func
    const bootMap = new Function(`return (${match[1]});`)() as Record<string, string>;

    expect(bootMap).toEqual(
      Object.fromEntries(APP_THEMES.map((theme) => [theme.id, theme.tone])),
    );
  });

  it('keeps its inline accent map in sync with the registry', () => {
    const match = /var accentMap=(\{[^}]*\});/.exec(layoutSource());
    if (!match?.[1]) throw new Error('accentMap not found in app/layout.tsx');
    // eslint-disable-next-line no-new-func
    const bootMap = new Function(`return (${match[1]});`)() as Record<string, string>;

    expect(bootMap).toEqual(
      Object.fromEntries(APP_THEMES.map((theme) => [theme.id, theme.accent])),
    );
  });

  it('paints every valid theme with its tone and id before hydration', () => {
    for (const theme of APP_THEMES) {
      clearDocumentAppearance();
      persist({ theme: theme.id });

      runThemeInitScript();

      expect(document.documentElement.getAttribute('data-theme')).toBe(theme.tone);
      expect(document.documentElement.getAttribute('data-theme-id')).toBe(theme.id);
    }
  });

  it('paints light before hydration for legacy system and unknown themes', () => {
    stubSystemPrefersDark();
    for (const persisted of ['system', 'solarized']) {
      clearDocumentAppearance();
      store.set(STORAGE_KEY, JSON.stringify({ theme: persisted }));

      runThemeInitScript();

      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.getAttribute('data-theme-id')).toBe('light');
    }
  });

  it('still stamps both attributes when storage access throws', () => {
    const getItem = localStorage.getItem as ReturnType<typeof vi.fn>;
    getItem.mockImplementationOnce(() => {
      throw new Error('storage blocked');
    });

    runThemeInitScript();

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-id')).toBe('light');
  });

  it('keeps applying the persisted accent', () => {
    persist({ theme: 'nord', accentColor: '#EF4444' });

    runThemeInitScript();

    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#ef4444');
  });

  it('paints the theme accent when the persisted accent is the light default', () => {
    persist({ theme: 'midnight', accentColor: '#353535' });

    runThemeInitScript();

    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#1a74ff');
  });
});
