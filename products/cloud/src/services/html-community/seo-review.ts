import { createHash } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { parse as parseDomain } from 'tldts';
import type { HtmlCommunityItem, HtmlCommunitySeoEnrichment as Draft, SeoReviewReason } from '../../../shared/html-community.ts';

export function acceptsSeoDraft(item: HtmlCommunityItem): boolean {
  return item.visibility === 'public' && (item.moderationStatus === 'approved' || item.moderationStatus === 'featured');
}

// JSONB does not preserve key order. Hash the same representation before and after storage.
function digest(value: unknown): string {
  const canonical = JSON.stringify(value, (_, node) =>
    node && typeof node === 'object' && !Array.isArray(node)
      ? Object.fromEntries(Object.keys(node).sort().map(key => [key, node[key]]))
      : node);
  return createHash('sha256').update(canonical).digest('hex');
}

export function seoVersion(item: HtmlCommunityItem): string {
  return digest([
    item.id, item.updatedAt, item.snapshotRevision, item.entryPath, item.visibility, item.moderationStatus,
    item.title, item.description, item.category, item.tags, item.i18n, item.shareUrl, item.authorName,
  ]);
}

function containsLink(text: string): boolean {
  if (/:\/\/|www\.|(?:\d{1,3}\.){3}\d{1,3}/u.test(text)) return true;
  if (text.includes(':') && text.match(/[a-f\d:]{2,}/g)?.some(isIPv6)) return true;
  // Check each dotted label independently so sentence punctuation cannot hide a domain.
  for (const [, suffix] of text.matchAll(/(?<=[\p{L}\p{N}-])\.(xn--[a-z0-9-]+|中国|公司|网络|[\p{L}\p{M}]+)/gu)) {
    // Probe with a registrable label for *.ck and multi-level rules such as co.za.
    if (suffix.startsWith('xn--') || parseDomain('co.' + suffix).isIcann) return true;
    // Preserve the ASCII boundary in text like "example.com查看".
    const ascii = suffix.match(/^[a-z]{2,}\b/u)?.[0];
    if (ascii && ascii !== suffix && parseDomain('co.' + ascii).isIcann) return true;
  }
  return false;
}

const checks: [SeoReviewReason, RegExp][] = [
  ['contact', /@[\p{L}\d_]|(?:\d[ ().+-]*){7,}|(?:微信|微讯|联系方式|联系我|电话|邮箱|加群|公众号|客服号|社交账号)|\b(?:qq|wechat|telegram|whatsapp|instagram|discord|contact me|call me|dm me)\b/u],
  ['claim', /(?:稳赚|保赚|必赚|无风险|零风险|百分百|保证(?:收益|成功|回报|盈利)|限时暴富|绝对有效|100%\s*(?:有效|成功|保证|赚钱|guaranteed))|\b(?:guaranteed?|risk[ -]?free|instant riches|never fail|best in the world)\b/u],
  ['identity', /(?:官方|官网|授权代理|品牌认证|认证客服|正版授权|独家授权|认证账号|唯一指定)|\b(?:official|verified (?:account|partner)|authorized (?:dealer|partner)|support (?:team|center)|customer service)\b/u],
];

function reasonsFor(draft: Draft): SeoReviewReason[] {
  const reasons = new Set<SeoReviewReason>();
  if (draft.moderationHint !== 'clean') reasons.add(draft.moderationHint === 'thin' ? 'thin' : 'review');
  if (draft.partial) reasons.add('invalid');
  const text = [
    draft.seoTitle, draft.seoDescription, draft.seoOverview, draft.suggestedCategory, ...(draft.suggestedTags ?? []),
    ...(draft.faqs ?? []).flatMap(faq => [faq.question, faq.answer]),
    ...Object.values(draft.suggestedTranslations ?? {}).flatMap(entry => [entry.title, entry.description]),
  ];
  for (const field of text) {
    if (!field) continue;
    const normalized = field.normalize('NFKC').toLowerCase().replace(/[\p{Cf}\u034f\ufe00-\ufe0f]/gu, '').replace(/[。｡]/g, '.');
    if (containsLink(normalized)) reasons.add('link');
    for (const [reason, pattern] of checks) if (pattern.test(normalized)) reasons.add(reason);
  }
  return [...reasons];
}

export function stageSeoDraft(item: HtmlCommunityItem, draft: Draft): Draft {
  const reasons = reasonsFor(draft);
  return {
    ...draft,
    review: { version: seoVersion(item), digest: digest(draft), reasons, status: reasons.length ? 'pending' : 'automatic' },
  };
}

export function currentSeoDraft(item: HtmlCommunityItem) {
  const draft = item.seoEnrichment;
  if (!draft?.review || !acceptsSeoDraft(item)) return null;
  const { review, ...fields } = draft;
  if (review.version !== seoVersion(item) || review.digest !== digest(fields)) return null;
  return { fields, review };
}

export function displayHtmlItem(item: HtmlCommunityItem): HtmlCommunityItem {
  const { seoEnrichment: _private, seoDisplay: _display, ...author } = item;
  const current = currentSeoDraft(item);
  if (!current || !['automatic', 'approved'].includes(current.review.status)) return author;
  const draft = current.fields;
  const tags = [...author.tags];
  const seen = new Set(tags.map(tag => tag.toLowerCase()));
  for (const tag of draft.suggestedTags ?? []) {
    if (tags.length >= 12) break;
    if (!seen.has(tag.toLowerCase())) tags.push(tag);
    seen.add(tag.toLowerCase());
  }
  const zh = draft.suggestedTranslations?.['zh-CN'];
  const own = author.i18n?.['zh-CN'];
  return {
    ...author,
    title: author.title.trim() ? author.title : draft.seoTitle || author.title,
    description: author.description.trim() ? author.description : draft.seoDescription || author.description,
    category: author.category === 'other' ? draft.suggestedCategory ?? 'other' : author.category,
    tags,
    ...(zh ? { i18n: { ...author.i18n, 'zh-CN': {
      title: own?.title?.trim() || zh.title,
      description: own?.description?.trim() || zh.description,
    } } } : {}),
    seoDisplay: {
      overview: draft.seoOverview,
      faqs: draft.faqs?.map(({ question, answer }) => ({ question, answer })),
    },
  };
}
