/**
 * Browser CSR client for Prism `od-cloud/explore-page` in OpenDesign Studio.
 *
 * - Single-flight deduplicated fetch scoped by environment, channel, and locale.
 * - Synchronous 10-minute localStorage SWR cache read to avoid CSR layout shift (CLS).
 * - Reuses public prod delivery origin (`https://r.open-design.ai`) and explicit dev override
 *   from `globalPlacementsClient` (never hardcodes internal hosts in public bundles).
 * - All top-level sections are optional: when a valid Prism snapshot is loaded, omitting a
 *   section (or leaving its items empty / disabled) hides that section on the Explore page.
 *   When Prism has not loaded or is unavailable offline, components keep their local defaults.
 */
import { useEffect, useState } from 'react';
import type { GameGenre } from '../../../shared/game-contract';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  fetchPrismJsonWithTimeout,
  normalizePlacementLocale,
  PUBLIC_PRISM_DELIVERY_ORIGIN,
  resolvePrismDeliveryEnv,
  resolvePrismDeliveryOrigin,
  type PrismDeliveryEnv,
} from './globalPlacementsClient';
import type { ModelHubRouteId } from './modelHubRoutes';

export const EXPLORE_PAGE_RESOURCE_ID = '3f10f580-fd84-4479-af00-23f140d484da';
const EXPLORE_PAGE_DEFAULT_CHANNEL = 'default';
const EXPLORE_PAGE_DEFAULT_LOCALE = 'en';
const EXPLORE_PAGE_CACHE_PREFIX = 'od-cloud:explore-page:v1';
const EXPLORE_PAGE_SWR_TTL_MS = 10 * 60 * 1000;

export interface ExploreFeaturedModelItem {
  id: ModelHubRouteId;
  enabled?: boolean;
  title: string;
  latestModel?: string;
  vendor: string;
  kind?: 'game' | 'showcase' | 'nano-banana-3';
  posterUrl?: string;
  previewVideoUrl?: string;
  wordmarkUrl?: string;
}

export interface ExploreFeaturedModelsConfig {
  sectionLabel?: string;
  items: ExploreFeaturedModelItem[];
}

export interface ExploreEditorialPickItem {
  id: string;
  title: string;
  meta: string;
  genreLabel: string;
  genre: GameGenre;
  cover?: string;
  badge?: string;
}

export interface ExploreEditorialSegment {
  key: string;
  featured: ExploreEditorialPickItem;
  quad: readonly [
    ExploreEditorialPickItem,
    ExploreEditorialPickItem,
    ExploreEditorialPickItem,
    ExploreEditorialPickItem,
  ];
}

export interface ExploreEditorialPicksConfig {
  heading: string;
  segments: ExploreEditorialSegment[];
}

export interface ExplorePromoCardConfig {
  enabled?: boolean;
  campaignId: string;
  startsAt?: string;
  endsAt?: string;
  sectionLabel: string;
  titleLead: string;
  titleHighlight: string;
  headline: string;
  primaryCta: string;
}

export interface ExploreModelGridItem {
  modelId: string;
  medium: 'image' | 'video';
  label?: string;
  note: string;
  badge?: { label: string; tone: 'new' | 'spec' };
}

export interface ExploreModelGridConfig {
  sectionLabel?: string;
  items: ExploreModelGridItem[];
}

export interface ExploreFableBannerConfig {
  enabled?: boolean;
  hubId: string;
  heading: string;
  emblemMain: string;
  emblemVersion: string;
  subtitle: string;
  ctaLabel: string;
  playLabel: string;
  pinnedGameIds?: string[];
}

export type ExploreSeedanceSceneId =
  | 'text-to-video'
  | 'image-to-video'
  | 'video-camera-control'
  | 'video-multi-shot';

export interface ExploreSeedanceClip {
  id: string;
  title: string;
  category: string;
  sceneId: ExploreSeedanceSceneId;
  prompt: string;
  posterUrl: string;
  videoUrl: string;
}

export interface ExploreSeedanceBannerConfig {
  enabled?: boolean;
  hubId: string;
  heading: string;
  emblemMain: string;
  emblemVersion: string;
  subtitle: string;
  ctaLabel: string;
  actionLabel: string;
  clips: ExploreSeedanceClip[];
}

export interface ExploreFeatureBannersConfig {
  fable?: ExploreFableBannerConfig;
  seedance?: ExploreSeedanceBannerConfig;
}

