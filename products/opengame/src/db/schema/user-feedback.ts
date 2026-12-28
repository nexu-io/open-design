import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Feedback belongs to the submitting person, never to a project or workspace.
// userId follows tracking's app account ID, falling back to the cloud user ID.
export const userFeedback = pgTable('user_feedback', {
  id: uuid('id').defaultRandom().primaryKey(),
  requestId: uuid('request_id').notNull().unique(),
  requestHash: text('request_hash').notNull(),
  userId: text('user_id'),
  userEmail: text('user_email'),
  userName: text('user_name'),
  plan: text('plan'),
  message: text('message').notNull(),
  source: text('source'),
  sourceDetail: text('source_detail'),
  contact: text('contact'),
  clientType: text('client_type').notNull(),
  appVersion: text('app_version'),
  pagePath: text('page_path'),
  locale: text('locale').notNull(),
  regionProfile: text('region_profile').notNull(),
  distinctId: text('distinct_id'),
  deviceId: text('device_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  syncStatus: text('sync_status').notNull().default('pending'),
  syncAttempts: integer('sync_attempts').notNull().default(0),
  nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull().defaultNow(),
  lastSyncError: text('last_sync_error'),
  feishuRecordId: text('feishu_record_id'),
  syncedAt: timestamp('synced_at', { withTimezone: true }),
}, (t) => [
  index('idx_user_feedback_user_created').on(t.userId, t.createdAt),
  index('idx_user_feedback_sync_due').on(t.syncStatus, t.nextRetryAt),
]);
