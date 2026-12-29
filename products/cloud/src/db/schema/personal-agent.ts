import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ChannelPlatform } from '../../../shared/channels.ts';
import type {
  PersonalAgentActivityKind,
  PersonalAgentActivityStatus,
  PersonalAgentAuditAction,
  PersonalAgentAuditOutcome,
  PersonalAgentMemoryScope,
  PersonalAgentMessage,
  PersonalAgentScheduleCadence,
  PersonalAgentScheduleKind,
  PersonalAgentScheduleStatus,
} from '../../../shared/personal-agent.ts';
import { users, workspaces } from './auth.ts';

const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull();

export const personalAgentProfiles = pgTable(
  'personal_agent_profiles',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameCustomized: boolean('name_customized').default(false).notNull(),
    persona: text('persona').notNull(),
    activeWorkerChatId: text('active_worker_chat_id'),
    compactedDigest: text('compacted_digest'),
    compactedThroughMessageId: text('compacted_through_message_id'),
    compactedMessageCount: integer('compacted_message_count').default(0).notNull(),
    compactionCount: integer('compaction_count').default(0).notNull(),
    lastCompactedAt: timestamp('last_compacted_at', { withTimezone: true }),
    paused: boolean('paused').default(false).notNull(),
    proactivePushEnabled: boolean('proactive_push_enabled').default(true).notNull(),
    briefPrefsJson: jsonb('brief_prefs_json').$type<{
      dismissedIds: string[];
      feedback: Record<string, 'up' | 'down'>;
    }>().default(sql`'{"dismissedIds":[],"feedback":{}}'::jsonb`).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_profiles', columns: [t.workspaceId, t.ownerId] }),
  ],
);

export const personalAgentMessages = pgTable(
  'personal_agent_messages',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    role: text('role').$type<PersonalAgentMessage['role']>().notNull(),
    title: text('title'),
    text: text('text').notNull(),
    sourceKind: text('source_kind').$type<PersonalAgentMessage['source']['kind']>().notNull(),
    sourcePlatform: text('source_platform').$type<ChannelPlatform | null>(),
    workerChatId: text('worker_chat_id'),
    proactive: boolean('proactive').default(false).notNull(),
    hasArtifacts: boolean('has_artifacts').default(false).notNull(),
    dataJson: jsonb('data_json').$type<PersonalAgentMessage>().notNull(),
    searchText: text('search_text').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_messages', columns: [t.workspaceId, t.ownerId, t.id] }),
    index('idx_pa_messages_owner_seq').on(t.workspaceId, t.ownerId, t.seq.desc()),
    index('idx_pa_messages_owner_created').on(t.workspaceId, t.ownerId, t.createdAt.desc()),
    index('idx_pa_messages_owner_platform').on(t.workspaceId, t.ownerId, t.sourcePlatform),
    index('idx_pa_messages_owner_worker').on(t.workspaceId, t.ownerId, t.workerChatId),
  ],
);

export const personalAgentCompactions = pgTable(
  'personal_agent_compactions',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    summary: text('summary').notNull(),
    coveredCount: integer('covered_count').notNull(),
    fromMessageId: text('from_message_id').notNull(),
    toMessageId: text('to_message_id').notNull(),
    fromCreatedAt: timestamp('from_created_at', { withTimezone: true }).notNull(),
    toCreatedAt: timestamp('to_created_at', { withTimezone: true }).notNull(),
    mode: text('mode').$type<'llm' | 'extractive'>().notNull(),
    trigger: text('trigger').$type<'auto' | 'manual'>().notNull(),
    focus: text('focus'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_compactions', columns: [t.workspaceId, t.ownerId, t.id] }),
    index('idx_pa_compactions_owner_seq').on(t.workspaceId, t.ownerId, t.seq.desc()),
  ],
);

export const personalAgentMemories = pgTable(
  'personal_agent_memories',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    scope: text('scope').$type<PersonalAgentMemoryScope>().notNull(),
    key: text('key').notNull(),
    keyLower: text('key_lower').notNull(),
    content: text('content').notNull(),
    origin: text('origin').$type<'auto' | 'manual'>().default('manual').notNull(),
    sourceLabel: text('source_label'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_memories', columns: [t.workspaceId, t.ownerId, t.id] }),
    uniqueIndex('idx_pa_memories_owner_scope_key').on(t.workspaceId, t.ownerId, t.scope, t.keyLower),
  ],
);

export const personalAgentActivities = pgTable(
  'personal_agent_activities',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    kind: text('kind').$type<PersonalAgentActivityKind>().notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    status: text('status').$type<PersonalAgentActivityStatus>().notNull(),
    chatId: text('chat_id'),
    platform: text('platform').$type<ChannelPlatform | null>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_activities', columns: [t.workspaceId, t.ownerId, t.id] }),
    index('idx_pa_activities_owner_updated').on(t.workspaceId, t.ownerId, t.updatedAt.desc()),
  ],
);

export const personalAgentSchedules = pgTable(
  'personal_agent_schedules',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    presetId: text('preset_id'),
    title: text('title').notNull(),
    description: text('description').notNull(),
    prompt: text('prompt').notNull(),
    kind: text('kind').$type<PersonalAgentScheduleKind>().notNull(),
    cadence: text('cadence').$type<PersonalAgentScheduleCadence>().notNull(),
    scheduleLabel: text('schedule_label').notNull(),
    status: text('status').$type<PersonalAgentScheduleStatus>().default('active').notNull(),
    targetPlatform: text('target_platform').$type<ChannelPlatform | null>(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    runCount: integer('run_count').default(0).notNull(),
    lastWorkerChatId: text('last_worker_chat_id'),
    lastResultSummary: text('last_result_summary'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'pk_personal_agent_schedules', columns: [t.workspaceId, t.ownerId, t.id] }),
    index('idx_pa_schedules_owner_updated').on(t.workspaceId, t.ownerId, t.updatedAt.desc()),
  ],
);

export const personalAgentAuditLogs = pgTable(
  'personal_agent_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: text('action').$type<PersonalAgentAuditAction>().notNull(),
    actorSource: text('actor_source').$type<'web' | 'channel' | 'agent' | 'system'>().notNull(),
    targetId: text('target_id'),
    outcome: text('outcome').$type<PersonalAgentAuditOutcome>().notNull(),
    detailJson: jsonb('detail_json').$type<Record<string, unknown> | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_pa_audit_owner_created').on(t.workspaceId, t.ownerId, t.createdAt.desc()),
  ],
);
