import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';
import type { ResourceVisibility } from './projects.ts';

export const GAME_INTERACTION_SOURCES = ['template', 'community', 'mine', 'share'] as const;
export type GameInteractionSource = (typeof GAME_INTERACTION_SOURCES)[number];

/**
 * Account-scoped user interaction state for games across templates, community entries,
 * user drafts, and public shares. Keyed uniquely by `(user_id, game_id)` so switching
 * accounts on the same browser or across devices strictly isolates each user's reactions
 * and favorites.
 */
export const gameUserInteractions = pgTable(
  'game_user_interactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
    gameId: varchar('game_id', { length: 160 }).notNull(),
    gameSource: varchar('game_source', { length: 24 })
      .$type<GameInteractionSource>()
      .notNull()
      .default('template'),
    reaction: smallint('reaction').notNull().default(0),
    favorite: boolean('favorite').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_game_user_interactions_user_game').on(t.userId, t.gameId),
    index('idx_game_user_interactions_game').on(t.gameId),
    index('idx_game_user_interactions_workspace').on(t.workspaceId),
    check('chk_game_user_interactions_reaction', sql`${t.reaction} IN (-1, 0, 1)`),
    check(
      'chk_game_user_interactions_source',
      sql`${t.gameSource} IN ('template', 'community', 'mine', 'share')`,
    ),
  ],
);

/**
 * Aggregated interaction counters per game. Updated atomically inside the same
 * transaction as `game_user_interactions` writes so aggregate totals never drift or go negative.
 */
export const gameInteractionStats = pgTable(
  'game_interaction_stats',
  {
    gameId: varchar('game_id', { length: 160 }).primaryKey(),
    gameSource: varchar('game_source', { length: 24 })
      .$type<GameInteractionSource>()
      .notNull()
      .default('template'),
    likesCount: integer('likes_count').notNull().default(0),
    dislikesCount: integer('dislikes_count').notNull().default(0),
    favoritesCount: integer('favorites_count').notNull().default(0),
    playsCount: integer('plays_count').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chk_game_interaction_stats_likes', sql`${t.likesCount} >= 0`),
    check('chk_game_interaction_stats_dislikes', sql`${t.dislikesCount} >= 0`),
    check('chk_game_interaction_stats_favorites', sql`${t.favoritesCount} >= 0`),
    check('chk_game_interaction_stats_plays', sql`${t.playsCount} >= 0`),
    check(
      'chk_game_interaction_stats_source',
      sql`${t.gameSource} IN ('template', 'community', 'mine', 'share')`,
    ),
  ],
);

/**
 * A person's game metadata (OPEND-6399), what the desktop keeps in each game's `game.json`. The game files are in
 * Shelf; this row is the game's record, so every API replica serves the same games. Game IDs are unique per person
 * only: a request ID gives the same game ID to everyone who sends it.
 */
export const workspaceGames = pgTable(
  'games',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ownerMemberId: varchar('owner_member_id', { length: 128 }),
    gameId: varchar('game_id', { length: 160 }).notNull(),
    visibility: varchar('visibility', { length: 16 }).$type<ResourceVisibility>().notNull().default('private'),
    /** Grows with every save, so two replicas changing the same game do not overwrite each other. */
    version: integer('version').notNull().default(1),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_games', columns: [t.workspaceId, t.userId, t.gameId] }),
    index('idx_games_game_id').on(t.gameId),
    index('idx_games_workspace_visibility').on(t.workspaceId, t.visibility, t.gameId),
    uniqueIndex('uq_games_workspace_game_team')
      .on(t.workspaceId, t.gameId)
      .where(sql`${t.visibility} = 'team'`),
    check('chk_games_visibility', sql`${t.visibility} IN ('private', 'team')`),
  ],
);