export interface ExploreGameLeaderboardConfig {
  enabled?: boolean;
  excludedGameIds?: string[];
  pinnedByTab?: {
    money?: string[];
    play?: string[];
    make?: string[];
  };
}

export interface ExplorePageContent {
  featuredModels?: ExploreFeaturedModelsConfig;
  editorialPicks?: ExploreEditorialPicksConfig;
  promoCard?: ExplorePromoCardConfig;
  modelGrid?: ExploreModelGridConfig;
  featureBanners?: ExploreFeatureBannersConfig;
  gameLeaderboard?: ExploreGameLeaderboardConfig;
}

export interface ExplorePageEnvelope {
  locale?: string;
  defaultLocale?: string;
  generation?: number;
  version?: string;
  publicationId?: string;
  content: ExplorePageContent;
}

interface CachedExploreRecord {
  cachedAt: number;
  envelope: ExplorePageEnvelope;
}

const memCache = new Map<string, CachedExploreRecord>();
const inFlight = new Map<string, Promise<ExplorePageEnvelope | null>>();

export function resolveExplorePageLocaleUrl(
  env: PrismDeliveryEnv,
  locale: string,
  channel = EXPLORE_PAGE_DEFAULT_CHANNEL,
  originOverride?: string,
): string {
  const origin = resolvePrismDeliveryOrigin(env, originOverride);
  const loc = normalizePlacementLocale(locale);
  return `${origin}/resources/${EXPLORE_PAGE_RESOURCE_ID}/channels/${encodeURIComponent(channel)}/${loc}.json`;
}

function cacheKey(env: PrismDeliveryEnv, channel: string, locale: string): string {
  return `${EXPLORE_PAGE_CACHE_PREFIX}:${env}:${channel}:${normalizePlacementLocale(locale)}`;
}

const SEEDANCE_SCENE_IDS = new Set<ExploreSeedanceSceneId>([
  'text-to-video',
  'image-to-video',
  'video-camera-control',
  'video-multi-shot',
]);

const FEATURED_MODEL_KINDS = new Set(['game', 'showcase', 'nano-banana-3']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function hasStrings(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every(key => typeof obj[key] === 'string');
}

function hasOptionalStrings(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every(key => obj[key] === undefined || typeof obj[key] === 'string');
}

function hasOptionalBoolean(obj: Record<string, unknown>, key: string): boolean {
  return obj[key] === undefined || typeof obj[key] === 'boolean';
}

function isValidEditorialPickItem(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    hasStrings(item, ['id', 'title', 'meta', 'genreLabel', 'genre']) &&
    hasOptionalStrings(item, ['cover', 'badge'])
  );
}

function isValidFeaturedModels(value: unknown): boolean {
  if (!isPlainObject(value) || !hasOptionalStrings(value, ['sectionLabel']) || !Array.isArray(value.items)) return false;
  return value.items.every(
    item =>
      isPlainObject(item) &&
      typeof item.id === 'string' &&
      item.id.length > 0 &&
      hasStrings(item, ['title', 'vendor']) &&
      hasOptionalBoolean(item, 'enabled') &&
      hasOptionalStrings(item, ['latestModel', 'posterUrl', 'previewVideoUrl', 'wordmarkUrl']) &&
      (item.kind === undefined || (typeof item.kind === 'string' && FEATURED_MODEL_KINDS.has(item.kind))),
  );
}

function isValidEditorialPicks(value: unknown): boolean {
  if (!isPlainObject(value) || typeof value.heading !== 'string' || !Array.isArray(value.segments)) return false;
  return value.segments.every(
    seg =>
      isPlainObject(seg) &&
      typeof seg.key === 'string' &&
      isValidEditorialPickItem(seg.featured) &&
      Array.isArray(seg.quad) &&
      seg.quad.length === 4 &&
      seg.quad.every(isValidEditorialPickItem),
  );
}

function isValidPromoCard(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    hasStrings(value, ['campaignId', 'sectionLabel', 'titleLead', 'titleHighlight', 'headline', 'primaryCta']) &&
    hasOptionalBoolean(value, 'enabled') &&
    hasOptionalStrings(value, ['startsAt', 'endsAt'])
  );
}

