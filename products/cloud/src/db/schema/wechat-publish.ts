import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { PublishState } from '../../../shared/wechat-publish.ts';

const updated = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull();

export const wechatCredentials = pgTable('wechat_credentials', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  appid: text('appid').notNull(),
  encryptedPrivateKey: text('encrypted_private_key').notNull(),
  keyVersion: integer('key_version').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: updated(),
}, t => [unique().on(t.workspaceId, t.ownerId, t.appid)]);

export const wechatPublishStates = pgTable('wechat_publish_states', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  gameId: text('game_id').notNull(),
  appid: text('appid'),
  confirmedSteps: jsonb('confirmed_steps').$type<PublishState['confirmed']>().notNull().default({}),
  ipCheck: jsonb('ip_check').$type<NonNullable<PublishState['ipCheck']>>(),
  previewInfo: jsonb('preview_info').$type<{ createdAt: string; png: string }>(),
  uploadInfo: jsonb('upload_info').$type<NonNullable<PublishState['upload']>>(),
  uploadedVersion: text('uploaded_version'),
  keyRejected: jsonb('key_rejected').$type<{ at: string }>(),
  updatedAt: updated(),
}, t => [
  unique('wechat_publish_states_workspace_owner_game_unique').on(t.workspaceId, t.ownerId, t.gameId),
  index('idx_wechat_publish_states_uploaded_updated_id')
    .on(t.updatedAt.desc(), t.id.desc())
    .where(sql`${t.uploadInfo} IS NOT NULL`),
]);
