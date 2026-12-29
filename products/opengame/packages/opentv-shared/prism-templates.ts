import { BRAND } from './brand.ts';
import {
  WORKFLOW_TEMPLATE_CATEGORIES,
  type AspectRatio,
  type CanvasEdge,
  type CanvasNode,
  type ProjectMetadata,
  type TemplateBeat,
  type WorkflowTemplate,
  type WorkflowTemplateCategory,
  type WorkflowTemplateLocalization,
} from './types.ts';

export const DEFAULT_PRISM_OPENTV_RESOURCE_ID = '59e8f943-a7b5-4279-a93e-63230b575004';
export const DEFAULT_PRISM_INTERACTIVE_RESOURCE_ID = '3a3b8c12-219a-47b7-a7e3-1f992e7beca8';
export const OPENTV_PRISM_PUBLIC_ORIGIN = 'https://r.open-design.ai';
export const OPENTV_PRISM_PAGE_ID = 'templates.opentv';
export const OPENTV_PRISM_INTERACTIVE_PAGE_ID = 'templates.interactive';
export const OPENTV_R2_PUBLIC_ORIGIN = 'https://releases.open-design.ai';
export const OPENTV_R2_BUNDLE_PREFIX = 'open-tv/templates/objects/';
export const OPENTV_R2_MEDIA_PREFIX = 'open-tv/templates/media/';
export const MAX_TEMPLATE_BUNDLE_BYTES = 50 * 1024 * 1024;
export const MAX_TEMPLATE_CREATION_PROMPT_CHARS = 8000;

export const TEMPLATE_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,100}$/i;
export const SHA256_PATTERN = /^[a-f0-9]{64}$/;
export const UUID_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export type PrismEnvironment = 'prod' | 'dev';

export interface TemplateBundleLock {
  sha256: string;
  bytes: number;
  url?: string;
  coverSha256?: string;
  coverUrl?: string;
  previewVideoSha256?: string;
  previewVideoUrl?: string;
}

export interface TemplateDownloadIndex {
  schemaVersion: 1;
  templates: Record<string, TemplateBundleLock>;
}

export interface PrismTemplateRawCard {
  id: string;
  isVisible?: boolean;
  name: string;
  summary: string;
  badge?: string;
  category: WorkflowTemplateCategory;
  kind?: ProjectMetadata['kind'];
  aspectRatio: AspectRatio;
  author?: string;
  estCost?: string;
  nodeCount?: number;
  canvasCount?: number;
  tags?: string[];
  coverImageUrl?: string;
  previewVideoUrl?: string;
  posterGradient?: string;
  posterAccent?: string;
  posterTag?: string;
  source?: string;
  bundleUrl?: string;
  bundleSha256?: string;
  bundleBytes?: number;
  creationPrompt?: string;
  durationLabel?: string;
  episodesLabel?: string;
  sourceUrl?: string;
  models?: string[];
  beats?: TemplateBeat[];
  workflowMode?: 'canvas' | 'agent-remix';
  featured?: boolean;
  workflow?: {
    nodes?: CanvasNode[];
    edges?: CanvasEdge[];
  };
  seo?: {
    title?: string;
    description?: string;
    keywords?: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface PrismTemplatePage {
  pageId: string;
  templates: PrismTemplateRawCard[];
}

export interface PrismTemplateManifestDoc {
  manifestVersion?: string;
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  generation?: number;
  versionId?: string;
  version?: string | null;
  schemaId?: string;
  defaultLocale?: string;
  mainUrl?: string;
}

export interface PrismTemplatePublicationDoc {
  mainVersion?: string;
  resourceId: string;
  environment: string;
  channel: string;
  publicationId: string;
  generation?: number;
  versionId?: string;
  version?: string | null;
  schemaId?: string;
  defaultLocale: string;
  content: Record<string, PrismTemplatePage>;
}

export function prismChannelBaseUrl(origin: string, resourceId: string): string {
  return `${origin}/resources/${encodeURIComponent(resourceId)}/channels/default/`;
}

export function r2TemplateBundleUrl(sha256: string, origin = OPENTV_R2_PUBLIC_ORIGIN): string {
  if (!SHA256_PATTERN.test(sha256)) {
    throw new Error(`Invalid template bundle SHA-256: ${sha256}`);
  }
  return `${origin.replace(/\/+$/, '')}/${OPENTV_R2_BUNDLE_PREFIX}${sha256}.zip`;
}

export function allowedTemplateMediaOrigins(extraOrigins: string[] = []): Set<string> {
  const origins = new Set([OPENTV_R2_PUBLIC_ORIGIN, OPENTV_PRISM_PUBLIC_ORIGIN]);
  for (const raw of extraOrigins) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'))) {
        origins.add(parsed.origin);
      }
    } catch {
      // ignore invalid extra origin
    }
  }
  return origins;
}

