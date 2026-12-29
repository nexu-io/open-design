import reviewCopy from './review-card.zh-CN.json' with { type: 'json' };
import type { HtmlCommunityItem } from '../../../shared/html-community.ts';
import type { htmlReviewCards } from '../../db/schema/html-review.ts';
import type { Logger } from '../../infra/logger.ts';
import { normalizeStrictHttpsCspOrigin } from '../../infra/studio-csp.ts';
import type { AppConfig } from '../../infra/config.ts';
import { createFeishuClient } from '../feishu-client.ts';
import { seoVersion } from './seo-review.ts';

export type ReviewConfig = Partial<Pick<AppConfig, 'FEISHU_APP_ID' | 'FEISHU_APP_SECRET' | 'FEISHU_HTML_REVIEW_CHAT_ID' |
  'FEISHU_HTML_REVIEW_OPEN_IDS' | 'FEISHU_HTML_REVIEW_ENCRYPT_KEY' | 'FEISHU_HTML_REVIEW_VERIFICATION_TOKEN' |
  'APP_PUBLIC_ORIGIN' | 'PREVIEW_PUBLIC_ORIGIN' | 'HTML_COMMUNITY_REVIEWER_ACCOUNTS' | 'HTML_COMMUNITY_REVIEW_PREVIEW_SECRET'>>;
export type ReviewTarget = { submissionId: string; version: string };
export type CreateReviewerPreviewUrl = (input: ReviewTarget) => Promise<string>;
export type ReviewJob = typeof htmlReviewCards.$inferSelect;
export type ReviewResult = NonNullable<ReviewJob['result']>;
export type ReviewAction = ReviewTarget & {
  actorId: string; messageId: string; decision: Exclude<ReviewResult['decision'], 'expired'> | 'refresh'; eventId: string; nonce: string;
};

export function reviewSettings(config: ReviewConfig, logger?: Pick<Logger, 'warn'>) {
  const { FEISHU_APP_ID: appId, FEISHU_APP_SECRET: secret, FEISHU_HTML_REVIEW_CHAT_ID: chatId,
    FEISHU_HTML_REVIEW_ENCRYPT_KEY: encryptKey, FEISHU_HTML_REVIEW_VERIFICATION_TOKEN: token } = config;
  const ids = config.FEISHU_HTML_REVIEW_OPEN_IDS?.split(',').map(id => id.trim());
  if (!ids || !ids.every(id => /^ou_[0-9a-f]{32}$/.test(id))) {
    if (ids || chatId || encryptKey || token || config.HTML_COMMUNITY_REVIEW_PREVIEW_SECRET) {
      logger?.warn('HTML review disabled due to an invalid reviewer list');
    }
    return;
  }
  const previewOrigin = normalizeStrictHttpsCspOrigin(config.PREVIEW_PUBLIC_ORIGIN);
  const appOrigin = config.APP_PUBLIC_ORIGIN;
  const previewSecret = config.HTML_COMMUNITY_REVIEW_PREVIEW_SECRET?.trim();
  if (!appId?.trim() || !secret?.trim() || !chatId?.trim() || !encryptKey?.trim() || !token?.trim() ||
      !previewSecret || !previewOrigin || !appOrigin || !URL.canParse(appOrigin) ||
      new URL(previewOrigin).hostname === new URL(appOrigin).hostname) return;
  return { appId, secret, chatId, encryptKey, token, reviewers: new Set(ids),
    preview: { appOrigin, previewOrigin, secret: previewSecret } };
}

const labels = { approved: reviewCopy.approved, rejected: reviewCopy.rejected, taken_down: reviewCopy.takenDown, expired: reviewCopy.expired };
const plain = (content: string) => ({ tag: 'plain_text', content });
const card = (title: string, template: string, elements: unknown[]) => ({
  schema: '2.0', config: { update_multi: true, width_mode: 'default' },
  header: { title: plain(title), template }, body: { elements },
});

