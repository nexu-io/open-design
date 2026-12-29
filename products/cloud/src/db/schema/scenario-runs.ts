import { bigint, foreignKey, index, integer, jsonb, pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';

/**
 * Persisted multi-step Scenario / OpenAds workflow runs in Cloud mode: what the desktop keeps in
 * `scenarios/runs/<runId>.json`. Scoped per `(workspace_id, user_id, run_id)` so every API replica
 * serves and updates the same runs atomically under PostgreSQL advisory locks.
 */
export const scenarioRuns = pgTable(
  'scenario_runs',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    runId: varchar('run_id', { length: 64 }).notNull(),
    scenarioId: varchar('scenario_id', { length: 64 }).notNull(),
    revision: integer('revision').notNull().default(1),
    archivedAt: bigint('archived_at', { mode: 'number' }),
    updatedAtMs: bigint('updated_at_ms', { mode: 'number' }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_scenario_runs', columns: [t.workspaceId, t.userId, t.runId] }),
    index('idx_scenario_runs_owner_updated').on(t.workspaceId, t.userId, t.updatedAtMs),
    index('idx_scenario_runs_owner_scenario').on(t.workspaceId, t.userId, t.scenarioId, t.updatedAtMs),
  ],
);

/**
 * Exported scenario ZIP bundle metadata in Cloud mode: what the desktop keeps in
 * `scenarios/bundles/<bundleId>.{zip,json}`. The ZIP bytes live in object storage (`storage_key`).
 */
export const scenarioBundles = pgTable(
  'scenario_bundles',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    bundleId: varchar('bundle_id', { length: 64 }).notNull(),
    runId: varchar('run_id', { length: 64 }).notNull(),
    filename: varchar('filename', { length: 256 }).notNull(),
    storageKey: varchar('storage_key', { length: 512 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_scenario_bundles', columns: [t.workspaceId, t.userId, t.bundleId] }),
    foreignKey({
      name: 'fk_scenario_bundles_run',
      columns: [t.workspaceId, t.userId, t.runId],
      foreignColumns: [scenarioRuns.workspaceId, scenarioRuns.userId, scenarioRuns.runId],
    }).onDelete('cascade'),
    index('idx_scenario_bundles_run_created').on(t.workspaceId, t.userId, t.runId, t.createdAt),
  ],
);
