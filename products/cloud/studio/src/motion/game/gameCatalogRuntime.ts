import { readLocale } from '../../i18n/I18n';
import { normalizeGameCatalog } from './gameCatalogValidation';
import type { GameTrialRequest } from '../../../../shared/game-trial-request';
import type { SelectRandomGameFeedResult } from '../../../../shared/game-trial-selection';
import { isolatedPreviewOrigin } from '../../player/lib/previewLease';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { getPrivateCacheEpoch, readSwrCache, subscribePrivateCacheInvalidation, writeSwrCache } from '../swrCache';
import { apiRelativePath } from '../../../../shared/api-paths';
import { gameFetch, gameResourceUrl } from '../../gameHostBoundary/api';
import { readStorage, writeStorage } from '../../gameHostBoundary/storage';
import { gameGenreLabels, gameGenres, gameSettings, gameStyles, type CancelledGameTrailer, type GameBrief, type GameCard, type GameCatalog, type GameCreated, type GameCustomization, type GameGenre, type GameRemixOptions, type GameSetting, type GameStyle, type GameTrailer, type GameHandoff } from '../../../../shared/game-contract';
import { buildCommunityGameCard, COMMUNITY_GAME_BRIEFS, COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE, formatCommunityRemixPrompt, type CommunityShowcaseEntry } from '../../../../shared/community-games';
import { DEFAULT_READ_TIMEOUT_MS, retryOnTimeout, runWithRequestTimeout } from '../requestTimeout';
import { motionApi } from '../useWorkspace';
import { readV2ShareReferral } from '../trackingV2';
import { injectGameAudioBridgeText } from './gameAudioPref';
import { isLocalGamePreviewUrl } from '../../../../shared/local-game-preview';
import type { BrowserPickedElement } from '../../../../shared/browser';
import { sanitizePickedElement, sanitizePreviewBridgeText, sanitizePreviewPageUrl } from '../../../../shared/preview-bridge';

export const genreLabels: Record<GameGenre, string> = gameGenreLabels;
export const styleLabels: Record<GameStyle, string> = { pixel: 'Pixel art', minimal: 'Minimalist', ascii: 'ASCII art', voxel: 'Voxel', anime: 'Anime', '3d': '3D' };
export const settingLabels: Record<GameSetting, string> = { medieval: 'Medieval', cyberpunk: 'Cyberpunk', retro: 'Retro', modern: 'Modern', space: 'Outer space', fantasy: 'Fantasy' };
/** Descriptions of the scenes shown in the world setting picker. */
export const worldSettingLabels: Record<GameSetting, string> = {
  medieval: 'Medieval castle',
  cyberpunk: 'Cyberpunk city',
  retro: 'Retro arcade',
  modern: 'Modern city',
  space: 'Deep space',
  fantasy: 'Enchanted forest',
};
/** Example briefs for each genre and the generic game input placeholder. */
export const genrePlaceholders: Record<GameGenre | 'none', string> = {
  none: 'Describe the game you want to make',
  shooter: 'A wave shooter where you defend a space station',
  platformer: 'A pixel platformer with a boss fight at the end',
  story: 'A branching mystery told through letters',
  casual: 'A one-tap game you can play with one thumb',
  racing: 'A night-time street race with drifting',
  horror: 'A dark maze where something follows your torch',
  strategy: 'A tower defense game where you place turrets to stop enemy waves',
};

/** The brief sent to the Agent: chosen options first, then the user's words. */
export function composeBrief({ prompt, genre, style, setting, multiplayer }: GameBrief) {
  const parts = [style && `${styleLabels[style]} style`, multiplayer && 'with multiplayer', genre && genreLabels[genre], setting && `${settingLabels[setting]} setting`].filter(Boolean);
  return [parts.join(', '), prompt.trim()].filter(Boolean).join('. ');
}

// Bundled templates live in `./gameBundledCatalog` and are loaded on demand by offline fallbacks.
export const loadBundledGames = (): Promise<GameCard[]> =>
  import('./gameBundledCatalog').then(module => module.bundledGames);
