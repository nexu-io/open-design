import { hostedDemoPreviewUrl } from '../../../shared/html-community-hosted-demos.ts';
import { z } from 'zod';
import {
  HTML_COMMUNITY_CATEGORIES,
  type HtmlCommunityCategory,
  type HtmlCommunityItem,
  type HtmlCommunitySeoFaq,
  type HtmlCommunitySeoTemplates,
} from '../../../shared/html-community.ts';
import type { HtmlCommunityLocale } from '../../../shared/localized-html-community.ts';
import { prismCatalogUrl } from '../../../shared/prism-publication.ts';
import { createCloudHtmlCatalog } from './curated-catalog.ts';
import { isSafeHtmlCommunityUrl, normalizeHtmlExploreSeoSlug, normalizeHtmlTags } from './helpers.ts';
import type { HtmlCatalogPort } from './ports.ts';

export const HTML_COMMUNITY_PRISM_RESOURCE_ID = 'be62e358-5715-4cd3-ae05-c1108f7a1ca7';

export type PrismHtmlEnvironment = 'dev' | 'prod';

export type PrismHtmlLocalizedHubCopy = {
  seoTitle: string;
  seoDescription: string;
  heading: string;
  brandSuffix: string;
  seoTemplates?: HtmlCommunitySeoTemplates;
};

export type PrismHtmlLocalizedCategoryCopy = {
  id: HtmlCommunityCategory;
  label: string;
  seoTitle: string;
  seoDescription: string;
};

export type ParsedPrismHtmlCommunityCatalog = {
  publicationId: string;
  generation: number;
  locales: HtmlCommunityLocale[];
  items: HtmlCommunityItem[];
  hubByLocale: Partial<Record<HtmlCommunityLocale, PrismHtmlLocalizedHubCopy>>;
  categoriesByLocale: Partial<Record<HtmlCommunityLocale, Record<HtmlCommunityCategory, PrismHtmlLocalizedCategoryCopy>>>;
};

const PRISM_TO_STUDIO_LOCALE: Record<string, HtmlCommunityLocale> = {
  en: 'en',
  'en-us': 'en',
  zh: 'zh-CN',
  'zh-cn': 'zh-CN',
  ja: 'ja',
  ko: 'ko',
  de: 'de',
  fr: 'fr',
  ru: 'ru',
  es: 'es',
  'pt-br': 'pt-BR',
  pt: 'pt-BR',
  it: 'it',
  tr: 'tr',
};

const safeRelativeOrHttpsUrl = z.string().min(1).max(1024).refine(
  (value) => isSafeHtmlCommunityUrl(value, { allowRelative: true }),
  'Must be a valid https:// URL or single-slash relative path',
);

const safeOptionalHttpsOrRelativeUrl = z.string().max(1024).refine(
  (value) => value === '' || isSafeHtmlCommunityUrl(value, { allowRelative: true }),
  'Must be a valid https:// URL or single-slash relative path',
).nullish();

const safeOptionalHttpsUrl = z.string().max(1024).refine(
  (value) => value === '' || isSafeHtmlCommunityUrl(value, { allowRelative: false }),
  'Must be a valid https:// URL',
).nullish();

const PRISM_SOURCE_KINDS = [
  'game-template',
  'curated-game',
  'design-template',
  'motion-template',
  'open-source',
  'user-published',
] as const;

const prismSeoFaqSchema = z.object({
  question: z.string().min(1).max(240),
  answer: z.string().min(1).max(800),
});

const prismSeoTemplatesSchema = z.object({
  tagTitleTemplate: z.string().min(1).max(180).optional(),
  tagDescriptionTemplate: z.string().min(1).max(320).optional(),
  detailTitleCategorySuffix: z.record(z.string(), z.string().min(1).max(80)).optional(),
  detailTitleHtmlPreviewLabel: z.string().min(1).max(80).optional(),
  detailDescriptionHtmlSuffix: z.string().min(1).max(200).optional(),
  defaultDetailFaqs: z.array(prismSeoFaqSchema).max(6).optional(),
}).optional();

