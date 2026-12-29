import { createLogger } from '../../infra/logger.ts';
import { HtmlCommunityError } from './policy.ts';
import { z } from 'zod';

const accounts = z.array(z.object({
  userId: z.string().trim().min(1).max(128),
  openId: z.string().regex(/^ou_[0-9a-f]{32}$/).optional(),
}).strict());

// Only server-configured application accounts may make moderation decisions.
export function reviewerAccounts(raw?: string) {
  if (!raw) return [];
  try {
    const rows = accounts.parse(JSON.parse(raw));
    if (new Set(rows.map(row => row.userId)).size !== rows.length) return [];
    const ids = rows.flatMap(row => row.openId ? [row.openId] : []);
    if (new Set(ids).size !== ids.length) return [];
    return rows;
  } catch {
    createLogger().warn('Invalid HTML reviewer account configuration');
    return [];
  }
}

export function requireIndependentReviewer(item: { authorId: string }, account: string | undefined) {
  if (!account || account === item.authorId) {
    throw new HtmlCommunityError(403, 'REVIEWER_NOT_ALLOWED', 'An independent reviewer is required.');
  }
}
