import assert from 'node:assert/strict';
import { z } from 'zod';
import { CloudError } from '../contracts/errors.ts';
import { rankSearchResults } from '../../shared/fuzzy-search.ts';
import { isSha256Hex, isUuid } from '../../shared/project-validation.ts';
import { prismPublicOrigin } from '../../shared/prism-publication.ts';
import { boundedMediaBody } from '../../shared/repository-media.ts';
import type {
  SocialTemplateCard,
  SocialTemplatePage,
} from '../../shared/social-templates.ts';
import { catalogLocale } from '../../shared/template-locale.ts';
import {
  parsePrismLocalePayload,
  verifyPrismManifestPaths,
  type PrismEnvelopeSourceIdentity,
} from './prism-delivery.ts';
import type { PrismEnvironment } from './prism-motion-catalog.ts';

export type { PrismEnvironment };

export const SOCIAL_TEMPLATES_CATEGORY = 'social-viral';
export const SOCIAL_TEMPLATES_RESOURCE_ID = '15e186a4-3c1b-4bdb-a05e-9aaf8e717b39';

function socialTemplatePage(
  items: readonly SocialTemplateCard[],
  options: { query?: string; offset?: number; limit?: number } = {},
): SocialTemplatePage {
  const { query = '', offset = 0, limit = 24 } = options;
  if (query.length > 200 || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 60) {
    throw new Error('Invalid social template pagination parameters');
  }
  const trimmed = query.trim();
  const matches = trimmed
    ? rankSearchResults([...items], trimmed, item => ({
        id: item.id,
        title: item.title,
        subtitle: item.tagline,
        description: item.summary,
        tags: [...item.tags, ...(item.badge ? [item.badge] : [])],
        extra: [item.useWhen ?? '', item.deliverable ?? '', item.category],
      })).map(entry => entry.item)
    : [...items];
  return {
    items: matches.slice(offset, offset + limit),
    total: matches.length,
    catalogTotal: items.length,
    offset,
    next: offset + limit < matches.length ? offset + limit : null,
  };
}

const maxPublicationBytes = 32 * 1024 * 1024;
const maxLocaleEnvelopeOverheadBytes = 16 * 1024;
const localeName = z.string().max(63).regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/);
const slugIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/);
const PUBLIC_MEDIA_HOST = 'r.open-design.ai';

function buildAllowedDevMediaHosts(publicOrigin?: string): ReadonlySet<string> {
  const hosts = new Set<string>([PUBLIC_MEDIA_HOST]);
  const origins = [publicOrigin, prismPublicOrigin('dev')].filter((value): value is string => Boolean(value));
  for (const origin of origins) {
    const parsed = URL.parse(origin);
    if (!parsed) continue;
    hosts.add(parsed.hostname);
    if (parsed.hostname.startsWith('r.')) {
      hosts.add(`r-internal.${parsed.hostname.slice(2)}`);
    }
  }
  return hosts;
}

const prismFileUrlSchema = z.string().refine(value => {
  const parsed = URL.parse(value);
  return Boolean(
    parsed
    && parsed.protocol === 'https:'
    && !parsed.username
    && !parsed.password
    && !parsed.search
    && !parsed.hash
    && /^\/files\/[0-9a-f]{64}$/.test(parsed.pathname),
  );
}, 'Expected an immutable Prism CDN file URL');

const inputFieldOptionSchema = z.object({
  value: z.string().min(1).max(80),
  label: z.string().min(1).max(80),
  description: z.string().max(160).optional(),
});

const inputFieldSchema = z.object({
  key: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
  label: z.string().min(1).max(60),
  type: z.enum(['image', 'video', 'url', 'text', 'select', 'aspectRatio']),
  required: z.boolean(),
  placeholder: z.string().max(160).optional(),
  defaultValue: z.string().max(160).optional(),
  options: z.array(inputFieldOptionSchema).max(12).optional(),
});

const inputFormSchema = z.object({
  ctaLabel: z.string().min(1).max(40),
  submitHint: z.string().max(160).optional(),
  fields: z.array(inputFieldSchema).min(1).max(5),
});

const agentSpecSchema = z.object({
  skillMarkdown: z.string().min(1).max(32_000),
  promptTemplate: z.string().min(1).max(1200),
  guardrails: z.array(z.string().min(1).max(240)).min(1).max(10),
  recommendedModels: z.array(z.string().min(1).max(80)).min(1).max(6),
  cloudLaunchPath: z.string().min(2).max(240),
  allowFreeformEdit: z.boolean().default(true),
});