const prismItemSchema = z.object({
  id: z.string().min(1).max(128),
  slug: z.string().min(1).max(128),
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(2000),
  seoOverview: z.string().max(1200).nullish(),
  faqs: z.array(prismSeoFaqSchema).max(6).nullish(),
  category: z.enum(HTML_COMMUNITY_CATEGORIES),
  tags: z.array(z.string().min(1).max(48)).max(12),
  sourceKind: z.enum(PRISM_SOURCE_KINDS),
  shareUrl: safeRelativeOrHttpsUrl,
  previewUrl: safeRelativeOrHttpsUrl,
  coverImageUrl: safeOptionalHttpsOrRelativeUrl,
  previewVideoUrl: safeOptionalHttpsOrRelativeUrl,
  sourceRepoUrl: safeOptionalHttpsUrl,
  sourceLicense: z.string().max(64).nullish(),
  authorId: z.string().max(128).optional(),
  authorName: z.string().min(1).max(120),
  authorHandle: z.string().max(80).nullish(),
  allowRemix: z.boolean(),
  moderationStatus: z.enum(['approved', 'featured']),
  qualityScore: z.number().min(0).max(100),
  createdAt: z.number().int().positive().optional(),
  publishedAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive().optional(),
});

const prismLocalePayloadSchema = z.object({
  hub: z.object({
    seoTitle: z.string().min(1),
    seoDescription: z.string().min(1),
    heading: z.string().min(1),
    brandSuffix: z.string().min(1),
    seoTemplates: prismSeoTemplatesSchema,
  }),
  categories: z.array(
    z.object({
      id: z.enum(HTML_COMMUNITY_CATEGORIES),
      label: z.string().min(1),
      seoTitle: z.string().min(1),
      seoDescription: z.string().min(1),
    }),
  ),
  items: z.array(prismItemSchema),
});

const prismPublicationSchema = z.object({
  resourceId: z.literal(HTML_COMMUNITY_PRISM_RESOURCE_ID),
  channel: z.literal('default'),
  environment: z.enum(['dev', 'prod']),
  publicationId: z.string().min(1),
  versionId: z.string().min(1),
  generation: z.number().int().positive(),
  defaultLocale: z.string().min(2),
  content: z.record(z.string(), prismLocalePayloadSchema),
});

function mapPrismLocale(raw: string): HtmlCommunityLocale | null {
  return PRISM_TO_STUDIO_LOCALE[raw.trim().toLowerCase()] ?? null;
}

function stableFallbackTimestamp(id: string, index: number): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  }
  const offsetDays = (Math.abs(hash) % 180) + Math.floor(index / 4);
  return 1_765_000_000_000 - offsetDays * 86_400_000;
}

function inferRemixTarget(
  entry: z.infer<typeof prismItemSchema>,
  baseItem?: HtmlCommunityItem,
): HtmlCommunityItem['remixTarget'] {
  if (baseItem?.remixTarget) return baseItem.remixTarget;
  if (!entry.allowRemix) return undefined;
  const studioMode =
    entry.sourceKind === 'motion-template' || entry.category === 'motion-3d'
      ? 'motion'
      : entry.sourceKind === 'game-template' || entry.category === 'games'
        ? 'game'
        : 'design';
  const strippedTemplateId = entry.id.replace(/^tpl-(?:game|motion|design)-/i, '');
  const hasTemplateRef =
    entry.sourceKind === 'game-template'
    || entry.sourceKind === 'design-template'
    || entry.sourceKind === 'motion-template';
  return {
    studio: studioMode,
    mode: studioMode,
    ...(hasTemplateRef && strippedTemplateId ? { templateId: strippedTemplateId } : {}),
    prompt: `Create an original interactive HTML ${entry.category} inspired by "${entry.title}": ${entry.description}`,
  };
}

/**
 * Parses a verified Prism `main.json` publication for `html-community` into `HtmlCommunityItem[]`
 * plus localized `hub` & `categories` SEO copy. Enforces:
 * - strict `dev`/`prod` environment match
 * - unique item IDs & deduplicated clean 2-level SEO slugs
 * - stable timestamps across cache refreshes (never `Date.now()`)
 * - `remixTarget` and `authorHandle` preservation from base catalog when omitted in Prism
 */
