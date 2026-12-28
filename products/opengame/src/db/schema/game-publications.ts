import { bigint, boolean, check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const gameWebPublications = pgTable('game_web_publications', {
  id: uuid('id').defaultRandom().primaryKey(),
  gameId: text('game_id').notNull(),
  workspaceId: uuid('workspace_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  targetKind: text('target_kind').default('game').notNull(),
  slug: uuid('slug').notNull().unique(),
  frozenRevision: text('frozen_revision').notNull(),
  webSdkFallback: boolean('web_sdk_fallback'),
  shelfProjectId: text('shelf_project_id'),
  title: text('title').notNull(),
  version: integer('version').notNull().default(1),
  status: text('status').$type<'published' | 'stopped'>().notNull(),
  fileCount: integer('file_count').notNull(),
  totalBytes: bigint('total_bytes', { mode: 'number' }).notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  unique('game_web_publications_workspace_owner_game_target_unique').on(table.workspaceId, table.ownerId, table.gameId, table.targetKind),
  index('idx_game_web_publications_game_target').on(table.gameId, table.targetKind),
  check('game_web_publications_status', sql`${table.status} in ('published', 'stopped')`),
  index('idx_game_web_publications_published_id').on(table.publishedAt.desc(), table.id.desc()),
  index('idx_game_web_publications_updated_id').on(table.updatedAt.asc(), table.id.asc()),
]);
