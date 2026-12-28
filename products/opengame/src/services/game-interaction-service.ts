import { and, eq, inArray, sql } from 'drizzle-orm';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import {
  GAME_INTERACTION_SOURCES,
  gameInteractionStats,
  gameUserInteractions,
  type GameInteractionSource,
} from '../db/schema/games.ts';
import { normalizeGameId } from './game-play-service.ts';

export type GameReactionNumeric = -1 | 0 | 1;

export interface GameInteractionSnapshot {
  readonly id: string;
  readonly gameId: string;
  readonly source: GameInteractionSource;
  readonly reaction: GameReactionNumeric;
  readonly favorite: boolean;
  readonly likes: number;
  readonly dislikes: number;
  readonly favorites: number;
  readonly plays: number;
}

export interface GameInteractionBatchResult {
  readonly items: Record<string, GameInteractionSnapshot>;
}

export interface GameInteractionStore {
  setReaction(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    value: GameReactionNumeric;
  }): Promise<GameInteractionSnapshot>;
  setFavorite(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    favorite: boolean;
  }): Promise<GameInteractionSnapshot>;
  incrementPlay(input: {
    userId: string | null;
    gameId: string;
    source: GameInteractionSource;
    increment: boolean;
  }): Promise<GameInteractionSnapshot>;
  batchGet(input: {
    userId: string | null;
    gameIds: readonly string[];
  }): Promise<Record<string, GameInteractionSnapshot>>;
}

const DEFAULT_PLAY_DEDUP_WINDOW_MS = 5_000;
const MAX_BATCH_IDS = 100;
const MAX_PLAY_DEDUP_ENTRIES = 10_000;

/** Reuse the shared play-service game id validation so interaction and play routes accept the same ids. */
export const normalizeGameInteractionId = normalizeGameId;

export function normalizeGameInteractionSource(
  raw: unknown,
  gameId?: string,
): GameInteractionSource {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if ((GAME_INTERACTION_SOURCES as readonly string[]).includes(lower)) {
      return lower as GameInteractionSource;
    }
  }
  if (gameId && gameId.startsWith('community-')) {
    return 'community';
  }
  return 'template';
}

export function normalizeReactionValue(raw: unknown): GameReactionNumeric {
  if (raw === -1 || raw === 0 || raw === 1) {
    return raw;
  }
  throw new CloudError('INVALID_ARGUMENT', 'reaction value must be -1, 0, or 1', {
    status: 400,
    applied: false,
  });
}

export function normalizeFavoriteValue(raw: unknown): boolean {
  if (typeof raw === 'boolean') {
    return raw;
  }
  throw new CloudError('INVALID_ARGUMENT', 'favorite must be a boolean', {
    status: 400,
    applied: false,
  });
}

function clampNonNegative(value: number): number {
  return value > 0 ? value : 0;
}

function reactionDeltas(
  previous: GameReactionNumeric,
  next: GameReactionNumeric,
): { likesDelta: number; dislikesDelta: number } {
  const likesDelta = (next === 1 ? 1 : 0) - (previous === 1 ? 1 : 0);
  const dislikesDelta = (next === -1 ? 1 : 0) - (previous === -1 ? 1 : 0);
  return { likesDelta, dislikesDelta };
}

function emptySnapshot(gameId: string): GameInteractionSnapshot {
  return {
    id: gameId,
    gameId,
    source: normalizeGameInteractionSource(undefined, gameId),
    reaction: 0,
    favorite: false,
    likes: 0,
    dislikes: 0,
    favorites: 0,
    plays: 0,
  };
}

function toNumericReaction(raw: number | null | undefined): GameReactionNumeric {
  if (raw === 1) return 1;
  if (raw === -1) return -1;
  return 0;
}

/**
 * Real PostgreSQL transactional store using Drizzle ORM.
 * Guarantees idempotent reaction/favorite transitions and non-negative counters under concurrency.
 */