function isValidModelGrid(value: unknown): boolean {
  if (!isPlainObject(value) || !hasOptionalStrings(value, ['sectionLabel']) || !Array.isArray(value.items)) return false;
  return value.items.every(item => {
    if (!isPlainObject(item)) return false;
    if (typeof item.modelId !== 'string' || item.modelId.length === 0) return false;
    if (item.medium !== 'image' && item.medium !== 'video') return false;
    if (typeof item.note !== 'string') return false;
    if (!hasOptionalStrings(item, ['label'])) return false;
    if (item.badge !== undefined) {
      if (!isPlainObject(item.badge)) return false;
      if (typeof item.badge.label !== 'string') return false;
      if (item.badge.tone !== 'new' && item.badge.tone !== 'spec') return false;
    }
    return true;
  });
}

function isValidFeatureBanners(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (value.fable !== undefined) {
    if (
      !isPlainObject(value.fable) ||
      !hasStrings(value.fable, ['hubId', 'heading', 'emblemMain', 'emblemVersion', 'subtitle', 'ctaLabel', 'playLabel']) ||
      !hasOptionalBoolean(value.fable, 'enabled') ||
      (value.fable.pinnedGameIds !== undefined && !isStringArray(value.fable.pinnedGameIds))
    ) {
      return false;
    }
  }
  if (value.seedance !== undefined) {
    if (
      !isPlainObject(value.seedance) ||
      !hasStrings(value.seedance, ['hubId', 'heading', 'emblemMain', 'emblemVersion', 'subtitle', 'ctaLabel', 'actionLabel']) ||
      !hasOptionalBoolean(value.seedance, 'enabled') ||
      !Array.isArray(value.seedance.clips)
    ) {
      return false;
    }
    const validClips = value.seedance.clips.every(
      clip =>
        isPlainObject(clip) &&
        hasStrings(clip, ['id', 'title', 'category', 'prompt', 'posterUrl', 'videoUrl']) &&
        typeof clip.sceneId === 'string' &&
        SEEDANCE_SCENE_IDS.has(clip.sceneId as ExploreSeedanceSceneId),
    );
    if (!validClips) return false;
  }
  return true;
}

function isValidGameLeaderboard(value: unknown): boolean {
  if (!isPlainObject(value) || !hasOptionalBoolean(value, 'enabled')) return false;
  if (value.excludedGameIds !== undefined && !isStringArray(value.excludedGameIds)) return false;
  if (value.pinnedByTab !== undefined) {
    if (!isPlainObject(value.pinnedByTab)) return false;
    for (const tab of ['money', 'play', 'make']) {
      if (value.pinnedByTab[tab] !== undefined && !isStringArray(value.pinnedByTab[tab])) return false;
    }
  }
  return true;
}

/** Validate that a Prism response has a well-formed `content` payload (empty `{}` is valid and hides all sections). */
export function isValidExplorePageEnvelope(data: unknown): data is ExplorePageEnvelope {
  if (!isPlainObject(data) || !isPlainObject(data.content)) return false;
  const c = data.content;
  if (c.featuredModels !== undefined && !isValidFeaturedModels(c.featuredModels)) return false;
  if (c.editorialPicks !== undefined && !isValidEditorialPicks(c.editorialPicks)) return false;
  if (c.promoCard !== undefined && !isValidPromoCard(c.promoCard)) return false;
  if (c.modelGrid !== undefined && !isValidModelGrid(c.modelGrid)) return false;
  if (c.featureBanners !== undefined && !isValidFeatureBanners(c.featureBanners)) return false;
  if (c.gameLeaderboard !== undefined && !isValidGameLeaderboard(c.gameLeaderboard)) return false;
  return true;
}

function isFreshCacheTimestamp(cachedAt: unknown, nowMs: number): cachedAt is number {
  return (
    typeof cachedAt === 'number' &&
    Number.isFinite(cachedAt) &&
    cachedAt <= nowMs + 60_000 &&
    nowMs - cachedAt <= EXPLORE_PAGE_SWR_TTL_MS
  );
}

export function readCachedExplorePage(
  locale: string,
  env = resolvePrismDeliveryEnv(),
  channel = EXPLORE_PAGE_DEFAULT_CHANNEL,
  nowMs = Date.now(),
): ExplorePageEnvelope | null {
  const key = cacheKey(env, channel, locale);
  const fromMem = memCache.get(key);
  if (fromMem) {
    if (isFreshCacheTimestamp(fromMem.cachedAt, nowMs)) return fromMem.envelope;
    memCache.delete(key);
  }
  const storage = safeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cachedAt?: unknown; envelope?: unknown } | null;
    if (
      parsed &&
      isFreshCacheTimestamp(parsed.cachedAt, nowMs) &&
      isValidExplorePageEnvelope(parsed.envelope)
    ) {
      memCache.set(key, { cachedAt: parsed.cachedAt, envelope: parsed.envelope });
      return parsed.envelope;
    }
    storage.removeItem(key);
  } catch {
    // fail-open: corrupt or restricted localStorage cache falls back to live network fetch
  }
  return null;
}