const previewSchema = z.object({
  coverImageUrl: prismFileUrlSchema,
  coverAlt: z.string().max(160).optional(),
  previewVideoUrl: prismFileUrlSchema.optional(),
  aspectRatio: z.enum(['9:16', '16:9', '1:1', '3:4', '4:5']),
  compareMode: z.boolean().optional(),
  beforeImageUrl: prismFileUrlSchema.optional(),
  afterImageUrl: prismFileUrlSchema.optional(),
});

const socialSkillItemSchema = z.object({
  id: slugIdSchema,
  kind: z.enum(['skill', 'template']),
  studio: z.enum(['image', 'video', 'motion', 'design', 'game', 'audio', 'super-agent']),
  status: z.enum(['draft', 'published', 'archived']),
  isVisible: z.boolean(),
  title: z.string().trim().min(1).max(100),
  tagline: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(360),
  useWhen: z.string().trim().min(1).max(240).optional(),
  deliverable: z.string().trim().min(1).max(240).optional(),
  category: z.string().min(1).max(64),
  tags: z.array(z.string().min(1).max(40)).min(1).max(10),
  badge: z.string().trim().max(32).optional(),
  featured: z.boolean().default(false),
  sortOrder: z.number().int().default(100),
  estimatedDurationLabel: z.string().max(40).optional(),
  estimatedCostLabel: z.string().max(40).optional(),
  preview: previewSchema,
  inputForm: inputFormSchema,
  agentSpec: agentSpecSchema,
});

const localeCollectionSchema = z.object({
  pageId: z.literal('ops.skills'),
  schemaVersion: z.literal(1),
  items: z.array(z.unknown()),
});

function createIdentitySchema(expectedResourceId: string) {
  return z.object({
    resourceId: z.literal(expectedResourceId),
    channel: z.literal('default'),
    environment: z.enum(['dev', 'prod']),
    publicationId: z.string().refine(isUuid),
    versionId: z.string().regex(/^ver_[0-9a-f]{32}$/),
    version: z.string().min(1),
    generation: z.number().int().positive(),
    defaultLocale: localeName,
  });
}

function createManifestSchema(expectedResourceId: string) {
  return createIdentitySchema(expectedResourceId).extend({
    manifestVersion: z.literal('v4'),
    localeVersion: z.literal('v1').optional(),
    versionRevision: z.number().int().positive().optional(),
    schemaId: z.string().refine(isUuid).optional(),
    schemaVersion: z.number().int().positive().optional(),
    mainUrl: z.string(),
    contentPublicationId: z.string().refine(isUuid),
    contents: z
      .array(
        z.object({
          locale: localeName,
          contentUrl: z.string(),
          byteLength: z.number().int().positive().max(maxPublicationBytes),
          sha256: z.string().refine(isSha256Hex),
        }),
      )
      .min(1)
      .max(64),
  });
}

function createLocaleEnvelopeSchema(expectedResourceId: string) {
  return createIdentitySchema(expectedResourceId).extend({
    localeVersion: z.literal('v1'),
    versionRevision: z.number().int().positive().optional(),
    schemaId: z.string().refine(isUuid).optional(),
    schemaVersion: z.number().int().positive().optional(),
    locale: localeName,
    content: z.unknown(),
  });
}

export type SocialTemplateAgentSpec = z.infer<typeof agentSpecSchema>;

/**
 * Server-side full record including the controlled execution recipe.
 * Never returned by public HTTP endpoints or external MCP tools.
 */
export type SocialTemplateRecipeRecord = {
  id: string;
  catalogVersion: string;
  locale: string;
  defaultLocale: string;
  card: SocialTemplateCard;
  agentSpec: SocialTemplateAgentSpec;
};