export class PgGameInteractionStore implements GameInteractionStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async setReaction(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    value: GameReactionNumeric;
  }): Promise<GameInteractionSnapshot> {
    return this.db.transaction(async (tx) => {
      // Seed the per-user interaction row before locking so concurrent first-time requests
      // serialize on SELECT ... FOR UPDATE instead of both seeing `undefined` and double-counting.
      await tx
        .insert(gameUserInteractions)
        .values(
          asInsert(gameUserInteractions, {
            userId: input.userId,
            workspaceId: input.workspaceId,
            gameId: input.gameId,
            gameSource: input.source,
            reaction: 0,
            favorite: false,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoNothing({
          target: [gameUserInteractions.userId, gameUserInteractions.gameId],
        });

      const existingRows = await tx
        .select({
          reaction: gameUserInteractions.reaction,
          favorite: gameUserInteractions.favorite,
        })
        .from(gameUserInteractions)
        .where(
          and(
            eq(gameUserInteractions.userId, input.userId),
            eq(gameUserInteractions.gameId, input.gameId),
          ),
        )
        .for('update');

      const existing = existingRows[0];
      const previousReaction = toNumericReaction(existing?.reaction);
      const currentFavorite = Boolean(existing?.favorite);
      const { likesDelta, dislikesDelta } = reactionDeltas(previousReaction, input.value);

      await tx
        .insert(gameUserInteractions)
        .values(
          asInsert(gameUserInteractions, {
            userId: input.userId,
            workspaceId: input.workspaceId,
            gameId: input.gameId,
            gameSource: input.source,
            reaction: input.value,
            favorite: currentFavorite,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoUpdate({
          target: [gameUserInteractions.userId, gameUserInteractions.gameId],
          set: asUpdate(gameUserInteractions, {
            workspaceId: input.workspaceId,
            gameSource: input.source,
            reaction: input.value,
            updatedAt: new Date(),
          }),
        });

      const statsRows = await tx
        .insert(gameInteractionStats)
        .values(
          asInsert(gameInteractionStats, {
            gameId: input.gameId,
            gameSource: input.source,
            likesCount: clampNonNegative(likesDelta),
            dislikesCount: clampNonNegative(dislikesDelta),
            favoritesCount: 0,
            playsCount: 0,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoUpdate({
          target: [gameInteractionStats.gameId],
          set: asUpdate(gameInteractionStats, {
            likesCount: sql`GREATEST(0, ${gameInteractionStats.likesCount} + ${likesDelta})`,
            dislikesCount: sql`GREATEST(0, ${gameInteractionStats.dislikesCount} + ${dislikesDelta})`,
            updatedAt: new Date(),
          }),
        })
        .returning({
          gameSource: gameInteractionStats.gameSource,
          likesCount: gameInteractionStats.likesCount,
          dislikesCount: gameInteractionStats.dislikesCount,
          favoritesCount: gameInteractionStats.favoritesCount,
          playsCount: gameInteractionStats.playsCount,
        });

      const stats = statsRows[0];
      return {
        id: input.gameId,
        gameId: input.gameId,
        source: stats?.gameSource ?? input.source,
        reaction: input.value,
        favorite: currentFavorite,
        likes: stats?.likesCount ?? 0,
        dislikes: stats?.dislikesCount ?? 0,
        favorites: stats?.favoritesCount ?? 0,
        plays: stats?.playsCount ?? 0,
      };
    });
  }

  async setFavorite(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    favorite: boolean;
  }): Promise<GameInteractionSnapshot> {
    return this.db.transaction(async (tx) => {
      // Seed the per-user interaction row before locking so concurrent first-time requests
      // serialize on SELECT ... FOR UPDATE instead of both seeing `undefined` and double-counting.
      await tx
        .insert(gameUserInteractions)
        .values(
          asInsert(gameUserInteractions, {
            userId: input.userId,
            workspaceId: input.workspaceId,
            gameId: input.gameId,
            gameSource: input.source,
            reaction: 0,
            favorite: false,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoNothing({
          target: [gameUserInteractions.userId, gameUserInteractions.gameId],
        });

      const existingRows = await tx
        .select({
          reaction: gameUserInteractions.reaction,
          favorite: gameUserInteractions.favorite,
        })
        .from(gameUserInteractions)
        .where(
          and(
            eq(gameUserInteractions.userId, input.userId),
            eq(gameUserInteractions.gameId, input.gameId),
          ),
        )
        .for('update');

      const existing = existingRows[0];
      const currentReaction = toNumericReaction(existing?.reaction);
      const previousFavorite = Boolean(existing?.favorite);
      const favoritesDelta = (input.favorite ? 1 : 0) - (previousFavorite ? 1 : 0);

      await tx
        .insert(gameUserInteractions)
        .values(
          asInsert(gameUserInteractions, {
            userId: input.userId,
            workspaceId: input.workspaceId,
            gameId: input.gameId,
            gameSource: input.source,
            reaction: currentReaction,
            favorite: input.favorite,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoUpdate({
          target: [gameUserInteractions.userId, gameUserInteractions.gameId],
          set: asUpdate(gameUserInteractions, {
            workspaceId: input.workspaceId,
            gameSource: input.source,
            favorite: input.favorite,
            updatedAt: new Date(),
          }),
        });

      const statsRows = await tx
        .insert(gameInteractionStats)
        .values(
          asInsert(gameInteractionStats, {
            gameId: input.gameId,
            gameSource: input.source,
            likesCount: 0,
            dislikesCount: 0,
            favoritesCount: clampNonNegative(favoritesDelta),
            playsCount: 0,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoUpdate({
          target: [gameInteractionStats.gameId],
          set: asUpdate(gameInteractionStats, {
            favoritesCount: sql`GREATEST(0, ${gameInteractionStats.favoritesCount} + ${favoritesDelta})`,
            updatedAt: new Date(),
          }),
        })
        .returning({
          gameSource: gameInteractionStats.gameSource,
          likesCount: gameInteractionStats.likesCount,
          dislikesCount: gameInteractionStats.dislikesCount,
          favoritesCount: gameInteractionStats.favoritesCount,
          playsCount: gameInteractionStats.playsCount,
        });

      const stats = statsRows[0];
      return {
        id: input.gameId,
        gameId: input.gameId,
        source: stats?.gameSource ?? input.source,
        reaction: currentReaction,
        favorite: input.favorite,
        likes: stats?.likesCount ?? 0,
        dislikes: stats?.dislikesCount ?? 0,
        favorites: stats?.favoritesCount ?? 0,
        plays: stats?.playsCount ?? 0,
      };
    });
  }

  async incrementPlay(input: {
    userId: string | null;
    gameId: string;
    source: GameInteractionSource;
    increment: boolean;
  }): Promise<GameInteractionSnapshot> {
    let stats:
      | {
          gameSource: GameInteractionSource;
          likesCount: number;
          dislikesCount: number;
          favoritesCount: number;
          playsCount: number;
        }
      | undefined;

    if (input.increment) {
      const statsRows = await this.db
        .insert(gameInteractionStats)
        .values(
          asInsert(gameInteractionStats, {
            gameId: input.gameId,
            gameSource: input.source,
            likesCount: 0,
            dislikesCount: 0,
            favoritesCount: 0,
            playsCount: 1,
            updatedAt: new Date(),
          }),
        )
        .onConflictDoUpdate({
          target: [gameInteractionStats.gameId],
          set: asUpdate(gameInteractionStats, {
            playsCount: sql`${gameInteractionStats.playsCount} + 1`,
            updatedAt: new Date(),
          }),
        })
        .returning({
          gameSource: gameInteractionStats.gameSource,
          likesCount: gameInteractionStats.likesCount,
          dislikesCount: gameInteractionStats.dislikesCount,
          favoritesCount: gameInteractionStats.favoritesCount,
          playsCount: gameInteractionStats.playsCount,
        });
      stats = statsRows[0];
    } else {
      const existingStats = await this.db
        .select({
          gameSource: gameInteractionStats.gameSource,
          likesCount: gameInteractionStats.likesCount,
          dislikesCount: gameInteractionStats.dislikesCount,
          favoritesCount: gameInteractionStats.favoritesCount,
          playsCount: gameInteractionStats.playsCount,
        })
        .from(gameInteractionStats)
        .where(eq(gameInteractionStats.gameId, input.gameId))
        .limit(1);
      stats = existingStats[0];
    }

    let reaction: GameReactionNumeric = 0;
    let favorite = false;
    if (input.userId) {
      const userRows = await this.db
        .select({
          reaction: gameUserInteractions.reaction,
          favorite: gameUserInteractions.favorite,
        })
        .from(gameUserInteractions)
        .where(
          and(
            eq(gameUserInteractions.userId, input.userId),
            eq(gameUserInteractions.gameId, input.gameId),
          ),
        );
      if (userRows[0]) {
        reaction = toNumericReaction(userRows[0].reaction);
        favorite = Boolean(userRows[0].favorite);
      }
    }

    return {
      id: input.gameId,
      gameId: input.gameId,
      source: stats?.gameSource ?? input.source,
      reaction,
      favorite,
      likes: stats?.likesCount ?? 0,
      dislikes: stats?.dislikesCount ?? 0,
      favorites: stats?.favoritesCount ?? 0,
      plays: stats?.playsCount ?? 0,
    };
  }

  async batchGet(input: {
    userId: string | null;
    gameIds: readonly string[];
  }): Promise<Record<string, GameInteractionSnapshot>> {
    if (input.gameIds.length === 0) return {};

    const statsRows = await this.db
      .select({
        gameId: gameInteractionStats.gameId,
        gameSource: gameInteractionStats.gameSource,
        likesCount: gameInteractionStats.likesCount,
        dislikesCount: gameInteractionStats.dislikesCount,
        favoritesCount: gameInteractionStats.favoritesCount,
        playsCount: gameInteractionStats.playsCount,
      })
      .from(gameInteractionStats)
      .where(inArray(gameInteractionStats.gameId, [...input.gameIds]));

    const userMap = new Map<string, { reaction: GameReactionNumeric; favorite: boolean }>();
    if (input.userId) {
      const userRows = await this.db
        .select({
          gameId: gameUserInteractions.gameId,
          reaction: gameUserInteractions.reaction,
          favorite: gameUserInteractions.favorite,
        })
        .from(gameUserInteractions)
        .where(
          and(
            eq(gameUserInteractions.userId, input.userId),
            inArray(gameUserInteractions.gameId, [...input.gameIds]),
          ),
        );
      for (const row of userRows) {
        userMap.set(row.gameId, {
          reaction: toNumericReaction(row.reaction),
          favorite: Boolean(row.favorite),
        });
      }
    }

    const statsMap = new Map(statsRows.map((row) => [row.gameId, row]));
    const result: Record<string, GameInteractionSnapshot> = {};
    for (const gameId of input.gameIds) {
      const stats = statsMap.get(gameId);
      const user = userMap.get(gameId);
      result[gameId] = {
        id: gameId,
        gameId,
        source: stats?.gameSource ?? normalizeGameInteractionSource(undefined, gameId),
        reaction: user?.reaction ?? 0,
        favorite: user?.favorite ?? false,
        likes: stats?.likesCount ?? 0,
        dislikes: stats?.dislikesCount ?? 0,
        favorites: stats?.favoritesCount ?? 0,
        plays: stats?.playsCount ?? 0,
      };
    }
    return result;
  }
}

/**
 * Deterministic in-memory store sharing the exact same state machine and counter invariants
 * as `PgGameInteractionStore`. Used by unit/integration tests and local harnesses without PG.
 */
export class InMemoryGameInteractionStore implements GameInteractionStore {
  private readonly userStates = new Map<
    string,
    {
      workspaceId: string;
      source: GameInteractionSource;
      reaction: GameReactionNumeric;
      favorite: boolean;
    }
  >();

  private readonly stats = new Map<
    string,
    {
      source: GameInteractionSource;
      likes: number;
      dislikes: number;
      favorites: number;
      plays: number;
    }
  >();

  private userKey(userId: string, gameId: string): string {
    return `${userId}\0${gameId}`;
  }

  private getOrCreateStats(gameId: string, source: GameInteractionSource) {
    let row = this.stats.get(gameId);
    if (!row) {
      row = { source, likes: 0, dislikes: 0, favorites: 0, plays: 0 };
      this.stats.set(gameId, row);
    }
    return row;
  }

  async setReaction(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    value: GameReactionNumeric;
  }): Promise<GameInteractionSnapshot> {
    const key = this.userKey(input.userId, input.gameId);
    const existing = this.userStates.get(key);
    const previousReaction: GameReactionNumeric = existing?.reaction ?? 0;
    const currentFavorite = existing?.favorite ?? false;
    const { likesDelta, dislikesDelta } = reactionDeltas(previousReaction, input.value);

    this.userStates.set(key, {
      workspaceId: input.workspaceId,
      source: input.source,
      reaction: input.value,
      favorite: currentFavorite,
    });

    const stats = this.getOrCreateStats(input.gameId, input.source);
    stats.likes = clampNonNegative(stats.likes + likesDelta);
    stats.dislikes = clampNonNegative(stats.dislikes + dislikesDelta);

    return {
      id: input.gameId,
      gameId: input.gameId,
      source: stats.source,
      reaction: input.value,
      favorite: currentFavorite,
      likes: stats.likes,
      dislikes: stats.dislikes,
      favorites: stats.favorites,
      plays: stats.plays,
    };
  }

  async setFavorite(input: {
    userId: string;
    workspaceId: string;
    gameId: string;
    source: GameInteractionSource;
    favorite: boolean;
  }): Promise<GameInteractionSnapshot> {
    const key = this.userKey(input.userId, input.gameId);
    const existing = this.userStates.get(key);
    const currentReaction: GameReactionNumeric = existing?.reaction ?? 0;
    const previousFavorite = existing?.favorite ?? false;
    const favoritesDelta = (input.favorite ? 1 : 0) - (previousFavorite ? 1 : 0);

    this.userStates.set(key, {
      workspaceId: input.workspaceId,
      source: input.source,
      reaction: currentReaction,
      favorite: input.favorite,
    });

    const stats = this.getOrCreateStats(input.gameId, input.source);
    stats.favorites = clampNonNegative(stats.favorites + favoritesDelta);

    return {
      id: input.gameId,
      gameId: input.gameId,
      source: stats.source,
      reaction: currentReaction,
      favorite: input.favorite,
      likes: stats.likes,
      dislikes: stats.dislikes,
      favorites: stats.favorites,
      plays: stats.plays,
    };
  }

  async incrementPlay(input: {
    userId: string | null;
    gameId: string;
    source: GameInteractionSource;
    increment: boolean;
  }): Promise<GameInteractionSnapshot> {
    const stats = input.increment
      ? this.getOrCreateStats(input.gameId, input.source)
      : this.stats.get(input.gameId);
    if (input.increment && stats) {
      stats.plays += 1;
    }
    const existing = input.userId ? this.userStates.get(this.userKey(input.userId, input.gameId)) : undefined;
    return {
      id: input.gameId,
      gameId: input.gameId,
      source: stats?.source ?? existing?.source ?? input.source,
      reaction: existing?.reaction ?? 0,
      favorite: existing?.favorite ?? false,
      likes: stats?.likes ?? 0,
      dislikes: stats?.dislikes ?? 0,
      favorites: stats?.favorites ?? 0,
      plays: stats?.plays ?? 0,
    };
  }

  async batchGet(input: {
    userId: string | null;
    gameIds: readonly string[];
  }): Promise<Record<string, GameInteractionSnapshot>> {
    const result: Record<string, GameInteractionSnapshot> = {};
    for (const gameId of input.gameIds) {
      const stats = this.stats.get(gameId);
      const user = input.userId ? this.userStates.get(this.userKey(input.userId, gameId)) : undefined;
      result[gameId] = stats || user
        ? {
            id: gameId,
            gameId,
            source: stats?.source ?? user?.source ?? normalizeGameInteractionSource(undefined, gameId),
            reaction: user?.reaction ?? 0,
            favorite: user?.favorite ?? false,
            likes: stats?.likes ?? 0,
            dislikes: stats?.dislikes ?? 0,
            favorites: stats?.favorites ?? 0,
            plays: stats?.plays ?? 0,
          }
        : emptySnapshot(gameId);
    }
    return result;
  }
}

export interface GameInteractionServiceOptions {
  readonly store: GameInteractionStore;
  readonly playDedupWindowMs?: number;
  readonly now?: () => number;
}

export class GameInteractionService {
  private readonly store: GameInteractionStore;
  private readonly playDedupWindowMs: number;
  private readonly now: () => number;
  private readonly recentPlays = new Map<string, number>();

  constructor(options: GameInteractionServiceOptions) {
    this.store = options.store;
    this.playDedupWindowMs = Math.max(0, options.playDedupWindowMs ?? DEFAULT_PLAY_DEDUP_WINDOW_MS);
    this.now = options.now ?? (() => Date.now());
  }

  async setReaction(
    auth: AuthContext,
    rawGameId: string,
    rawValue: unknown,
    rawSource?: unknown,
  ): Promise<GameInteractionSnapshot> {
    const gameId = normalizeGameInteractionId(rawGameId);
    const value = normalizeReactionValue(rawValue);
    const source = normalizeGameInteractionSource(rawSource, gameId);
    return this.store.setReaction({
      userId: auth.userId,
      workspaceId: auth.workspaceId,
      gameId,
      source,
      value,
    });
  }

  async setFavorite(
    auth: AuthContext,
    rawGameId: string,
    rawFavorite: unknown,
    rawSource?: unknown,
  ): Promise<GameInteractionSnapshot> {
    const gameId = normalizeGameInteractionId(rawGameId);
    const favorite = normalizeFavoriteValue(rawFavorite);
    const source = normalizeGameInteractionSource(rawSource, gameId);
    return this.store.setFavorite({
      userId: auth.userId,
      workspaceId: auth.workspaceId,
      gameId,
      source,
      favorite,
    });
  }

  async recordPlay(input: {
    auth: AuthContext | null;
    actorKey?: string;
    gameId: string;
    source?: unknown;
  }): Promise<GameInteractionSnapshot> {
    const gameId = normalizeGameInteractionId(input.gameId);
    const source = normalizeGameInteractionSource(input.source, gameId);
    let shouldIncrement = true;

    let dedupKey: string | null = null;
    let previousTs: number | undefined;

    if (this.playDedupWindowMs > 0) {
      const actor = input.auth?.userId ?? input.actorKey?.trim() ?? 'anonymous';
      dedupKey = `${actor}\0${gameId}`;
      const nowMs = this.now();
      previousTs = this.recentPlays.get(dedupKey);
      if (previousTs !== undefined && nowMs - previousTs < this.playDedupWindowMs) {
        shouldIncrement = false;
      } else {
        // Reserve the dedup slot synchronously before awaiting the store so concurrent
        // in-flight pings for the same (actor, gameId) do not double-increment.
        if (this.recentPlays.size >= MAX_PLAY_DEDUP_ENTRIES) {
          for (const [key, ts] of this.recentPlays) {
            if (nowMs - ts >= this.playDedupWindowMs) {
              this.recentPlays.delete(key);
            }
          }
          if (this.recentPlays.size >= MAX_PLAY_DEDUP_ENTRIES) {
            const oldestKey = this.recentPlays.keys().next().value;
            if (oldestKey !== undefined) this.recentPlays.delete(oldestKey);
          }
        }
        this.recentPlays.delete(dedupKey);
        this.recentPlays.set(dedupKey, nowMs);
      }
    }

    try {
      return await this.store.incrementPlay({
        userId: input.auth?.userId ?? null,
        gameId,
        source,
        increment: shouldIncrement,
      });
    } catch (error) {
      if (shouldIncrement && dedupKey !== null) {
        if (previousTs === undefined) {
          this.recentPlays.delete(dedupKey);
        } else {
          this.recentPlays.delete(dedupKey);
          this.recentPlays.set(dedupKey, previousTs);
        }
      }
      throw error;
    }
  }

  async batchGet(
    auth: AuthContext | null,
    rawIds: readonly string[],
  ): Promise<GameInteractionBatchResult> {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawIds) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const valid = normalizeGameInteractionId(trimmed);
      if (seen.has(valid)) continue;
      seen.add(valid);
      unique.push(valid);
      if (unique.length >= MAX_BATCH_IDS) break;
    }
    const items = await this.store.batchGet({
      userId: auth?.userId ?? null,
      gameIds: unique,
    });
    return { items };
  }
}
