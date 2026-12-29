import { bigint, index, jsonb, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';

/** One photo of a saved product: a reference to a workspace asset version, never the bytes. */
export interface StudioProductImageRecord {
  assetId: string;
  versionId: string;
  name: string;
}

/**
 * "My products" in Cloud mode: what Studio otherwise keeps in the browser's
 * `openmotion.studio.products.v1` list. Rows are owned per `(workspace_id, user_id)` and keyed by the
 * client-generated product id, which is also the stable key bulk import deduplicates on.
 */
export const studioProducts = pgTable(
  'studio_products',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    productId: varchar('product_id', { length: 64 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    url: text('url').notNull().default(''),
    description: text('description').notNull().default(''),
    images: jsonb('images').$type<StudioProductImageRecord[]>().notNull(),
    /** The product's own creation time in epoch milliseconds, carried over unchanged on import. */
    createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_studio_products', columns: [t.workspaceId, t.userId, t.productId] }),
    index('idx_studio_products_owner_created').on(t.workspaceId, t.userId, t.createdAtMs),
  ],
);

export type StudioProductRow = typeof studioProducts.$inferSelect;
