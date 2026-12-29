import { index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.ts';

export const communityMarks = pgTable('community_marks', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  itemId: text('item_id').notNull(),
  mark: text('mark').notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.itemId, table.mark] }),
  index('idx_community_marks_item').on(table.itemId),
]);

export type CommunityFollows = { communities: string[]; topics: string[] };
export const communityFollows = pgTable('community_follows', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  follows: jsonb('follows').$type<CommunityFollows>().notNull(),
});
