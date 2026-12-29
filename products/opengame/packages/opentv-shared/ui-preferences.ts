export type UiThemeMode = 'light' | 'dark' | 'system';
export type UiLocale =
  | 'zh-CN'
  | 'en-US'
  | 'ja-JP'
  | 'ko-KR'
  | 'de-DE'
  | 'es-ES'
  | 'fr-FR'
  | 'it-IT'
  | 'pt-BR'
  | 'ru-RU'
  | 'tr-TR'
  | 'system';
export type UiCanvasInputMode = 'auto' | 'trackpad' | 'mouse';
export type UiCanvasScrollbarMode = 'auto' | 'always' | 'hidden';

export interface PersistedUiPreferences {
  theme?: UiThemeMode;
  locale?: UiLocale;
  canvasInputMode?: UiCanvasInputMode;
  canvasScrollbarMode?: UiCanvasScrollbarMode;
  canvasMinimapVisible?: boolean;
  drawerPinned?: boolean;
}

export type UiPreferenceKey = keyof PersistedUiPreferences;
export type UiPreferenceSource = 'explicit' | 'migrated';
export type UiPreferenceWriteSource = UiPreferenceSource | 'initial-locale' | 'legacy-locale';
export type UiPreferenceSources = Partial<Record<UiPreferenceKey, UiPreferenceSource>>;

export interface BootstrappedUiPreferences {
  values: PersistedUiPreferences;
  sources: UiPreferenceSources;
}

export const UI_PREFERENCES_BOOTSTRAP_ELEMENT_ID = 'opentv-ui-preferences';
export const UI_PREFERENCES_SYNCED_STORAGE_KEY = '__syncedUiPrefs';

export const UI_PREFERENCE_KEYS: readonly UiPreferenceKey[] = [
  'theme',
  'locale',
  'canvasInputMode',
  'canvasScrollbarMode',
  'canvasMinimapVisible',
  'drawerPinned',
] as const;

export { LEGACY_STORAGE_PREFIXES } from './brand.ts';

export function parseUiThemeMode(raw: unknown): UiThemeMode | undefined {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : undefined;
}

export function parseUiLocale(raw: unknown): UiLocale | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === 'system') return 'system';
  const base = trimmed.toLowerCase().split(/[-_]/)[0];
  if (base === 'zh') return 'zh-CN';
  if (base === 'en') return 'en-US';
  if (base === 'ja') return 'ja-JP';
  if (base === 'ko') return 'ko-KR';
  if (base === 'de') return 'de-DE';
  if (base === 'es') return 'es-ES';
  if (base === 'fr') return 'fr-FR';
  if (base === 'it') return 'it-IT';
  if (base === 'pt') return 'pt-BR';
  if (base === 'ru') return 'ru-RU';
  if (base === 'tr') return 'tr-TR';
  return undefined;
}

export function parseUiCanvasInputMode(raw: unknown): UiCanvasInputMode | undefined {
  return raw === 'auto' || raw === 'trackpad' || raw === 'mouse' ? raw : undefined;
}

export function parseUiCanvasScrollbarMode(raw: unknown): UiCanvasScrollbarMode | undefined {
  return raw === 'auto' || raw === 'always' || raw === 'hidden' ? raw : undefined;
}

export function parseUiBoolean(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return undefined;
}

