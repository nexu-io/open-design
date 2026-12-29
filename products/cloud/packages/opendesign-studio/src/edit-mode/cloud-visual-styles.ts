export interface CloudVisualExtendedStyles {
  fontFamily: string;
  letterSpacing: string;
  fontStyle: string;
  textDecoration: string;
  borderWidth: string;
  borderColor: string;
  borderStyle: string;
}

export interface CloudVisualExtendedPatch {
  fontFamily?: string;
  letterSpacing?: string;
  fontStyle?: string;
  textDecoration?: string;
  borderWidth?: string;
  borderColor?: string;
  borderStyle?: string;
}

export interface FontFamilyOption {
  label: string;
  value: string;
}

export const CLOUD_FONT_PRESETS: readonly FontFamilyOption[] = [
  { label: 'System Sans', value: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
  { label: 'PingFang SC', value: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif' },
  { label: 'Songti SC', value: '"Songti SC", "STSong", "SimSun", Georgia, serif' },
  { label: 'Kaiti SC', value: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
  { label: 'Helvetica', value: 'Helvetica, Arial, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Songti SC", serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Monospace', value: 'SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace' },
];

function primaryFontName(raw: string): string {
  const first = raw.split(',')[0]?.trim() ?? '';
  return first.replace(/^["']|["']$/g, '').trim();
}

export function resolveFontFamilySelection(
  rawValue: string,
  defaultLabel: string,
): { value: string; options: FontFamilyOption[] } {
  const trimmed = rawValue.trim();
  const baseOptions: FontFamilyOption[] = [
    { label: defaultLabel, value: '' },
    ...CLOUD_FONT_PRESETS,
  ];
  if (!trimmed) return { value: '', options: baseOptions };
  const exact = CLOUD_FONT_PRESETS.find(opt => opt.value === trimmed);
  if (exact) return { value: exact.value, options: baseOptions };
  const needle = primaryFontName(trimmed).toLowerCase();
  const byPrimary = needle
    ? CLOUD_FONT_PRESETS.find(opt => primaryFontName(opt.value).toLowerCase() === needle)
    : undefined;
  if (byPrimary) return { value: byPrimary.value, options: baseOptions };
  const customLabel = primaryFontName(trimmed) || trimmed.slice(0, 24);
  return {
    value: trimmed,
    options: [
      { label: defaultLabel, value: '' },
      { label: customLabel, value: trimmed },
      ...CLOUD_FONT_PRESETS,
    ],
  };
}

function readBorderWidth(htmlEl: HTMLElement, cs: CSSStyleDeclaration | null): string {
  if (htmlEl.style.borderWidth) return htmlEl.style.borderWidth;
  if (cs && cs.borderTopStyle && cs.borderTopStyle !== 'none' && cs.borderTopWidth && cs.borderTopWidth !== '0px') {
    return cs.borderTopWidth;
  }
  return '';
}

function readBorderStyle(htmlEl: HTMLElement, cs: CSSStyleDeclaration | null): string {
  if (htmlEl.style.borderStyle) return htmlEl.style.borderStyle;
  if (cs && cs.borderTopStyle && cs.borderTopStyle !== 'none') return cs.borderTopStyle;
  return '';
}

function readBorderColor(htmlEl: HTMLElement, cs: CSSStyleDeclaration | null): string {
  if (htmlEl.style.borderColor) return htmlEl.style.borderColor;
  if (cs && cs.borderTopStyle && cs.borderTopStyle !== 'none' && cs.borderTopColor) {
    return cs.borderTopColor;
  }
  return '';
}

export function readExtendedVisualStyles(
  htmlEl: HTMLElement,
  cs: CSSStyleDeclaration | null,
): CloudVisualExtendedStyles {
  const rawDecoration = htmlEl.style.textDecoration || cs?.textDecorationLine || '';
  const rawLetterSpacing = htmlEl.style.letterSpacing
    || (cs?.letterSpacing && cs.letterSpacing !== 'normal' ? cs.letterSpacing : '');
  return {
    fontFamily: htmlEl.style.fontFamily || cs?.fontFamily || '',
    letterSpacing: rawLetterSpacing,
    fontStyle: htmlEl.style.fontStyle || cs?.fontStyle || '',
    textDecoration: rawDecoration.includes('underline') ? 'underline' : '',
    borderWidth: readBorderWidth(htmlEl, cs),
    borderColor: readBorderColor(htmlEl, cs),
    borderStyle: readBorderStyle(htmlEl, cs),
  };
}

export function applyExtendedVisualStyles(
  htmlEl: HTMLElement,
  patch: CloudVisualExtendedPatch,
): void {
  if (patch.fontFamily !== undefined) htmlEl.style.fontFamily = patch.fontFamily;
  if (patch.letterSpacing !== undefined) htmlEl.style.letterSpacing = patch.letterSpacing;
  if (patch.fontStyle !== undefined) htmlEl.style.fontStyle = patch.fontStyle;
  if (patch.textDecoration !== undefined) htmlEl.style.textDecoration = patch.textDecoration;
  if (patch.borderStyle !== undefined) htmlEl.style.borderStyle = patch.borderStyle;
  if (patch.borderWidth !== undefined) htmlEl.style.borderWidth = patch.borderWidth;
  if (patch.borderColor !== undefined) htmlEl.style.borderColor = patch.borderColor;
}

export function isNonZeroCssLength(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const num = Number.parseFloat(trimmed);
  return Number.isFinite(num) && num > 0;
}
