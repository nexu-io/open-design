/**
 * Prism CMS-aligned schema, locale fallback chain, template interpolation,
 * and deterministic resolver for channel error catalog entries.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 */

import { CHANNEL_PLATFORMS, type ChannelPlatform } from '../channels.ts';
import {
  CHANNEL_ERROR_CODES,
  isChannelErrorCode,
  type ChannelErrorCode,
  type ChannelErrorSeverity,
} from './codes.ts';

const SUPPORTED_ERROR_LOCALES = [
  'zh-CN', 'en-US', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru',
] as const;

export type SupportedErrorLocale = (typeof SUPPORTED_ERROR_LOCALES)[number];

export type ChannelErrorActionKind = 'link' | 'guide' | 'retry' | 'billing' | 'copy';

export type ChannelErrorAction = {
  id: string;
  label: string;
  kind: ChannelErrorActionKind;
  url?: string;
  command?: string;
};

export type ChannelErrorContent = {
  title: string;
  summary: string;
  bullets?: string[];
  hint?: string;
  guideStepHint?: string;
  actions?: ChannelErrorAction[];
};

export type ChannelErrorPlatformOverride = Partial<ChannelErrorContent>;

export type ChannelErrorEntry = {
  code: ChannelErrorCode;
  severity: ChannelErrorSeverity;
  retryable?: boolean;
  defaultHttpStatus?: number;
  platformOverrides?: Partial<Record<ChannelPlatform, ChannelErrorPlatformOverride>>;
  locales: Partial<Record<SupportedErrorLocale, Partial<ChannelErrorContent>>>;
};

export type ChannelErrorCatalogDocument = {
  schemaVersion: number;
  updatedAt?: string;
  defaultLocale: SupportedErrorLocale;
  entries: Partial<Record<ChannelErrorCode, ChannelErrorEntry>>;
};

export type ChannelErrorTemplateVars = {
  publicOrigin?: string;
  channelsUrl?: string;
  odiUrl?: string;
  billingUrl?: string;
  code?: string;
  rawMessage?: string;
  [key: string]: string | undefined;
};

export type ResolvedChannelError = {
  code: ChannelErrorCode;
  severity: ChannelErrorSeverity;
  retryable: boolean;
  defaultHttpStatus?: number;
  requestedLocale: string;
  resolvedLocale: SupportedErrorLocale;
  platform?: ChannelPlatform;
  title: string;
  summary: string;
  bullets: string[];
  hint?: string;
  guideStepHint?: string;
  actions: ChannelErrorAction[];
  rawMessage?: string;
};

const VALID_SEVERITIES: ReadonlySet<string> = new Set(['error', 'warning', 'info']);
const VALID_ACTION_KINDS: ReadonlySet<string> = new Set(['link', 'guide', 'retry', 'billing', 'copy']);
const VALID_PLATFORMS: ReadonlySet<string> = new Set(CHANNEL_PLATFORMS);
const TEMPLATE_TOKEN_PATTERN = /\{\{([a-zA-Z0-9_]+)\}\}/g;

const LOCALE_ALIAS_MAP: Readonly<Record<string, SupportedErrorLocale>> = {
  zh: 'zh-CN', 'zh-cn': 'zh-CN', 'zh-hans': 'zh-CN', 'zh-sg': 'zh-CN',
  'zh-tw': 'zh-TW', 'zh-hk': 'zh-TW', 'zh-mo': 'zh-TW', 'zh-hant': 'zh-TW',
  en: 'en-US', 'en-us': 'en-US', 'en-gb': 'en-US', 'en-au': 'en-US', 'en-ca': 'en-US',
  ja: 'ja', 'ja-jp': 'ja', ko: 'ko', 'ko-kr': 'ko',
  es: 'es', 'es-es': 'es', 'es-419': 'es', fr: 'fr', 'fr-fr': 'fr',
  de: 'de', 'de-de': 'de', pt: 'pt', 'pt-br': 'pt', 'pt-pt': 'pt',
  ru: 'ru', 'ru-ru': 'ru',
};

