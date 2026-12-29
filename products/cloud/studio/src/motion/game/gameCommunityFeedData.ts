// The Community tab of Discover templates: a dated feed of public posts that people who make games follow —
// who earned what with which small game, platform programs and rules, publishing how-tos and what is trending.
// Every item is an index entry: our own short title and summary plus a link to the original. Full text is
// never copied, and an item is shown only after someone read the source and checked the facts in its title.
//
// The list comes from `GET /motion-api/games/community-feed` (see `gameCommunityServer.ts`), which serves the daily
// collection without a Studio release. The bundled copy below shows first and stays in use when the server is
// unreachable or older than this feature.
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../../utils/cloudRuntime';
import { readStorage, storageLifetime, writeStorage } from '../../gameHostBoundary/storage';
import { getPrivateSwrIdentity } from '../swrCache';
import type { GameCard } from '../../../../shared/game-contract';
import { isValidCommunityItem, sanitizeCommunityItem } from '../../../../shared/game-community-contract';
import { communityGeneratedLikes, communityPresetLikes, communityPresetReactions } from '../../../../shared/game-community-presets';
import { feedData, pagedCommunity } from './gameCommunitySource';
import {
  COMMUNITY_ENTRY_EVENT,
  COMMUNITY_SEEN_KEY,
  clearCommunityEntryTarget,
  clearCommunityTabRequest,
  clearCommunityTabVisitedHint,
  consumeCommunityTabRequest,
  consumePendingCommunityEntryTarget,
  isCommunityTabVisitedHint,
  requestCommunityFeed,
  requestCommunityPost,
  requestCommunityTab,
  requestCommunityTopic,
  type CommunityEntryTarget,
} from './gameCommunityNavigation';

export {
  COMMUNITY_ENTRY_EVENT,
  clearCommunityEntryTarget,
  clearCommunityTabRequest,
  consumeCommunityTabRequest,
  requestCommunityFeed,
  requestCommunityPost,
  requestCommunityTab,
  requestCommunityTopic,
  type CommunityEntryTarget,
};

import * as shared from '../../../../shared/game-community-feed';
import type { CommunityFeedFilters, CommunityFeedGamePlatform, CommunityFeedItem, CommunityFeedType, CommunityHotTopic } from '../../../../shared/game-community-feed';

// The contract and the pure ranking, filtering and tagging logic live in `shared/game-community-feed.ts`, where the
// read-only `openmotion_game_community` MCP tool uses the same code. This module binds them to the bundled list and
// keeps what only a browser needs (formatting, seen marks, follows).
export type {
  CommunityFeedFilters, CommunityFeedGamePlatform, CommunityFeedItem, CommunityFeedSignal, CommunityFeedSourceType, CommunityFeedType,
  CommunityHotTopic,
} from '../../../../shared/game-community-feed';
export {
  COMMUNITY_FEED_TYPES, communityGamePlatformLabels, communityHeat, communityItemTags, communityRegionLabels, communityTopics,
  defaultCommunityFilters, deriveCommunityItemTags, invalidCommunityItemTags, isDisplayableCommunityItem,
} from '../../../../shared/game-community-feed';

const { communityGamePlatformLabels, communityTopics, defaultCommunityFilters, isDisplayableCommunityItem } = shared;

/** The list shipped with Studio: shown first, and the fallback when the server cannot be reached. */
export const bundledCommunityItems = feedData as CommunityFeedItem[];
let allItems: CommunityFeedItem[] = bundledCommunityItems;

/** The list every helper reads by default: the server's once it has loaded, else the bundled one. */
export function communityItems(): CommunityFeedItem[] {
  return allItems;
}

/** Switch every helper to the server's list. Items that miss the shared contract are left out; an empty list is valid. */
export function replaceCommunityItems(items: CommunityFeedItem[]): void {
  allItems = items.filter(isValidCommunityItem).map(item => sanitizeCommunityItem(item));
}

/** Displayable items matching the filters, newest first; equal dates keep catalogue order. */
export function communityFeed(filters: CommunityFeedFilters = defaultCommunityFilters, items: CommunityFeedItem[] = allItems): CommunityFeedItem[] {
  return shared.communityFeed(filters, items);
}

/** Values of one field that occur in displayable items, most common first, so a filter never offers an empty choice. */
export function communityFeedFacet(field: 'gamePlatform' | 'region', items: CommunityFeedItem[] = allItems): string[] {
  return shared.communityFeedFacet(field, items);
}

