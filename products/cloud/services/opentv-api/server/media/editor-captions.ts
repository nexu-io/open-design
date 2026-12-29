import { subtitleInk } from '../../../../packages/opentv-shared/editor-subtitle.ts';
import type { SubtitleStyleKind } from '../../../../packages/opentv-shared/types.ts';

// ASS encodes opaque colors in BGR order.
function assInk(hex: string) {
  return '&H00' + hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3);
}

type Cue = { start: number; end: number; text: string; style?: SubtitleStyleKind };

function assTime(ms: number) {
  const cs = Math.round(ms / 10);
  const two = (n: number) => String(n).padStart(2, '0');
  return Math.floor(cs / 360000) + ':' + two(Math.floor(cs / 6000) % 60) + ':' +
    two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100);
}

// Keep editor colours independent of the OS theme. ASS colours are AABBGGRR
// with inverted alpha. No user text is interpolated into FFmpeg filter syntax.
export function editorAss(cues: Cue[], width: number, height: number, size: number, font: string) {
  const margin = Math.round(height * 0.08);
  const side = Math.round(width * 0.06);
  const box = Math.round(size * 0.15);
  const style = (name: SubtitleStyleKind, foreground: string, background: string, cinema = false) =>
    ['Style: ' + name, font, Math.round(size * 1.3), foreground, foreground, background, background,
      -1, 0, 0, 0, 100, 100, cinema ? size * 0.04 : 0, 0, cinema ? 1 : 3,
      cinema ? 0 : box, cinema ? size * 0.06 : 0, 2, side, side, margin, 1].join(',');
  return [
    '[Script Info]', 'ScriptType: v4.00+', 'ScaledBorderAndShadow: yes',
    'PlayResX: ' + width, 'PlayResY: ' + height, '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('classic', assInk(subtitleInk.white), '&H29000000'),
    style('cinema', assInk(subtitleInk.white), '&H40000000', true),
    style('vivid', assInk(subtitleInk.yellow), '&H5C000000'),
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...cues.map(cue => {
      const name = cue.style === 'vivid' || cue.style === 'cinema' ? cue.style : 'classic';
      const text = cue.text.replace(/\\/g, '\\\u200b').replace(/\{/g, '\\{').replace(/\n/g, '\\N');
      return ['Dialogue: 0', assTime(cue.start), assTime(cue.end), name, '', 0, 0, 0, '', text].join(',');
    }), '',
  ].join('\n');
}
