function timestamp(ms: number) {
  const clamped = Math.max(0, Math.round(ms));
  const cs = Math.round(clamped / 10);
  const two = (n: number) => String(n).padStart(2, '0');
  return Math.floor(cs / 360000) + ':' + two(Math.floor(cs / 6000) % 60) + ':' +
    two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100);
}

export type SubtitleStylePreset = 'default' | 'guofeng' | 'cinematic' | 'bold';

export type Cue = {
  start: number;
  end: number;
  text: string;
  speaker?: string;
  color?: string;
  tag?: string;
  style?: SubtitleStylePreset;
};

export type OverlayCard = {
  startMs: number;
  endMs: number;
  title: string;
  subtitle?: string;
  episode?: string;
  kind: 'title' | 'ending';
  style?: 'guofeng' | 'modern';
};

export interface CaptionsOptions {
  preset?: SubtitleStylePreset;
  speakerStyles?: Record<string, { color?: string; tag?: string }>;
  overlayCards?: OverlayCard[];
}

const HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;

/** Converts `#RRGGBB` into ASS BGR color `&H00BBGGRR&`. Returns undefined for invalid values. */
export function hexToAssColor(hex: string | undefined): string | undefined {
  if (!hex) return undefined;
  const m = HEX_COLOR_RE.exec(hex.trim());
  if (!m) return undefined;
  const raw = m[1].toUpperCase();
  const rr = raw.slice(0, 2);
  const gg = raw.slice(2, 4);
  const bb = raw.slice(4, 6);
  return `&H00${bb}${gg}${rr}&`;
}

function escapeAssText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\u200b')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r\n?|\n/g, '\\N');
}

// Only constant paths and styles enter the filter graph. Escape ASS overrides
// and prevent user text from opening a new dialogue or header.
export function captions(cues: Cue[], width: number, height: number, options: CaptionsOptions = {}) {
  const portrait = height > width;
  const preset = options.preset ?? 'default';
  const baseFontSize = portrait
    ? Math.max(20, Math.round(height / 24))
    : Math.max(20, Math.round(height / 18));
  const titleFontSize = Math.max(30, Math.round(baseFontSize * 1.55));
  const subTitleFontSize = Math.max(18, Math.round(baseFontSize * 0.85));
  const badgeFontSize = Math.max(18, Math.round(baseFontSize * 0.78));
  const marginH = Math.max(16, Math.round(width * 0.06));
  // Keep vertical short-drama captions cleanly inside the bottom 22% safe area without touching UI chrome.
  const marginV = portrait ? Math.round(height * 0.11) : Math.round(height * 0.08);
  const defaultPrimary = preset === 'guofeng' ? '&H00E8F4FC' : '&H00FFFFFF';
  const defaultOutline = preset === 'guofeng' ? '&H001A1410' : '&H00000000';
  const defaultBold = preset === 'cinematic' ? 0 : -1;

  const events: string[] = [];

  for (const card of options.overlayCards ?? []) {
    if (!Number.isFinite(card.startMs) || !Number.isFinite(card.endMs) || card.endMs <= card.startMs) continue;
    const startTs = timestamp(card.startMs);
    const endTs = timestamp(card.endMs);
    const isGuofeng = card.style === 'guofeng';
    const titleColor = isGuofeng ? '{\\c&H00C8E6F8&}' : '{\\c&H00FFFFFF&}';
    const fadeTag = card.kind === 'ending' ? '{\\fad(450,550)}' : '{\\fad(350,400)}';

    if (card.episode?.trim()) {
      const epText = `${fadeTag}${escapeAssText(card.episode.trim())}`;
      events.push(['Dialogue: 2', startTs, endTs, 'EpisodeBadge', '', 0, 0, 0, '', epText].join(','));
    }

    if (card.title.trim()) {
      const titleLines = [escapeAssText(card.title.trim())];
      if (card.subtitle?.trim()) {
        titleLines.push(`{\\fs${subTitleFontSize}\\c&H00E0E0E0&}${escapeAssText(card.subtitle.trim())}`);
      }
      const styleName = card.kind === 'ending' ? 'EndingCard' : 'TitleCard';
      events.push([
        'Dialogue: 2',
        startTs,
        endTs,
        styleName,
        '',
        0,
        0,
        0,
        '',
        `${fadeTag}${titleColor}${titleLines.join('\\N')}`,
      ].join(','));
    }
  }

  for (const cue of cues) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) continue;
    const rawText = cue.text.trim();
    if (!rawText) continue;
    const speakerStyle = cue.speaker ? options.speakerStyles?.[cue.speaker] : undefined;
    const resolvedColor = hexToAssColor(cue.color ?? speakerStyle?.color);
    const resolvedTag = (cue.tag ?? speakerStyle?.tag)?.trim();
    const escapedBody = escapeAssText(rawText);
    const prefix = resolvedTag ? `【${escapeAssText(resolvedTag)}】` : '';
    const colorOverride = resolvedColor ? `\\c${resolvedColor}` : '';
    const styledText = `{\\fad(120,120)${colorOverride}}${prefix}${escapedBody}`;
    events.push(['Dialogue: 1', timestamp(cue.start), timestamp(cue.end), 'Default', '', 0, 0, 0, '', styledText].join(','));
  }

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'PlayResX: ' + width,
    'PlayResY: ' + height,
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ['Style: Default', 'Noto Sans CJK SC', baseFontSize, defaultPrimary, '&H00FFFFFF',
      defaultOutline, '&H90000000', defaultBold, 0, 0, 0, 100, 100, 0, 0, 1, 2, 1, 2, marginH, marginH, marginV, 1].join(','),
    ['Style: TitleCard', 'Noto Sans CJK SC', titleFontSize, '&H00FFFFFF', '&H00FFFFFF',
      '&H00120E0A', '&H80000000', -1, 0, 0, 0, 100, 100, 2, 0, 1, 3, 2, 5, marginH, marginH, Math.round(height * 0.08), 1].join(','),
    ['Style: EndingCard', 'Noto Sans CJK SC', Math.round(titleFontSize * 0.85), '&H00FFFFFF', '&H00FFFFFF',
      '&H00120E0A', '&H80000000', -1, 0, 0, 0, 100, 100, 2, 0, 1, 3, 2, 5, marginH, marginH, Math.round(height * 0.08), 1].join(','),
    ['Style: EpisodeBadge', 'Noto Sans CJK SC', badgeFontSize, '&H00E8F4FC', '&H00FFFFFF',
      '&H66141414', '&H88141414', -1, 0, 0, 0, 100, 100, 1, 0, 3, 6, 0, 8, marginH, marginH, Math.round(height * 0.14), 1].join(','),
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