// Original browser games shared publicly by their creators. They open on the creator's page and are not
// copied into OpenMotion; covers are frames from the creators' own posts, credited on each card.
const communityCovers = import.meta.glob('./community/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const communityCard = (item: CommunityShowcaseEntry): GameCard =>
  buildCommunityGameCard(item, communityCovers[`./community/${item.id}.webp`] ?? null);
export const communityGames: GameCard[] = CURATED_COMMUNITY_SHOWCASE.map(communityCard);

// More viral games collected from social media (shared/community-more-games.json), merged by view count after the curated six.
const genreIds = new Set<string>(gameGenres);
const moreViews = new Map<string, number>(
  CURATED_COMMUNITY_SHOWCASE.map(item => ['community-' + item.id, item.views?.value ?? 0]),
);
for (const item of [...COMMUNITY_MORE_GAMES].filter(item => item.url && genreIds.has(item.genre)).sort((a, b) => (b.views?.value ?? 0) - (a.views?.value ?? 0))) {
  if (communityGames.some(game => game.id === 'community-' + item.id)) continue;
  const game = communityCard(item);
  communityGames.push(game);
  moreViews.set(game.id, item.views?.value ?? 0);
}
/** A game the market lists: published and not one of the user's own games. Shared by the template grid and the leaderboards. */
export const isMarketGame = (game: Pick<GameCard, 'source' | 'status'>) => game.source !== 'mine' && game.status === 'published';

/** Views on each social-media game's original X post (2026-11-20), read by the leaderboards. */
export const communityPostViews: ReadonlyMap<string, number> = moreViews;
// One ranking for every social-media game: views on the creator's original X post (2026-11-20).
communityGames.sort((a, b) => (moreViews.get(b.id) ?? 0) - (moreViews.get(a.id) ?? 0));
// Only games that play inside OpenMotion are listed; ones that run solely on the creator's site are left out for now.
for (let index = communityGames.length - 1; index >= 0; index--) if (!communityGames[index].external?.embeddable) communityGames.splice(index, 1);

/** 做同款 for a community game: delegates to the shared SSOT prompt builder without baking non-binding UI toggles into the user prompt. */
export function communityRemixPrompt(game: GameCard) {
  const brief = COMMUNITY_GAME_BRIEFS[game.id.replace(/^community-/, '')];
  return formatCommunityRemixPrompt(game, brief);
}

/** Agent instructions are returned once at creation; keep them so a draft or failed game can be handed over again. */
const instructionKey = 'om-game-instructions';
export function rememberInstruction(id: string, instruction: string) {
  if (getCachedCloudDisklessMode()) {
    writeSwrCache('private', `${instructionKey}:${id}`, instruction);
    return;
  }
  try { const all = JSON.parse(readStorage('local', instructionKey) || '{}'); all[id] = instruction; writeStorage('local', instructionKey, JSON.stringify(all)); } catch { /* storage may be unavailable */ }
}
export function storedInstruction(id: string): string | null {
  if (getCachedCloudDisklessMode()) return readSwrCache('private', `${instructionKey}:${id}`);
  try { return JSON.parse(readStorage('local', instructionKey) || '{}')[id] ?? null; } catch { return null; }
}

/** Links that only open on this computer must not be presented as shareable. */
export const isLocalOnly = (url: string) => url.startsWith('blob:') || isLocalGamePreviewUrl(url)
  || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(new URL(url, location.href).href);

// Covers and figures for the genre, style and setting pickers.
const optionArt = import.meta.glob('./art/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const art = (name: string) => optionArt[`./art/${name}.webp`] ?? null;
export const genreCovers = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-' + genre)])) as Record<GameGenre, string | null>;
// See art/SOURCES.md for the generated genre figures and their provenance.
export const genreFigures = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-figure-' + genre)])) as Record<GameGenre, string | null>;
export const styleCovers = Object.fromEntries(gameStyles.map(style => [style, art('style-' + style)])) as Record<GameStyle, string | null>;
export const settingCovers = Object.fromEntries(gameSettings.map(setting => [setting, art('setting-' + setting)])) as Record<GameSetting, string | null>;

// `bundledGames` is re-exported from `./gameBundledCatalog` above.

/** A bundled page that loads sibling files (./assets/..., ./src/..., ./app.part0.js) cannot run from a blob URL. */
export const needsGameService = (html: string) => /["'(]\.?\/?(?:assets|src)\/|["']\.\/[^"']+\.(?:js|css|json|wasm)\b|<(?:script|link)\b[^>]+(?:src|href)=["'](?!https?:|data:|blob:|#)/i.test(html);

const GAME_PREVIEW_PLAY_PATH_RE = /^\/(?:motion-api|cloud-api|api)\/games\/[^/]+\/play(?:\/|$)/;

export function isIsolatedGameFrame(url: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, window.location.href);
    if (parsed.origin === window.location.origin) return false;
    if (isLocalGamePreviewUrl(parsed.href)) return true;
    const cloudPreviewOrigin = isolatedPreviewOrigin();
    if (cloudPreviewOrigin) {
      const normalizedCloudOrigin = new URL(cloudPreviewOrigin).origin;
      if (parsed.origin === normalizedCloudOrigin && GAME_PREVIEW_PLAY_PATH_RE.test(parsed.pathname)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function isUsableGamePreviewUrl(url: string | null): url is string {
  if (!url) return false;
  if (isIsolatedGameFrame(url)) return true;
  // Also accept path-embedded signed preview URLs on the current origin when PREVIEW_PUBLIC_ORIGIN is unset.
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && /\/play\/~t\/om_gpt_/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Redact signed preview tokens (`/~t/om_gpt_.../`), bridge query params (`omBridge`, `gpt`),
 * and isolated preview origins before persisting URLs into annotations, subtitles, or snapshot APIs.
 */
export function sanitizeGamePreviewPageUrl(rawUrl: string): string {
  return sanitizePreviewPageUrl(rawUrl, isolatedPreviewOrigin());
}

/** Redact isolated preview origins and tokens from arbitrary preview text (comments, titles, console). */
export function sanitizeGamePreviewText(text: string): string {
  return sanitizePreviewBridgeText(text, isolatedPreviewOrigin());
}

/** Redact isolated preview origins and tokens across all string fields of a picked DOM element. */
export function sanitizeGamePickedElement(element: BrowserPickedElement): BrowserPickedElement {
  return sanitizePickedElement(element, isolatedPreviewOrigin());
}

interface PreviewOriginCacheEntry {
  url: string;
  expiresAtMs: number | null;
}

interface PreviewOriginResult {
  url: string | null;
  error?: Error;
}

const PREVIEW_TOKEN_REFRESH_BUFFER_MS = 60_000;
const MAX_PREVIEW_ORIGIN_CACHE_ENTRIES = 200;
const previewOriginCache = new Map<string, PreviewOriginCacheEntry>();
const previewOriginPending = new Map<string, Promise<PreviewOriginResult>>();
const previewWarmSent = new Set<string>();
let previewOriginCacheEpoch = 0;

type PreviewUrlKind = 'template' | 'project' | 'share';

function isCloudPreviewRequest(): boolean {
  return getCachedCloudDisklessMode() || Boolean(isolatedPreviewOrigin());
}

function previewCacheKey(
  id: string,
  rev?: string,
  kind?: PreviewUrlKind,
  templatePublicationId?: string,
  cacheVersion?: string,
): string {
  const isCloud = isCloudPreviewRequest();
  const normalizedPin = templatePublicationId?.trim() || '';
  const normalizedRev = isCloud && !normalizedPin ? (rev?.trim() || '') : '';
  const normalizedKind = isCloud ? (normalizedPin ? 'template' : kind ?? '') : '';
  const base = `${id}\0${normalizedKind}\0${normalizedRev}\0${normalizedPin}`;
  return cacheVersion && !normalizedPin ? base + '\0' + cacheVersion : base;
}

function isPreviewEntryFresh(entry: PreviewOriginCacheEntry | undefined): entry is PreviewOriginCacheEntry {
  if (!entry || !entry.url) return false;
  if (entry.expiresAtMs === null) return true;
  return entry.expiresAtMs - PREVIEW_TOKEN_REFRESH_BUFFER_MS > Date.now();
}

function setPreviewOriginCacheEntry(key: string, entry: PreviewOriginCacheEntry): void {
  if (previewOriginCache.has(key)) previewOriginCache.delete(key);
  previewOriginCache.set(key, entry);
  if (previewOriginCache.size > MAX_PREVIEW_ORIGIN_CACHE_ENTRIES) {
    const oldest = previewOriginCache.keys().next().value;
    if (oldest !== undefined) previewOriginCache.delete(oldest);
  }
}

function extractRevisionFromPath(path: string): string | undefined {
  try {
    const parsed = new URL(path, window.location.href);
    const rev = parsed.searchParams.get('rev')?.trim();
    return rev || undefined;
  } catch {
    return undefined;
  }
}

function extractPublicationFromPath(path: string): string | undefined {
  try {
    const parsed = new URL(path, window.location.href);
    const pin = parsed.searchParams.get('templatePublicationId')?.trim();
    return pin || undefined;
  } catch {
    return undefined;
  }
}

export function clearGamePreviewOriginCache(): void {
  previewOriginCacheEpoch += 1;
  previewOriginCache.clear();
  previewOriginPending.clear();
  previewWarmSent.clear();
}

export function invalidateGamePreviewOriginCache(
  id: string,
  options?: { rev?: string; kind?: PreviewUrlKind; templatePublicationId?: string },
): void {
  const prefix = `${id}\0`;
  if (!options?.rev && !options?.kind && !options?.templatePublicationId) {
    for (const key of [...previewOriginCache.keys()]) {
      if (key.startsWith(prefix)) previewOriginCache.delete(key);
    }
    for (const key of [...previewOriginPending.keys()]) {
      if (key.startsWith(prefix)) previewOriginPending.delete(key);
    }
    for (const key of [...previewWarmSent]) {
      if (key.startsWith(prefix)) previewWarmSent.delete(key);
    }
    return;
  }
  const exactKey = previewCacheKey(id, options.rev, options.kind, options.templatePublicationId);
  previewOriginCache.delete(exactKey);
  previewOriginPending.delete(exactKey);
  previewWarmSent.delete(exactKey);
}

// Clear cached signed preview URLs whenever the signed-in account or workspace changes.
subscribePrivateCacheInvalidation(clearGamePreviewOriginCache);

function applyPreviewOrigin(originHref: string | null, path: string): string {
  if (originHref && isUsableGamePreviewUrl(originHref)) {
    const preview = new URL(originHref, window.location.href);
    const original = new URL(path, window.location.href);
    for (const [key, value] of original.searchParams.entries()) {
      // Never allow caller path params to overwrite or strip a server-issued preview token or revision.
      if (key === 'gpt') continue;
      if (key === 'rev' && preview.searchParams.has('rev')) continue;
      if (key === 'templatePublicationId' && preview.searchParams.has('templatePublicationId')) continue;
      preview.searchParams.set(key, value);
    }
    preview.hash = original.hash;
    return isIsolatedGameFrame(originHref) ? preview.href : gameResourceUrl(`${preview.pathname}${preview.search}${preview.hash}`);
  }
  return path;
}

function buildPreviewUrlEndpoint(
  id: string,
  options?: { rev?: string; warm?: boolean; kind?: PreviewUrlKind; templatePublicationId?: string },
): string {
  const params = new URLSearchParams();
  const isCloud = isCloudPreviewRequest();
  const pin = options?.templatePublicationId?.trim();
  if (options?.warm) params.set('warm', '1');
  if (pin) params.set('templatePublicationId', pin);
  if (isCloud && options?.rev?.trim() && !pin) params.set('rev', options.rev.trim());
  if (isCloud && options?.kind && (!pin || options.kind === 'template')) params.set('kind', options.kind);
  const qs = params.toString();
  return `/games/${encodeURIComponent(id)}/preview-url${qs ? `?${qs}` : ''}`;
}

function markPreviewWarm(key: string) {
  if (previewWarmSent.size >= MAX_PREVIEW_ORIGIN_CACHE_ENTRIES) {
    const oldest = previewWarmSent.values().next().value;
    if (oldest !== undefined) previewWarmSent.delete(oldest);
  }
  previewWarmSent.add(key);
}

function sendPreviewWarmPing(
  id: string,
  rev?: string,
  kind?: PreviewUrlKind,
  templatePublicationId?: string,
  cacheVersion?: string,
): void {
  const key = previewCacheKey(id, rev, kind, templatePublicationId, cacheVersion);
  if (!id || previewWarmSent.has(key)) return;
  const epoch = previewOriginCacheEpoch;
  markPreviewWarm(key);
  void motionApi<{ url: string | null; expiresAt?: string | null }>(
    buildPreviewUrlEndpoint(id, { rev, kind, templatePublicationId, warm: true }),
  )
    .catch(() => {
      if (epoch === previewOriginCacheEpoch) previewWarmSent.delete(key);
    });
}

function fetchPreviewOrigin(
  id: string,
  options?: {
    warm?: boolean;
    speculative?: boolean;
    cacheVersion?: string;
    rev?: string;
    kind?: PreviewUrlKind;
    templatePublicationId?: string;
    forceRefresh?: boolean;
  },
): Promise<PreviewOriginResult> {
  const warm = Boolean(options?.warm);
  const rev = options?.rev?.trim() || undefined;
  const kind = options?.kind;
  const templatePublicationId = options?.templatePublicationId?.trim() || undefined;
  const key = previewCacheKey(id, rev, kind, templatePublicationId, options?.cacheVersion);
  if (options?.forceRefresh) {
    previewOriginCache.delete(key);
    previewOriginPending.delete(key);
  }
  const cached = previewOriginCache.get(key);
  if (isPreviewEntryFresh(cached)) {
    if (warm && !options?.speculative && !previewWarmSent.has(key)) sendPreviewWarmPing(id, rev, kind, templatePublicationId, options?.cacheVersion);
    return Promise.resolve({ url: cached.url });
  }
  if (cached) {
    previewOriginCache.delete(key);
  }
  const existing = previewOriginPending.get(key);
  if (existing && !options?.forceRefresh) {
    if (warm && !options?.speculative && !previewWarmSent.has(key)) sendPreviewWarmPing(id, rev, kind, templatePublicationId, options?.cacheVersion);
    return existing;
  }
  const epoch = previewOriginCacheEpoch;
  if (warm) markPreviewWarm(key);
  let pending!: Promise<PreviewOriginResult>;
  pending = motionApi<{ url: string | null; expiresAt?: string | null }>(
    buildPreviewUrlEndpoint(id, { rev, warm, kind, templatePublicationId }),
    options?.speculative ? { priority: 'low', suppressAuthRecovery: true, signal: AbortSignal.timeout(15_000) } : undefined,
  )
    .then(({ url, expiresAt }): PreviewOriginResult => {
      const hasRawUrl = typeof url === 'string' && url.trim().length > 0;
      const resolved = hasRawUrl && isUsableGamePreviewUrl(url) ? url : null;
      const isCurrent = epoch === previewOriginCacheEpoch && previewOriginPending.get(key) === pending;
      if (isCurrent) {
        const parsedExp = expiresAt ? Date.parse(expiresAt) : Number.NaN;
        // Never cache null/failed URLs indefinitely so transient outages recover cleanly on retry.
        if (resolved) {
          setPreviewOriginCacheEntry(key, {
            url: resolved,
            expiresAtMs: Number.isFinite(parsedExp) ? parsedExp : null,
          });
        }
        previewOriginPending.delete(key);
      }
      if (hasRawUrl && !resolved) {
        return { url: null, error: new Error('The game preview URL is unavailable. Retry to reload.') };
      }
      return { url: resolved };
    })
    .catch((err): PreviewOriginResult => {
      if (epoch === previewOriginCacheEpoch && previewOriginPending.get(key) === pending) {
        if (warm) previewWarmSent.delete(key);
        previewOriginPending.delete(key);
      }
      return {
        url: null,
        error: err instanceof Error ? err : new Error('The game preview is temporarily unavailable. Retry to reload.'),
      };
    });
  previewOriginPending.set(key, pending);
  return pending;
}

export function getCachedGameFrameUrl(
  id: string,
  path: string,
  rev?: string,
  kind?: PreviewUrlKind,
  templatePublicationId?: string,
  cacheVersion?: string,
): string | null {
  const effectivePin = templatePublicationId?.trim() || extractPublicationFromPath(path);
  const effectiveRev = rev?.trim() || extractRevisionFromPath(path);
  const key = previewCacheKey(id, effectiveRev, kind, effectivePin, cacheVersion);
  const entry = previewOriginCache.get(key);
  if (!isPreviewEntryFresh(entry)) return null;
  return applyPreviewOrigin(entry.url, path);
}

/** Card timestamps invalidate unpinned public previews. Shelf revision pins come from the server. */
export function publicTrialFrameOptions(game: GameCard) {
  if (game.source !== 'template' || game.external || game.multiplayer) return undefined;
  return {
    kind: 'template' as const,
    templatePublicationId: game.templatePublicationId,
    cacheVersion: isCloudPreviewRequest() && !game.templatePublicationId ? game.updatedAt : undefined,
  };
}

export function gameFeedFramePath(game: GameCard, reloadEpoch = 0, startMuted = false): string {
  if (game.external?.url) return game.external.url;
  const rev = encodeURIComponent(game.updatedAt || String(reloadEpoch));
  const mutedParam = startMuted ? '&audioStartMuted=1' : '';
  const path = gameTrialPath(game.id, game.templatePublicationId);
  return `${path}${game.templatePublicationId ? '&' : '?'}${getCachedCloudDisklessMode() ? 'updatedAt' : 'rev'}=${rev}&r=${reloadEpoch}&gameStartup=1&omViewportGuard=1&audioBridge=1${mutedParam}`;
}

function studioPlayPath(game: GameCard) {
  return game.templatePublicationId
    ? gameTrialPath(game.id, game.templatePublicationId)
    : gameResourceUrl(game.playUrl.replace(/^\/api\//, '/motion-api/'));
}

export function studioFrameUrl(url: string) {
  return `${url}${url.includes('?') ? '&' : '?'}omViewportGuard=1&audioBridge=1`;
}

export type TrialPlayer = 'feed' | 'studio';

/** Share the viewer's pending request and signed URL without mounting a player. */
export async function resolveTrialEntryForPrefetch(game: GameCard, player: TrialPlayer): Promise<string | null> {
  const options = publicTrialFrameOptions(game);
  if (!options) return null;
  const studio = player === 'studio';
  // Bundled Studio games create a blob on click and have no reusable HTTP entry.
  if (studio && game.playUrl.startsWith('bundled:')) return null;
  const path = studio ? studioPlayPath(game) : gameFeedFramePath(game);
  if (studio && !apiRelativePath(path)?.startsWith(`/games/${encodeURIComponent(game.id)}/play/`)) return null;
  const epoch = previewOriginCacheEpoch;
  const result = await fetchPreviewOrigin(game.id, {
    ...(studio ? { templatePublicationId: extractPublicationFromPath(path) } : options),
    rev: extractRevisionFromPath(path), warm: true, speculative: true,
  });
  if (result.error || epoch !== previewOriginCacheEpoch) return null;
  const url = applyPreviewOrigin(result.url, path);
  return studio ? studioFrameUrl(url) : url;
}

export function prefetchPublicTrialFrame(game: GameCard) {
  const options = publicTrialFrameOptions(game);
  if (options) prefetchGameFrameUrl(game.id, { ...options, warm: true });
}

export function prefetchGameFrameUrl(
  id: string,
  options?: { warm?: boolean; cacheVersion?: string; rev?: string; kind?: PreviewUrlKind; templatePublicationId?: string },
): void {
  if (id) void fetchPreviewOrigin(id, options);
}

export async function resolveGameFrameUrl(
  id: string,
  path: string,
  options?: {
    rev?: string;
    cacheVersion?: string;
    kind?: PreviewUrlKind;
    templatePublicationId?: string;
    forceRefresh?: boolean;
    /** Cloud revision pin; resolved through the server-signed preview URL when available. */
    revision?: string;
  },
) {
  const epoch = getPrivateCacheEpoch();
  const assertCurrent = () => {
    if (epoch !== getPrivateCacheEpoch()) throw new DOMException('The active workspace changed.', 'AbortError');
  };
  if (options?.revision && isCloudPreviewRequest()) {
    const original = new URL(path, window.location.href);
    const result = await motionApi<{ url: string; revision: string }>(
      `/games/${encodeURIComponent(id)}/preview-url?revision=${encodeURIComponent(options.revision)}&kind=project`,
    );
    assertCurrent();
    const signed = new URL(result.url, window.location.origin);
    const configuredOrigin = isolatedPreviewOrigin();
    if (result.revision !== options.revision || (signed.origin !== window.location.origin && signed.origin !== configuredOrigin)) {
      throw new Error('The selected game revision is unavailable. Select an available revision and retry.');
    }
    original.searchParams.forEach((value, key) => signed.searchParams.set(key, value));
    return signed.origin === window.location.origin ? signed.pathname + signed.search : signed.href;
  }
  try {
    const rev = options?.rev?.trim() || extractRevisionFromPath(path);
    const templatePublicationId = options?.templatePublicationId?.trim() || extractPublicationFromPath(path);
    const originResult = await fetchPreviewOrigin(id, {
      rev,
      cacheVersion: options?.cacheVersion,
      kind: options?.kind,
      templatePublicationId,
      forceRefresh: options?.forceRefresh,
    });
    assertCurrent();
    // Preserve explicit 200 `{ url: null }` fallback for Cloud Bridge data-disk workspace games,
    // while surfacing HTTP/network failures or invalid preview URLs instead of silently loading
    // an unauthenticated main-origin bare path (OPEND-6589).
    if (originResult.error && isCloudPreviewRequest() && options?.kind === 'project') {
      throw originResult.error;
    }
    return applyPreviewOrigin(originResult.url, path);
  } catch (error) {
    if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
    // Cloud project previews require a signed preview URL; never fall back to an unauthenticated
    // main-origin path that can render raw JSON errors inside the iframe (OPEND-6589).
    if (isCloudPreviewRequest() && options?.kind === 'project') throw error;
    /* Older or offline Studio servers still have the default sandbox. */
  }
  return path;
}

export { fetchGameLoadStatus, resetGameLoad, type GameLoadPhase, type GameLoadStatus } from './gameLoadStatus';

export function gameTrialPath(id: string, templatePublicationId?: string) {
  const path = gameResourceUrl(`/motion-api/games/${encodeURIComponent(id)}/play/index.html`);
  return templatePublicationId ? `${path}?templatePublicationId=${encodeURIComponent(templatePublicationId)}` : path;
}

export function gameTrialPublication(url?: string) {
  if (!url || !apiRelativePath(url)?.startsWith('/games/')) return undefined;
  return new URL(url, 'https://studio.invalid').searchParams.get('templatePublicationId') || undefined;
}

/** A published template copy already has a playable entry while its workspace lifecycle is draft. */
export const isPlayableRemixDraft = (game: GameCard) => game.source === 'mine' && game.status === 'draft' && Boolean(game.remixOfPublicationId);

/** Resolve a playable URL. Service URLs go through the Studio proxy; bundled pages become blob URLs. */
export async function playableUrl(game: GameCard) {
  if (game.external) return game.external.url;
  if (game.playUrl.startsWith('bundled:')) {
    const { loadBundledGameHtml } = await import('./gameBundledCatalog');
    const html = await loadBundledGameHtml(game.id);
    if (!html) throw new Error('Start the local game service to play this template.');
    if (needsGameService(html)) throw new Error('Start the local game service to play this template.');
    return URL.createObjectURL(new Blob([injectGameAudioBridgeText(html)], { type: 'text/html' }));
  }
  const path = studioPlayPath(game);
  return game.source === 'template' && !game.multiplayer ? resolveGameFrameUrl(game.id, path) : path;
}

/** The game's entry HTML, shown in the project view's code tab. */
export async function gameSource(game: GameCard) {
  if (game.playUrl.startsWith('bundled:')) {
    const { loadBundledGameHtml } = await import('./gameBundledCatalog');
    return (await loadBundledGameHtml(game.id)) ?? '';
  }
  const response = await gameFetch(game.playUrl.replace(/^\/api\//, '/motion-api/'));
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

// A relative cover is a file inside the game folder, served next to the game.
export const coverUrl = (game: Pick<GameCard, 'id' | 'cover'>) => game.cover && !game.cover.startsWith('/') && !/^(blob|data|https?):/.test(game.cover)
  ? gameResourceUrl(`/motion-api/games/${encodeURIComponent(game.id)}/play/${game.cover}`)
  : game.cover == null ? null : gameResourceUrl(game.cover.replace(/^\/api\//, '/motion-api/'));

export interface GameInteractionSummary {
  id: string;
  gameId: string;
  source: 'template' | 'community' | 'mine' | 'share';
  reaction: -1 | 0 | 1;
  favorite: boolean;
  likes: number;
  dislikes: number;
  favorites: number;
  plays: number;
}

export interface GameSearchExternalInfo {
  url: string;
  author: string;
  postUrl: string;
  model: string;
  embeddable: boolean;
}

export interface GameSearchTemplateItem {
  id: string;
  title: string;
  description: string;
  genre: GameGenre;
  style: GameStyle | null;
  cover: string | null;
  source: 'template' | 'community';
  templatePublicationId?: string;
  external?: GameSearchExternalInfo;
  tags?: string[];
  i18n?: Record<string, { title?: string; description?: string }>;
}

export interface GameSearchProjectItem {
  id: string;
  title: string;
  description: string;
  genre: GameGenre;
  style: GameStyle | null;
  status: GameCard['status'];
  cover: string | null;
  revision: string;
  updatedAt: string;
}

export interface GameSearchResponse {
  query: string;
  templates: GameSearchTemplateItem[];
  projects: GameSearchProjectItem[];
}

/** Merge either a full `GameCard` (local service) or a cloud `GameInteractionSummary` into an existing card. */
export function mergeGameInteraction(
  game: GameCard,
  patch: GameCard | GameInteractionSummary | Partial<GameInteractionSummary>,
): GameCard {
  const title = 'title' in patch && typeof patch.title === 'string' ? patch.title : undefined;
  return {
    ...game,
    ...(title !== undefined ? { title } : {}),
    ...(typeof patch.plays === 'number' ? { plays: patch.plays } : {}),
    ...(typeof patch.likes === 'number' ? { likes: patch.likes } : {}),
    ...(typeof patch.dislikes === 'number' ? { dislikes: patch.dislikes } : {}),
    ...(patch.reaction === -1 || patch.reaction === 0 || patch.reaction === 1
      ? { reaction: patch.reaction }
      : {}),
    ...(typeof patch.favorite === 'boolean' ? { favorite: patch.favorite } : {}),
  };
}

/**
 * Whether this runtime records a server play ping for a game.
 *
 * Cloud mode serves community cards as first-class `community-*` ids, so their plays are counted
 * like any other card. The local game service only serves games it owns, so embedded
 * third-party cards stay out of the local play counter.
 */
export function recordsGamePlay(
  game: Pick<GameCard, 'source' | 'external'>,
  isCloudMode: boolean,
): boolean {
  return isCloudMode || (!game.external && game.source !== 'community');
}

export type GameInteractionPatch = Partial<
  Pick<GameInteractionSummary, 'reaction' | 'favorite' | 'likes' | 'dislikes' | 'favorites' | 'plays'>
>;

/** Extract only reaction-owned fields so concurrent reaction and favorite writes cannot revert each other. */
export function pickReactionPatch(
  next: GameCard | GameInteractionSummary | Partial<GameInteractionSummary>,
): GameInteractionPatch {
  return {
    ...(next.reaction === -1 || next.reaction === 0 || next.reaction === 1 ? { reaction: next.reaction } : {}),
    ...(typeof next.likes === 'number' ? { likes: next.likes } : {}),
    ...(typeof next.dislikes === 'number' ? { dislikes: next.dislikes } : {}),
  };
}

/** Extract only favorite-owned fields so concurrent favorite and reaction writes cannot revert each other. */
export function pickFavoritePatch(
  next: GameCard | GameInteractionSummary | Partial<GameInteractionSummary>,
): GameInteractionPatch {
  return {
    ...(typeof next.favorite === 'boolean' ? { favorite: next.favorite } : {}),
    ...('favorites' in next && typeof next.favorites === 'number' ? { favorites: next.favorites } : {}),
  };
}

/** Extract only play-counter updates so a slow mount-time play ping never reverts newer viewer writes. */
export function pickPlayPatch(
  next: GameCard | GameInteractionSummary | Partial<GameInteractionSummary>,
): GameInteractionPatch {
  return typeof next.plays === 'number' ? { plays: next.plays } : {};
}

/**
 * Apply authoritative cloud interaction patches to catalogue cards.
 *
 * Cloud catalogue responses can still carry the viewer fields of the retained workspace
 * `.state.json` — which may belong to a previous account, or to a load that failed after sign-out.
 * Viewer fields are therefore neutralized before any partial or full patch is applied, so neither an
 * unhydrated card nor a single-field patch (such as a favorite click before hydration finishes) can
 * leak a stale like, dislike or favorite.
 */
export function applyCloudInteractionPatches(
  cards: readonly GameCard[],
  patches: Readonly<Record<string, Partial<GameInteractionSummary>>>,
): GameCard[] {
  return cards.map((game): GameCard => {
    const neutralized: GameCard = { ...game, reaction: 0, favorite: false };
    const patch = patches[game.id];
    return patch ? mergeGameInteraction(neutralized, patch) : neutralized;
  });
}

/**
 * Merge a field-scoped authoritative interaction patch into the cloud overlay without clobbering
 * unrelated fields settled by concurrent writes.
 */
export function applyScopedInteractionPatch(
  patches: Readonly<Record<string, Partial<GameInteractionSummary>>>,
  id: string,
  patch: GameInteractionPatch,
): Record<string, Partial<GameInteractionSummary>> {
  return {
    ...patches,
    [id]: {
      ...(patches[id] ?? {}),
      id,
      gameId: id,
      ...patch,
    },
  };
}

/**
 * Merge one authoritative interaction result into the cloud overlay.
 *
 * Only explicit interaction answers may call this: a play ping, a reaction or favorite write, an
 * account-scoped `interactions` hydration response, or the feed's own reaction update. Card edits
 * such as a trailer job notification keep the viewer fields of whatever card the caller captured,
 * which after `motion:account-changed` still describes the previous account.
 */
export function applyInteractionPatch(
  patches: Readonly<Record<string, Partial<GameInteractionSummary>>>,
  card: GameCard,
): Record<string, Partial<GameInteractionSummary>> {
  return applyScopedInteractionPatch(patches, card.id, {
    reaction: card.reaction,
    favorite: card.favorite,
    likes: card.likes,
    dislikes: card.dislikes,
    plays: card.plays,
  });
}

/**
 * Merge the fields one caller owns onto the latest card state for that id.
 *
 * Non-interaction updates (a trailer job, a regenerated cover) must go through this instead of
 * replacing the whole card: their caller closure can predate an account switch and still carry the
 * previous account's viewer state, so only the fields they own may be copied.
 */
export function mergeCardFields<K extends keyof GameCard>(
  latest: GameCard,
  fields: Pick<GameCard, K>,
): GameCard {
  return { ...latest, ...fields };
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/**
 * The request ID for a game conversation's first send. Creating the game, creating the conversation and
 * sending the first turn all carry it, so resending the same input after a lost answer finds the same game,
 * conversation and turn instead of creating new ones. Changed input gets a new ID.
 */
export function firstSendRequestId(ref: { current: { id: string; key: string } | null }, key: string): string {
  if (ref.current?.key === key) return ref.current.id;
  const id = `og-first:${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;
  ref.current = { id, key };
  return id;
}

/** Keep the selected publication and retry key together for the lifetime of one copy action. */
export function gameRemixIntent(game: Pick<GameCard, 'id' | 'templatePublicationId'> & { source?: GameCard['source'] }) {
  const { id } = game;
  let resolvedPublicationId = game.templatePublicationId;
  let requestId: string | undefined;
  let previousOptions: string | undefined;
  let result: Promise<GameCreated> | undefined;
  return {
    game,
    get requestId() { return requestId; },
    copy(options: GameRemixOptions = {}) {
      const signature = JSON.stringify(options);
      if (signature !== previousOptions) {
        previousOptions = signature;
        result = undefined;
        requestId = options.requestId ?? (resolvedPublicationId ? crypto.randomUUID() : undefined);
      }
      if (!result) {
        const callSignature = signature;
        const pending = (async () => {
          let publicationId = resolvedPublicationId;
          let callRequestId = requestId;
          if (!publicationId && getCachedCloudDisklessMode() && game.source !== 'mine') {
            // Only a successful lookup can confirm that a bundled starter has no publication to pin.
            const card = await gameApi.cloudCard(id);
            if (typeof card?.templatePublicationId === 'string' && card.templatePublicationId) {
              publicationId = card.templatePublicationId;
              resolvedPublicationId = publicationId;
              if (!callRequestId) {
                callRequestId = options.requestId ?? crypto.randomUUID();
                if (previousOptions === callSignature) requestId = callRequestId;
              }
            }
          }
          return gameApi.remix(
            id,
            publicationId ? { ...options, templatePublicationId: publicationId, requestId: callRequestId } : options,
          );
        })();
        result = pending;
        void pending.catch(() => { if (result === pending) result = undefined; });
      }
      return result;
    },
  };
}
const inflightGameCatalog = new Map<string, Promise<GameCatalog>>();

export const gameApi = {
  randomTrial: (request: GameTrialRequest) => motionApi<SelectRandomGameFeedResult>('/games/random-trial', json(request)),
  catalog: async (locale?: string, view: 'cards' | 'search' = 'cards') => {
    const cloud = getCachedCloudDisklessMode();
    const localeKey = locale?.trim() || (cloud ? readLocale() : '');
    const existing = !cloud && inflightGameCatalog.get(localeKey);
    if (existing) return existing;
    const path = localeKey ? `/games?locale=${encodeURIComponent(localeKey)}${cloud && view === 'cards' ? '&view=cards' : ''}` : '/games';
    const run = retryOnTimeout(
      () => runWithRequestTimeout(
        signal => motionApi<GameCatalog>(path, { signal }),
        DEFAULT_READ_TIMEOUT_MS,
      ),
      { retries: 1 },
    ).then(normalizeGameCatalog);
    if (cloud) return run;
    inflightGameCatalog.set(localeKey, run);
    return run.finally(() => {
      if (inflightGameCatalog.get(localeKey) === run) inflightGameCatalog.delete(localeKey);
    });
  },
  cloudCard: (id: string, signal?: AbortSignal, playDetails = false) =>
    motionApi<GameCard>(`/games/${encodeURIComponent(id)}/card${playDetails ? '?details=play' : ''}`, { signal }),
  lookup: async (id: string, templatePublicationId?: string, playDetails = false) => {
    if (templatePublicationId) return motionApi<GameCard>(`/games/${encodeURIComponent(id)}/card?templatePublicationId=${encodeURIComponent(templatePublicationId)}${playDetails ? '&details=play' : ''}`);
    if (getCachedCloudDisklessMode()) return gameApi.cloudCard(id, undefined, playDetails);
    return (await gameApi.catalog()).games.find(game => game.id === id);
  },
  search: (
    query: string,
    options?: { scope?: 'all' | 'templates' | 'projects'; limit?: number; signal?: AbortSignal },
  ) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (options?.scope) params.set('scope', options.scope);
    if (typeof options?.limit === 'number' && Number.isFinite(options.limit)) {
      params.set('limit', String(Math.max(1, Math.trunc(options.limit))));
    }
    const qs = params.toString();
    return motionApi<GameSearchResponse>(qs ? `/games/search?${qs}` : '/games/search', {
      signal: options?.signal,
      suppressAuthRecovery: true,
    });
  },
  create: (brief: GameBrief) => motionApi<GameCreated>('/games', json({ ...brief, ...readV2ShareReferral() })),
  rename: (id: string, title: string) =>
    motionApi<GameCard>(`/games/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }),
  updateVisibility: (id: string, visibility: 'private' | 'team') =>
    motionApi<{ ok: true; game: { gameId: string; visibility: 'private' | 'team' } }>(
      `/games/${encodeURIComponent(id)}/visibility`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility }),
      },
    ),
  delete: (id: string) => motionApi<{ deleted: boolean; id: string; cancelledTrailer?: CancelledGameTrailer }>(`/games/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  remix: (id: string, overrides?: GameRemixOptions) =>
    motionApi<GameCreated>(`/games/${encodeURIComponent(id)}/remix`, json({ ...overrides, ...readV2ShareReferral() })),
  remixState: (id: string) => motionApi<GameCard>(`/games/${encodeURIComponent(id)}/remix-state`),
  saveRemixState: (id: string, customization: GameCustomization, expectedRevision?: string) =>
    motionApi<GameCard>(`/games/${encodeURIComponent(id)}/remix-state`, json({ customization, expectedRevision })),
  interactions: (ids: readonly string[]) =>
    motionApi<{ items: Record<string, GameInteractionSummary> }>(
      `/games/interactions?ids=${encodeURIComponent(ids.join(','))}`,
      { suppressAuthRecovery: true },
    ),
  play: (id: string, source?: GameCard['source']) =>
    motionApi<GameCard | GameInteractionSummary>(
      `/games/${encodeURIComponent(id)}/play`,
      { ...json(source ? { source } : {}), suppressAuthRecovery: true },
    ),
  react: (
    id: string,
    value: -1 | 0 | 1,
    source?: GameCard['source'],
    options?: { suppressAuthRecovery?: boolean },
  ) =>
    motionApi<GameCard | GameInteractionSummary>(
      `/games/${encodeURIComponent(id)}/reaction`,
      {
        ...json(source ? { value, source } : { value }),
        ...(options?.suppressAuthRecovery ? { suppressAuthRecovery: true } : {}),
      },
    ),
  favorite: (
    id: string,
    favorite: boolean,
    source?: GameCard['source'],
    options?: { suppressAuthRecovery?: boolean },
  ) =>
    motionApi<GameCard | GameInteractionSummary>(
      `/games/${encodeURIComponent(id)}/favorite`,
      {
        ...json(source ? { favorite, source } : { favorite }),
        ...(options?.suppressAuthRecovery ? { suppressAuthRecovery: true } : {}),
      },
    ),
  /** Start (or restart) the record-gameplay → compose → render trailer job; read its progress. */
  startTrailer: (id: string) => motionApi<GameTrailer>(`/games/${encodeURIComponent(id)}/trailer`, json({})),
  trailer: (id: string) => motionApi<GameTrailer>(`/games/${encodeURIComponent(id)}/trailer`),
  /** The full instruction for the user's Agent (game id, brief and steps), for any workspace draft. */
  handoff: (id: string) => motionApi<GameHandoff>(`/games/${encodeURIComponent(id)}/handoff`),
};

export function formatPlays(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value);
}

/** Prominent curated badge/filter tag for high-grossing mini-game templates. */
export { isTopEarningGame, TOP_EARNING_TAG } from '../../../../shared/game-gallery';
