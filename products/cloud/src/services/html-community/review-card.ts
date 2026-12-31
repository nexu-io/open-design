import communityCopy from '../../../shared/localized-html-community-copy.json' with { type: 'json' };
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
  fromApproved?: true;
  actorId: string; messageId: string; decision: Exclude<ReviewResult['decision'], 'expired'> | 'refresh'; eventId: string; nonce: string;
};

/** The isolated viewer needs only its own origin and secret, not the Feishu review setup. */
export function previewSettings(config: ReviewConfig) {
  const previewOrigin = normalizeStrictHttpsCspOrigin(config.PREVIEW_PUBLIC_ORIGIN);
  const appOrigin = config.APP_PUBLIC_ORIGIN;
  const secret = config.HTML_COMMUNITY_REVIEW_PREVIEW_SECRET?.trim();
  if (!secret || !previewOrigin || !appOrigin || !URL.canParse(appOrigin) ||
      new URL(previewOrigin).hostname === new URL(appOrigin).hostname) return;
  return { appOrigin, previewOrigin, secret };
}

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
  const preview = previewSettings(config);
  if (!appId?.trim() || !secret?.trim() || !chatId?.trim() || !encryptKey?.trim() || !token?.trim() || !preview) return;
  return { appId, secret, chatId, encryptKey, token, reviewers: new Set(ids), preview };
}

const labels = { approved: reviewCopy.approved, rejected: reviewCopy.rejected, taken_down: reviewCopy.takenDown };
const colors = { approved: 'green', rejected: 'red', taken_down: 'red', expired: 'grey' } as const;
const plain = (content: string) => ({ tag: 'plain_text', content });
const text = (content: string, style: Record<string, unknown> = {}) => ({ tag: 'div', text: { ...plain(content), ...style } });
const muted = { text_size: 'notation', text_color: 'grey' };
const card = (title: string, color: string, elements: unknown[]) => ({
  schema: '2.0', config: { update_multi: true, width_mode: 'default', summary: { content: title } },
  header: { title: plain(title), template: color },
  body: { vertical_spacing: '12px', elements },
});

const categories: Record<string, string> = communityCopy.categoryLabels['zh-CN'];

function workSummary(item: NonNullable<ReviewResult['work']>) {
  return [
    text(item.title, { text_size: 'heading-2', lines: 2 }),
    text(item.authorName + reviewCopy.separator + (categories[item.category] ?? item.category), muted),
  ];
}

function metric(value: string, label: string, color = 'default') {
  return {
    tag: 'column', width: 'weighted', weight: 1, background_style: 'grey-50', padding: '10px 8px 10px 8px', vertical_spacing: '2px',
    elements: [
      text(value, { text_size: 'heading-3', text_align: 'center', text_color: color }),
      text(label, { ...muted, text_align: 'center' }),
    ],
  };
}

function reviewTime(at: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map(part => [part.type, part.value]));
  return reviewCopy.reviewTime.replace('{month}', parts.month).replace('{day}', parts.day).replace('{time}', parts.hour + ':' + parts.minute);
}

function decisionColumn(target: ReviewTarget & { fromApproved?: true }, title: string, decision: 'approved' | 'rejected' | 'taken_down') {
  return {
    tag: 'column', width: 'weighted', weight: 1, elements: [{
      tag: 'button', width: 'fill', type: decision === 'approved' ? 'primary_filled' : 'danger',
      text: plain(labels[decision]), behaviors: [{ type: 'callback', value: { ...target, decision } }],
      ...(decision !== 'approved' && { confirm: { title: plain(reviewCopy.confirm + labels[decision] + reviewCopy.confirmEnd), text: plain(title) } }),
    }],
  };
}

