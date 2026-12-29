export type PromptMentionKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'text'
  | 'script'
  | 'director'
  | 'editor'
  | 'stage3d'
  | 'other';

export interface PromptMentionRef {
  token: string;
  aliases?: string[];
  displayLabel: string;
  fullTitle: string;
  kind: PromptMentionKind;
  thumbUrl?: string;
  mediaUrl?: string;
  slotIndex?: number;
  nodeId?: string;
  nodeType?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  promptSnippet?: string;
}

export type PromptMentionSegment =
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'mention';
      raw: string;
      token: string;
      resolved?: PromptMentionRef;
      displayLabel: string;
      fullTitle: string;
      kind: PromptMentionKind;
      thumbUrl?: string;
      slotIndex?: number;
    };

const MENTION_TOKEN_RE = /@\[([^\]\r\n]+)\]/g;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac)$/i;
const HASH_FILENAME_RE = /^[a-f0-9_-]{16,}\.[a-z0-9]{2,5}$/i;

export function inferMentionKindFromToken(token: string): PromptMentionKind {
  const trimmed = token.trim();
  if (IMAGE_EXT_RE.test(trimmed)) return 'image';
  if (VIDEO_EXT_RE.test(trimmed)) return 'video';
  if (AUDIO_EXT_RE.test(trimmed)) return 'audio';
  if (/^(图片|image)\s*\d+$/i.test(trimmed)) return 'image';
  if (/^(视频|video)\s*\d+$/i.test(trimmed)) return 'video';
  if (/^(音频|audio)\s*\d+$/i.test(trimmed)) return 'audio';
  return 'other';
}

export function formatSlotLabel(kind: string, slotIndex: number, isZh: boolean): string {
  switch (kind) {
    case 'image':
      return isZh ? `图片 ${slotIndex}` : `Image ${slotIndex}`;
    case 'video':
      return isZh ? `视频 ${slotIndex}` : `Video ${slotIndex}`;
    case 'audio':
      return isZh ? `音频 ${slotIndex}` : `Audio ${slotIndex}`;
    default:
      return isZh ? `素材 ${slotIndex}` : `Asset ${slotIndex}`;
  }
}

export function formatFallbackMentionLabel(
  token: string,
  kind: PromptMentionKind,
  isZh: boolean,
): string {
  const trimmed = token.trim();
  if (HASH_FILENAME_RE.test(trimmed)) {
    if (kind === 'image') return isZh ? '参考图' : 'Reference Image';
    if (kind === 'video') return isZh ? '参考视频' : 'Reference Video';
    if (kind === 'audio') return isZh ? '参考音频' : 'Reference Audio';
    return isZh ? '参考素材' : 'Reference Asset';
  }
  if (trimmed.length > 18) {
    return `${trimmed.slice(0, 16)}…`;
  }
  return trimmed;
}

export function resolvePromptMention(
  token: string,
  refs: ReadonlyArray<PromptMentionRef>,
): PromptMentionRef | undefined {
  const trimmed = token.trim();
  if (!trimmed) return undefined;

  const exact = refs.find((r) => r.token === trimmed);
  if (exact) return exact;

  const byDisplay = refs.find((r) => r.displayLabel === trimmed);
  if (byDisplay) return byDisplay;

  const byAlias = refs.find((r) => r.aliases?.includes(trimmed));
  if (byAlias) return byAlias;

  const lower = trimmed.toLowerCase();
  return refs.find(
    (r) =>
      r.token.toLowerCase() === lower ||
      r.displayLabel.toLowerCase() === lower ||
      r.aliases?.some((a) => a.toLowerCase() === lower),
  );
}

export function parsePromptMentions(
  prompt: string,
  refs: ReadonlyArray<PromptMentionRef>,
  isZh = true,
): PromptMentionSegment[] {
  if (!prompt) return [];
  const segments: PromptMentionSegment[] = [];
  let lastIndex = 0;

  MENTION_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_TOKEN_RE.exec(prompt)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: prompt.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    const token = match[1];
    const resolved = resolvePromptMention(token, refs);
    if (resolved) {
      segments.push({
        type: 'mention',
        raw,
        token,
        resolved,
        displayLabel: resolved.displayLabel,
        fullTitle: resolved.fullTitle,
        kind: resolved.kind,
        thumbUrl: resolved.thumbUrl,
        slotIndex: resolved.slotIndex,
      });
    } else {
      const kind = inferMentionKindFromToken(token);
      segments.push({
        type: 'mention',
        raw,
        token,
        displayLabel: formatFallbackMentionLabel(token, kind, isZh),
        fullTitle: token,
        kind,
      });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < prompt.length) {
    segments.push({ type: 'text', text: prompt.slice(lastIndex) });
  }
  return segments;
}

export function computeVisiblePromptLength(
  prompt: string,
  refs: ReadonlyArray<PromptMentionRef>,
  isZh = true,
): number {
  if (!prompt) return 0;
  const segments = parsePromptMentions(prompt, refs, isZh);
  let total = 0;
  for (const seg of segments) {
    total += Array.from(seg.type === 'text' ? seg.text : seg.displayLabel).length;
  }
  return total;
}