export function communityFeedTypeCounts(items: CommunityFeedItem[] = allItems): Record<CommunityFeedType | 'all', number> {
  const shown = items.filter(isDisplayableCommunityItem);
  const counts = { all: shown.length, earnings: 0, platform: 0, howto: 0, trend: 0 };
  for (const item of shown) counts[item.type] += 1;
  return counts;
}

/** The largest count the source showed, with the label it belongs to; null when it showed none. */
export function communityEngagement(item: CommunityFeedItem): { kind: 'views' | 'likes' | 'comments'; value: number } | null {
  const e = item.engagement;
  if (!e) return null;
  if (typeof e.views === 'number' && e.views > 0) return { kind: 'views', value: e.views };
  if (typeof e.likes === 'number' && e.likes > 0) return { kind: 'likes', value: e.likes };
  if (typeof e.comments === 'number' && e.comments > 0) return { kind: 'comments', value: e.comments };
  return null;
}

export function formatCommunityCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  } catch {
    return String(value);
  }
}

/** A day heading in the reader's language; the year appears only when it is not the current one. */
export function formatCommunityDay(date: string, locale: string, now = new Date()): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', month: 'short', day: 'numeric',
      ...(parsed.getUTCFullYear() === now.getFullYear() ? { weekday: 'short' as const } : { year: 'numeric' as const }),
    }).format(parsed);
  } catch {
    return date;
  }
}

/** The latest `addedAt` among displayable items; null when none carries one. */
export function newestCommunityAddedAt(items: CommunityFeedItem[] = allItems): string | null {
  return shared.newestCommunityAddedAt(items);
}

/** Ids this browser had already been shown when the tab was last opened; null on a first visit or without storage. */
export function readCommunitySeenIds(): Set<string> | null {
  try {
    const raw = readStorage('local', COMMUNITY_SEEN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === 'string')) : null;
  } catch {
    return null;
  }
}

/** Remember the current feed as seen. Only ids in the feed are kept, so the record never outgrows it. */
export function writeCommunitySeenIds(items: CommunityFeedItem[] = allItems, ids?: string[]): void {
  try {
    writeStorage('local', COMMUNITY_SEEN_KEY, JSON.stringify(ids ?? items.filter(isDisplayableCommunityItem).map(item => item.id)));
  } catch { /* Private mode: the marks simply do not persist. */ }
  clearCommunityTabVisitedHint();
}

/** Ids not shown on the last visit. A first visit marks nothing: everything would be new, which says nothing. */
export function newCommunityItemIds(seen: Set<string> | null, items: CommunityFeedItem[] = allItems): Set<string> {
  const ids = new Set<string>();
  if (!seen) return ids;
  for (const item of items.filter(isDisplayableCommunityItem)) if (!seen.has(item.id)) ids.add(item.id);
  return ids;
}

/** Whether the tab should show its "new" dot: it was never opened, or it holds items the last visit did not. */
export function hasUnseenCommunityItems(items: CommunityFeedItem[] = allItems, seen?: Set<string> | null): boolean {
  const shown = items.filter(isDisplayableCommunityItem);
  if (shown.length === 0) return false;
  const resolvedSeen = seen === undefined ? readCommunitySeenIds() : seen;
  if (seen === undefined && !resolvedSeen && isCommunityTabVisitedHint()) return false;
  return !resolvedSeen || shown.some(item => !resolvedSeen.has(item.id));
}

/** Topics ranked by summed engagement in the `days` days up to the newest post; see the shared implementation. */
export function communityHotTopics(items: CommunityFeedItem[] = allItems, until?: Date, days = 30, limit = 6): CommunityHotTopic[] {
  return shared.communityHotTopics(items, until, days, limit);
}

/** Posts ranked by how much they were discussed where they were published, within the same window as the topics. */
export function communityHotPosts(items: CommunityFeedItem[] = allItems, until?: Date, days = 30, limit = 8): CommunityFeedItem[] {
  return shared.communityHotPosts(items, until, days, limit);
}

export type CommunitySummary = { id: CommunityFeedGamePlatform; count: number };

/** Communities are the game platforms items are about, most items first. */
export function communityList(items: CommunityFeedItem[] = allItems): CommunitySummary[] {
  return communityFeedFacet('gamePlatform', items)
    .filter(id => id !== 'multi')
    .map(id => ({ id: id as CommunityFeedGamePlatform, count: items.filter(item => isDisplayableCommunityItem(item) && item.gamePlatform === id).length }));
}