export function pendingCard(item: HtmlCommunityItem, preview: string, hint?: string | null) {
  const check = item.preflight;
  const reason = check?.listingReview?.reason === 'thin' ? reviewCopy.thin : hint === 'incomplete' ? reviewCopy.incomplete : reviewCopy.needsReview;
  const summary = check ? [reason, check.ok ? reviewCopy.pass : reviewCopy.fail, check.autoScore + reviewCopy.points,
    ...(check.blockers ?? []), ...check.warnings].join(' · ').slice(0, 500) : reviewCopy.manual;
  const target = { submissionId: item.id, version: seoVersion(item) };
  return card(reviewCopy.pendingTitle, 'blue', [
    { tag: 'div', text: { ...plain(item.title), text_size: 'heading-2' } },
    { tag: 'div', text: plain(reviewCopy.author + item.authorName + reviewCopy.category + item.category + reviewCopy.check + summary) },
    { tag: 'button', text: plain(reviewCopy.preview), behaviors: [{ type: 'open_url', default_url: preview }] },
    { tag: 'column_set', flex_mode: 'none', columns: (['approved', 'rejected', 'taken_down'] as const).map(decision => ({
      tag: 'column', width: 'weighted', weight: 1, elements: [{
        tag: 'button', width: 'fill', type: decision === 'approved' ? 'primary_filled' : 'danger',
        text: plain(labels[decision]), behaviors: [{ type: 'callback', value: { ...target, decision } }],
        ...(decision !== 'approved' && { confirm: { title: plain(reviewCopy.confirm + labels[decision] + reviewCopy.confirmEnd), text: plain(item.title) } }),
      }],
    })) },
    { tag: 'button', text: plain(reviewCopy.refresh),
      behaviors: [{ type: 'callback', value: { ...target, decision: 'refresh' } }] },
  ]);
}

export function resultCard(submissionId: string, result: ReviewResult) {
  const expired = result.decision === 'expired';
  return card(labels[result.decision], expired ? 'grey' : result.decision === 'approved' ? 'green' : 'red', [
    { tag: 'div', text: plain(reviewCopy.work + submissionId) },
    ...(expired ? [] : [{ tag: 'div', text: plain(reviewCopy.actor + result.actorId + reviewCopy.time + new Date(result.at).toISOString()) }]),
  ]);
}

export function isPendingTarget(item: HtmlCommunityItem | null, target: ReviewTarget): item is HtmlCommunityItem {
  return !!item && item.id === target.submissionId && item.visibility === 'public' &&
    item.moderationStatus === 'pending' && seoVersion(item) === target.version;
}

export type Delivery = { status: 'sent' | 'closed'; messageId?: string } | { status: 'retry'; ambiguous: boolean };

export function createCardSender(settings: NonNullable<ReturnType<typeof reviewSettings>>,
  createReviewerPreviewUrl: CreateReviewerPreviewUrl, fetchImpl: typeof fetch = fetch) {
  const send = createFeishuClient(settings.appId, settings.secret, fetchImpl);
  return async (job: ReviewJob, item: HtmlCommunityItem | null): Promise<Delivery> => {
    const patch = async (messageId: string, content: string, status: 'sent' | 'closed'): Promise<Delivery> => {
      const reply = await send('/im/v1/messages/' + encodeURIComponent(messageId), { content }, 'PATCH');
      return reply.error ? { status: 'retry', ambiguous: false } : { status };
    };
    if (job.messageId && job.result) return patch(job.messageId, JSON.stringify(resultCard(job.submissionId, job.result)), 'closed');
    if (!isPendingTarget(item, job)) {
      if (!job.messageId) return { status: 'closed' };
      return patch(job.messageId, JSON.stringify(resultCard(job.submissionId, { decision: 'expired', actorId: '', at: Date.now() })), 'closed');
    }
    let preview: string;
    let timeout: NodeJS.Timeout | undefined;
    try {
      preview = await Promise.race([
        createReviewerPreviewUrl({ submissionId: job.submissionId, version: job.version }),
        new Promise<never>((_, reject) => { timeout = setTimeout(reject, 5000); }),
      ]);
      if (new URL(preview).protocol !== 'https:') throw new Error('Invalid review origin');
    } catch {
      return { status: 'retry', ambiguous: false };
    } finally {
      clearTimeout(timeout);
    }
    const content = JSON.stringify(pendingCard(item, preview, job.screeningHint));
    if (job.messageId) return patch(job.messageId, content, 'sent');
    const reply = await send('/im/v1/messages?receive_id_type=chat_id', {
      receive_id: settings.chatId, msg_type: 'interactive', uuid: job.id,
      content,
    });
    if (reply.error) return { status: 'retry', ambiguous: reply.ambiguous };
    const messageId = reply.data?.message_id;
    return typeof messageId === 'string' && messageId
      ? { status: 'sent', messageId } : { status: 'retry', ambiguous: true };
  };
}