export function isTrustedHttpsUrl(rawUrl: unknown, allowedOrigins: Set<string>): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  return allowedOrigins.has(parsed.origin);
}

export function sanitizeExternalHttpUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // fail-open: invalid external URL is discarded as undefined
    return undefined;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  if (parsed.username || parsed.password) return undefined;
  return parsed.href;
}

export function sanitizeShortText(raw: unknown, maxLen = 120): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function sanitizeStringList(raw: unknown, maxItems = 16, maxLen = 80): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = sanitizeShortText(item, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeBeats(raw: unknown): TemplateBeat[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TemplateBeat[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<TemplateBeat>;
    const title = sanitizeShortText(obj.title, 80);
    const description = sanitizeShortText(obj.description, 320);
    if (!title || !description) continue;
    const time = sanitizeShortText(obj.time, 32);
    out.push(time ? { time, title, description } : { title, description });
    if (out.length >= 12) break;
  }
  return out.length > 0 ? out : undefined;
}

const VALID_CATEGORIES = new Set<WorkflowTemplateCategory>(WORKFLOW_TEMPLATE_CATEGORIES);

const VALID_ASPECT_RATIOS = new Set<AspectRatio>(['9:16', '16:9', '1:1', '4:3', '3:4']);

export function parsePrismTemplatePublication(
  raw: unknown,
  expectedEnvironment: PrismEnvironment,
  expectedResourceId: string,
  allowedPageIds: readonly string[] = [OPENTV_PRISM_PAGE_ID],
): PrismTemplatePublicationDoc {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Prism template publication must be an object');
  }
  const pub = raw as Partial<PrismTemplatePublicationDoc>;
  if (
    pub.resourceId !== expectedResourceId ||
    pub.environment !== expectedEnvironment ||
    pub.channel !== 'default' ||
    typeof pub.publicationId !== 'string' ||
    !pub.publicationId.trim() ||
    !pub.content ||
    typeof pub.content !== 'object'
  ) {
    throw new Error('Invalid Prism template publication metadata');
  }
  for (const [locale, page] of Object.entries(pub.content)) {
    if (!page || !allowedPageIds.includes(page.pageId) || !Array.isArray(page.templates)) {
      throw new Error(`Invalid Prism template page for locale ${locale}`);
    }
  }
  const defaultLocale =
    typeof pub.defaultLocale === 'string' && pub.content[pub.defaultLocale]
      ? pub.defaultLocale
      : Object.keys(pub.content)[0];
  if (!defaultLocale || !pub.content[defaultLocale]) {
    throw new Error('Prism template publication has no locales');
  }
  return {
    ...pub,
    defaultLocale,
    content: pub.content,
  } as PrismTemplatePublicationDoc;
}