export type SocialTemplateSnapshot = {
  catalogVersion: string;
  publicationId: string;
  version: string;
  generation: number;
  defaultLocale: string;
  locales: readonly string[];
  byLocale: ReadonlyMap<string, readonly SocialTemplateRecipeRecord[]>;
  byLocaleAndId: ReadonlyMap<string, ReadonlyMap<string, SocialTemplateRecipeRecord>>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMediaAllowedForEnvironment(
  url: string,
  environment: PrismEnvironment,
  allowedDevHosts: ReadonlySet<string>,
): boolean {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false;
  }
  if (!/^\/files\/[0-9a-f]{64}$/.test(parsed.pathname)) return false;
  if (environment === 'prod') {
    return parsed.hostname === PUBLIC_MEDIA_HOST;
  }
  return allowedDevHosts.has(parsed.hostname);
}

function isEligibleSocialViralCandidate(raw: unknown): raw is Record<string, unknown> {
  if (!isPlainObject(raw)) return false;
  return (
    raw.kind === 'template'
    && raw.studio === 'video'
    && raw.category === SOCIAL_TEMPLATES_CATEGORY
    && raw.isVisible === true
    && raw.status === 'published'
  );
}

function projectToRecord(
  item: z.infer<typeof socialSkillItemSchema>,
  meta: { catalogVersion: string; locale: string; defaultLocale: string },
): SocialTemplateRecipeRecord {
  const card: SocialTemplateCard = {
    id: item.id,
    title: item.title,
    tagline: item.tagline,
    summary: item.summary,
    ...(item.useWhen ? { useWhen: item.useWhen } : {}),
    ...(item.deliverable ? { deliverable: item.deliverable } : {}),
    category: item.category,
    studio: item.studio,
    ...(item.badge ? { badge: item.badge } : {}),
    tags: [...item.tags],
    aspectRatio: item.preview.aspectRatio,
    coverUrl: item.preview.coverImageUrl,
    ...(item.preview.coverAlt ? { coverAlt: item.preview.coverAlt } : {}),
    ...(item.preview.previewVideoUrl ? { previewVideoUrl: item.preview.previewVideoUrl } : {}),
    ...(item.estimatedDurationLabel ? { estimatedDurationLabel: item.estimatedDurationLabel } : {}),
    ...(item.estimatedCostLabel ? { estimatedCostLabel: item.estimatedCostLabel } : {}),
    featured: item.featured,
    sortOrder: item.sortOrder,
    inputForm: {
      ctaLabel: item.inputForm.ctaLabel,
      ...(item.inputForm.submitHint ? { submitHint: item.inputForm.submitHint } : {}),
      fields: item.inputForm.fields.map(field => ({
        key: field.key,
        label: field.label,
        type: field.type,
        required: field.required,
        ...(field.placeholder ? { placeholder: field.placeholder } : {}),
        ...(field.defaultValue ? { defaultValue: field.defaultValue } : {}),
        ...(field.options ? { options: field.options.map(opt => ({ ...opt })) } : {}),
      })),
    },
  };
  return {
    id: item.id,
    catalogVersion: meta.catalogVersion,
    locale: meta.locale,
    defaultLocale: meta.defaultLocale,
    card,
    agentSpec: {
      skillMarkdown: item.agentSpec.skillMarkdown,
      promptTemplate: item.agentSpec.promptTemplate,
      guardrails: [...item.agentSpec.guardrails],
      recommendedModels: [...item.agentSpec.recommendedModels],
      cloudLaunchPath: item.agentSpec.cloudLaunchPath,
      allowFreeformEdit: item.agentSpec.allowFreeformEdit,
    },
  };
}

function compareSocialRecords(a: SocialTemplateRecipeRecord, b: SocialTemplateRecipeRecord): number {
  if (a.card.sortOrder !== b.card.sortOrder) return a.card.sortOrder - b.card.sortOrder;
  if (a.card.featured !== b.card.featured) return a.card.featured ? -1 : 1;
  return a.id.localeCompare(b.id);
}

/**
 * Parses and validates an `ops-skills` Prism publication into a localized in-memory snapshot
 * containing only active, published `social-viral` video templates.
 *
 * Non-matching entries in the shared `ops-skills` resource (other skills, drafts, archived items)
 * are ignored so unrelated editorial entries never interfere with social-viral availability.
 * In `prod`, any template whose preview media does not point to the public CDN host is excluded.
 */
