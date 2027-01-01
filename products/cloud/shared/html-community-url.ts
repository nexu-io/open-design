import type { HtmlCommunityItem } from './html-community.ts';

export function isSafeHtmlCommunityUrl(raw: string, options: { allowRelative?: boolean } = {}): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  // Browsers read a backslash as a slash and drop tabs and newlines, so /\host can leave the site.
  if (/[\\\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (options.allowRelative && trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return false;
    const base = 'https://relative.invalid';
    const parsed = new URL(trimmed, base);
    return parsed.origin === base && !parsed.pathname.startsWith('//');
  }
  return /^https:\/\//i.test(trimmed) && URL.canParse(trimmed);
}

// Local development generates HTTP share links. Never accept those in submitted metadata.
function displayUrl(raw: string): string {
  if (!raw) return '';
  if (isSafeHtmlCommunityUrl(raw, { allowRelative: true })) return raw.trim();
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(raw) && isSafeHtmlCommunityUrl(raw.replace(/^http:/i, 'https:'))) return raw;
  return '';
}

const SANDBOX_SHARE_PATH_RE = /^\/(?:(?:[^/]+\/)?motion-api\/html-community\/preview|html-community\/preview|share\/html)(?:\/|$)/i;

export function isHtmlCommunitySandboxShareUrl(
  item: Pick<HtmlCommunityItem, 'sourceKind'>,
  rawUrl: string,
): boolean {
  if (item.sourceKind !== 'user-published') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const { pathname } = new URL(trimmed, 'https://relative.invalid');
    return SANDBOX_SHARE_PATH_RE.test(pathname);
  } catch {
    return false;
  }
}

export function htmlItemForDisplay(item: HtmlCommunityItem): HtmlCommunityItem {
  return {
    ...item,
    shareUrl: displayUrl(item.shareUrl),
    previewUrl: displayUrl(item.previewUrl),
    sourceRepoUrl: item.sourceRepoUrl && isSafeHtmlCommunityUrl(item.sourceRepoUrl, { allowRelative: true })
      ? item.sourceRepoUrl.trim() : null,
  };
}
