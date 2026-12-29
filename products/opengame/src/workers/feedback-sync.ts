import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { userFeedback as feedback } from '../db/schema/user-feedback.ts';
import type { AppConfig } from '../infra/config.ts';
import type { Logger } from '../infra/logger.ts';
import { createFeedbackSender, type FeedbackDelivery, type FeedbackForSync } from '../services/feedback-feishu.ts';

const MAX_ATTEMPTS = 5;
type Send = (row: FeedbackForSync) => Promise<FeedbackDelivery>;

// The feedback row is the durable job. Its initial insert and enqueue are atomic.
// Claim one row in a single statement, releasing the DB lock before outbound I/O.
export async function syncNextFeedback(db: Database, send: Send, logger: Logger) {
  const [row] = await db.update(feedback).set(asUpdate(feedback, {
    syncStatus: 'syncing',
    syncAttempts: sql`sync_attempts + 1`,
    // An interrupted attempt may already have created its record.
    lastSyncError: sql`CASE WHEN sync_status = 'syncing' THEN 'ambiguous:lease_expired' ELSE last_sync_error END`,
    nextRetryAt: sql`now() + interval '2 minutes'`,
  })).where(eq(feedback.id, sql`(
    SELECT id FROM user_feedback
    WHERE sync_status IN ('pending', 'retry', 'syncing') AND next_retry_at <= now()
    ORDER BY next_retry_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
  )`)).returning({
    id: feedback.id, syncAttempts: feedback.syncAttempts, lastSyncError: feedback.lastSyncError,
    message: feedback.message, contact: feedback.contact,
    source: feedback.source, sourceDetail: feedback.sourceDetail, createdAt: feedback.createdAt,
    userId: feedback.userId, userName: feedback.userName, userEmail: feedback.userEmail, plan: feedback.plan,
    distinctId: feedback.distinctId, pagePath: feedback.pagePath, locale: feedback.locale, regionProfile: feedback.regionProfile,
  });
  if (!row) return false;

  const result: FeedbackDelivery = row.syncAttempts > MAX_ATTEMPTS
    ? { error: 'lease_exhausted', ambiguous: true }
    : await send(row);
  const ambiguous = row.lastSyncError?.startsWith('ambiguous:') || ('error' in result && result.ambiguous);
  const status = 'recordId' in result ? 'synced'
    : row.syncAttempts < MAX_ATTEMPTS ? 'retry' : ambiguous ? 'unknown' : 'failed';
  // An expired lease can be reclaimed by a second replica. Its newer attempt wins.
  const outcome = await db.update(feedback).set(asUpdate(feedback, 'recordId' in result ? {
    syncStatus: status, syncedAt: sql`now()`, feishuRecordId: result.recordId, lastSyncError: null,
  } : {
    syncStatus: status, lastSyncError: ambiguous ? 'ambiguous:' + result.error : result.error,
    nextRetryAt: sql`now() + ${30 * 2 ** Math.min(row.syncAttempts - 1, MAX_ATTEMPTS)} * interval '1 second'`,
  })).where(and(
    eq(feedback.id, row.id), eq(feedback.syncStatus, 'syncing'), eq(feedback.syncAttempts, row.syncAttempts),
  ));
  if (outcome.rowCount && 'error' in result) {
    const details = { feedbackId: row.id, attempt: row.syncAttempts, status, reason: result.error };
    if (status === 'retry') logger.warn('Feedback delivery deferred', details);
    else logger.error('Feedback delivery needs reconciliation', details);
  }
  return true;
}

export function startFeedbackSync(config: AppConfig, db: Database, logger: Logger) {
  const send = createFeedbackSender(config);
  if (!send) {
    if (config.FEISHU_FEEDBACK_APP_TOKEN || config.FEISHU_FEEDBACK_TABLE_ID) {
      logger.warn('Feedback delivery disabled due to incomplete configuration');
    }
    return;
  }
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void>;
  const tick = async () => {
    let busy = false;
    try {
      busy = await syncNextFeedback(db, send, logger);
    } catch {
      // A lost database connection leaves the row eligible for lease recovery.
      logger.error('Feedback sync database operation failed');
    }
    if (!stopped) timer = setTimeout(() => { active = tick(); }, busy ? 500 : 15_000).unref();
  };
  active = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
