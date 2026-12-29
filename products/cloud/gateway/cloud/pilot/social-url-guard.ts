import socialUrlGuardCopy from '../../../shared/social-url-guard-copy.json' with { type: 'json' };
import { parseTvAdaptationSelection } from '../../../shared/tv-adaptation-handoff.ts';
import { findBlockedSocialUrlInText, isTvAdaptPlatformPage } from '../../../shared/tv-capabilities.ts';

type GuardLang = 'zh-CN' | 'en';

export interface BlockedSocialVideoTurnAttachment {
  kind?: string;
  modality?: string;
  mimeType?: string;
  title?: string;
  filename?: string;
  filePath?: string;
  relativePath?: string;
  label?: string;
  previewUrl?: string;
  url?: string;
}

export interface BlockedSocialVideoTurnInput {
  text: string;
  attachments?: ReadonlyArray<BlockedSocialVideoTurnAttachment>;
  mode?: string | null;
  intent?: string | null;
  isTvConversation?: boolean;
  tvHandoff?: string;
}

export interface BlockedSocialVideoTurnMatch {
  code: 'SOCIAL_VIDEO_URL_UNSUPPORTED';
  actionRequired: 'upload_local_mp4';
  platform: string;
  url: string;
  message: string;
}

const CJK_CHAR_RE = /[\u3400-\u9fff]/;
const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v|mkv)(?:[?#]|$)/i;
const URL_TOKEN_RE = /https?:\/\/[^\s<>"'\]}\u3000-\u303f\uff00-\uffef]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)'"\]}]+$/;

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const EN_VIDEO_SCRAPE_RES = socialUrlGuardCopy.enVideoScrapeKeywords.map(
  keyword => new RegExp(`(?<![a-z0-9])${escapeRegExp(keyword)}(?![a-z0-9])`, 'i'),
);

function extractBlockedUrlFromText(text: string): string {
  URL_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_TOKEN_RE.exec(text)) !== null) {
    const candidate = match[0].replace(TRAILING_PUNCT_RE, '').replace(/[\u3000-\u303f\uff00-\uffef]+$/, '');
    const check = findBlockedSocialUrlInText(candidate, { videoOnly: true });
    if (check && check.code === 'SOCIAL_VIDEO_URL_UNSUPPORTED') return candidate;
  }
  return '';
}

function hasAttachedVideoFile(attachments?: ReadonlyArray<BlockedSocialVideoTurnAttachment>): boolean {
  if (!attachments?.length) return false;
  return attachments.some(att => {
    if (!att || typeof att !== 'object') return false;
    if (typeof att.modality === 'string' && att.modality.trim().toLowerCase() === 'video') {
      return true;
    }
    if (typeof att.mimeType === 'string' && att.mimeType.trim().toLowerCase().startsWith('video/')) {
      return true;
    }
    for (const candidate of [att.title, att.filename, att.filePath, att.relativePath, att.label, att.previewUrl, att.url]) {
      if (typeof candidate === 'string' && VIDEO_EXT_RE.test(candidate.trim())) {
        return true;
      }
    }
    return false;
  });
}

function hasVideoAdaptationIntent(text: string): boolean {
  const withoutUrls = text.replace(URL_TOKEN_RE, ' ');
  if (socialUrlGuardCopy.cjkVideoScrapeKeywords.some(keyword => withoutUrls.includes(keyword))) {
    return true;
  }
  return EN_VIDEO_SCRAPE_RES.some(re => re.test(withoutUrls));
}

/**
 * Synchronously checks whether a cloud SuperAgent turn should be intercepted at 0ms
 * with an upload-MP4 guidance reply before starting any Pilot session.
 */
export function evaluateBlockedSocialVideoTurn(
  input: BlockedSocialVideoTurnInput,
): BlockedSocialVideoTurnMatch | null {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) return null;

  if (hasAttachedVideoFile(input.attachments)) return null;

  const mode = input.mode?.trim().toLowerCase() ?? '';
  const intent = input.intent?.trim().toLowerCase() ?? '';
  const inTvScope = input.isTvConversation === true || mode === 'tv' || intent === 'tv';
  const launch = mode === 'tv' && parseTvAdaptationSelection(input.tvHandoff)?.subAction === 'analyze';
  const adapt = hasVideoAdaptationIntent(text) || /\b(?:adapt|retell)\b.*\bdrama\b|改編|短[剧劇].*改[成拍]/iu.test(text);
  if (!inTvScope && !adapt) return null;

  const blocked = findBlockedSocialUrlInText(text, { videoOnly: true });
  const social = blocked?.code === 'SOCIAL_VIDEO_URL_UNSUPPORTED';
  const url = social ? extractBlockedUrlFromText(text) : text.match(URL_TOKEN_RE)?.find(token => {
    if (launch || (adapt && /短[剧劇]|\bdrama\b/iu.test(text))) return true;
    const parsed = URL.parse(token.replace(TRAILING_PUNCT_RE, ''));
    return parsed && (isTvAdaptPlatformPage(parsed) ||
      (VIDEO_EXT_RE.test(parsed.pathname) && (adapt || token === text)));
  });
  if (!url) return null;

  const lang: GuardLang = CJK_CHAR_RE.test(text) ? 'zh-CN' : 'en';
  return {
    code: 'SOCIAL_VIDEO_URL_UNSUPPORTED',
    actionRequired: 'upload_local_mp4',
    platform: blocked?.platform ?? 'video',
    url,
    message: socialUrlGuardCopy.templates[lang],
  };
}