// Hosted sessions keep only the current response in memory. The server owns personal marks.
const accountMarks = new Map<string, string>();
let accountMarkScope: string | null | undefined;
let markLifetime: AbortSignal | undefined;
export function communityViewerScope() {
  return isKnownCloudGuest() ? 'guest' : getPrivateSwrIdentity();
}
function hostedMarks() {
  const scope = communityViewerScope();
  if (accountMarkScope !== scope || markLifetime !== storageLifetime()) {
    accountMarks.clear();
    accountMarkScope = scope;
    markLifetime = storageLifetime();
  }
  return accountMarks;
}
function getMark(key: string) {
  return getCachedCloudDisklessMode() ? hostedMarks().get(key) : readStorage('local', key);
}
function setMark(key: string, value: string) {
  if (getCachedCloudDisklessMode()) hostedMarks().set(key, value);
  else writeStorage('local', key, value);
}
export const COMMUNITY_FOLLOW_KEY = 'openmotion.game.community.following';

/**
 * Communities this reader follows. This browser keeps a copy so the list shows at once; `gameCommunityServer.ts`
 * saves every change to `/motion-api/games/community-follows` and brings the server's list back on load.
 */
export function readFollowedCommunities(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(getMark(COMMUNITY_FOLLOW_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id in communityGamePlatformLabels) : []);
  } catch {
    return new Set();
  }
}

export function writeFollowedCommunities(ids: ReadonlySet<string>): void {
  try { setMark(COMMUNITY_FOLLOW_KEY, JSON.stringify([...ids])); } catch { /* Private mode: follows last for this page only. */ }
}

/** A short date for a card header; the year appears only when it is not the current one. */
export function formatCommunityDate(date: string, locale: string, now = new Date()): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', month: 'short', day: 'numeric',
      ...(parsed.getUTCFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const }),
    }).format(parsed);
  } catch {
    return date;
  }
}

/** The title a reader sees, in their language (English and Simplified Chinese for now). */
export function communityTitle(item: CommunityFeedItem, lang: 'en' | 'zh-CN'): string {
  return item.title[lang];
}

/**
 * Reaction counts a post starts with: preset counts (about a tenth of the Like count), not engagement read on the
 * original post, so they are never labelled as coming from it. `?community=real` starts every reaction at zero.
 */
export function communityReactionBase(item: CommunityFeedItem, seed = communityDemoLikesEnabled()): Partial<Record<CommunityReactionId, number>> {
  // Preset reaction counts (product rule, see `shared/game-community-presets.ts`): about a tenth of the post's Like
  // count, unless operations set them on the item.
  return seed ? communityPresetReactions(item) : {};
}

const LIKE_KEY = 'openmotion.game.community.liked';

/**
 * Posts this reader liked on OpenGame (separate from the counts read on the original post). This browser keeps a
 * copy; `gameCommunityServer.ts` records each like on the server, which returns the totals from every reader.
 */