export function normalizeErrorLocale(locale?: string): SupportedErrorLocale {
  if (typeof locale !== 'string') return 'en-US';
  const cleaned = locale.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return 'en-US';
  const exact = LOCALE_ALIAS_MAP[cleaned];
  if (exact) return exact;
  const base = cleaned.split('-')[0] ?? '';
  return LOCALE_ALIAS_MAP[base] ?? 'en-US';
}

/**
 * Deterministic 10-locale fallback chain:
 * - zh-TW -> ['zh-TW', 'zh-CN', 'en-US']
 * - zh-CN -> ['zh-CN', 'en-US']
 * - ja/ko/es/fr/de/pt/ru -> [locale, 'en-US']
 * - en-US / unknown -> ['en-US']
 */
export function resolveLocaleChain(locale?: string): SupportedErrorLocale[] {
  const normalized = normalizeErrorLocale(locale);
  if (normalized === 'zh-TW') return ['zh-TW', 'zh-CN', 'en-US'];
  if (normalized === 'en-US') return ['en-US'];
  return [normalized, 'en-US'];
}

export function sanitizeActionUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? undefined : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    // fail-open: drop malformed action URLs without crashing catalog sanitization
    return undefined;
  }
}

export function interpolateTemplate(text: string, vars: ChannelErrorTemplateVars): string {
  return text
    .replace(TEMPLATE_TOKEN_PATTERN, (_match, key: string) => {
      const value = vars[key];
      return typeof value === 'string' && value.length > 0 ? value : '';
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sanitizeActions(raw: unknown): ChannelErrorAction[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const actions: ChannelErrorAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = asNonEmptyString(record.id);
    const label = asNonEmptyString(record.label);
    const kind = asNonEmptyString(record.kind);
    if (!id || !label || !kind || !VALID_ACTION_KINDS.has(kind)) continue;
    const rawUrl = asNonEmptyString(record.url);
    const url = rawUrl && !rawUrl.includes('{{') ? sanitizeActionUrl(rawUrl) : rawUrl;
    const command = asNonEmptyString(record.command);
    actions.push({
      id,
      label,
      kind: kind as ChannelErrorActionKind,
      ...(url ? { url } : {}),
      ...(command ? { command } : {}),
    });
  }
  return actions.length > 0 ? actions : undefined;
}

function sanitizePartialContent(raw: unknown): Partial<ChannelErrorContent> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const out: Partial<ChannelErrorContent> = {};
  const title = asNonEmptyString(record.title);
  const summary = asNonEmptyString(record.summary);
  const hint = asNonEmptyString(record.hint);
  const guideStepHint = asNonEmptyString(record.guideStepHint);
  if (title) out.title = title;
  if (summary) out.summary = summary;
  if (hint) out.hint = hint;
  if (guideStepHint) out.guideStepHint = guideStepHint;
  if (Array.isArray(record.bullets)) {
    const bullets = record.bullets.map(asNonEmptyString).filter((s): s is string => Boolean(s));
    if (bullets.length > 0) out.bullets = bullets;
  }
  const actions = sanitizeActions(record.actions);
  if (actions) out.actions = actions;
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeEntry(code: ChannelErrorCode, raw: unknown): ChannelErrorEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const severity = typeof record.severity === 'string' && VALID_SEVERITIES.has(record.severity)
    ? (record.severity as ChannelErrorSeverity)
    : 'error';
  const rawLocales = record.locales;
  if (!rawLocales || typeof rawLocales !== 'object' || Array.isArray(rawLocales)) return null;
  const locales: Partial<Record<SupportedErrorLocale, Partial<ChannelErrorContent>>> = {};
  for (const [localeKey, value] of Object.entries(rawLocales as Record<string, unknown>)) {
    const normalized = LOCALE_ALIAS_MAP[localeKey.trim().toLowerCase().replace(/_/g, '-')];
    if (!normalized) continue;
    const sanitized = sanitizePartialContent(value);
    if (sanitized) locales[normalized] = sanitized;
  }
  if (Object.keys(locales).length === 0) return null;

  let platformOverrides: Partial<Record<ChannelPlatform, ChannelErrorPlatformOverride>> | undefined;
  if (record.platformOverrides && typeof record.platformOverrides === 'object' && !Array.isArray(record.platformOverrides)) {
    const collected: Partial<Record<ChannelPlatform, ChannelErrorPlatformOverride>> = {};
    for (const [plat, value] of Object.entries(record.platformOverrides as Record<string, unknown>)) {
      if (!VALID_PLATFORMS.has(plat)) continue;
      const sanitized = sanitizePartialContent(value);
      if (sanitized) collected[plat as ChannelPlatform] = sanitized;
    }
    if (Object.keys(collected).length > 0) platformOverrides = collected;
  }

  const defaultHttpStatus = typeof record.defaultHttpStatus === 'number'
    && Number.isInteger(record.defaultHttpStatus)
    && record.defaultHttpStatus >= 100
    && record.defaultHttpStatus <= 599
    ? record.defaultHttpStatus
    : undefined;

  return {
    code,
    severity,
    ...(typeof record.retryable === 'boolean' ? { retryable: record.retryable } : {}),
    ...(defaultHttpStatus !== undefined ? { defaultHttpStatus } : {}),
    ...(platformOverrides ? { platformOverrides } : {}),
    locales,
  };
}

export function sanitizeCatalogDocument(raw: unknown): ChannelErrorCatalogDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const rawEntries = record.entries;
  if (!rawEntries || typeof rawEntries !== 'object' || Array.isArray(rawEntries)) return null;

  const entries: Partial<Record<ChannelErrorCode, ChannelErrorEntry>> = {};
  for (const [key, value] of Object.entries(rawEntries as Record<string, unknown>)) {
    if (!isChannelErrorCode(key)) continue;
    const entry = sanitizeEntry(key, value);
    if (entry) entries[key] = entry;
  }
  if (Object.keys(entries).length === 0) return null;

  const schemaVersion = typeof record.schemaVersion === 'number' && Number.isInteger(record.schemaVersion) && record.schemaVersion > 0
    ? record.schemaVersion
    : 1;
  const defaultLocale = normalizeErrorLocale(typeof record.defaultLocale === 'string' ? record.defaultLocale : 'en-US');
  return {
    schemaVersion,
    ...(asNonEmptyString(record.updatedAt) ? { updatedAt: asNonEmptyString(record.updatedAt) } : {}),
    defaultLocale,
    entries,
  };
}