export function parsePrismHtmlCommunityPublication(
  raw: unknown,
  expectedEnvironment: PrismHtmlEnvironment,
  baseItemsById: ReadonlyMap<string, HtmlCommunityItem> = new Map(),
): ParsedPrismHtmlCommunityCatalog {
  const data = prismPublicationSchema.parse(raw);
  if (data.environment !== expectedEnvironment) {
    throw new Error(
      `Prism HTML Community environment mismatch: expected ${expectedEnvironment}, got ${data.environment}`,
    );
  }
  const englishPayload = data.content.en ?? data.content['en-us'] ?? data.content[data.defaultLocale];
  if (!englishPayload) {
    throw new Error(`Prism HTML Community publication missing English/default locale "${data.defaultLocale}"`);
  }

  const translationsById = new Map<
    string,
    Record<string, { title: string; description: string; seoOverview?: string; faqs?: HtmlCommunitySeoFaq[] }>
  >();
  const locales = new Set<HtmlCommunityLocale>();
  const hubByLocale: ParsedPrismHtmlCommunityCatalog['hubByLocale'] = {};
  const categoriesByLocale: ParsedPrismHtmlCommunityCatalog['categoriesByLocale'] = {};

  for (const [prismLocale, payload] of Object.entries(data.content)) {
    const studioLocale = mapPrismLocale(prismLocale);
    if (!studioLocale) continue;
    locales.add(studioLocale);
    hubByLocale[studioLocale] = { ...payload.hub };
    const catMap = {} as Record<HtmlCommunityCategory, PrismHtmlLocalizedCategoryCopy>;
    const seenCats = new Set<string>();
    for (const cat of payload.categories) {
      if (seenCats.has(cat.id)) {
        throw new Error(`Prism HTML Community duplicate category "${cat.id}" in locale "${prismLocale}"`);
      }
      seenCats.add(cat.id);
      catMap[cat.id] = { ...cat };
    }
    categoriesByLocale[studioLocale] = catMap;

    const seenIds = new Set<string>();
    for (const entry of payload.items) {
      if (seenIds.has(entry.id)) {
        throw new Error(`Prism HTML Community duplicate item id "${entry.id}" in locale "${prismLocale}"`);
      }
      seenIds.add(entry.id);
      if (studioLocale === 'en') continue;
      const existing = translationsById.get(entry.id) ?? {};
      existing[studioLocale] = {
        title: entry.title,
        description: entry.description,
        ...(entry.seoOverview?.trim() ? { seoOverview: entry.seoOverview.trim() } : {}),
        ...(entry.faqs?.length ? { faqs: entry.faqs } : {}),
      };
      translationsById.set(entry.id, existing);
    }
  }

  const usedSlugs = new Set<string>();
  const items: HtmlCommunityItem[] = englishPayload.items.map((entry, idx) => {
    const baseItem = baseItemsById.get(entry.id);
    const i18n = translationsById.get(entry.id);
    const baseSlug = normalizeHtmlExploreSeoSlug(entry.slug || entry.id, entry.title);
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    usedSlugs.add(slug);

    const stableTs = entry.publishedAt ?? baseItem?.publishedAt ?? stableFallbackTimestamp(entry.id, idx);
    const createdAt = entry.createdAt ?? baseItem?.createdAt ?? stableTs;
    const updatedAt = entry.updatedAt ?? baseItem?.updatedAt ?? stableTs;
    const normalizedAuthorId =
      entry.authorId?.trim()
      || baseItem?.authorId
      || `creator-${entry.authorName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'opendesign'}`;
    const authorHandle = entry.authorHandle?.trim() || baseItem?.authorHandle || null;

    return {
      id: entry.id,
      slug,
      title: entry.title,
      description: entry.description,
      category: entry.category,
      tags: normalizeHtmlTags(entry.tags),
      sourceKind: entry.sourceKind,
      deploymentMode: baseItem?.deploymentMode ?? 'builtin',
      shareUrl: entry.shareUrl,
      previewUrl: hostedDemoPreviewUrl(entry.previewUrl),
      coverUrl: entry.coverImageUrl || baseItem?.coverUrl || null,
      previewVideoUrl: entry.previewVideoUrl || baseItem?.previewVideoUrl || null,
      sourceRepoUrl: entry.sourceRepoUrl || baseItem?.sourceRepoUrl || null,
      sourceLicense: entry.sourceLicense || baseItem?.sourceLicense || null,
      authorId: normalizedAuthorId,
      authorName: entry.authorName,
      authorHandle,
      visibility: 'public',
      moderationStatus: entry.moderationStatus,
      editorialRank: idx + 1,
      allowRemix: entry.allowRemix,
      remixTarget: inferRemixTarget(entry, baseItem),
      qualityScore: entry.qualityScore,
      createdAt,
      updatedAt,
      publishedAt: stableTs,
      stats: baseItem?.stats ?? {
        views: 0,
        plays: 0,
        likes: 0,
        remixes: 0,
        comments: 0,
        shares: 0,
        reactions: {},
      },
      ...(entry.seoOverview?.trim() || entry.faqs?.length
        ? {
            seoDisplay: {
              ...(entry.seoOverview?.trim() ? { overview: entry.seoOverview.trim() } : {}),
              ...(entry.faqs?.length ? { faqs: entry.faqs } : {}),
            },
          }
        : {}),
      ...(i18n && Object.keys(i18n).length > 0 ? { i18n } : {}),
    };
  });

  return {
    publicationId: data.publicationId,
    generation: data.generation,
    locales: [...locales],
    items,
    hubByLocale,
    categoriesByLocale,
  };
}

