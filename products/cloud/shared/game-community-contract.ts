// What a Community post must carry to be served and shown. One rule for the Studio server (which drops anything else
// from the feed it serves) and for Studio (which checks again before showing a list), so the two never disagree.
import { COMMUNITY_REACTION_IDS } from './game-community-presets.ts';
import { isSafePublicHttpsUrl } from './trend-board-feed.ts';

export const COMMUNITY_FEED_TYPE_IDS = ['earnings', 'platform', 'howto', 'trend'] as const;
export const COMMUNITY_SOURCE_TYPE_IDS = ['primary', 'official', 'reported'] as const;

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isHttpsUrl = (value: unknown): value is string => typeof value === 'string' && /^https:\/\/\S+$/.test(value) && isSafePublicHttpsUrl(value);

/** A calendar date written YYYY-MM-DD that exists (2026-02-30 does not). */
export function isCommunityDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Whether a post can be served and shown: a known type, an https link to the original, a real publish date, a confirmed
 * read (`verified: true`), English and Simplified Chinese title and summary, and the source and platform fields every
 * card reads.
 */
export function isValidCommunityItem(item: unknown): boolean {
  if (!object(item)) return false;
  const title = item.title, summary = item.summary;
  return text(item.id)
    && (COMMUNITY_FEED_TYPE_IDS as readonly string[]).includes(item.type as string)
    && isHttpsUrl(item.sourceUrl)
    && isCommunityDate(item.publishedAt)
    && item.verified === true
    && object(title) && text(title.en) && text(title['zh-CN'])
    && object(summary) && text(summary.en) && text(summary['zh-CN'])
    && text(item.sourceName) && text(item.sourceSite)
    && (COMMUNITY_SOURCE_TYPE_IDS as readonly string[]).includes(item.sourceType as string)
    && text(item.gamePlatform) && text(item.region);
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(entry => typeof entry === 'string');
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isNullableCount = (value: unknown): boolean => value == null || isCount(value);
const reactionIds = new Set<string>(COMMUNITY_REACTION_IDS);

/**
 * Strip malformed optional fields from a validated Community post so unexpected remote payloads never crash
 * rendering or search indexing. Returns the original object untouched when every optional field already matches.
 */
export function sanitizeCommunityItem<T extends object>(item: T): T {
  const record = item as Record<string, unknown>;
  let copy: Record<string, unknown> | undefined;
  const ensureCopy = () => (copy ??= { ...record });

  if (record.images !== undefined) {
    if (!Array.isArray(record.images)) {
      delete ensureCopy().images;
    } else if (!record.images.every(isHttpsUrl)) {
      const valid = record.images.filter(isHttpsUrl);
      if (valid.length > 0) ensureCopy().images = valid;
      else delete ensureCopy().images;
    }
  }
  if (record.keyPoints !== undefined && record.keyPoints !== null) {
    if (!object(record.keyPoints) || !isStringArray(record.keyPoints.en) || !isStringArray(record.keyPoints['zh-CN'])) {
      delete ensureCopy().keyPoints;
    }
  }
  if (record.excerpt !== undefined && record.excerpt !== null) {
    if (!object(record.excerpt) || typeof record.excerpt.text !== 'string' || typeof record.excerpt.lang !== 'string') {
      delete ensureCopy().excerpt;
    }
  }
  if (record.engagement !== undefined && record.engagement !== null) {
    if (
      !object(record.engagement)
      || !isNullableCount(record.engagement.likes)
      || !isNullableCount(record.engagement.views)
      || !isNullableCount(record.engagement.comments)
      || (record.engagement.readAt !== undefined && typeof record.engagement.readAt !== 'string')
    ) {
      delete ensureCopy().engagement;
    }
  }
  if (record.tags !== undefined) {
    if (!Array.isArray(record.tags)) {
      delete ensureCopy().tags;
    } else if (!record.tags.every(entry => typeof entry === 'string')) {
      ensureCopy().tags = record.tags.filter((entry): entry is string => typeof entry === 'string');
    }
  }
  for (const field of ['topicId', 'genre', 'lang', 'signal'] as const) {
    if (record[field] !== undefined && record[field] !== null && typeof record[field] !== 'string') {
      delete ensureCopy()[field];
    }
  }
  if (typeof record.topicId === 'string' && Object.hasOwn(Object.prototype, record.topicId)) delete ensureCopy().topicId;
  if (record.sourceAvatar != null && !isHttpsUrl(record.sourceAvatar)) delete ensureCopy().sourceAvatar;
  if (record.selfReported !== undefined && typeof record.selfReported !== 'boolean') delete ensureCopy().selfReported;
  if (record.addedAt !== undefined && !isCommunityDate(record.addedAt)) {
    delete ensureCopy().addedAt;
  }
  if (!isNullableCount(record.presetLikes)) {
    delete ensureCopy().presetLikes;
  }
  if (object(record.presetReactions)) {
    const entries = Object.entries(record.presetReactions);
    const valid = entries.filter(([id, count]) => reactionIds.has(id) && isCount(count));
    if (valid.length !== entries.length) ensureCopy().presetReactions = Object.fromEntries(valid);
  } else if (record.presetReactions != null) {
    delete ensureCopy().presetReactions;
  }
  return (copy ?? item) as T;
}