export function parsePrismSocialPublication(
  value: unknown,
  environment: PrismEnvironment,
  options: { resourceId?: string; publicOrigin?: string } = {},
): SocialTemplateSnapshot {
  const expectedResourceId = options.resourceId ?? SOCIAL_TEMPLATES_RESOURCE_ID;
  const allowedDevHosts = buildAllowedDevMediaHosts(options.publicOrigin);
  const pubSchema = createIdentitySchema(expectedResourceId).extend({
    mainVersion: z.literal('v2').optional(),
    content: z.record(localeName, localeCollectionSchema),
  });
  const data = pubSchema.parse(value);
  assert.equal(data.environment, environment, 'Unexpected Prism environment');
  const primary = data.content[data.defaultLocale];
  assert(primary, 'Missing default locale collection in ops-skills publication');

  const catalogVersion = `prism-social:${environment}:${data.publicationId}`;

  const parseLocaleMap = (
    locale: string,
    rawItems: readonly unknown[],
    allowedIds?: ReadonlySet<string>,
  ): Map<string, SocialTemplateRecipeRecord> => {
    const map = new Map<string, SocialTemplateRecipeRecord>();
    for (const rawItem of rawItems) {
      if (!isEligibleSocialViralCandidate(rawItem)) continue;
      if (allowedIds && (typeof rawItem.id !== 'string' || !allowedIds.has(rawItem.id))) continue;
      const parsed = socialSkillItemSchema.parse(rawItem);
      assert(!map.has(parsed.id), `Duplicate social template ${parsed.id} in ${locale}`);
      if (!isMediaAllowedForEnvironment(parsed.preview.coverImageUrl, environment, allowedDevHosts)) continue;
      if (parsed.preview.previewVideoUrl && !isMediaAllowedForEnvironment(parsed.preview.previewVideoUrl, environment, allowedDevHosts)) {
        continue;
      }
      map.set(parsed.id, projectToRecord(parsed, { catalogVersion, locale, defaultLocale: data.defaultLocale }));
    }
    return map;
  };

  // The default locale owns canonical active template membership; delisting in defaultLocale removes everywhere.
  const primaryMap = parseLocaleMap(data.defaultLocale, primary.items);
  const primaryIds = new Set(primaryMap.keys());
  const canonicalOrdered = [...primaryMap.values()].sort(compareSocialRecords);
  const locales = Object.keys(data.content);

  const byLocale = new Map<string, readonly SocialTemplateRecipeRecord[]>();
  const byLocaleAndId = new Map<string, ReadonlyMap<string, SocialTemplateRecipeRecord>>();

  for (const locale of locales) {
    if (locale === data.defaultLocale) {
      byLocale.set(locale, canonicalOrdered);
      byLocaleAndId.set(locale, primaryMap);
      continue;
    }
    const localizedRaw = parseLocaleMap(locale, data.content[locale].items, primaryIds);
    const mergedList: SocialTemplateRecipeRecord[] = [];
    const mergedMap = new Map<string, SocialTemplateRecipeRecord>();
    for (const base of canonicalOrdered) {
      const override = localizedRaw.get(base.id);
      const chosen = override ?? base;
      mergedList.push(chosen);
      mergedMap.set(chosen.id, chosen);
    }
    byLocale.set(locale, mergedList);
    byLocaleAndId.set(locale, mergedMap);
  }

  return {
    catalogVersion,
    publicationId: data.publicationId,
    version: data.version,
    generation: data.generation,
    defaultLocale: data.defaultLocale,
    locales,
    byLocale,
    byLocaleAndId,
  };
}

const emptySnapshot = (environment: PrismEnvironment): SocialTemplateSnapshot => ({
  catalogVersion: `prism-social:${environment}:empty`,
  publicationId: '',
  version: '',
  generation: 0,
  defaultLocale: 'zh-CN',
  locales: ['zh-CN'],
  byLocale: new Map([['zh-CN', []]]),
  byLocaleAndId: new Map([['zh-CN', new Map()]]),
});