function buildDefaultTemplateVars(code: ChannelErrorCode, vars?: ChannelErrorTemplateVars, rawMessage?: string): ChannelErrorTemplateVars {
  const publicOrigin = vars?.publicOrigin?.trim().replace(/\/+$/, '') ?? '';
  return {
    ...vars,
    publicOrigin,
    channelsUrl: vars?.channelsUrl ?? (publicOrigin ? `${publicOrigin}/settings/channels` : ''),
    odiUrl: vars?.odiUrl ?? (publicOrigin ? `${publicOrigin}/studio` : ''),
    billingUrl: vars?.billingUrl ?? (publicOrigin ? `${publicOrigin}/settings/subscription` : ''),
    code,
    rawMessage: rawMessage ?? vars?.rawMessage ?? '',
  };
}

function mergeLocalizedFields(
  entry: ChannelErrorEntry,
  chain: readonly SupportedErrorLocale[],
): { resolvedLocale: SupportedErrorLocale; content: Partial<ChannelErrorContent> } {
  let resolvedLocale: SupportedErrorLocale = 'en-US';
  const merged: Partial<ChannelErrorContent> = {};
  for (const candidate of chain) {
    const localized = entry.locales[candidate];
    if (!localized) continue;
    if (!merged.title && localized.title) {
      merged.title = localized.title;
      resolvedLocale = candidate;
    }
    merged.summary ??= localized.summary;
    merged.bullets ??= localized.bullets;
    merged.hint ??= localized.hint;
    merged.guideStepHint ??= localized.guideStepHint;
    merged.actions ??= localized.actions;
  }
  return { resolvedLocale, content: merged };
}

