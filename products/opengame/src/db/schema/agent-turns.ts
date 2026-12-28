import { sql } from 'drizzle-orm';
import { index, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users, workspaces } from './auth.ts';

/**
 * Which API process runs a conversation turn, and the Pilot grant a cloud turn holds (OPEND-6399). A row exists
 * while either is set; any replica reads it to tell a running turn from one left by a restart.
 */
export const agentTurns = pgTable(
  'agent_turns',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: varchar('chat_id', { length: 200 }).notNull(),
    /** The process holding the turn, null once it lets go. */
    holder: varchar('holder', { length: 200 }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    grantId: varchar('grant_id', { length: 200 }),
    /** The whole stored grant, sealed with `PILOT_GRANT_ENCRYPTION_KEY`: it carries the grant's bearer token. */
    grantSealed: text('grant_sealed'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'pk_agent_turns', columns: [t.workspaceId, t.userId, t.chatId] }),
    index('idx_agent_turns_detached').on(t.heartbeatAt).where(sql`${t.grantId} IS NOT NULL`),
  ],
);
