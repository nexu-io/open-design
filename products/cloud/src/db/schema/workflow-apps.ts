import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type {
  WorkflowAppConfig,
  WorkflowAppOrchestratorKind,
  WorkflowAppRunInput,
  WorkflowAppRunMode,
  WorkflowAppRunState,
  WorkflowAppRunStatus,
  WorkflowAppUiMode,
  WorkflowAppVisibility,
} from '../../../shared/workflow-apps.ts';
import { users, workspaces } from './auth.ts';

/**
 * Minimal serialized caller authorization snapshot persisted on a workflow run so
 * background worker ticks can submit/poll atomic `mediaJobs` on behalf of the
 * user even after the browser tab closes or refreshes.
 */
export interface WorkflowAppActorSnapshot {
  readonly userId: string;
  readonly workspaceId: string;
  readonly workspaceType?: 'personal' | 'team';
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer';
  readonly authMode?: 'dev' | 'oidc';
  readonly scopes: readonly string[];
  readonly email?: string | null;
  readonly externalWorkspaceId?: string | null;
  readonly authUserId?: string | null;
  readonly appUserId?: string | null;
  readonly amrWorkspaceMemberId?: string | null;
  readonly amrWorkspaceRole?: 'owner' | 'admin' | 'member' | null;
  readonly amrWorkspaceLifecycleState?: string | null;
}

export const workflowApps = pgTable(
  'workflow_apps',
  {
    slug: varchar('slug', { length: 80 }).primaryKey(),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 200 }).notNull(),
    headline: varchar('headline', { length: 300 }).notNull().default(''),
    subtitle: text('subtitle').notNull().default(''),
    category: varchar('category', { length: 80 }).notNull().default('Custom App'),
    uiMode: varchar('ui_mode', { length: 32 }).$type<WorkflowAppUiMode>().notNull().default('schema_form'),
    orchestratorKind: varchar('orchestrator_kind', { length: 32 })
      .$type<WorkflowAppOrchestratorKind>()
      .notNull()
      .default('atomic_chain'),
    designShareSlug: varchar('design_share_slug', { length: 128 }),
    config: jsonb('config').$type<WorkflowAppConfig>().notNull().default({}),
    visibility: varchar('visibility', { length: 32 })
      .$type<WorkflowAppVisibility>()
      .notNull()
      .default('unlisted_link'),
    published: boolean('published').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_workflow_apps_workspace').on(t.workspaceId, t.updatedAt)],
);

export const workflowAppRuns = pgTable(
  'workflow_app_runs',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    runId: varchar('run_id', { length: 64 }).notNull(),
    batchId: varchar('batch_id', { length: 64 }).notNull(),
    appSlug: varchar('app_slug', { length: 80 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    mode: varchar('mode', { length: 32 }).$type<WorkflowAppRunMode>().notNull().default('auto'),
    status: varchar('status', { length: 32 }).$type<WorkflowAppRunStatus>().notNull().default('queued'),
    currentStep: varchar('current_step', { length: 64 }).notNull().default('queued'),
    input: jsonb('input').$type<WorkflowAppRunInput>().notNull(),
    state: jsonb('state').$type<WorkflowAppRunState>().notNull(),
    actorSnapshot: jsonb('actor_snapshot').$type<WorkflowAppActorSnapshot | null>(),
    errorMessage: text('error_message'),
    creditsCharged: integer('credits_charged').notNull().default(0),
    leaseOwner: varchar('lease_owner', { length: 128 }),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull(),
    updatedAtMs: bigint('updated_at_ms', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_workflow_app_runs', columns: [t.workspaceId, t.runId] }),
    index('idx_workflow_app_runs_owner_app').on(t.workspaceId, t.userId, t.appSlug, t.createdAtMs),
    index('idx_workflow_app_runs_worker_poll').on(t.status, t.leaseUntil, t.updatedAtMs),
  ],
);

export type WorkflowAppRow = typeof workflowApps.$inferSelect;
export type WorkflowAppRunRow = typeof workflowAppRuns.$inferSelect;