async function readPublication(
  environment: PrismEnvironment,
  origin: string,
  resourceId: string,
  fetchImpl: typeof fetch,
  cached?: SocialTemplateSnapshot,
): Promise<SocialTemplateSnapshot> {
  const channelPath = `/resources/${resourceId}/channels/default`;
  const manifestSchema = createManifestSchema(resourceId);
  const envelopeSchema = createLocaleEnvelopeSchema(resourceId);
  const controller = new AbortController();
  const options = { redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]) } as const;
  try {
    const response = await fetchImpl(origin + channelPath + '/manifest.json', options);
    // An environment where ops-skills has never been published yet returns 404; treat as an empty live snapshot
    // so prod deploys work cleanly before the first prod publication. Once a live publication is cached, a
    // transient 404 is treated as an upstream refresh error so the last verified snapshot stays active.
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      if (cached && cached.publicationId) {
        throw new Error('Prism ops-skills manifest returned HTTP 404 after a live publication');
      }
      return emptySnapshot(environment);
    }
    const bytes = await boundedMediaBody(response, 128 * 1024);
    const manifest = manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
    verifyPrismManifestPaths(manifest, environment, channelPath, maxPublicationBytes);

    if (cached && cached.catalogVersion === `prism-social:${environment}:${manifest.publicationId}`) {
      return cached;
    }

    const content: Record<string, unknown> = {};
    const sharedEnvelopeSource: { value?: PrismEnvelopeSourceIdentity } = {};
    let downloadedBytes = 0;
    const pending = manifest.contents.values();
    async function readLocales() {
      for (const entry of pending) {
        const localeLimit = Math.min(maxPublicationBytes, entry.byteLength + maxLocaleEnvelopeOverheadBytes);
        assert(maxPublicationBytes - downloadedBytes > 0, 'Prism publication exceeds maximum bytes');
        const localeResponse = await fetchImpl(origin + entry.contentUrl, options);
        const remainingBytes = maxPublicationBytes - downloadedBytes;
        if (remainingBytes <= 0) {
          await localeResponse.body?.cancel().catch(() => undefined);
          assert.fail('Prism publication exceeds maximum bytes');
        }
        let prevLocaleBytes = 0;
        let body: Buffer;
        try {
          body = await boundedMediaBody(localeResponse, Math.min(localeLimit, remainingBytes), {
            signal: options.signal,
            onProgress: localeDownloaded => {
              downloadedBytes += localeDownloaded - prevLocaleBytes;
              prevLocaleBytes = localeDownloaded;
              if (downloadedBytes > maxPublicationBytes) {
                const error = new Error('Prism publication exceeds maximum bytes');
                controller.abort(error);
                throw error;
              }
            },
          });
        } catch (error) {
          await localeResponse.body?.cancel(error).catch(() => undefined);
          throw error;
        }
        assert(downloadedBytes <= maxPublicationBytes, 'Prism publication exceeds maximum bytes');
        content[entry.locale] = parsePrismLocalePayload(body, manifest, entry, envelopeSchema, sharedEnvelopeSource);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, manifest.contents.length) }, readLocales));
    return parsePrismSocialPublication({ ...manifest, content }, environment, { resourceId, publicOrigin: origin });
  } finally {
    controller.abort();
  }
}

export interface PrismSocialCatalogOptions {
  resourceId?: string;
  publicOrigin?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  retryMs?: number;
  firstLoadWaitMs?: number;
  onRefreshError?: (error: unknown) => void;
}

export interface SocialTemplateListOptions {
  query?: string;
  offset?: number;
  limit?: number;
  locale?: string;
}

export interface SocialTemplateListResult extends SocialTemplatePage {
  source: 'prism';
}

export function validateSocialTemplateId(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!slugIdSchema.safeParse(trimmed).success) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid social template ID', { status: 400, applied: false });
  }
  return trimmed;
}

/**
 * In-memory hot-snapshot catalog for `od-motion / ops-skills` social-viral templates.
 * Matches `PrismMotionCatalog`: zero PG persistence, request-triggered lazy 5-minute TTL
 * manifest polling, zero locale downloads on unchanged `publicationId`, and 30-second backoff
 * retaining the last validated snapshot on upstream failures.
 */
export class PrismSocialCatalog {
  private readonly environment: PrismEnvironment;
  private readonly resourceId: string;
  private readonly origin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly retryMs: number;
  private readonly firstLoadWaitMs: number;
  private readonly onRefreshError?: (error: unknown) => void;
  private cached?: SocialTemplateSnapshot;
  private pending?: Promise<void>;
  private checkAfter = 0;