function writeCachedExplorePage(
  locale: string,
  env: PrismDeliveryEnv,
  channel: string,
  envelope: ExplorePageEnvelope,
  nowMs = Date.now(),
): void {
  const key = cacheKey(env, channel, locale);
  const record: CachedExploreRecord = { cachedAt: nowMs, envelope };
  memCache.set(key, record);
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // fail-open: quota or restricted storage must not break Explore rendering
  }
}

export function resetExplorePageCacheForTests(): void {
  memCache.clear();
  inFlight.clear();
}

export function seedExplorePageCacheForTests(
  locale: string,
  content: ExplorePageContent,
  env = resolvePrismDeliveryEnv(),
  channel = EXPLORE_PAGE_DEFAULT_CHANNEL,
): void {
  writeCachedExplorePage(normalizePlacementLocale(locale), env, channel, {
    locale: normalizePlacementLocale(locale),
    defaultLocale: EXPLORE_PAGE_DEFAULT_LOCALE,
    content,
  });
}

function isVitestRuntime(): boolean {
  try {
    const metaEnv = (import.meta as { env?: { MODE?: string; VITEST?: unknown } }).env;
    return Boolean(metaEnv?.MODE === 'test' || metaEnv?.VITEST);
  } catch {
    // fail-open: assume non-test runtime when import.meta.env is unavailable
    return false;
  }
}

export async function loadExplorePageConfig(
  locale: string,
  env = resolvePrismDeliveryEnv(),
  channel = EXPLORE_PAGE_DEFAULT_CHANNEL,
  originOverride?: string,
): Promise<ExplorePageEnvelope | null> {
  const loc = normalizePlacementLocale(locale);
  const key = `${cacheKey(env, channel, loc)}:${originOverride ?? ''}`;
  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<ExplorePageEnvelope | null> => {
    const primaryUrl = resolveExplorePageLocaleUrl(env, loc, channel, originOverride);
    try {
      const raw = await fetchPrismJsonWithTimeout(primaryUrl);
      if (isValidExplorePageEnvelope(raw)) {
        writeCachedExplorePage(loc, env, channel, raw);
        return raw;
      }
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      // Fallback to default locale (`en`) when a specific locale file is not present yet.
      if (status === 404 && loc !== EXPLORE_PAGE_DEFAULT_LOCALE) {
        try {
          const fallbackUrl = resolveExplorePageLocaleUrl(env, EXPLORE_PAGE_DEFAULT_LOCALE, channel, originOverride);
          const raw = await fetchPrismJsonWithTimeout(fallbackUrl);
          if (isValidExplorePageEnvelope(raw)) {
            writeCachedExplorePage(loc, env, channel, raw);
            return raw;
          }
        } catch {
          // fail-open: fallback locale fetch failed; caller falls back to local Explore defaults
        }
      }
    }
    return null;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, task);
  return task;
}

/**
 * Evaluate whether an optional Explore section is enabled and inside its optional [startsAt, endsAt) window.
 */
export function isExploreSectionActive(
  section: { enabled?: boolean; startsAt?: string; endsAt?: string } | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!section) return false;
  if (section.enabled === false) return false;
  if (section.startsAt) {
    const start = Date.parse(section.startsAt);
    if (Number.isFinite(start) && nowMs < start) return false;
  }
  if (section.endsAt) {
    const end = Date.parse(section.endsAt);
    if (Number.isFinite(end) && nowMs >= end) return false;
  }
  return true;
}

