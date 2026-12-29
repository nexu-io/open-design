import { CURATED_MODELS } from '../../../../../../packages/opentv-shared/model-presets.ts';
import type { ModelDescriptor } from '../../../../../../packages/opentv-shared/types.ts';

export type ResolvedTemplateMode = 'canvas' | 'reference' | 'agent-remix';

export interface TemplateModeInput {
  hasBundle?: boolean;
  buildGraph?: unknown;
  nodes?: readonly unknown[];
  isOfficial?: boolean;
  workflowMode?: 'canvas' | 'agent-remix';
  nodeCount: number;
}

export function resolveTemplateMode(item: TemplateModeInput): ResolvedTemplateMode {
  if (
    item.workflowMode === 'agent-remix' &&
    !item.hasBundle &&
    !item.buildGraph &&
    !(item.nodes?.length)
  ) {
    return 'agent-remix';
  }
  if (
    item.hasBundle ||
    Boolean(item.buildGraph) ||
    (item.nodes?.length ?? 0) > 0 ||
    item.isOfficial
  ) {
    return 'canvas';
  }
  if (item.workflowMode === 'agent-remix') {
    return 'agent-remix';
  }
  if (item.workflowMode === 'canvas' || item.nodeCount > 0) {
    return 'reference';
  }
  return 'agent-remix';
}

export function shouldShowWorkflowNodes(previewNodeCount: number): boolean {
  return previewNodeCount > 0;
}

export function canPreviewTemplateCanvas(
  item: TemplateModeInput & { serverTemplateId?: string | null },
): boolean {
  if (!item.serverTemplateId) return false;
  const mode = resolveTemplateMode(item);
  if (mode === 'agent-remix') return false;
  return Boolean(item.hasBundle || item.buildGraph || (item.nodes?.length ?? 0) > 0 || item.nodeCount > 0);
}

export function filterVisibleCategories<T extends { id: string }>(
  categories: readonly T[],
  items: readonly { category: string }[],
  activeCategory: string,
): T[] {
  const populated = new Set<string>();
  for (const item of items) {
    if (item.category) populated.add(item.category);
  }
  return categories.filter(
    (cat) => cat.id === 'recommended' || cat.id === activeCategory || populated.has(cat.id),
  );
}

/**
 * Selects the authoritative template catalog for the Featured wall & search view (OPEND-8875):
 * when Prism publishes cloud templates, keep Prism first while preserving deduped official
 * built-in workflow templates so built-in story keywords (e.g. Neon Rain / Cyber Chang'an) remain
 * searchable on `/featured` without appending legacy repository fallbacks.
 */
export function selectFeaturedCatalogTemplates<
  T extends { id: string; source?: string; builtin?: boolean },
>(
  templates: readonly T[],
): { mode: 'catalog'; items: T[] } | { mode: 'fallback'; repoExtra: T[] } {
  const prism = templates.filter((tpl) => tpl.source === 'prism');
  if (prism.length > 0) {
    const seen = new Set(prism.map((tpl) => tpl.id));
    const builtin = templates.filter(
      (tpl) => (tpl.source === 'builtin' || tpl.builtin === true) && !seen.has(tpl.id),
    );
    return { mode: 'catalog', items: [...prism, ...builtin] };
  }
  return {
    mode: 'fallback',
    repoExtra: templates.filter((tpl) => tpl.source === 'repository'),
  };
}

const STRAY_TEMPLATE_TEXT_CHARS_RE = /[\uFFFC\uFEFF\u200B\u200C\u2060\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]+/g;

/**
 * Strips stray CMS object-replacement characters (`U+FFFC`), BOM/zero-width
 * spacers, and invisible control characters from external template metadata.
 */
export function sanitizeTemplateDisplayText(raw: string | undefined | null): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(STRAY_TEMPLATE_TEXT_CHARS_RE, '').replace(/\s+/g, ' ').trim();
}

