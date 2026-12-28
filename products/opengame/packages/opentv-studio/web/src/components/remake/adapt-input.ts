import { requiresPlatformResolver } from '../../../../../opentv-shared/remake-link.ts';

// Keep the studio's input limits aligned with the /adapt/analyze request schema.
export const storyLimits = { min: 20, max: 15_000 };

export function extractFirstUrl(raw: string): string | null {
  const match = raw.match(/https?:\/\/[^\s"'<>，。；！）】]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    if (url.username || url.password) return null;
    return url.href.length <= 8000 ? url.href : null;
  } catch {
    return null;
  }
}

// A valid page URL still needs a platform resolver. A direct-only host must
// not suggest that the creator fix the scheme or send a page to the media job.
export function classifyVideoLink(raw: string, mode: 'direct' | 'platform' | 'local') {
  const link = extractFirstUrl(raw);
  if (!link) return { link: null, issue: raw.trim() ? 'invalid' : null } as const;
  const url = new URL(link);
  if (mode === 'local' || /\.(mp4|mov|webm)$/i.test(url.pathname)) return { link, issue: null } as const;
  if (mode === 'platform' && !url.port && requiresPlatformResolver(url)) return { link, issue: null } as const;
  if (mode === 'platform') return { link: null, issue: 'unsupported' } as const;
  const bilibili = /(^|\.)(bilibili\.com|b23\.tv)$/i.test(url.hostname.replace(/\.$/, ''));
  return { link: null, issue: bilibili ? 'bilibili' : 'directOnly' } as const;
}

export function validateVideo(file: { name: string; size: number }) {
  if (!/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name)) return 'invalidFile';
  if (!file.size) return 'emptyFile';
  if (file.size > 500 * 1024 * 1024) return 'tooLarge';
  return null;
}
