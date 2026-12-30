import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import type { MediaThreadTurn } from '../../../shared/media-threads.ts';
import { users, workspaces } from './auth.ts';

/**
 * Multi-turn standalone media creation threads shown in the Tasks sidebar and opened from the
 * creation composer (`#media-<id>`). Prompts, parameters, and assets continue to live in
 * `jobs` and `assets`; this table persists thread grouping, tool context, title, and pin state
 * across browsers and devices.
 */
export const mediaThreads = pgTable(
  'media_threads',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    threadId: varchar('thread_id', { length: 200 }).notNull(),
    title: varchar('title', { length: 200 }),
    pinned: boolean('pinned').notNull().default(false),
    turns: jsonb('turns').$type<MediaThreadTurn[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_media_threads', columns: [t.workspaceId, t.userId, t.threadId] }),
    index('idx_media_threads_owner_updated').on(t.workspaceId, t.userId, t.pinned, t.updatedAt),
  ],
);