export function pendingCard(item: HtmlCommunityItem, preview: string, hint?: string | null) {
  const check = item.preflight;
  const reason = check?.listingReview?.reason === 'thin' ? reviewCopy.thin : hint === 'incomplete' ? reviewCopy.incomplete : reviewCopy.needsReview;
  const findings = check ? [...(check.blockers ?? []), ...check.warnings].map(line => line.slice(0, 120)) : [];
  const shown = findings.slice(0, 3);
  const notes = [check ? reason : reviewCopy.manual, ...shown.map(line => '• ' + line),
    ...(findings.length > shown.length ? [reviewCopy.more.replace('{count}', String(findings.length - shown.length))] : [])];
  const target = { submissionId: item.id, version: seoVersion(item) };
  return card(reviewCopy.pendingTitle, 'blue', [
    ...workSummary(item),
    ...(check ? [{ tag: 'column_set', flex_mode: 'none', horizontal_spacing: '8px', columns: [
      metric(String(check.autoScore), reviewCopy.score),
      metric(check.ok ? reviewCopy.pass : reviewCopy.fail, reviewCopy.check, check.ok ? 'green' : 'red'),
      metric(String(findings.length), reviewCopy.findings, findings.length ? 'orange' : 'default'),
    ] }] : []),
    { tag: 'column_set', flex_mode: 'none', columns: [{
      tag: 'column', width: 'weighted', weight: 1, background_style: 'orange-50', padding: '10px 12px 10px 12px', vertical_spacing: '4px',
      elements: notes.map((line, index) => text(line, index ? { text_size: 'notation' } : {})),
    }] },
    { tag: 'column_set', flex_mode: 'none', horizontal_spacing: '8px', columns: [
      { tag: 'column', width: 'weighted', weight: 2, elements: [{ tag: 'button', width: 'fill', type: 'primary', text: plain(reviewCopy.preview),
        behaviors: [{ type: 'open_url', default_url: preview }] }] },
      { tag: 'column', width: 'weighted', weight: 1, elements: [{ tag: 'button', width: 'fill', type: 'default', text: plain(reviewCopy.refresh),
        behaviors: [{ type: 'callback', value: { ...target, decision: 'refresh' } }] }] },
    ] },
    { tag: 'hr' },
    { tag: 'column_set', flex_mode: 'none', horizontal_spacing: '8px',
      columns: (['approved', 'rejected', 'taken_down'] as const).map(decision => decisionColumn(target, item.title, decision)) },
  ]);
}

export function resultCard({ submissionId, version }: ReviewTarget, result: ReviewResult) {
  const { decision } = result;
  const work = result.work ? workSummary(result.work) : [text(reviewCopy.work + submissionId, muted)];
  if (decision === 'expired') {
    return card(reviewCopy.expiredTitle, colors.expired, [...work, text(reviewCopy.expiredHint, muted)]);
  }
  return card(reviewCopy.results[decision].title, colors[decision], [
    ...work,
    text(reviewCopy.results[decision].effect),
    { tag: 'hr' },
    { tag: 'column_set', flex_mode: 'none', horizontal_spacing: '8px', columns: [
      { tag: 'column', width: 'auto', vertical_align: 'center', elements: [{ tag: 'person', size: 'small', user_id: result.actorId, show_avatar: true, show_name: true }] },
      { tag: 'column', width: 'weighted', weight: 1, vertical_align: 'center', elements: [text(reviewTime(result.at), { ...muted, text_align: 'right' })] },
    ] },
    ...(decision === 'approved' && result.work && result.approvedSnapshot ? [{
      tag: 'column_set', flex_mode: 'none', columns: [
        decisionColumn({ submissionId, version, fromApproved: true }, result.work.title, 'taken_down'),
      ],
    }] : []),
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
    if (job.messageId && job.result) return patch(job.messageId, JSON.stringify(resultCard(job, job.result)), 'closed');
    if (!isPendingTarget(item, job)) {
      if (!job.messageId) return { status: 'closed' };
      return patch(job.messageId, JSON.stringify(resultCard(job, { decision: 'expired', actorId: '', at: Date.now() })), 'closed');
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