export function sanitizeTemplateTags(tags?: readonly string[]): string[] | undefined {
  if (!tags?.length) return undefined;
  const cleaned = tags.map(tag => sanitizeTemplateDisplayText(tag)).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function sanitizeTemplateBeats<T extends { time?: string; title: string; description: string }>(
  beats?: readonly T[],
): Array<{ time?: string; title: string; description: string }> | undefined {
  if (!beats?.length) return undefined;
  return beats.map(beat => ({
    ...(beat.time !== undefined ? { time: sanitizeTemplateDisplayText(beat.time) } : {}),
    title: sanitizeTemplateDisplayText(beat.title),
    description: sanitizeTemplateDisplayText(beat.description),
  }));
}

export function normalizeCreationPrompt(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const KNOWN_MODEL_LABELS: Record<string, string> = {
  'nano-banana': 'Nano Banana',
  'nano-banana-3': 'Nano Banana 3',
  'nano-banana-2': 'Nano Banana 2',
  'nano-banana-pro': 'Nano Banana Pro',
  'gpt-image-2.6': 'GPT Image 2.6',
  'gpt-image-2.5-flare': 'GPT Image 2.5',
  'gpt-image-1.5': 'GPT Image 1.5',
  'seedream-5.0': 'Seedream 5.0',
  'seedream-4.5': 'Seedream 4.5',
  'midjourney-v7': 'Midjourney V7',
  'midjourney-v6': 'Midjourney V6',
  midjourney: 'Midjourney',
  'h3-developer': 'MiniMax H3',
  h3: 'MiniMax H3',
  'minimax-hailuo-2.3': 'MiniMax Hailuo 2.3',
  'minimax-hailuo-02': 'MiniMax Hailuo 02',
  'hailuo-2.3': 'MiniMax Hailuo 2.3',
  'magi-2': 'MAGI-2',
  'happywan-2.2': 'HappyWan',
  happywan: 'HappyWan',
  'wan-2.7': 'Wan 2.7',
  'wan-2.6': 'Wan 2.6',
  'gemini-2.5-flash-tts': 'Gemini TTS',
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gemini-pro': 'Gemini Pro',
  'gemini-flash': 'Gemini Flash',
  'deepseek-v3': 'DeepSeek V3',
  'deepseek-chat': 'DeepSeek',
  'seedance-2.6': 'Seedance 2.6',
  'seedance-2.5': 'Seedance 2.5',
  'seedance-2.5-flash': 'Seedance 2.5 Flash',
  'seedance-2.0': 'Seedance 2.0',
  'kling-4.5-preview': 'Kling 4.5',
  'kling-2.1': 'Kling 2.1',
  'kling-2.0': 'Kling 2.0',
  'veo-3': 'Veo 3',
};

const CURATED_DISPLAY_BY_KEY = (() => {
  const map = new Map<string, string>();
  for (const model of CURATED_MODELS) {
    const label = (model.name || model.displayName).split('·')[0].trim();
    map.set(model.id.toLowerCase(), label);
    const parts = model.id.split('/').filter(Boolean);
    if (parts.length >= 2) {
      map.set(parts[1].toLowerCase(), label);
    }
    for (const alias of model.aliases ?? []) {
      map.set(alias.toLowerCase(), label);
    }
  }
  return map;
})();

const UPPERCASE_TOKENS = new Set(['gpt', 'tts', 'ai', '3d', '2d', 'hd', '4k', '2k', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']);
const BRAND_CASING: Record<string, string> = {
  minimax: 'MiniMax',
  deepseek: 'DeepSeek',
  happywan: 'HappyWan',
  midjourney: 'Midjourney',
  seedance: 'Seedance',
  seedream: 'Seedream',
  hailuo: 'Hailuo',
  gemini: 'Gemini',
  claude: 'Claude',
  openai: 'OpenAI',
  kling: 'Kling',
  magi: 'MAGI',
  veo: 'Veo',
  sora: 'Sora',
  flux: 'FLUX',
};

function stripGatewayVendorPrefix(raw: string): string {
  return raw
    .replace(/^opendesign:/i, '')
    .replace(/^tamar-(?:google|openai|anthropic|bytedance|minimax|kling|alibaba|volcengine)-/i, '')
    .replace(/^tamar-/i, '')
    .replace(/^doubao-/i, '')
    .replace(/-\d{6}$/, '');
}

function titleCaseModelSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (BRAND_CASING[lower]) return BRAND_CASING[lower];
      if (UPPERCASE_TOKENS.has(lower)) return word.toUpperCase();
      if (/^\d+(?:\.\d+)*$/.test(word)) return word;
      if (word.length <= 2 && /^[a-z]+$/i.test(word)) return word.toUpperCase();
      return word[0].toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function lookupLiveModelLabel(
  cleaned: string,
  withoutPrefix: string,
  slug: string,
  liveModels?: readonly Pick<ModelDescriptor, 'id' | 'name' | 'displayName' | 'aliases'>[],
): string | undefined {
  if (!liveModels || liveModels.length === 0) return undefined;
  const targets = new Set([cleaned.toLowerCase(), withoutPrefix.toLowerCase(), slug]);
  for (const model of liveModels) {
    const idLower = model.id.toLowerCase();
    const bareLower = idLower.replace(/^opendesign:/, '');
    if (
      targets.has(idLower)
      || targets.has(bareLower)
      || (model.aliases ?? []).some(alias => targets.has(alias.toLowerCase()))
    ) {
      const label = (model.displayName || model.name || '').split('·')[0].trim();
      if (label) return label;
    }
  }
  return undefined;
}

export function formatModelLabel(
  raw: string,
  liveModels?: readonly Pick<ModelDescriptor, 'id' | 'name' | 'displayName' | 'aliases'>[],
): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';

  const withoutPrefix = stripGatewayVendorPrefix(cleaned);
  const parts = withoutPrefix.split('/').filter(Boolean);
  if (parts.length === 0) return '';
  const slug = (parts.length >= 2 ? parts[1] : parts[0]).toLowerCase();

  const liveLabel = lookupLiveModelLabel(cleaned, withoutPrefix, slug, liveModels);
  if (liveLabel) return liveLabel;

  const exactLower = cleaned.toLowerCase();
  const curatedExact = CURATED_DISPLAY_BY_KEY.get(exactLower);
  if (curatedExact) return curatedExact;

  const curatedSlug = CURATED_DISPLAY_BY_KEY.get(slug);
  if (curatedSlug) return curatedSlug;
  if (KNOWN_MODEL_LABELS[slug]) return KNOWN_MODEL_LABELS[slug];
  if (KNOWN_MODEL_LABELS[withoutPrefix.toLowerCase()]) {
    return KNOWN_MODEL_LABELS[withoutPrefix.toLowerCase()];
  }

  // Already a human-readable multi-word name with spaces (e.g. "Nano Banana Pro").
  if (/\s/.test(withoutPrefix) && !/[-_/]/.test(withoutPrefix)) {
    return withoutPrefix;
  }

  return titleCaseModelSlug(slug);
}

const PURE_ID_RE = /^[\d_-]+$/;
const TIMESTAMP_ID_RE = /^\d{8,}(?:[_-]\d+)?$/;
const SCRAMBLED_TYPE_RE = /^[a-z]{1,4}\d{2,}[a-z]{1,6}$/i;
const RANDOM_MIXED_TOKEN_RE = /^(?=[A-Za-z0-9]{4,12}$)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9]+$/;

const ZH_NODE_LABEL_EN_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/^图片生成$/, 'Image Generation'],
  [/^视频生成$/, 'Video Generation'],
  [/^语音合成$|^角色对白配音$|^旁白配音$|^配音$|^口播台词/, 'Voiceover TTS'],
  [/^背景音乐$|^配乐$/, 'Background Music'],
  [/^剧情梗概$|^故事梗概$/, 'Story Premise'],
  [/^剧本|^分镜脚本|^漫剧分镜/, 'Storyboard Script'],
  [/^AI\s*导演|^导演/, 'AI Director'],
  [/^角色三视图|^角色设定|^角色参考/, 'Character Turnaround'],
  [/^开场关键帧|^基准关键帧|^关键帧/, 'Keyframe'],
  [/^分镜\s*(\d+)/, 'Shot $1'],
  [/^动态漫片段\s*(\d+)/, 'Motion Comic Clip $1'],
  [/^漫剧画格\s*(\d+)/, 'Comic Panel $1'],
  [/^竖屏成片$|^导出成片$|^漫剧合成器$|^终剪成片$|^剪辑成片$/, 'Final Edit'],
  [/^参考图|^场景参考/, 'Reference Image'],
  [/^口型同步|^Lip-Sync/, 'Lip-Sync'],
];

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

