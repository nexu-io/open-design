import type { GameCard } from '../../../../shared/game-contract';
import { readStorage, storageKeys, writeStorage } from '../../gameHostBoundary/storage';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from '../swrCache';

export type GameReactionKind = 'like' | 'dislike';
export type GameReactionValue = GameReactionKind | null;

const LEGACY_REACTIONS_STORAGE_KEY = 'om.game-feed.reactions.v1';
const SCOPED_REACTIONS_STORAGE_PREFIX = 'om.game-feed.reactions.v2:';
const MAX_STORED_REACTIONS = 500;

let explicitUserScope: string | null | undefined = undefined;

const reactionStorage = {
  scopedKeys: () => storageKeys('local', SCOPED_REACTIONS_STORAGE_PREFIX),
  getItem: (key: string) => readStorage('local', key),
  setItem: (key: string, value: string) => writeStorage('local', key, value),
  removeItem: (key: string) => writeStorage('local', key, null),
};
type ReactionStorage = Storage | typeof reactionStorage;
const getSafeStorage = () => typeof window === 'undefined' ? null : reactionStorage;

/**
 * Resolve the active user scope for reaction persistence.
 * Signed-in cloud users store reactions under an identity-partitioned key so switching
 * accounts on the same browser never leaks another user's like/dislike state.
 */
export function getGameReactionUserScope(): string | null {
  if (explicitUserScope !== undefined) {
    return explicitUserScope;
  }
  return getPrivateSwrIdentity();
}

/**
 * Override the reaction storage user scope (pass `null` for guest/local mode or
 * `undefined` to resume reading from `getPrivateSwrIdentity()`).
 */
export function setGameReactionUserScope(scope: string | null | undefined): void {
  if (scope === undefined) {
    explicitUserScope = undefined;
    return;
  }
  const trimmed = scope?.trim() || '';
  explicitUserScope = trimmed || null;
}

function reactionsStorageKey(scopeOverride?: string | null): string {
  const scope = scopeOverride !== undefined ? scopeOverride : getGameReactionUserScope();
  return scope ? `${SCOPED_REACTIONS_STORAGE_PREFIX}${scope}` : LEGACY_REACTIONS_STORAGE_KEY;
}

/**
 * Remove cached reactions for the active user scope (or all scoped caches when `allScopes` is true).
 * Never touches local-only device preferences such as `gameAudioPref`.
 */
export function clearStoredGameReactions(
  options?: { scope?: string | null; allScopes?: boolean },
  storage: ReactionStorage | null = getSafeStorage(),
): void {
  if (!storage) return;
  try {
    if (options?.allScopes) {
      if ('scopedKeys' in storage) {
        for (const key of storage.scopedKeys()) storage.removeItem(key);
        return;
      }
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && key.startsWith(SCOPED_REACTIONS_STORAGE_PREFIX)) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        storage.removeItem(key);
      }
      return;
    }
    storage.removeItem(reactionsStorageKey(options?.scope));
  } catch {
    /* Reaction cleanup is best-effort. */
  }
}

export function readAllStoredGameReactions(
  storage: ReactionStorage | null = getSafeStorage(),
  scopeOverride?: string | null,
): Record<string, GameReactionKind> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(reactionsStorageKey(scopeOverride));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, GameReactionKind> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k && (v === 'like' || v === 'dislike')) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function readStoredGameReaction(
  gameId: string,
  storage: ReactionStorage | null = getSafeStorage(),
  scopeOverride?: string | null,
): GameReactionValue {
  const key = gameId.trim();
  if (!key) return null;
  const map = readAllStoredGameReactions(storage, scopeOverride);
  return map[key] ?? null;
}

export function writeStoredGameReaction(
  gameId: string,
  reaction: GameReactionValue,
  storage: ReactionStorage | null = getSafeStorage(),
  scopeOverride?: string | null,
): void {
  const key = gameId.trim();
  if (!key || !storage) return;
  if (scopeOverride !== undefined && scopeOverride !== getGameReactionUserScope()) return;
  if (!isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return;
  try {
    const map = readAllStoredGameReactions(storage, scopeOverride);
    delete map[key];
    if (reaction) {
      map[key] = reaction;
    }
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_STORED_REACTIONS
        ? Object.fromEntries(entries.slice(-MAX_STORED_REACTIONS))
        : map;
    storage.setItem(reactionsStorageKey(scopeOverride), JSON.stringify(trimmed));
  } catch {
    /* Reaction persistence is best-effort. */
  }
}

export function toggleGameReaction(
  gameId: string,
  target: GameReactionKind,
  fallbackCurrent: GameReactionValue = null,
  storage: ReactionStorage | null = getSafeStorage(),
  scopeOverride?: string | null,
): GameReactionValue {
  const stored = readStoredGameReaction(gameId, storage, scopeOverride);
  const current = stored ?? fallbackCurrent;
  const next: GameReactionValue = current === target ? null : target;
  writeStoredGameReaction(gameId, next, storage, scopeOverride);
  return next;
}

export function resolveEffectiveGameReaction(
  game: Pick<GameCard, 'id' | 'reaction'>,
  storage: ReactionStorage | null = getSafeStorage(),
  scopeOverride?: string | null,
): GameReactionValue {
  const stored = readStoredGameReaction(game.id, storage, scopeOverride);
  if (stored !== null) return stored;
  if (game.reaction === 1) return 'like';
  if (game.reaction === -1) return 'dislike';
  return null;
}

export function reactionToApiValue(reaction: GameReactionValue): -1 | 0 | 1 {
  if (reaction === 'like') return 1;
  if (reaction === 'dislike') return -1;
  return 0;
}

export function apiValueToReaction(value: number | null | undefined): GameReactionValue {
  if (value === 1) return 'like';
  if (value === -1) return 'dislike';
  return null;
}