export class PrismHtmlCommunityCatalog implements HtmlCatalogPort {
  private readonly env: PrismHtmlEnvironment;
  private readonly url: string;
  private readonly ttlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly fallback: HtmlCatalogPort;
  private cache: { snapshot: ParsedPrismHtmlCommunityCatalog; expiresAt: number } | null = null;
  private inflight: Promise<ParsedPrismHtmlCommunityCatalog> | null = null;
  private retryAt = 0;

  constructor(options: {
    env: PrismHtmlEnvironment;
    publicOrigin?: string;
    ttlMs?: number;
    fetchImpl?: typeof fetch;
    fallback?: HtmlCatalogPort;
  }) {
    this.env = options.env;
    this.url = options.publicOrigin
      ? `${options.publicOrigin.replace(/\/+$/, '')}/resources/${encodeURIComponent(HTML_COMMUNITY_PRISM_RESOURCE_ID)}/channels/default/main.json`
      : prismCatalogUrl(options.env, HTML_COMMUNITY_PRISM_RESOURCE_ID);
    this.ttlMs = options.ttlMs ?? 5 * 60 * 1000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.fallback = options.fallback ?? createCloudHtmlCatalog();
  }

  async loadSnapshot(): Promise<ParsedPrismHtmlCommunityCatalog> {
    const now = Date.now();
    if (this.cache && this.cache.expiresAt > now) {
      return this.cache.snapshot;
    }
    if (this.inflight) return this.inflight;
    if (now < this.retryAt) throw new Error('HTML catalog temporarily unavailable');
    this.inflight = (async () => {
      try {
        const res = await this.fetchImpl(this.url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) {
          throw new Error(`Prism HTML Community fetch failed: HTTP ${res.status}`);
        }
        const raw = await res.json();
        const baseItems = await this.fallback.loadCuratedItems().catch((): HtmlCommunityItem[] => {
          console.warn('HTML catalog fallback unavailable');
          return [];
        });
        const baseMap = new Map(baseItems.map((item) => [item.id, item]));
        const parsed = parsePrismHtmlCommunityPublication(raw, this.env, baseMap);
        this.cache = { snapshot: parsed, expiresAt: Date.now() + this.ttlMs };
        return parsed;
      } catch (err) {
        if (this.cache) {
          // Serve last known good snapshot on transient upstream outage
          this.cache.expiresAt = Date.now() + Math.min(30_000, this.ttlMs);
          return this.cache.snapshot;
        }
        // Throttle cold retries without treating the bundled catalog as a published snapshot.
        this.retryAt = Date.now() + 5_000;
        throw err;
      }
    })().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async loadCuratedItems(): Promise<HtmlCommunityItem[]> {
    const snapshot = await this.loadSnapshot();
    return snapshot.items;
  }

  loadFallbackItems() {
    return this.fallback.loadCuratedItems();
  }

  getCachedHubCopy(locale: string): PrismHtmlLocalizedHubCopy | null {
    const key = locale as HtmlCommunityLocale;
    return this.cache?.snapshot.hubByLocale[key] ?? this.cache?.snapshot.hubByLocale.en ?? null;
  }

  getCachedCategoryCopy(
    locale: string,
    category: HtmlCommunityCategory,
  ): PrismHtmlLocalizedCategoryCopy | null {
    const key = locale as HtmlCommunityLocale;
    return (
      this.cache?.snapshot.categoriesByLocale[key]?.[category]
      ?? this.cache?.snapshot.categoriesByLocale.en?.[category]
      ?? null
    );
  }
}

export function createHtmlExploreCatalog(options: {
  prismEnv?: PrismHtmlEnvironment;
  prismPublicOrigin?: string;
  fetchImpl?: typeof fetch;
}): HtmlCatalogPort {
  const staticCatalog = createCloudHtmlCatalog();
  if (!options.prismEnv) {
    return staticCatalog;
  }
  return new PrismHtmlCommunityCatalog({
    env: options.prismEnv,
    publicOrigin: options.prismPublicOrigin,
    fetchImpl: options.fetchImpl,
    fallback: staticCatalog,
  });
}
