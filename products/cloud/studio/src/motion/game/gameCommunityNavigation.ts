// Lightweight navigation intent helpers for the Game Community tab.
// Kept separate from `gameCommunityFeedData.ts` so routes that only clear or
// announce tab requests (like `/explore` via `HomeGameShelf`) do not pull the
// ~880 KB `shared/game-community-feed.json` bundle into their initial JS graph.

import { readStorage, storageLifetime, writeStorage } from '../../gameHostBoundary/storage';

const PENDING_TAB_KEY = 'openmotion.game.community.openTab';
const PENDING_ENTRY_KEY = 'openmotion.game.community.openTarget';
export const COMMUNITY_SEEN_KEY = 'openmotion.game.community.seenIds';
const COMMUNITY_VISITED_PENDING_KEY = 'openmotion.game.community.visitedPending';

/** Record synchronously that the user opened the Community tab before the lazy feed chunk mounts. */
export function markCommunityTabVisited(): void {
  try { writeStorage('local', COMMUNITY_VISITED_PENDING_KEY, '1'); } catch { /* Private mode: marks do not persist. */ }
}

/** Clear the synchronous visited hint once the full feed has persisted exact seen item ids. */
export function clearCommunityTabVisitedHint(): void {
  try { writeStorage('local', COMMUNITY_VISITED_PENDING_KEY, null); } catch { /* Private mode */ }
}

/** Whether the Community tab was opened while the full feed chunk was still lazy-loading. */
export function isCommunityTabVisitedHint(): boolean {
  try { return readStorage('local', COMMUNITY_VISITED_PENDING_KEY) === '1'; } catch { return false; }
}

declare const __GAME_COMMUNITY_ITEM_IDS__: readonly string[] | undefined;

/**
 * Lightweight unread-dot check for routes (like Super Agent Game Studio) that lazy-load
 * `GameCommunityFeed` so they never pull the ~880 KB `shared/game-community-feed.json`
 * bundle into their initial JS graph while still detecting newly shipped feed items for
 * returning visitors.
 */
export function hasUnseenCommunityItemsHint(): boolean {
  if (isCommunityTabVisitedHint()) return false;
  const bundledIds = typeof __GAME_COMMUNITY_ITEM_IDS__ !== 'undefined' ? __GAME_COMMUNITY_ITEM_IDS__ : [];
  if (bundledIds.length === 0) return false;
  try {
    const raw = readStorage('local', COMMUNITY_SEEN_KEY);
    if (!raw) return true;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return true;
    const seen = new Set(parsed.filter((id): id is string => typeof id === 'string'));
    return bundledIds.some(id => !seen.has(id));
  } catch {
    return true;
  }
}

/** What an entry elsewhere asked the Community tab to show first: one post's detail, or the feed filtered to one topic. */
export type CommunityEntryTarget = { postId: string } | { topicId: string };

/** Fired whenever an entry asks for the Community tab, so a feed that stays mounted can follow the new request. */
export const COMMUNITY_ENTRY_EVENT = 'openmotion:community-entry';

/** Ask the game page to open on the Community tab the next time it shows its templates (used by entries elsewhere). */
export function requestCommunityTab(): void {
  try { writeStorage('session', PENDING_TAB_KEY, '1'); } catch {
    // fail-open: The game page can still open on its default tab.
  }
}

let communityTabRequestedAt = Number.NEGATIVE_INFINITY;
let requestLifetime: AbortSignal | undefined;

/**
 * Whether an entry asked for the Community tab. The request is taken out of storage at once, and the answer stays
 * true for a few seconds: the game page's effect runs more than once while it settles, and every run must agree.
 */
export function consumeCommunityTabRequest(now = Date.now()): boolean {
  try {
    if (readStorage('session', PENDING_TAB_KEY) === '1') {
      writeStorage('session', PENDING_TAB_KEY, null);
      communityTabRequestedAt = now;
      requestLifetime = storageLifetime();
    }
  } catch {
    // fail-open: An already consumed tab request remains valid in memory.
  }
  return !requestLifetime?.aborted && now - communityTabRequestedAt < 8000;
}

/** Forget an answered or pending request once the game page is put away, so a later plain visit opens on its default tab. */
export function clearCommunityTabRequest(): void {
  communityTabRequestedAt = Number.NEGATIVE_INFINITY;
  try { writeStorage('session', PENDING_TAB_KEY, null); } catch {
    // fail-open: Resetting the in-memory request still closes the tab.
  }
}

function announceCommunityEntry(): void {
  try { globalThis.dispatchEvent?.(new Event(COMMUNITY_ENTRY_EVENT)); } catch { /* No window outside the browser. */ }
}

function requestCommunityEntry(target: CommunityEntryTarget): void {
  requestCommunityTab();
  try { writeStorage('session', PENDING_ENTRY_KEY, JSON.stringify(target)); } catch {
    // fail-open: The community feed remains usable without a target.
  }
  announceCommunityEntry();
}

/** Ask the game page to open on the Community tab with this post's detail showing. */
export function requestCommunityPost(postId: string): void {
  requestCommunityEntry({ postId });
}

/** Ask the game page to open on the Community tab filtered to this hot topic. */
export function requestCommunityTopic(topicId: string): void {
  requestCommunityEntry({ topicId });
}

let communityEntryTarget: CommunityEntryTarget | null = null;
let communityEntryRequestedAt = 0;
let entryLifetime: AbortSignal | undefined;

/**
 * Internal helper shared with `gameCommunityFeedData.ts` so `clearCommunityEntryTarget`
 * and `consumeCommunityEntryTarget` operate on the exact same in-memory cache.
 */
export function consumePendingCommunityEntryTarget(
  now: number,
  validate: (parsed: { postId?: unknown; topicId?: unknown } | null) => CommunityEntryTarget | null,
): CommunityEntryTarget | null {
  try {
    const raw = readStorage('session', PENDING_ENTRY_KEY);
    if (raw) {
      writeStorage('session', PENDING_ENTRY_KEY, null);
      const parsed = JSON.parse(raw) as { postId?: unknown; topicId?: unknown } | null;
      communityEntryTarget = validate(parsed);
      communityEntryRequestedAt = now;
      entryLifetime = storageLifetime();
    }
  } catch {
    // fail-open: An unreadable target cannot replace a valid in-memory request.
  }
  return !entryLifetime?.aborted && communityEntryTarget && now - communityEntryRequestedAt < 4000 ? communityEntryTarget : null;
}

/** Forget any post or topic an earlier entry asked for, so a plain entry opens the tab on its feed. */
export function clearCommunityEntryTarget(): void {
  communityEntryTarget = null;
  try { writeStorage('session', PENDING_ENTRY_KEY, null); } catch {
    // fail-open: The in-memory target was already cleared.
  }
}

/** A plain entry to the tab (View all): drop any earlier post or topic and tell a mounted feed to show its list. */
export function requestCommunityFeed(): void {
  clearCommunityEntryTarget();
  requestCommunityTab();
  announceCommunityEntry();
}
