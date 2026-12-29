import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, jsonb, pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';

/**
 * A person's Agent conversation without its messages (OPEND-6399). `version` grows with every save, so two
 * replicas changing the same conversation do not overwrite each other.
 */
export const agentChats = pgTable(
  'agent_chats',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: varchar('chat_id', { length: 200 }).notNull(),
    version: integer('version').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'pk_agent_chats', columns: [t.workspaceId, t.userId, t.chatId] })],
);

/** One message of an Agent conversation; a reply being written updates only its own row. */
export const agentChatMessages = pgTable(
  'agent_chat_messages',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    chatId: varchar('chat_id', { length: 200 }).notNull(),
    messageId: varchar('message_id', { length: 300 }).notNull(),
    /** The message's place in its conversation. */
    position: integer('position').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_agent_chat_messages', columns: [t.workspaceId, t.userId, t.chatId, t.messageId] }),
    foreignKey({
      name: 'agent_chat_messages_chat_fk',
      columns: [t.workspaceId, t.userId, t.chatId],
      foreignColumns: [agentChats.workspaceId, agentChats.userId, agentChats.chatId],
    }).onDelete('cascade'),
  ],
);

/** A person's Agent preferences, such as the paid generation policy and the cloud model. */
export const agentPreferences = pgTable(
  'agent_preferences',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'pk_agent_preferences', columns: [t.workspaceId, t.userId] })],
);

/** What is recorded about a file a person uploaded to a conversation; the bytes are in Shelf. */
export const agentUploads = pgTable(
  'agent_uploads',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    uploadId: varchar('upload_id', { length: 200 }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'pk_agent_uploads', columns: [t.workspaceId, t.userId, t.uploadId] })],
);

/**
 * A project an Agent conversation works on (OPEND-6489). These rows decide which projects the Agent's tool calls in
 * the conversation may touch and which ones its Pilot session mounts. `shelf_project_id` is null for a project kept
 * outside Shelf, which is recorded but not mounted.
 */
export const agentChatProjects = pgTable(
  'agent_chat_projects',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    chatId: varchar('chat_id', { length: 200 }).notNull(),
    studio: varchar('studio', { length: 16 }).notNull(),
    projectId: varchar('project_id', { length: 200 }).notNull(),
    shelfProjectId: varchar('shelf_project_id', { length: 200 }),
    access: varchar('access', { length: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_agent_chat_projects', columns: [t.workspaceId, t.userId, t.chatId, t.studio, t.projectId] }),
    foreignKey({
      name: 'agent_chat_projects_chat_fk',
      columns: [t.workspaceId, t.userId, t.chatId],
      foreignColumns: [agentChats.workspaceId, agentChats.userId, agentChats.chatId],
    }).onDelete('cascade'),
    check('chk_agent_chat_projects_studio', sql`${t.studio} IN ('game', 'design', 'motion')`),
    check('chk_agent_chat_projects_access', sql`${t.access} IN ('rw', 'ro')`),
  ],
);