  constructor(environment: PrismEnvironment, options: PrismSocialCatalogOptions = {}) {
    assert(environment === 'dev' || environment === 'prod', 'Unknown Prism environment');
    const configuredOrigin = options.publicOrigin ?? (environment === 'prod' ? 'https://r.open-design.ai' : undefined);
    assert(configuredOrigin, 'Set PRISM_PUBLIC_ORIGIN for the dev social catalog');
    const url = new URL(configuredOrigin);
    assert(
      url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
      'PRISM_PUBLIC_ORIGIN must be an HTTPS origin',
    );
    this.environment = environment;
    this.resourceId = options.resourceId ?? SOCIAL_TEMPLATES_RESOURCE_ID;
    this.origin = url.origin;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 5 * 60_000;
    this.retryMs = options.retryMs ?? 30_000;
    this.firstLoadWaitMs = options.firstLoadWaitMs ?? 15_000;
    this.onRefreshError = options.onRefreshError;
  }

  /** Triggers a non-blocking initial warmup without gating process readiness. */
  startBackgroundWarmup(): void {
    this.getPublication();
  }

  /** Starts a refresh when due and immediately returns the last validated snapshot, if any. */
  getPublication(): SocialTemplateSnapshot | undefined {
    if (!this.pending && this.now() >= this.checkAfter) {
      this.pending = this.refresh();
    }
    return this.cached;
  }

  async getSnapshot({ requirePublication = false } = {}): Promise<SocialTemplateSnapshot | undefined> {
    const snapshot = this.getPublication();
    if (snapshot) return snapshot;
    if (requirePublication && this.pending) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.pending,
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, this.firstLoadWaitMs);
        }),
      ]);
      clearTimeout(timer);
    }
    if (requirePublication && !this.cached) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Social template catalog is not ready yet. Retry shortly.', {
        status: 503,
        applied: false,
      });
    }
    return this.cached;
  }

  private resolveLocale(snapshot: SocialTemplateSnapshot, requestedLocale?: string): string {
    return catalogLocale([...snapshot.locales], requestedLocale ?? snapshot.defaultLocale, snapshot.defaultLocale);
  }

  async listTemplates(options: SocialTemplateListOptions = {}): Promise<SocialTemplateListResult> {
    const snapshot = this.getPublication();
    const cards: SocialTemplateCard[] = snapshot
      ? (snapshot.byLocale.get(this.resolveLocale(snapshot, options.locale)) ?? []).map(item => item.card)
      : [];

    let page: SocialTemplatePage;
    try {
      page = socialTemplatePage(cards, {
        query: options.query ?? '',
        offset: options.offset ?? 0,
        limit: options.limit ?? 24,
      });
    } catch (error) {
      throw new CloudError(
        'INVALID_ARGUMENT',
        error instanceof Error ? error.message : 'Invalid social template pagination parameters',
        { status: 400, applied: false },
      );
    }

    return {
      ...page,
      catalogVersion: snapshot?.catalogVersion ?? `prism-social:${this.environment}:warming`,
      catalogReady: snapshot !== undefined,
      source: 'prism',
    };
  }

  async getPublicTemplate(
    templateId: string,
    options: { locale?: string } = {},
  ): Promise<{ card: SocialTemplateCard; catalogVersion: string }> {
    const record = await this.requireRecipeTemplate(templateId, options);
    return { card: record.card, catalogVersion: record.catalogVersion };
  }

  async getRecipeTemplate(
    templateId: string,
    options: { locale?: string } = {},
  ): Promise<SocialTemplateRecipeRecord | null> {
    const id = validateSocialTemplateId(templateId);
    const snapshot = await this.getSnapshot({ requirePublication: true });
    if (!snapshot) return null;
    const locale = this.resolveLocale(snapshot, options.locale);
    return snapshot.byLocaleAndId.get(locale)?.get(id) ?? null;
  }

  async requireRecipeTemplate(
    templateId: string,
    options: { locale?: string } = {},
  ): Promise<SocialTemplateRecipeRecord> {
    const record = await this.getRecipeTemplate(templateId, options);
    if (!record) {
      throw new CloudError('NOT_FOUND', `Social template '${templateId}' not found`, {
        status: 404,
        applied: false,
      });
    }
    return record;
  }

  private async refresh(): Promise<void> {
    try {
      const prev = this.cached;
      const next = await readPublication(this.environment, this.origin, this.resourceId, this.fetchImpl, prev);
      this.cached = next;
      this.checkAfter = this.now() + this.ttlMs;
    } catch (error) {
      this.checkAfter = this.now() + this.retryMs;
      this.onRefreshError?.(error);
    } finally {
      this.pending = undefined;
    }
  }
}