/** Allow only safe HTTPS URLs for remote Prism media overrides. */
export function safePrismMediaUrl(url: unknown): string | undefined {
  if (typeof url !== 'string' || !url) return undefined;
  const trimmed = url.trim();
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

/**
 * React hook returning the Explore page Prism snapshot with synchronous SWR cache hydration.
 * `config` is `null` before Prism has loaded (or on offline fallback); once loaded, `config`
 * is a non-null `ExplorePageContent` object where any omitted section must be hidden.
 */
export function useExplorePageConfig(
  locale: string,
  enabled = true,
): {
  config: ExplorePageContent | null;
  envelope: ExplorePageEnvelope | null;
  status: 'loading' | 'loaded' | 'fallback';
  source: 'cache' | 'network' | 'none';
} {
  const env = resolvePrismDeliveryEnv();
  const channel = EXPLORE_PAGE_DEFAULT_CHANNEL;
  const [state, setState] = useState<{
    envelope: ExplorePageEnvelope | null;
    status: 'loading' | 'loaded' | 'fallback';
    source: 'cache' | 'network' | 'none';
  }>(() => {
    if (!enabled) return { envelope: null, status: 'fallback', source: 'none' };
    const cached = readCachedExplorePage(locale, env, channel);
    return cached
      ? { envelope: cached, status: 'loaded', source: 'cache' }
      : { envelope: null, status: 'loading', source: 'none' };
  });

  useEffect(() => {
    if (!enabled) {
      setState({ envelope: null, status: 'fallback', source: 'none' });
      return;
    }
    let cancelled = false;
    const cached = readCachedExplorePage(locale, env, channel);
    if (cached) {
      setState({ envelope: cached, status: 'loaded', source: 'cache' });
    } else if (isVitestRuntime()) {
      setState({ envelope: null, status: 'fallback', source: 'none' });
      return;
    } else {
      setState({ envelope: null, status: 'loading', source: 'none' });
    }
    if (isVitestRuntime()) return;
    void loadExplorePageConfig(locale, env, channel).then(fresh => {
      if (cancelled) return;
      if (fresh) {
        setState({ envelope: fresh, status: 'loaded', source: 'network' });
      } else {
        setState(prev => (prev.envelope ? prev : { envelope: null, status: 'fallback', source: 'none' }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [channel, enabled, env, locale]);

  return {
    config: state.envelope?.content ?? null,
    envelope: state.envelope,
    status: state.status,
    source: state.source,
  };
}

export function resolveExplorePageSections(
  exploreConfig: ExplorePageContent | null,
  flags: { showHotGames: boolean; gamesEnabled: boolean },
) {
  const prismLoaded = exploreConfig !== null;
  const editorialPicks = prismLoaded ? exploreConfig.editorialPicks : undefined;
  const editorialSegments = Array.isArray(editorialPicks?.segments) ? editorialPicks.segments : [];
  const fableBannerConfig = prismLoaded ? exploreConfig.featureBanners?.fable : undefined;
  const seedanceBannerConfig = prismLoaded ? exploreConfig.featureBanners?.seedance : undefined;
  const seedanceClips = Array.isArray(seedanceBannerConfig?.clips) ? seedanceBannerConfig.clips : [];
  return {
    prismLoaded,
    editorialPicks,
    showEditorialPicks: prismLoaded
      ? Boolean(flags.gamesEnabled && editorialSegments.length > 0)
      : flags.showHotGames,
    fableBannerConfig,
    showFableBanner: prismLoaded
      ? Boolean(flags.gamesEnabled && isExploreSectionActive(fableBannerConfig))
      : flags.gamesEnabled,
    seedanceBannerConfig,
    showSeedanceBanner: prismLoaded
      ? Boolean(isExploreSectionActive(seedanceBannerConfig) && seedanceClips.length > 0)
      : true,
    leaderboardConfig: prismLoaded ? (exploreConfig.gameLeaderboard ?? null) : undefined,
  };
}

export function resolveExploreVisualAttrs(
  activeExplore: boolean,
  prismLoaded: boolean,
  locale: string,
  options?: { env?: PrismDeliveryEnv; channel?: string; originOverride?: string },
) {
  if (!activeExplore) return {};
  const env = options?.env ?? resolvePrismDeliveryEnv();
  const channel = options?.channel ?? EXPLORE_PAGE_DEFAULT_CHANNEL;
  const resolvedOrigin = resolvePrismDeliveryOrigin(env, options?.originOverride);
  let disabledReason: 'non-default-channel' | 'missing-dev-origin' | undefined;
  if (channel !== EXPLORE_PAGE_DEFAULT_CHANNEL) {
    disabledReason = 'non-default-channel';
  } else if (env === 'dev' && resolvedOrigin === PUBLIC_PRISM_DELIVERY_ORIGIN) {
    disabledReason = 'missing-dev-origin';
  }
  return {
    'data-prism-visual-page': 'explore',
    'data-prism-visual-ready': prismLoaded && !disabledReason ? '1' : '0',
    'data-prism-visual-locale': normalizePlacementLocale(locale),
    ...(disabledReason ? { 'data-prism-visual-disabled-reason': disabledReason } : {}),
  } as const;
}