export function parseUiPreferenceSource(raw: unknown): UiPreferenceSource | undefined {
  return raw === 'explicit' || raw === 'migrated' ? raw : undefined;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

export function extractPersistedUiPreferences(raw: unknown): PersistedUiPreferences {
  const record = asRecord(raw);
  if (!record) return {};

  const result: PersistedUiPreferences = {};
  const theme =
    parseUiThemeMode(record.theme) ??
    parseUiThemeMode(record.appearance) ??
    parseUiThemeMode(record.colorScheme);
  if (theme !== undefined) result.theme = theme;

  const locale = parseUiLocale(record.locale) ?? parseUiLocale(record.language);
  if (locale !== undefined) result.locale = locale;

  const canvasInputMode = parseUiCanvasInputMode(record.canvasInputMode);
  if (canvasInputMode !== undefined) result.canvasInputMode = canvasInputMode;

  const canvasScrollbarMode = parseUiCanvasScrollbarMode(record.canvasScrollbarMode);
  if (canvasScrollbarMode !== undefined) result.canvasScrollbarMode = canvasScrollbarMode;

  const canvasMinimapVisible = parseUiBoolean(record.canvasMinimapVisible);
  if (canvasMinimapVisible !== undefined) result.canvasMinimapVisible = canvasMinimapVisible;

  const drawerPinned = parseUiBoolean(record.drawerPinned);
  if (drawerPinned !== undefined) result.drawerPinned = drawerPinned;

  return result;
}

/**
 * Extracts persisted UI preferences from a full OpenTV config object,
 * preferring canonical `settings.*` while gracefully falling back to legacy
 * top-level or `uiPreferences` / `preferences` shapes.
 */
export function extractConfigUiPreferences(config: unknown): PersistedUiPreferences {
  const root = asRecord(config);
  if (!root) return {};

  const legacyLayers = [
    extractPersistedUiPreferences(root),
    extractPersistedUiPreferences(root.preferences),
    extractPersistedUiPreferences(root.uiPreferences),
    extractPersistedUiPreferences(root.settings),
  ];

  const merged: PersistedUiPreferences = {};
  for (const layer of legacyLayers) {
    for (const key of UI_PREFERENCE_KEYS) {
      const value = layer[key];
      if (value !== undefined) {
        (merged as Record<string, unknown>)[key] = value;
      }
    }
  }
  return merged;
}

export function sanitizeUiPreferenceSources(
  raw: unknown,
  values: PersistedUiPreferences,
): UiPreferenceSources {
  const record = asRecord(raw);
  if (!record) return {};
  const sources: UiPreferenceSources = {};
  for (const key of UI_PREFERENCE_KEYS) {
    if (values[key] === undefined) continue;
    const source = parseUiPreferenceSource(record[key]);
    if (source) sources[key] = source;
  }
  return sources;
}

export function serializeUiPreferenceValue(
  key: UiPreferenceKey,
  value: PersistedUiPreferences[UiPreferenceKey],
): string | null {
  if (value === undefined) return null;
  if (key === 'canvasMinimapVisible' || key === 'drawerPinned') {
    return value ? '1' : '0';
  }
  return typeof value === 'string' ? value : null;
}

export function parseStoredUiPreferenceValue<K extends UiPreferenceKey>(
  key: K,
  raw: string | null | undefined,
): PersistedUiPreferences[K] | undefined {
  if (raw === null || raw === undefined) return undefined;
  switch (key) {
    case 'theme':
      return parseUiThemeMode(raw) as PersistedUiPreferences[K] | undefined;
    case 'locale':
      return parseUiLocale(raw) as PersistedUiPreferences[K] | undefined;
    case 'canvasInputMode':
      return parseUiCanvasInputMode(raw) as PersistedUiPreferences[K] | undefined;
    case 'canvasScrollbarMode':
      return parseUiCanvasScrollbarMode(raw) as PersistedUiPreferences[K] | undefined;
    case 'canvasMinimapVisible':
    case 'drawerPinned':
      return parseUiBoolean(raw) as PersistedUiPreferences[K] | undefined;
    default:
      return undefined;
  }
}

export function resolveUiPreferenceValue<T extends string>(options: {
  serverValue: T | undefined;
  serverSource: UiPreferenceSource | undefined;
  localValue: T | null;
  syncedValue: T | undefined;
}): { value: T | undefined; origin: 'server' | 'local' | 'none' } {
  const { serverValue, serverSource, localValue, syncedValue } = options;
  if (serverValue !== undefined) {
    if (localValue === null || localValue === serverValue) {
      return { value: serverValue, origin: 'server' };
    }
    if (syncedValue !== undefined && localValue === syncedValue) {
      return { value: serverValue, origin: 'server' };
    }
    if (syncedValue !== undefined && localValue !== syncedValue) {
      return { value: localValue, origin: 'local' };
    }
    if (serverSource !== 'migrated') {
      return { value: serverValue, origin: 'server' };
    }
    return { value: localValue, origin: 'local' };
  }
  if (localValue !== null) {
    return { value: localValue, origin: 'local' };
  }
  return { value: undefined, origin: 'none' };
}

function escapeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function parseBootstrappedUiPreferences(raw: unknown): BootstrappedUiPreferences {
  const record = asRecord(raw);
  if (!record) return { values: {}, sources: {} };
  const values = extractPersistedUiPreferences(record.values ?? record);
  const sources = sanitizeUiPreferenceSources(record.sources, values);
  return { values, sources };
}

export function readBootstrappedUiPreferencesFromDocument(
  doc: Pick<Document, 'getElementById'> | null | undefined = typeof document !== 'undefined' ? document : undefined,
): BootstrappedUiPreferences {
  if (!doc) return { values: {}, sources: {} };
  try {
    const el = doc.getElementById(UI_PREFERENCES_BOOTSTRAP_ELEMENT_ID);
    const text = el?.textContent?.trim();
    if (!text) return { values: {}, sources: {} };
    return parseBootstrappedUiPreferences(JSON.parse(text));
  } catch {
    // fail-open: malformed bootstrap JSON falls back to local/default UI preferences
    return { values: {}, sources: {} };
  }
}

export function serializeUiPreferencesTag(bootstrap: BootstrappedUiPreferences): string {
  const values = extractPersistedUiPreferences(bootstrap.values);
  const payload = escapeJsonForHtmlScript({
    values,
    sources: sanitizeUiPreferenceSources(bootstrap.sources, values),
  });
  return `<script type="application/json" id="${UI_PREFERENCES_BOOTSTRAP_ELEMENT_ID}">${payload}</script>`;
}

const THEME_SYNC_SCRIPT_ANCHOR = '<script data-otv-theme-boot>';

export function injectUiPreferencesIntoHtml(
  html: string,
  bootstrap: BootstrappedUiPreferences,
): string {
  const values = extractPersistedUiPreferences(bootstrap.values);
  const sources = sanitizeUiPreferenceSources(bootstrap.sources, values);
  let nextHtml = html;

  if (values.theme === 'light' || values.theme === 'dark') {
    nextHtml = nextHtml.replace(
      /(<html\b[^>]*\bdata-theme=")(?:dark|light)(")/i,
      `$1${values.theme}$2`,
    );
    const targetColor = values.theme === 'light' ? '#f7f8fa' : '#0d0d10';
    nextHtml = nextHtml.replace(
      /(<meta\b[^>]*\bname="theme-color"[^>]*\bcontent=")[^"]*(")/i,
      `$1${targetColor}$2`,
    );
  }
  if (values.locale && values.locale !== 'system') {
    const htmlLang = values.locale === 'en-US' ? 'en' : values.locale;
    nextHtml = nextHtml.replace(
      /(<html\b[^>]*\blang=")[^"]*(")/i,
      `$1${htmlLang}$2`,
    );
  }

  const tag = serializeUiPreferencesTag({ values, sources });
  const anchorIdx = nextHtml.indexOf(THEME_SYNC_SCRIPT_ANCHOR);
  if (anchorIdx !== -1) {
    return `${nextHtml.slice(0, anchorIdx)}${tag}\n    ${nextHtml.slice(anchorIdx)}`;
  }
  const headCloseIdx = nextHtml.search(/<\/head>/i);
  if (headCloseIdx === -1) return `${tag}${nextHtml}`;
  return `${nextHtml.slice(0, headCloseIdx)}${tag}\n${nextHtml.slice(headCloseIdx)}`;
}
