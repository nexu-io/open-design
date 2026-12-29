import { extractConfigUiPreferences, type UiLocale } from '../../../../packages/opentv-shared/ui-preferences.ts';
import type { OpenTvConfigFile } from './store.ts';

// Called inside the provider file lock. A delayed first launch must never
// replace a manual selection or materialize unrelated settings defaults.
export function initializeLocale(config: OpenTvConfigFile, locale: UiLocale | undefined, automatic: boolean): OpenTvConfigFile | null {
  if (!locale) return null;
  const current = extractConfigUiPreferences(config).locale;
  // A rediscovered local choice may replace only an inferred or migrated value.
  // Recheck under the lock even if the HTML and settings GET both saw it.
  if (current && (automatic || (config.desktopLocaleDefault !== current && config.uiPreferenceSources?.locale !== 'migrated'))) return null;
  for (const field of [config.settings, config.uiPreferenceSources]) {
    if (field !== undefined && (!field || typeof field !== 'object' || Array.isArray(field))) return null;
  }
  return {
    ...config,
    settings: { ...config.settings, locale },
    // Pin a concrete choice across restarts but let an older origin reveal
    // a manual preference that was invisible on the temporary upgrade port.
    desktopLocaleDefault: automatic ? locale : undefined,
    uiPreferenceSources: { ...config.uiPreferenceSources, locale: 'explicit' },
  };
}