export function mapPrismPublicationToTemplates(
  pub: PrismTemplatePublicationDoc,
  preferredLocale = 'zh-CN',
  extraOrigins: string[] = [],
): WorkflowTemplate[] {
  const trustedOrigins = allowedTemplateMediaOrigins(extraOrigins);

  const locales = Object.keys(pub.content);
  const primaryLocale =
    locales.find((l) => l.toLowerCase() === preferredLocale.toLowerCase()) ??
    locales.find((l) => l.toLowerCase() === pub.defaultLocale.toLowerCase()) ??
    locales[0];
  if (!primaryLocale) return [];

  const byId = new Map<string, Map<string, PrismTemplateRawCard>>();
  const orderedIds: string[] = [];

  for (const card of pub.content[primaryLocale].templates) {
    if (!card || typeof card.id !== 'string' || !TEMPLATE_SLUG_PATTERN.test(card.id)) continue;
    if (!orderedIds.includes(card.id)) orderedIds.push(card.id);
  }
  for (const [locale, page] of Object.entries(pub.content)) {
    for (const card of page.templates) {
      if (!card || typeof card.id !== 'string' || !TEMPLATE_SLUG_PATTERN.test(card.id)) continue;
      const rows = byId.get(card.id) ?? new Map<string, PrismTemplateRawCard>();
      rows.set(locale, card);
      byId.set(card.id, rows);
    }
  }

  const results: WorkflowTemplate[] = [];
  for (const id of orderedIds) {
    const rows = byId.get(id);
    const primary = rows?.get(primaryLocale) ?? rows?.get(pub.defaultLocale);
    if (!primary || primary.isVisible === false) continue;
    if (typeof primary.name !== 'string' || !primary.name.trim()) continue;

    const category: WorkflowTemplateCategory = VALID_CATEGORIES.has(primary.category)
      ? primary.category
      : 'short-drama';
    const aspectRatio: AspectRatio = VALID_ASPECT_RATIOS.has(primary.aspectRatio)
      ? primary.aspectRatio
      : '9:16';

    const i18n: Record<string, WorkflowTemplateLocalization> = {};
    if (rows) {
      for (const [loc, row] of rows) {
        if (row.isVisible === false) continue;
        const locTags = Array.isArray(row.tags)
          ? [...new Set(row.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0))]
          : undefined;
        const locDuration = sanitizeShortText(row.durationLabel, 48);
        const locEpisodes = sanitizeShortText(row.episodesLabel, 64);
        const locPrompt = sanitizeShortText(row.creationPrompt, MAX_TEMPLATE_CREATION_PROMPT_CHARS);
        const locBeats = sanitizeBeats(row.beats);
        i18n[loc] = {
          name: row.name,
          description: row.summary,
          ...(row.badge ? { badge: row.badge } : {}),
          ...(row.posterTag ? { posterTag: row.posterTag } : {}),
          ...(locTags && locTags.length > 0 ? { tags: locTags } : {}),
          ...(locDuration ? { durationLabel: locDuration } : {}),
          ...(locEpisodes ? { episodesLabel: locEpisodes } : {}),
          ...(locPrompt ? { creationPrompt: locPrompt } : {}),
          ...(locBeats ? { beats: locBeats } : {}),
        };
      }
    }

    const nodes = Array.isArray(primary.workflow?.nodes) ? primary.workflow.nodes : [];
    const edges = Array.isArray(primary.workflow?.edges) ? primary.workflow.edges : [];

    const bundleSha256 =
      typeof primary.bundleSha256 === 'string' && SHA256_PATTERN.test(primary.bundleSha256)
        ? primary.bundleSha256
        : undefined;
    const bundleBytes =
      typeof primary.bundleBytes === 'number' &&
      Number.isSafeInteger(primary.bundleBytes) &&
      primary.bundleBytes > 0 &&
      primary.bundleBytes <= MAX_TEMPLATE_BUNDLE_BYTES
        ? primary.bundleBytes
        : undefined;
    const bundleUrl =
      isTrustedHttpsUrl(primary.bundleUrl, trustedOrigins)
        ? primary.bundleUrl
        : bundleSha256
          ? r2TemplateBundleUrl(bundleSha256)
          : undefined;

    const coverImageUrl = isTrustedHttpsUrl(primary.coverImageUrl, trustedOrigins)
      ? primary.coverImageUrl
      : undefined;
    const previewVideoUrl = isTrustedHttpsUrl(primary.previewVideoUrl, trustedOrigins)
      ? primary.previewVideoUrl
      : undefined;
    const sourceUrl = sanitizeExternalHttpUrl(primary.sourceUrl);
    const durationLabel = sanitizeShortText(primary.durationLabel, 48);
    const episodesLabel = sanitizeShortText(primary.episodesLabel, 64);
    const models = sanitizeStringList(primary.models, 16, 80);
    const beats = sanitizeBeats(primary.beats);
    const workflowMode =
      primary.workflowMode === 'canvas' || primary.workflowMode === 'agent-remix'
        ? primary.workflowMode
        : undefined;
    const featured = primary.featured === true ? true : undefined;

    results.push({
      id,
      name: primary.name.trim(),
      description: (primary.summary ?? '').trim(),
      category,
      kind: primary.kind,
      aspectRatio,
      tags: Array.isArray(primary.tags)
        ? [...new Set(primary.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0))]
        : [],
      builtin: true,
      source: 'prism',
      author: primary.author || BRAND.displayName,
      badge: primary.badge,
      estCost: primary.estCost,
      nodeCount: primary.nodeCount ?? nodes.length,
      canvasCount: primary.canvasCount ?? 1,
      coverImageUrl,
      previewVideoUrl,
      posterGradient: primary.posterGradient,
      posterAccent: primary.posterAccent,
      posterTag: primary.posterTag,
      creationPrompt: sanitizeShortText(primary.creationPrompt, MAX_TEMPLATE_CREATION_PROMPT_CHARS),
      ...(durationLabel ? { durationLabel } : {}),
      ...(episodesLabel ? { episodesLabel } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(models ? { models } : {}),
      ...(beats ? { beats } : {}),
      ...(workflowMode ? { workflowMode } : {}),
      ...(featured ? { featured } : {}),
      bundleUrl,
      bundleSha256,
      bundleBytes,
      publicationId: pub.publicationId,
      i18n,
      nodes,
      edges,
      createdAt: primary.createdAt || new Date().toISOString(),
      updatedAt: primary.updatedAt,
    });
  }

  return results;
}

