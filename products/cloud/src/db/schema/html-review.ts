import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const htmlReviewCards = pgTable('html_review_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  submissionId: text('submission_id').notNull(),
  version: text('version').notNull(),
  status: text('status').notNull().default('ready'),
  lease: uuid('lease').notNull().defaultRandom(),
  screeningHint: text('screening_hint'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  uncertainSince: timestamp('uncertain_since', { withTimezone: true }),
  messageId: text('message_id').unique(),
  result: jsonb('result').$type<{ decision: 'approved' | 'rejected' | 'taken_down' | 'expired'; actorId: string; at: number;
    /** The reviewed version, captured with the decision. The live submission may since be private or replaced. */
    approvedSnapshot?: { revision: string; entryPath: string; target?: string };
    work?: { title: string; authorName: string; category: string } }>(),
}, t => [
  uniqueIndex('html_review_cards_submission_id_version_key').on(t.submissionId, t.version),
  index('idx_html_review_cards_due').on(t.nextAttemptAt, t.id).where(sql`status IN ('ready', 'sending', 'screening')`),
]);

export const htmlReviewReceipts = pgTable('html_review_receipts', {
  eventId: text('event_id').primaryKey(),
  nonce: text('nonce').notNull().unique(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('idx_html_review_receipts_date').on(t.receivedAt)]);