export function readLikedCommunityItems(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(getMark(LIKE_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeLikedCommunityItems(ids: ReadonlySet<string>): void {
  try { setMark(LIKE_KEY, JSON.stringify([...ids])); } catch { /* Private mode: likes last for this page only. */ }
}

// Tab navigation helpers (`requestCommunityTab`, `consumeCommunityTabRequest`, `clearCommunityTabRequest`)
// are implemented in `./gameCommunityNavigation` and re-exported above so light callers do not pull the JSON feed.

/** Posts to read next: the same topic first, then the same game platform, newest first within each. */
export function relatedCommunityPosts(item: CommunityFeedItem, items: CommunityFeedItem[] = allItems, limit = 5): CommunityFeedItem[] {
  const others = communityFeed(undefined, items).filter(other => other.id !== item.id);
  const sameTopic = item.topicId ? others.filter(other => other.topicId === item.topicId) : [];
  const samePlatform = others.filter(other => other.gamePlatform === item.gamePlatform && !sameTopic.includes(other));
  return [...sameTopic, ...samePlatform].slice(0, limit);
}

// Mini-game platforms that are played in portrait; a post about them suggests portrait games first.
const portraitPlatforms: ReadonlySet<string> = new Set(['wechat', 'douyin', 'mobile', 'telegram']);

/** Playable games to offer beside a post: the same genre first, then games that fit the platform, then the most played. */
export function relatedCommunityGames(item: CommunityFeedItem, games: GameCard[], limit = 3): GameCard[] {
  const score = (game: GameCard) =>
    (item.genre && game.genre === item.genre ? 4 : 0)
    + (portraitPlatforms.has(item.gamePlatform) === (game.orientation === 'portrait') ? 1 : 0);
  return games
    .map((game, index) => ({ game, index, score: score(game) }))
    .sort((a, b) => b.score - a.score || (b.game.plays ?? 0) - (a.game.plays ?? 0) || a.index - b.index)
    .slice(0, limit)
    .map(entry => entry.game);
}

/** Quick reactions a reader can leave on a post. Ids are what tracking and storage use; the emoji is display only. */
export const COMMUNITY_REACTIONS = [
  { id: 'love', emoji: '💖', label: 'Love it' },
  { id: 'unicorn', emoji: '🦄', label: 'One of a kind' },
  { id: 'mindblown', emoji: '🤯', label: 'Mind blown' },
  { id: 'hands', emoji: '🙌', label: 'Well done' },
  { id: 'fire', emoji: '🔥', label: 'On fire' },
  { id: 'money', emoji: '💰', label: 'Money maker' },
] as const;
export type CommunityReactionId = typeof COMMUNITY_REACTIONS[number]['id'];

const REACTION_KEY = 'openmotion.game.community.reactions';
const reactionIds: ReadonlySet<string> = new Set(COMMUNITY_REACTIONS.map(reaction => reaction.id));

/**
 * This reader's reactions, by post id. This browser keeps a copy; `gameCommunityServer.ts` records each one on the
 * server, which returns the totals from every reader.
 */
export function readCommunityReactions(): Record<string, CommunityReactionId[]> {
  try {
    const parsed: unknown = JSON.parse(getMark(REACTION_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, CommunityReactionId[]> = {};
    for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) out[id] = list.filter((entry): entry is CommunityReactionId => typeof entry === 'string' && reactionIds.has(entry));
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCommunityReactions(reactions: Record<string, CommunityReactionId[]>): void {
  try { setMark(REACTION_KEY, JSON.stringify(reactions)); } catch { /* Private mode: reactions last for this page only. */ }
}

const TOPIC_FOLLOW_KEY = 'openmotion.game.community.followedTopics';

/** Topics this reader follows, stored and synced like followed communities. */
export function readFollowedTopics(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(getMark(TOPIC_FOLLOW_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id in communityTopics) : []);
  } catch {
    return new Set();
  }
}

export function writeFollowedTopics(ids: ReadonlySet<string>): void {
  try { setMark(TOPIC_FOLLOW_KEY, JSON.stringify([...ids])); } catch { /* Private mode: follows last for this page only. */ }
}

/** Use only a collected author picture. Article hosts need not serve a favicon. */
export function communitySourceIcon(item: CommunityFeedItem): string | null {
  return item.sourceAvatar && /^https:\/\//.test(item.sourceAvatar) ? item.sourceAvatar : null;
}

/**
 * The post or topic an entry asked for, or null. Like the tab request, it is taken out of storage at once and the
 * answer stays the same for a few seconds, so a feed that mounts more than once while the page settles agrees with
 * itself. Ids that are not in the feed are dropped.
 */
export function consumeCommunityEntryTarget(now = Date.now(), items: CommunityFeedItem[] = allItems): CommunityEntryTarget | null {
  return consumePendingCommunityEntryTarget(now, parsed => {
    const postId = typeof parsed?.postId === 'string' ? parsed.postId : null;
    const topicId = typeof parsed?.topicId === 'string' ? parsed.topicId : null;
    if (postId && (pagedCommunity || items.some(item => item.id === postId && isDisplayableCommunityItem(item)))) return { postId };
    if (topicId && topicId in communityTopics) return { topicId };
    return null;
  });
}

/**
 * Preset Like and reaction counts (product rule agreed with engineering, 2026-12-02; see
 * `shared/game-community-presets.ts`): every post starts from a preset and readers' real marks are added on top.
 * `?community=real` shows only the original post's likes and the recorded marks, for checking.
 */
export const COMMUNITY_SEED_LIKES = true;

export function communityDemoLikesEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('community') === 'real' ? false : COMMUNITY_SEED_LIKES;
}

/** The generated preset Like count: 200–3,000, scaled by the post's heat. Same post, same number. */
export function communityDemoLikes(item: CommunityFeedItem): number {
  return communityGeneratedLikes(item);
}

export function communityLikeBase(item: CommunityFeedItem, demo = communityDemoLikesEnabled()): number {
  if (demo) return communityPresetLikes(item);
  const likes = item.engagement?.likes;
  return typeof likes === 'number' && likes > 0 ? likes : 0;
}