function localizeTemplateNodeLabelForEnglish(trimmed: string, fallback: string): string {
  for (const [pattern, replacement] of ZH_NODE_LABEL_EN_MAP) {
    if (pattern.test(trimmed)) {
      const mapped = trimmed.replace(pattern, replacement).trim();
      if (mapped && !CJK_CHAR_RE.test(mapped)) return mapped;
    }
  }
  return fallback;
}

/**
 * Cleans auto-generated or garbled node labels from legacy template graphs
 * (e.g. "im3713age", "1758448936999141_4", "33131", "aQvtTt", "_leading").
 * When `zh` is `false`, Chinese sample node labels (e.g. "图片生成") are localized
 * into clean English so non-Chinese locales never leak CJK node cards (OPEND-8765).
 */
export function sanitizeTemplateNodeLabel(
  rawLabel: string | undefined,
  typeTag: string,
  index: number,
  zh = true,
): string {
  const fallback = `${typeTag} ${index + 1}`;
  if (typeof rawLabel !== 'string') return fallback;
  const trimmed = rawLabel.trim().replace(/^[_-]+/, '').trim();
  if (!trimmed) return fallback;
  if (PURE_ID_RE.test(trimmed) || TIMESTAMP_ID_RE.test(trimmed) || SCRAMBLED_TYPE_RE.test(trimmed)) {
    return fallback;
  }
  // Reject opaque random ASCII tokens without spaces or CJK (e.g. "aQvtTt").
  if (
    !/\s/.test(trimmed) &&
    !CJK_CHAR_RE.test(trimmed) &&
    RANDOM_MIXED_TOKEN_RE.test(trimmed) &&
    !/^(Image|Video|Audio|Text|Shot|Clip|Scene|Script|Node|Stage|Editor|Director)/i.test(trimmed)
  ) {
    return fallback;
  }
  if (!zh && CJK_CHAR_RE.test(trimmed)) {
    return localizeTemplateNodeLabelForEnglish(trimmed, fallback);
  }
  return trimmed;
}