export function resolveChannelErrorEntry(
  catalog: ChannelErrorCatalogDocument,
  code: ChannelErrorCode,
  options: {
    locale?: string;
    platform?: ChannelPlatform;
    vars?: ChannelErrorTemplateVars;
    rawMessage?: string;
  } = {},
): ResolvedChannelError {
  const requestedLocale = options.locale ?? catalog.defaultLocale;
  const chain = resolveLocaleChain(requestedLocale);
  const entry = catalog.entries[code] ?? catalog.entries.TURN_EXECUTION_FAILED;

  if (!entry) {
    return {
      code,
      severity: 'error',
      retryable: false,
      requestedLocale,
      resolvedLocale: chain[chain.length - 1] ?? 'en-US',
      ...(options.platform ? { platform: options.platform } : {}),
      title: code,
      summary: options.rawMessage || code,
      bullets: [],
      actions: [],
      ...(options.rawMessage ? { rawMessage: options.rawMessage } : {}),
    };
  }

  const { resolvedLocale, content } = mergeLocalizedFields(entry, chain);
  const override = options.platform ? entry.platformOverrides?.[options.platform] : undefined;
  const vars = buildDefaultTemplateVars(entry.code, options.vars, options.rawMessage);
  const rawHint = override?.hint ?? content.hint;
  const rawGuideHint = override?.guideStepHint ?? content.guideStepHint;
  const rawActions = override?.actions ?? content.actions ?? [];
  const actions: ChannelErrorAction[] = [];
  for (const action of rawActions) {
    const label = interpolateTemplate(action.label, vars);
    if (!label) continue;
    const interpolatedUrl = action.url ? interpolateTemplate(action.url, vars) : undefined;
    const safeUrl = interpolatedUrl ? sanitizeActionUrl(interpolatedUrl) : undefined;
    if ((action.kind === 'link' || action.kind === 'billing') && action.url && !safeUrl) continue;
    const command = action.command ? interpolateTemplate(action.command, vars) : undefined;
    actions.push({ id: action.id, label, kind: action.kind, ...(safeUrl ? { url: safeUrl } : {}), ...(command ? { command } : {}) });
  }

  return {
    code: entry.code,
    severity: entry.severity,
    retryable: Boolean(entry.retryable),
    ...(entry.defaultHttpStatus !== undefined ? { defaultHttpStatus: entry.defaultHttpStatus } : {}),
    requestedLocale,
    resolvedLocale,
    ...(options.platform ? { platform: options.platform } : {}),
    title: interpolateTemplate(override?.title ?? content.title ?? entry.code, vars),
    summary: interpolateTemplate(override?.summary ?? content.summary ?? options.rawMessage ?? entry.code, vars),
    bullets: (override?.bullets ?? content.bullets ?? []).map((item) => interpolateTemplate(item, vars)).filter(Boolean),
    ...(rawHint ? { hint: interpolateTemplate(rawHint, vars) } : {}),
    ...(rawGuideHint ? { guideStepHint: interpolateTemplate(rawGuideHint, vars) } : {}),
    actions,
    ...(options.rawMessage ? { rawMessage: options.rawMessage } : {}),
  };
}

export function listMissingCatalogCodes(catalog: ChannelErrorCatalogDocument): ChannelErrorCode[] {
  return CHANNEL_ERROR_CODES.filter((code) => !catalog.entries[code]);
}