/**
 * Resolves a localized template entry from `i18n` for a given UI locale (e.g. `en-US`, `de-DE`,
 * `pt-BR`, `ja-JP`, `zh-CN`). Handles Prism's short/lowercase keys (`en`, `de`, `pt-br`, `ja`,
 * `zh-CN`) and falls back to English for non-Chinese locales before defaulting to primary fields.
 */
export function resolveTemplateLocalization(
  i18n: Readonly<Record<string, WorkflowTemplateLocalization>> | undefined,
  locale: string,
): WorkflowTemplateLocalization | undefined {
  if (!i18n) return undefined;
  const entries = Object.entries(i18n);
  if (entries.length === 0) return undefined;

  const trimmed = locale.trim();
  const lower = trimmed.toLowerCase();
  const base = lower.split(/[-_]/)[0] ?? '';

  // 1. Exact key match (e.g. `zh-CN` -> `zh-CN`)
  if (i18n[trimmed]) return i18n[trimmed];

  // 2. Case-insensitive exact match (e.g. `pt-BR` -> `pt-br`)
  const ciExact = entries.find(([k]) => k.toLowerCase() === lower);
  if (ciExact) return ciExact[1];

  // 3. Base language match (e.g. `en-US` -> `en`, `de-DE` -> `de`, `ja-JP` -> `ja`)
  if (base) {
    const byBase = entries.find(([k]) => k.toLowerCase().split(/[-_]/)[0] === base);
    if (byBase) return byBase[1];
  }

  // 4. For non-Chinese locales, fall back to English before letting primary Chinese bleed through.
  if (base !== 'zh') {
    const enMatch = entries.find(([k]) => k.toLowerCase().split(/[-_]/)[0] === 'en');
    if (enMatch) return enMatch[1];
  }

  return undefined;
}
