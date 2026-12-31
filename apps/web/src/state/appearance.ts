import { getOpenDesignHost } from '@open-design/host';
import type { AppTheme } from '../types';
import {
  DEFAULT_APP_THEME,
  getAppTheme,
  resolveAppTheme,
} from './theme-registry';

const ACCENT_VARS = [
  '--accent',
  '--accent-strong',
  '--accent-soft',
  '--accent-tint',
  '--accent-hover',
] as const;

export const DEFAULT_ACCENT_COLOR = '#353535';
export const ACCENT_SWATCHES = [
  DEFAULT_ACCENT_COLOR,
  '#202020',
  '#848484',
  '#87ea5c',
  '#0d5400',
  '#1A74FF',
  '#FFBA12',
  '#FF7528',
  '#F04142',
] as const;

export function normalizeAccentColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function resolveAccentColor(value: unknown): string {
  return normalizeAccentColor(value) ?? DEFAULT_ACCENT_COLOR;
}

function accentVars(accentColor: string): Record<(typeof ACCENT_VARS)[number], string> {
  return {
    '--accent': accentColor,
    // Keep these mix ratios in sync with the pre-hydration script in app/layout.tsx.
    '--accent-strong': `color-mix(in srgb, ${accentColor} 82%, var(--text-strong))`,
    '--accent-soft': `color-mix(in srgb, ${accentColor} 12%, var(--bg-subtle))`,
    '--accent-tint': `color-mix(in srgb, ${accentColor} 6%, var(--bg-panel))`,
    '--accent-hover': `color-mix(in srgb, ${accentColor} 86%, var(--text-strong))`,
  };
}

/**
 * Stamp the resolved appearance onto <html>.
 *
 * `data-theme` carries the theme's TONE (`light`/`dark`) because every
 * existing CSS rule and JS theme reader keys off exactly those two values.
 * `data-theme-id` carries the six-value palette identity used by the token
 * overrides in tokens.css. The desktop host only understands the tone.
 */
export function applyAppearanceToDocument({
  theme,
  accentColor,
}: {
  theme?: AppTheme;
  accentColor?: string;
}): void {
  const resolvedTheme = resolveAppTheme(theme ?? DEFAULT_APP_THEME);
  const definition = getAppTheme(resolvedTheme);
  const root = document.documentElement;
  root.setAttribute('data-theme', definition.tone);
  root.setAttribute('data-theme-id', definition.id);
  // Desktop shell: keep the native window appearance (the macOS vibrancy
  // glass material) in step with the app theme. Without this the glass
  // follows the OS appearance, so the light app over a dark OS sat on dark
  // glass and read as a muddy gray (#94). Feature-detected — browsers and
  // older host builds have no appearance capability.
  getOpenDesignHost()?.appearance?.setTheme(definition.tone);

  const normalized = resolveAccentColor(accentColor);
  const resolvedAccent =
    normalized === DEFAULT_ACCENT_COLOR && definition.id !== 'light'
      ? definition.accent
      : normalized;
  const vars = accentVars(resolvedAccent);
  for (const name of ACCENT_VARS) {
    root.style.setProperty(name, vars[name]);
  }
}
