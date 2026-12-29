import {
  HTML_COMMUNITY_CATEGORIES,
  type HtmlCommunityCategory,
  type HtmlCommunityStats,
  type HtmlUserProfile,
} from '../../../shared/html-community.ts';
import type { HtmlCloudViewer } from './ports.ts';

export const HTML_COMMUNITY_DEFAULT_QUOTAS = Object.freeze({
  freeMaxBundleBytes: 20 * 1024 * 1024,
  paidMaxBundleBytes: 50 * 1024 * 1024,
  freeDailyDeployLimit: 10,
  freeMaxPublicLinks: 30,
});

export const HTML_COMMUNITY_VISIBILITIES = ['public', 'unlisted', 'private'] as const;

export const HTML_COMMUNITY_MODERATION_STATUSES = [
  'none',
  'pending',
  'approved',
  'featured',
  'rejected',
  'taken_down',
] as const;

export const HTML_COMMUNITY_SORT_MODES = [
  'for_you',
  'trending',
  'latest',
  'following',
] as const;

const NOISY_COMMUNITY_TAG_RE = /^(?:9:16|16:9|4:3|1:1|landscape|portrait|top-?earning|top赚钱|published|featured|hot|(?:claude|opus|sonnet|haiku|fable|gpt|gemini|seedance|codex|kimi|glm|qwen)(?:-[a-z0-9._-]+)?)$/i;

export function normalizeHtmlCategory(
  value: unknown,
  fallback: HtmlCommunityCategory = 'other',
): HtmlCommunityCategory {
  return typeof value === 'string' && (HTML_COMMUNITY_CATEGORIES as readonly string[]).includes(value)
    ? (value as HtmlCommunityCategory)
    : fallback;
}

export function normalizeHtmlTags(tags: unknown, maxTags = 12): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/\s+/g, '-')
      .slice(0, 32);
    if (!clean || NOISY_COMMUNITY_TAG_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= maxTags) break;
  }
  return result;
}

export function buildDefaultHtmlProfile(viewer: HtmlCloudViewer): HtmlUserProfile {
  return {
    viewerId: viewer.userId ?? 'guest',
    displayName: viewer.displayName || 'Creator',
    handle: viewer.handle || 'creator',
    bio: '',
    avatarUrl: viewer.avatarUrl ?? null,
    coverUrl: null,
    coverPreset: 'aurora',
    website: null,
    follows: { categories: [], topics: [], authors: [] },
    likedIds: [],
    bookmarkedIds: [],
    notInterestedIds: [],
    reactions: {},
    engagements: [],
    updatedAt: Date.now(),
  };
}

export function mergeHtmlCommunityStats(
  base: HtmlCommunityStats,
  persisted?: HtmlCommunityStats | null,
): HtmlCommunityStats {
  if (!persisted) return base;
  const reactions: Record<string, number> = { ...base.reactions };
  for (const [key, count] of Object.entries(persisted.reactions ?? {})) {
    reactions[key] = Math.max(0, (reactions[key] ?? 0) + count);
  }
  return {
    views: Math.max(0, base.views + persisted.views),
    plays: Math.max(0, base.plays + persisted.plays),
    likes: Math.max(0, base.likes + persisted.likes),
    remixes: Math.max(0, base.remixes + persisted.remixes),
    comments: Math.max(0, base.comments + persisted.comments),
    shares: Math.max(0, base.shares + persisted.shares),
    reactions,
  };
}

const INTERNAL_SLUG_PREFIX_RE = /^(?:tpl-(?:game|motion|design|html)-|tpl-|oss-|gh-|seed-|builtin-)+/i;

/**
 * Produces a clean, SEO-friendly 2-level slug without internal prefixes (`tpl-game-`, `oss-`, etc.).
 */
export function normalizeHtmlExploreSeoSlug(rawSlug: string, fallbackTitle?: string): string {
  const strip = (value: string) => value
    .trim()
    .toLowerCase()
    .replace(INTERNAL_SLUG_PREFIX_RE, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const fromSlug = strip(rawSlug);
  if (fromSlug) return fromSlug;
  if (fallbackTitle) {
    const fromTitle = strip(fallbackTitle);
    if (fromTitle) return fromTitle;
  }
  return rawSlug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'creation';
}

export function isSafeHtmlCommunityUrl(raw: string, options: { allowRelative?: boolean } = {}): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  // Browsers read a backslash as a slash and drop tabs and newlines, so /\host can leave the site.
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (options.allowRelative && trimmed.startsWith('/')) {
    const base = 'https://relative.invalid';
    const parsed = URL.parse(trimmed, base);
    return parsed?.origin === base && !parsed.pathname.startsWith('//');
  }
  return /^https:\/\//i.test(trimmed) && URL.parse(trimmed) !== null;
}
