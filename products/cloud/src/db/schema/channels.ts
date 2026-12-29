import { sql } from 'drizzle-orm';
import {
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
import type {
  ChannelBotIdentity,
  ChannelConfig,
  ChannelMessageStatus,
  ChannelPairingKind,
  ChannelPairingStatus,
  ChannelPlatform,
  ChannelStatus,
  ChannelTransport,
} from '../../../shared/channels.ts';
import { users, workspaces } from './auth.ts';

const updatedAt = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull();
const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();

export const channels = pgTable(
  'channels',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').$type<ChannelPlatform>().notNull(),
    name: text('name').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    transport: text('transport').$type<ChannelTransport>().notNull(),
    configJson: jsonb('config_json').$type<ChannelConfig>().notNull(),
    credentialsKeyVersion: integer('credentials_key_version').default(1).notNull(),
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    webhookSecretHash: text('webhook_secret_hash'),
    botIdentityJson: jsonb('bot_identity_json').$type<ChannelBotIdentity | null>(),
    botUniqueKey: text('bot_unique_key'),
    status: text('status').$type<ChannelStatus>().default('disconnected').notNull(),
    lastError: text('last_error'),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    lastEventAt: timestamp('last_event_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_channels_workspace_owner').on(t.workspaceId, t.ownerId),
    index('idx_channels_enabled_transport').on(t.enabled, t.transport),
    uniqueIndex('idx_channels_platform_bot_unique_key')
      .on(t.platform, t.botUniqueKey)
      .where(sql`${t.botUniqueKey} IS NOT NULL`),
  ],
);

export const channelSessions = pgTable(
  'channel_sessions',
  {
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    externalThreadKey: text('external_thread_key').notNull(),
    externalChatId: text('external_chat_id').notNull(),
    externalSenderId: text('external_sender_id').notNull(),
    externalSenderName: text('external_sender_name'),
    superAgentChatId: text('super_agent_chat_id').notNull(),
    contextMetaJson: jsonb('context_meta_json').$type<Record<string, unknown> | null>(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.externalThreadKey] }),
    index('idx_channel_sessions_last_msg').on(t.channelId, t.lastMessageAt.desc()),
  ],
);

export const channelPairings = pgTable(
  'channel_pairings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<ChannelPairingKind>().notNull(),
    code: text('code').notNull(),
    externalSenderId: text('external_sender_id'),
    externalSenderName: text('external_sender_name'),
    role: text('role').default('collaborator').notNull(),
    status: text('status').$type<ChannelPairingStatus>().default('pending').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('idx_channel_pairings_channel_code').on(t.channelId, t.code),
    index('idx_channel_pairings_channel_status').on(t.channelId, t.status, t.createdAt.desc()),
  ],
);

export const channelMessages = pgTable(
  'channel_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    externalEventId: text('external_event_id'),
    direction: text('direction').$type<'inbound' | 'outbound'>().notNull(),
    externalChatId: text('external_chat_id').notNull(),
    externalSenderId: text('external_sender_id'),
    superAgentChatId: text('super_agent_chat_id'),
    summary: text('summary').notNull(),
    status: text('status').$type<ChannelMessageStatus>().notNull(),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_channel_messages_channel_created').on(t.channelId, t.createdAt.desc()),
    uniqueIndex('idx_channel_messages_channel_event')
      .on(t.channelId, t.externalEventId)
      .where(sql`${t.externalEventId} IS NOT NULL`),
  ],
);
